// ============================================================================
// parser.js
//
// ZIP parser, state management, and live terminal logging for the
// Instagram Usage Time Analyzer. This file must be loaded BEFORE app.js.
//
// Responsibilities:
//   - Reads Instagram data-export ZIPs via a custom streaming parser
//   - Collects activity timestamps, devices and login networks
//   - Provides terminal logging utilities for the hacker-style overlay
//   - Implements account-owner heuristics (most frequent sender)
//
// ============================================================================

// ========== State Variables ==========
let rawTimestamps = [];
let activeDayTimestamps = [];
let rawTimestampSources = {};
let receivedCount = 0;

function emptyMetadata() {
    return { devices: {}, ips: {}, locations: Object.create(null), loginLocations: new Map(), signupDate: null };
}

let extraMetadata = emptyMetadata();

// Account owner detection: the "most frequent sender" is picked by sender_name count.
let ownerName = null;          // resolved account owner display name
let knownUserGuess = null;     // username guess derived from the ZIP filename
const _senderStats = new Map();   // sender_name

function _learnSender(name) {
    if (!name || typeof name !== 'string') return;
    _senderStats.set(name, (_senderStats.get(name) || 0) + 1);
}

// Called once after enough data is collected.
// Rule: if a sender matches knownUserGuess, use it; otherwise pick the most active sender.
function _decideOwnerFromStats() {
    if (ownerName || _senderStats.size === 0) return;
    if (knownUserGuess) {
        const g = knownUserGuess.toLowerCase().replace(/[^a-z0-9]/g,'');
        if (g) {
            let best = null, bestScore = 0;
            for (const [name, count] of _senderStats) {
                const nl = name.toLowerCase().replace(/[^a-z0-9]/g,'');
                if (!nl) continue;
                let score = 0;
                if (nl === g) score = 10000 + count;
                else if (g.includes(nl) || nl.includes(g)) score = 5000 + count;
                if (score > bestScore) { bestScore = score; best = name; }
            }
            if (best) { ownerName = best; return; }
        }
    }
    // fallback: most active sender
    let maxName = null, maxCount = 0;
    for (const [name, count] of _senderStats) if (count > maxCount) { maxCount = count; maxName = name; }
    ownerName = maxName;
}

// Race-condition protection: only one ZIP can be processed at a time.
let isProcessingZip = false;

// ========== Source definitions ==========
const DATA_SOURCES = [
    // --- Account/security sources ---
    { key: 'login',    fileMatch: /login_activity\.json$/i,       label: 'Login Records',      icon: 'fa-right-to-bracket', required: true, kind: 'session' },
    { key: 'logout',   fileMatch: /logout_activity\.json$/i,             label: 'Logout Records',     icon: 'fa-right-from-bracket', required: false, kind: 'session' },
    { key: 'profile',  fileMatch: /profile_activity\.json$/i,              label: 'Profile Activity',    icon: 'fa-id-badge', required: false, kind: 'metadata' },
    { key: 'signup',   fileMatch: /signup_details\.json$/i,                label: 'Signup Date',        icon: 'fa-cake-candles', required: false, kind: 'metadata' },
    { key: 'account_security', fileMatch: /(password_change_activity|profile_privacy_changes|profile_status_changes|last_known_location)\.json$/i, label: 'Account Security', icon: 'fa-shield-halved', required: false, kind: 'session' },
    // --- your_instagram_activity ---
    { key: 'comments', fileMatch: /comments\/.*\.json$/i,                   label: 'Comments',          icon: 'fa-comment', required: true, kind: 'session' },
    { key: 'likes',    fileMatch: /likes\/(liked_posts|liked_comments)\.json$/i, label: 'Likes',       icon: 'fa-heart', required: true, kind: 'session' },
    { key: 'story',    fileMatch: /story_interactions\/(story_likes|polls|quizzes|questions|emoji_sliders|countdowns|story_reaction_sticker_reactions)\.json$/i, label: 'Story Interactions', icon: 'fa-circle-play', required: false, kind: 'session' },
    { key: 'story_viewed', fileMatch: /story_interactions\/stories_viewed\.json$/i, label: 'Stories Viewed', icon: 'fa-eye', required: false, kind: 'active-days-only' },
    { key: 'saved',    fileMatch: /saved\/(saved_posts|saved_music|saved_collections)\.json$/i, label: 'Saved Items', icon: 'fa-bookmark', required: false, kind: 'session' },
    // messages: ONLY messages SENT by the user count toward usage time
    { key: 'messages', fileMatch: /messages\/(inbox|message_requests|ai_conversations)(\/.*)?\/message_\d+\.json$/i, label: 'Messages (inbox)', icon: 'fa-envelope', required: false, kind: 'session', sentOnly: true },
    { key: 'messages_bulk', fileMatch: /messages\/(ai_conversations|your_scheduled_chat_notifications)\.json$/i, label: 'Messages (bulk)', icon: 'fa-envelope-open', required: false, kind: 'session' },
    // secret_conversations.json: ig_secret_conversations.armadillo_devices[]
    { key: 'secret_devices', fileMatch: /messages\/secret_conversations\.json$/i, label: 'Secret Chat Devices', icon: 'fa-user-secret', required: false, kind: 'session' },
    // --- logged_information ---
    { key: 'searches', fileMatch: /recent_searches\/(profile_searches|word_or_phrase_searches)\.json$/i, label: 'Searches', icon: 'fa-magnifying-glass', required: false, kind: 'session' },
];

// ========== Custom Streaming ZIP Parser ==========
const ZIP_EOCD_SIG = 0x06054b50;
const ZIP_CD_SIG   = 0x02014b50;
const ZIP_LOCAL_SIG = 0x04034b50;

function readU32LE(buf, off) { return buf[off] + (buf[off+1]*0x100) + (buf[off+2]*0x10000) + (buf[off+3]*0x1000000); }
function readU16LE(buf, off) { return buf[off] + (buf[off+1]*0x100); }

async function readZipCentralDirectory(file) {
    const size = file.size;
    const tailSize = Math.min(size, 65557);
    const tailBuf = new Uint8Array(await file.slice(size - tailSize, size).arrayBuffer());
    let eocdOffset = -1;
    for (let i = tailSize - 22; i >= 0; i--) {
        if (readU32LE(tailBuf, i) === ZIP_EOCD_SIG) { eocdOffset = i; break; }
    }
    if (eocdOffset === -1) throw new Error('EOCD not found  not a valid ZIP');
    let cdEntries = readU16LE(tailBuf, eocdOffset + 10);
    let cdOffset = readU32LE(tailBuf, eocdOffset + 16);
    let directoryEnd = size - tailSize + eocdOffset;
    if (cdEntries === 65535 || cdOffset === 0xffffffff) {
        const locator = new Uint8Array(await file.slice(directoryEnd - 20, directoryEnd).arrayBuffer());
        if (readU32LE(locator, 0) === 0x07064b50) {
            directoryEnd = readZip64(locator, 8);
            const header = new Uint8Array(await file.slice(directoryEnd, directoryEnd + 56).arrayBuffer());
            if (readU32LE(header, 0) !== 0x06064b50) throw new Error('Invalid ZIP64 directory');
            cdEntries = readZip64(header, 32);
            cdOffset = readZip64(header, 48);
        }
    }
    const cdBuf = new Uint8Array(await file.slice(cdOffset, directoryEnd).arrayBuffer());
    const entries = [];
    let p = 0;
    for (let i = 0; i < cdEntries; i++) {
        if (readU32LE(cdBuf, p) !== ZIP_CD_SIG) throw new Error('Incomplete ZIP directory');
        const compMethod = readU16LE(cdBuf, p + 10);
        let compSize = readU32LE(cdBuf, p + 20);
        let uncompSize = readU32LE(cdBuf, p + 24);
        const nameLen = readU16LE(cdBuf, p + 28);
        const extraLen = readU16LE(cdBuf, p + 30);
        const commentLen = readU16LE(cdBuf, p + 32);
        let localHeaderOffset = readU32LE(cdBuf, p + 42);
        const extra = p + 46 + nameLen;
        for (let j = extra; j + 4 <= extra + extraLen; j += 4 + readU16LE(cdBuf, j + 2)) {
            if (readU16LE(cdBuf, j) !== 1) continue;
            // ZIP64 stores only fields whose 32-bit counterparts are full.
            let cursor = j + 4;
            if (uncompSize === 0xffffffff) { uncompSize = readZip64(cdBuf, cursor); cursor += 8; }
            if (compSize === 0xffffffff) { compSize = readZip64(cdBuf, cursor); cursor += 8; }
            if (localHeaderOffset === 0xffffffff) localHeaderOffset = readZip64(cdBuf, cursor);
            break;
        }
        let name = '';
        for (let c = 0; c < nameLen; c++) name += String.fromCharCode(cdBuf[p + 46 + c]);
        try { name = decodeURIComponent(escape(name)); } catch {}
        entries.push({ name, compMethod, compSize, uncompSize, localHeaderOffset });
        p += 46 + nameLen + extraLen + commentLen;
    }
    return entries;
}

function readZip64(bytes, offset) {
    const value = readU32LE(bytes, offset) + readU32LE(bytes, offset + 4) * 4294967296;
    if (!Number.isSafeInteger(value)) throw new Error('Unsupported ZIP64 size');
    return value;
}

async function readZipEntry(file, entry) {
    const lhBuf = new Uint8Array(await file.slice(entry.localHeaderOffset, entry.localHeaderOffset + 30).arrayBuffer());
    if (readU32LE(lhBuf, 0) !== ZIP_LOCAL_SIG) throw new Error('Corrupt local header: ' + entry.name);
    const lhNameLen = readU16LE(lhBuf, 26);
    const lhExtraLen = readU16LE(lhBuf, 28);
    const dataOffset = entry.localHeaderOffset + 30 + lhNameLen + lhExtraLen;
    const raw = await file.slice(dataOffset, dataOffset + entry.compSize).arrayBuffer();
    if (entry.compMethod === 0) {
        return new TextDecoder('utf-8').decode(new Uint8Array(raw));
    } else if (entry.compMethod === 8) {
        const blob = new Blob([raw]);
        const ds = blob.stream().pipeThrough(new DecompressionStream('deflate-raw'));
        const decompressed = await new Response(ds).arrayBuffer();
        return new TextDecoder('utf-8').decode(new Uint8Array(decompressed));
    }
    throw new Error('Unknown compression: ' + entry.compMethod);
}

// ========== Live Terminal Logging ==========
function openTerminalModal() {
    terminalBody.replaceChildren();
    terminalStatus.className = '';
    terminalStatus.textContent = 'Reading your ZIP…';
    terminalModal.showModal();
}
function appendTerminalLine(type, text) {
    const line = document.createElement('div');
    line.className = type;
    line.textContent = text;
    terminalBody.appendChild(line);
    terminalBody.scrollTop = terminalBody.scrollHeight;
}
function setTerminalStatus(isSuccess) {
    terminalStatus.textContent = isSuccess ? 'Analysis complete' : 'Could not finish the analysis';
    terminalStatus.className = isSuccess ? 'ok' : 'error';
}

// ========== Main ZIP Processing ==========
async function handleZipFile(file) {
    if (isProcessingZip) return;
    beginAnalysis();
    try {
        await handleZipFileInner(file);
    } catch (err) {
        clearResults();
        showFileStatus('Could not finish the analysis. Check your JSON export.', true);
        appendTerminalLine('error', err.message);
        setTerminalStatus(false);
    } finally {
        finishAnalysis();
    }
}

async function handleZipFileInner(file) {
    if (!file.name.toLowerCase().endsWith('.zip')) {
        showFileStatus('Only .zip Instagram export files are accepted. Check the file extension.', true);
        return;
    }

    openTerminalModal();
    showFileStatus(`Scanning ZIP: ${file.name}...`);

    knownUserGuess = guessOwnerFromFilename(file.name) || null;

    appendTerminalLine('info', `> Scanning ZIP: ${file.name} (${(file.size/1024/1024).toFixed(1)} MB)`);
    if (knownUserGuess) appendTerminalLine('info', `> Account guess (from filename): ${knownUserGuess}`);
    
    let entries = [];
    try {
        entries = await readZipCentralDirectory(file);
        appendTerminalLine('info', `> ${entries.length} files found in ZIP.`);
    } catch (err) {
        appendTerminalLine('error', `> ERROR: Could not read ZIP: ${err.message}`);
        setTerminalStatus(false);
        showFileStatus("ZIP could not be read", true);
        return;
    }
    
    // Message parsing is 2 PHASES:
    // Learn the owner before filtering. Keep only timestamps and sender information.
    const inboxEvents = new Map();
    const messagesSrc = DATA_SOURCES.find(s => s.key === 'messages');
    if (messagesSrc) {
        const mEntries = entries.filter(e => messagesSrc.fileMatch.test(e.name));
        for (const entry of mEntries) {
            try {
                const jsonText = await readZipEntry(file, entry);
                const events = extractTimestampsFromJson(jsonText, 'messages');
                inboxEvents.set(entry.name, events);
                for (const ev of events) {
                    if (ev.meta.isMe && ev.meta.sender) ownerName = ev.meta.sender;
                    if (ev.meta.isMe !== false) _learnSender(ev.meta.sender);
                }
            } catch (_) { /* file unreadable: retried later */ }
        }
        _decideOwnerFromStats();
        if (ownerName) appendTerminalLine('info', `> Assumed sender for unmarked messages: ${ownerName}`);
        else if (mEntries.length) appendTerminalLine('warn', '> Messages with no sender match will not add time.');
    }

    for (const src of DATA_SOURCES) {
        const matched = entries.filter(e => src.fileMatch.test(e.name));
        if (matched.length > 0) {
            let totalTsForSource = 0, errorsForSource = 0;
            for (const entry of matched) {
                try {
                    const cached = inboxEvents.get(entry.name);
                    const result = processSourceFile(src, cached ? null : await readZipEntry(file, entry), cached);
                    inboxEvents.delete(entry.name);
                    totalTsForSource += result.tsCount;
                    if (result.error) errorsForSource++;
                } catch (e) { errorsForSource++; }
            }
            if (errorsForSource) appendTerminalLine('warn', `> ${src.label}: could not read ${errorsForSource} of ${matched.length} files`);
            if (errorsForSource === matched.length) continue;
            if (src.kind === 'metadata') {
                appendTerminalLine('ok', `  [\u2713] ${src.label}: processed`);
            } else if (totalTsForSource > 0) {
                appendTerminalLine('ok', `  [\u2713] ${src.label}: ${totalTsForSource} events (${matched.length} files)`);
            } else {
                appendTerminalLine('warn', `  [!] ${src.label}: ${matched.length} files found but no timestamps`);
            }
        } else {
            appendTerminalLine(src.required ? 'warn' : 'info', `  [${src.required ? '!' : 'i'}] ${src.label} ${src.required ? 'MISSING (required)' : 'not present (optional)'}`);
        }
    }
    if (receivedCount) appendTerminalLine('info', `> ${receivedCount} other messages counted for active days only.`);

    appendTerminalLine('info', `> ─────────────────────────────`);
    appendTerminalLine('info', `> Total ${rawTimestamps.length} events merged.`);
    appendTerminalLine('info', `> Source distribution: ${Object.entries(rawTimestampSources).filter(([k]) => !k.startsWith('_')).map(([k,v]) => `${k}:${v}`).join(', ') || 'none'}${activeDayTimestamps.length > 0 ? ` | active-days:${activeDayTimestamps.length}` : ''}`);
    
    rawTimestamps.sort((a, b) => a.date - b.date);
    
    const beforeDedup = rawTimestamps.length;
    const SOURCE_PRIORITY = ['logout','login','account_security','secret_devices','messages','messages_bulk','saved','searches','comments','likes','story','story_viewed'];
    const deduped = [];
    for (const t of rawTimestamps) {
        if (deduped.length === 0) { deduped.push(t); continue; }
        const last = deduped[deduped.length - 1];
        if (Math.abs(t.date.getTime() - last.date.getTime()) >= 1000) { deduped.push(t); }
        else if (SOURCE_PRIORITY.indexOf(t.source) < SOURCE_PRIORITY.indexOf(last.source)) { deduped[deduped.length - 1] = t; }
    }
    rawTimestamps = deduped;
    if (beforeDedup !== rawTimestamps.length) {
        appendTerminalLine('info', `> Dedup: ${beforeDedup - rawTimestamps.length} events collapsed (${beforeDedup} → ${rawTimestamps.length})`);
    }
    
    if (rawTimestamps.length < 2) {
        const message = 'Need at least two distinct events. Choose a JSON export with more activity.';
        appendTerminalLine('error', message);
        setTerminalStatus(false);
        showFileStatus(message, true);
        return;
    }
    
    // Recalculate source counters AFTER dedup based on the real state
    rawTimestampSources = {};
    for (const t of rawTimestamps) {
        rawTimestampSources[t.source] = (rawTimestampSources[t.source] || 0) + 1;
    }
    
    const missingRequired = DATA_SOURCES.filter(s => s.required && !rawTimestampSources[s.key]);
    if (missingRequired.length > 0) appendTerminalLine('warn', `> MISSING required source: ${missingRequired.map(s=>s.label).join(',')}`);
    appendTerminalLine('ok', `> CHECK COMPLETE. ${rawTimestamps.length} events ready.`);
    recalculateAndRender();
    showFileStatus(`${rawTimestamps.length.toLocaleString('en-US')} events processed`);
    setTerminalStatus(true);
}

// ========== Source File Processing ==========
function processSourceFile(src, jsonText, cached) {
    try {
        if (src.kind === 'metadata' && src.key === 'profile') { extractMetadataFromProfileActivity(jsonText); return { tsCount: 0, error: false }; }
        else if (src.kind === 'metadata' && src.key === 'signup') { extractSignupDate(jsonText); return { tsCount: 0, error: false }; }
        else {
            const events = cached || extractTimestampsFromJson(jsonText, src.key);
            // Extract device + IP/network distribution from login_activity.json.
            if (src.key === 'login') extractMetadataFromLoginActivity(jsonText);
            // Sent/received separation (only on sentOnly sources, eg. messages)
            let outEvents = events, inEvents = [];
            if (src.sentOnly) {
                outEvents = [];
                inEvents = [];
                for (const ev of events) {
                    if (ev.meta.isMe ?? (ownerName && ev.meta.sender === ownerName)) outEvents.push(ev);
                    else inEvents.push(ev);
                }
                receivedCount += inEvents.length;
            }
            rawTimestampSources[src.key] = (rawTimestampSources[src.key] || 0) + outEvents.length;
            if (src.kind === 'active-days-only') {
                for (const ev of events) activeDayTimestamps.push(ev.date);
            } else {
                for (const ev of outEvents) rawTimestamps.push(ev);
                for (const ev of inEvents)  activeDayTimestamps.push(ev.date);
            }
            return { tsCount: outEvents.length, error: false };
        }
    } catch (e) { return { tsCount: 0, error: true }; }
}

function extractTimestampsFromJson(jsonString, sourceKey) {
    const data = JSON.parse(jsonString);
    const events = [];
    let arr = null;
    if (Array.isArray(data)) { arr = data; }
    else {
        const PREFERRED = ['messages','comments_reels_comments','comments_story_comments',
                           'likes_comment_likes','searches_user','searches_keyword',
                           'account_history_login_history','account_history_logout_history',
                           'account_history_registration_info','armadillo_devices'];
        for (const pk of PREFERRED) { if (Array.isArray(data[pk]) && data[pk].length > 0) { arr = data[pk]; break; } }
        if (!arr) {
            // Nested scan: if data is an object, merge ALL arrays inside (at least 1 element)
            const nestedArrays = [];
            const collectArrays = (obj, depth) => {
                if (!obj || typeof obj !== 'object' || depth > 4) return;
                if (Array.isArray(obj)) {
                    if (obj.length > 0) nestedArrays.push(obj);
                    for (const item of obj) collectArrays(item, depth + 1);
                    return;
                }
                for (const k in obj) collectArrays(obj[k], depth + 1);
            };
            collectArrays(data, 0);
            // Merge all found arrays into one  no data loss
            for (const a of nestedArrays) {
                if (!arr) arr = [];
                for (const item of a) arr.push(item);
            }
        }
    }
    if (!arr || arr.length === 0) return events;
    for (const e of arr) {
        let ts = extractAnyTimestamp(e);
        if (ts && ts > 0) {
            const d = normalizeTimestamp(ts);
            if (d && !isNaN(d.getTime()) && d.getFullYear() >= 2010 && d.getFullYear() <= new Date().getFullYear() + 1) {
                // Preserve sender_name as meta  used in the next step (processSourceFile)
                // for the sent/received split. Not required on other sources.
                const event = { date: d, source: sourceKey };
                if (sourceKey === 'messages') {
                    event.meta = { sender: e.sender_name, isMe: typeof e.is_me === 'boolean' ? e.is_me : null };
                }
                events.push(event);
            }
        }
    }
    return events;
}

// Extract Instagram handle from the ZIP filename
function guessOwnerFromFilename(fname) {
    if (!fname) return null;
    const m = fname.match(/^instagram-(.+?)-\d{4}-\d{2}-\d{2}(?:-.+)?\.zip$/i);
    return m ? m[1] : null;
}

function extractAnyTimestamp(e) {
    if (!e || typeof e !== 'object') return null;
    if (typeof e.timestamp === 'number' && e.timestamp > 0) return e.timestamp;
    if (typeof e.creation_timestamp === 'number' && e.creation_timestamp > 0) return e.creation_timestamp;
    if (typeof e.timestamp_ms === 'number' && e.timestamp_ms > 0) return e.timestamp_ms;
    // secret_conversations.json: armadillo_devices[].last_active_time (unix saniye)
    if (typeof e.last_active_time === 'number' && e.last_active_time > 0) return e.last_active_time;   // secret_conversations.json: unix seconds
    if (e.string_map_data && e.string_map_data.Time && typeof e.string_map_data.Time.timestamp === 'number' && e.string_map_data.Time.timestamp > 0) return e.string_map_data.Time.timestamp;
    if (Array.isArray(e.string_list_data) && e.string_list_data[0] && typeof e.string_list_data[0].timestamp === 'number' && e.string_list_data[0].timestamp > 0) return e.string_list_data[0].timestamp;
    if (Array.isArray(e.label_values)) {
        for (const lv of e.label_values) { if (typeof lv.timestamp_value === 'number' && lv.timestamp_value > 0) return lv.timestamp_value; }
    }
    if (e.string_map_data) {
        for (const k in e.string_map_data) {
            const sub = e.string_map_data[k];
            if (sub && typeof sub === 'object' && typeof sub.timestamp === 'number' && sub.timestamp > 0) return sub.timestamp;
        }
    }
    if (typeof e.title === 'string' && e.title.length > 10 && /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(e.title)) { const d = new Date(e.title); if (!isNaN(d.getTime())) return d.getTime(); }
    if (typeof e.timestamp === 'string') { const d = new Date(e.timestamp); if (!isNaN(d.getTime())) return d.getTime(); }
    if (typeof e.creation_timestamp === 'string') { const d = new Date(e.creation_timestamp); if (!isNaN(d.getTime())) return d.getTime(); }
    if (typeof e.last_active_time === 'string') { const d = new Date(e.last_active_time); if (!isNaN(d.getTime())) return d.getTime(); }
    return null;
}

function normalizeTimestamp(ts) {
    if (typeof ts !== 'number') return new Date(ts);
    let finalMs;
    if (ts < 10000000000)         finalMs = ts * 1000;
    else if (ts < 10000000000000) finalMs = ts;
    else                            finalMs = ts / 1000;
    return new Date(finalMs);
}

function extractMetadataFromProfileActivity(jsonString) {
    const data = JSON.parse(jsonString);
    // profile_activity.json is an array in old format, a single object in new format.
    const items = Array.isArray(data) ? data : [data];
    for (const e of items) {
        if (!e || !e.label_values) continue;
        for (const lv of e.label_values) {
            if (lv.dict && Array.isArray(lv.dict)) {
                for (const d of lv.dict) {
                    if (d.label === 'Location' && d.value) {
                        extraMetadata.locations[d.value] = (extraMetadata.locations[d.value] || 0) + 1;
                    }
                }
            }
        }
    }
}

function locationLabel(...parts) {
    const names = parts.filter(value => typeof value === 'string')
        .map(value => value.replace(/\s+/g, ' ').trim())
        .filter(value => value && !/^(unknown|null|none|n\/a|-)$/i.test(value));
    return [...new Set(names)].join(', ');
}

function addLoginLocation(ip, name) {
    if (!name) return;
    const locations = extraMetadata.loginLocations;
    if (!locations.has(ip)) locations.set(ip, new Set());
    locations.get(ip).add(name);
}

function readLoginFields(entry) {
    const fields = Object.create(null);
    function collect(key, field) {
        if (typeof key !== 'string') return;
        const label = key.toLowerCase().replace(/[\s_-]/g, '');
        const value = field?.value ?? field;
        if (typeof value === 'string') fields[label] = value.trim();
        if (label === 'location' && value && typeof value === 'object') {
            for (const part of ['city', 'region', 'country']) {
                if (typeof value[part] === 'string') fields[part] = value[part];
            }
        }
    }
    for (const [key, field] of Object.entries(entry.string_map_data || entry)) collect(key, field);
    if (Array.isArray(entry.label_values)) {
        for (const field of entry.label_values) {
            collect(field?.label, field);
            if (Array.isArray(field?.dict)) {
                for (const item of field.dict) collect(item?.label, item);
            }
        }
    }
    return fields;
}

function extractMetadataFromLoginActivity(jsonString) {
    const data = JSON.parse(jsonString);
    const arr = Array.isArray(data) ? data : data.account_history_login_history || [];
    for (const e of arr) {
        if (!e || typeof e !== 'object') continue;
        const fields = readLoginFields(e);
        if (fields.useragent) {
            const cat = categorizeDevice(fields.useragent);
            extraMetadata.devices[cat] = (extraMetadata.devices[cat] || 0) + 1;
        }
        const ip = fields.ipaddress || fields.ip || '';
        const name = locationLabel(fields.location) || locationLabel(fields.city, fields.region || fields.state, fields.country);
        if (validAddress(ip)) {
            extraMetadata.ips[ip] = (extraMetadata.ips[ip] || 0) + 1;
            addLoginLocation(ip, name);
        } else if (name) {
            extraMetadata.locations[name] = (extraMetadata.locations[name] || 0) + 1;
        }
    }
}

function extractSignupDate(jsonString) {
    const data = JSON.parse(jsonString);
    const arr = data.account_history_registration_info || [];
    if (arr.length === 0) return;
    const ts = arr[0]?.string_map_data?.Time?.timestamp;
    if (ts && ts > 0) {
        extraMetadata.signupDate = normalizeTimestamp(ts);
    }
}

function categorizeDevice(rawDevice) {
    if (!rawDevice) return 'Unknown';
    const d = rawDevice.toLowerCase();
    if (d.includes('windows')) return 'Windows';
    if (d.includes('iphone') || d === 'ios') return 'iOS';
    if (d.includes('android')) return 'Android';
    if (d === 'web' || d.includes('mac')) return 'Web/Mac';
    return 'Other';
}

function showFileStatus(text, isError = false) {
    fileStatusText.textContent = text;
    fileStatusText.className = isError ? 'error' : 'ok';
}

function validAddress(ip) {
    if (!ip.includes(':')) return /^(?:\d{1,3}\.){3}\d{1,3}$/.test(ip) && ip.split('.').every(n => +n < 256);
    if (!/^[0-9a-f:.]+$/i.test(ip)) return false;
    try { new URL(`https://[${ip}]/`); return true; } catch { return false; }
}
