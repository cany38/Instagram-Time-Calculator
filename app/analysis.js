const DAY = 86400000;
const periods = ['7', '30', '90', '365', 'all'];
const pad = n => String(n).padStart(2, '0');
const dayNumber = d => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY;
const monthName = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
const hours = seconds => (seconds / 3600).toFixed(2);
const number = n => n.toLocaleString('en-US', { maximumFractionDigits: 2 });
const dateText = d => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

// All views, including the downloaded report, share the same local calendar.
function analyze(events, otherDates) {
    const years = {};
    const months = {};
    const hourly = Object.fromEntries(periods.map(p => [p, Array(24).fill(0)]));
    const lastTimed = events.at(-1).date.getTime();
    let first = events[0].date, last = events.at(-1).date;
    let seconds = 0, sessions = 0;
    function yearFor(d) {
        return years[d.getFullYear()] ??= { events: 0, sessions: 0, seconds: 0, days: new Set() };
    }
    for (const date of otherDates) {
        if (date < first) first = date;
        if (date > last) last = date;
        yearFor(date).days.add(dayNumber(date));
    }
    for (let d = new Date(first.getFullYear(), first.getMonth(), 1); d <= last; d.setMonth(d.getMonth() + 1)) {
        months[monthName(d)] = 0;
    }

    function addSession(start, end) {
        yearFor(new Date(start)).sessions++;
        sessions++;
        const length = Math.min(DAY, Math.max(60000, end - start));
        seconds += length / 1000;
        const limit = start + length;
        for (let t = start; t < limit;) {
            const d = new Date(t);
            const next = new Date(d);
            next.setHours(d.getHours() + 1, 0, 0, 0);
            const stop = Math.min(limit, next.getTime());
            const duration = (stop - t) / 1000;
            const key = monthName(d);
            months[key] = (months[key] || 0) + duration;
            yearFor(d).seconds += duration;
            for (const period of periods) {
                const from = period === 'all' ? t : Math.max(t, lastTimed - Number(period) * DAY);
                hourly[period][d.getHours()] += Math.max(0, stop - from) / 1000;
            }
            t = stop;
        }
    }

    let start = events[0].date.getTime(), previous = start;
    for (const { date } of events) {
        const year = yearFor(date);
        year.events++;
        year.days.add(dayNumber(date));
        const t = date.getTime();
        if (t - previous > 600000) {
            addSession(start, previous);
            start = t;
        }
        previous = t;
    }
    addSession(start, previous);
    const span = dayNumber(last) - dayNumber(first) + 1;
    const active = Object.values(years).reduce((n, y) => n + y.days.size, 0);
    return { years, months, hourly, first, last, span, seconds, sessions, entries: events.length,
        active: `${active} ${active === 1 ? 'day' : 'days'} (${(active * 100 / span).toFixed(1)}%)`,
        average: Math.round(seconds / 60 / span) };
}

function shares(counts, seconds) {
    const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
    return Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([name, count]) => {
        const ratio = count / total;
        return [name, number(count), `${(100 * ratio).toFixed(1)}%`, hours(seconds * ratio)];
    });
}

function yearRows(stats) {
    return Object.entries(stats.years).reverse().map(([key, year]) => [
        key, number(year.events), number(year.sessions), year.days.size, hours(year.seconds), (year.seconds / 86400).toFixed(2)
    ]);
}

function networkRows(seconds) {
    return shares(extraMetadata.ips, seconds).map(([ip, ...counts]) => {
        const names = extraMetadata.loginLocations.get(ip);
        return [ip, names ? [...names].join(' / ') : '', ...counts];
    });
}

function buildMarkdownReport(stats, includeIps) {
    const lines = ['# Instagram usage estimate', ''];
    function table(title, columns, rows) {
        if (!rows.length) return;
        lines.push(`## ${title}`, '', `| ${columns.join(' | ')} |`, `|${'---|'.repeat(columns.length)}`);
        for (const row of rows) lines.push(`| ${row.join(' | ')} |`);
        lines.push('');
    }
    const summary = [
        ['Estimated Total Usage', `${hours(stats.seconds)} hours`],
        ['Day equivalent', (stats.seconds / 86400).toFixed(2)],
        ['Sessions', number(stats.sessions)], ['Events', number(stats.entries)],
        ['Active days', stats.active], ['Daily average', `${stats.average} min`],
        ['Date range', `${dateText(stats.first)} to ${dateText(stats.last)}`], ['Calendar days', stats.span]
    ];
    if (extraMetadata.signupDate) {
        summary.push(['Joined', dateText(extraMetadata.signupDate)], ['Membership days', membershipDays()]);
    }
    table('Summary', ['Metric', 'Value'], summary);
    lines.push('Events up to 10 minutes apart form one session. Each session counts for at least one minute and at most 24 hours.',
        'A login alone does not measure screen time. Sessions count in the year they start. Hours follow the local clock.', '');
    table('Year by year', ['Year', 'Events', 'Sessions', 'Active days', 'Hours', 'Days'], yearRows(stats));
    const byMonth = Object.entries(stats.months).sort(([a], [b]) => a.localeCompare(b));
    table('Monthly usage', ['Month', 'Hours'], byMonth.map(([k, v]) => [k, hours(v)]));
    for (const [title, order] of [['Most active months', -1], ['Least active months', 1]]) {
        const ranked = [...byMonth].sort((a, b) => order * (a[1] - b[1])).slice(0, 5);
        table(title, ['Rank', 'Month', 'Hours'], ranked.map(([k, v], i) => [i + 1, k, hours(v)]));
    }
    table('Hourly usage', ['Local hour', 'Total hours'], stats.hourly.all.map((v, i) => [`${pad(i)}:00`, hours(v)]));
    table('Time sources', ['Source', 'Events', 'Share'], shares(rawTimestampSources, stats.seconds).map(r => r.slice(0, 3)));
    lines.push(`Other messages counted for active days only: ${receivedCount}.`,
        `Story views counted for active days only: ${activeDayTimestamps.length - receivedCount}.`, '');
    table('Devices', ['Device', 'Logins', 'Share', 'Estimated hours'], shares(extraMetadata.devices, stats.seconds));
    if (includeIps) {
        const networks = networkRows(stats.seconds).map(([ip, name, ...counts]) =>
            [ip, name.replace(/[\\|<>\[\]`*_]/g, '\\$&') || 'Unknown', ...counts]);
        table('Login networks', ['IP address', 'Location', 'Logins', 'Share', 'Estimated hours'], networks);
        if (networks.length && sampleMode) lines.push('These are example locations and IP addresses.', '');
    }
    lines.push('Device and network estimates use each group’s share of recorded logins.');
    return lines.join('\n');
}

function membershipDays() {
    return Math.max(0, dayNumber(new Date()) - dayNumber(extraMetadata.signupDate));
}
