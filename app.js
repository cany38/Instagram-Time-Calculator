const el = id => document.getElementById(id);
const terminalModal = el('terminal-modal');
const terminalStatus = el('terminal-status');
const terminalBody = el('terminal-body');
const fileStatusText = el('file-status-text');
const resultsSection = el('results-section');
const fileInput = el('file-input');
const dropZone = el('drop-zone');
let stats = null;
let sampleMode = false;
enableCharts();

function clearResults() {
    stats = null;
    resultsSection.hidden = true;
    el('export-md-btn').hidden = true;
    el('chart-tip').hidden = true;
    el('device-location-section').hidden = true;
    el('ip-option').hidden = true;
    for (const id of ['location-table', 'deviceChart', 'yearly-table-body', 'profile-locations',
        'monthlyChart', 'hourlyChart', 'terminal-body', 'kpi-membership-days', 'kpi-signup-date']) {
        el(id).replaceChildren();
    }
}

function beginAnalysis() {
    isProcessingZip = true;
    clearResults();
    sampleMode = false;
    rawTimestamps = [];
    rawTimestampSources = {};
    activeDayTimestamps = [];
    extraMetadata = emptyMetadata();
    receivedCount = 0;
    knownUserGuess = ownerName = null;
    _senderStats.clear();
    for (const id of ['browse-btn', 'sample-btn']) el(id).disabled = true;
}

function finishAnalysis() {
    isProcessingZip = false;
    for (const id of ['browse-btn', 'sample-btn']) el(id).disabled = false;
    if (stats && !terminalModal.open) resultsSection.scrollIntoView();
}

function fillTable(body, rows) {
    body.replaceChildren();
    for (const cells of rows) {
        const tr = body.insertRow();
        for (const value of cells) tr.insertCell().append(value);
    }
}

function ipLink(ip) {
    const link = document.createElement('a');
    link.textContent = ip;
    link.href = `https://ipinfo.io/${ip}`;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.title = 'Check this address on IPinfo';
    return link;
}

function lookupButton(ip) {
    const button = document.createElement('button');
    button.className = 'link';
    button.textContent = 'Look up';
    button.title = 'Send this IP to GeoJS for an approximate location';
    button.setAttribute('aria-describedby', 'geo-status');
    button.onclick = async () => {
        button.disabled = true;
        button.textContent = 'Checking…';
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 9000);
        try {
            const response = await fetch(`https://get.geojs.io/v1/ip/geo/${ip}.json`, {
                signal: controller.signal, credentials: 'omit', referrerPolicy: 'no-referrer',
                cache: 'no-store', redirect: 'error'
            });
            if (!response.ok) throw new Error('Location unavailable');
            const data = await response.json();
            if (!button.isConnected) return;
            const name = locationLabel(data.city || data.region, data.country || data.country_code);
            addLoginLocation(ip, name);
            button.replaceWith(name || 'Unknown');
        } catch {
            button.textContent = 'Retry';
            button.title = 'Lookup failed. Check your connection and try GeoJS again.';
            button.disabled = false;
        } finally {
            clearTimeout(timer);
        }
    };
    return button;
}

function renderMetadata() {
    const { devices, signupDate, locations } = extraMetadata;
    el('kpi-membership-card').hidden = !signupDate;
    if (signupDate) {
        el('kpi-membership-days').textContent = number(membershipDays());
        el('kpi-signup-date').textContent = dateText(signupDate);
    }
    const deviceRows = shares(devices, stats.seconds);
    const networks = networkRows(stats.seconds);
    const cities = Object.keys(locations);
    el('device-location-section').hidden = !(deviceRows.length || networks.length || cities.length);
    el('devices').hidden = !deviceRows.length;
    if (deviceRows.length) renderDevices(deviceRows, devices);
    el('networks').hidden = !networks.length && !cities.length;
    el('ip-option').hidden = !networks.length;
    el('profile-locations').textContent = cities.length ? `Locations without a login IP: ${cities.join(', ')}` : '';
    el('geo-status').hidden = !networks.length;
    el('geo-status').textContent = sampleMode ? 'Sample cities and IP addresses. No lookup was made.' :
        (networks.some(row => !row[1]) ? '“Look up” sends one IP to GeoJS for an approximate location. ' : '') +
        'IP links open IPinfo.';
    el('location-table').closest('table').hidden = !networks.length;
    fillTable(el('location-table'), networks.map(([ip, name, ...counts]) => [
        name || (sampleMode ? 'Unknown' : lookupButton(ip)), sampleMode ? ip : ipLink(ip), ...counts
    ]));
}

function recalculateAndRender() {
    stats = analyze(rawTimestamps, activeDayTimestamps);
    el('results-title').textContent = sampleMode ? 'Sample activity' : 'Your activity';
    el('kpi-hours').textContent = number(stats.seconds / 3600);
    el('kpi-days').textContent = `${number(stats.seconds / 86400)} days`;
    el('kpi-sessions').textContent = number(stats.sessions);
    el('kpi-active-days').textContent = stats.active;
    el('kpi-total-entries').textContent = number(stats.entries);
    el('kpi-daily-avg').textContent = number(stats.average);
    el('kpi-total-span-days').textContent = `${number(stats.span)} ${stats.span === 1 ? 'day' : 'days'}`;
    el('kpi-first-date').textContent = `From ${dateText(stats.first)}`;
    el('kpi-last-date').textContent = `To ${dateText(stats.last)}`;
    fillTable(el('yearly-table-body'), yearRows(stats));
    renderMetadata();
    resultsSection.hidden = false;
    el('export-md-btn').hidden = false;
    resetCharts();
}

async function loadSampleData() {
    if (isProcessingZip) return;
    beginAnalysis();
    sampleMode = true;
    showFileStatus('Reading sample activity…');
    try {
        if (!window.SAMPLE_DATA) await new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = 'sample-data.js';
            script.onload = resolve;
            script.onerror = reject;
            document.head.append(script);
        });
        rawTimestamps = window.SAMPLE_DATA.map(r => ({date: new Date(r.t), source: r.s}));
        rawTimestamps.sort((a, b) => a.date - b.date);
        for (const { source } of rawTimestamps) rawTimestampSources[source] = (rawTimestampSources[source] || 0) + 1;
        extraMetadata.devices = { iOS: 945, Android: 452, 'Web/Mac': 180 };
        extraMetadata.ips = { '192.0.2.10': 920, '198.51.100.23': 502, '203.0.113.4': 155 };
        addLoginLocation('192.0.2.10', 'Istanbul, Türkiye');
        addLoginLocation('198.51.100.23', 'Berlin, Germany');
        addLoginLocation('203.0.113.4', 'Lisbon, Portugal');
        extraMetadata.signupDate = new Date(2015, 0, 1);
        recalculateAndRender();
        showFileStatus(`Sample loaded · ${number(stats.entries)} events`);
    } catch {
        clearResults();
        showFileStatus('Could not load sample-data.js. Check the application files.', true);
    } finally { finishAnalysis(); }
}

el('export-md-btn').addEventListener('click', () => {
    if (!stats) return;
    const report = buildMarkdownReport(stats, el('include-ips').checked);
    const url = URL.createObjectURL(new Blob([report], {type: 'text/markdown;charset=utf-8'}));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'instagram-usage-time-analysis.md';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
});

el('sample-btn').addEventListener('click', loadSampleData);
dropZone.addEventListener('click', e => {
    if (!isProcessingZip && !e.target.closest('#sample-btn, input')) fileInput.click();
});
fileInput.addEventListener('change', () => {
    if (fileInput.files[0]) handleZipFile(fileInput.files[0]);
    fileInput.value = '';
});
for (const type of ['dragover', 'dragleave', 'drop']) {
    dropZone.addEventListener(type, e => {
        e.preventDefault();
        dropZone.classList.toggle('drag', type === 'dragover');
        if (type === 'drop' && e.dataTransfer.files[0]) handleZipFile(e.dataTransfer.files[0]);
    });
}
el('open-guide-btn').onclick = () => el('guide-modal').showModal();
el('close-guide-btn').onclick = () => el('guide-modal').close();
el('terminal-close-btn').onclick = () => terminalModal.close();
terminalModal.addEventListener('close', () => { if (stats) resultsSection.scrollIntoView(); });
for (const modal of document.querySelectorAll('dialog')) {
    modal.addEventListener('click', e => {
        if (e.target !== modal) return;
        const rect = modal.getBoundingClientRect();
        if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) modal.close();
    });
}
