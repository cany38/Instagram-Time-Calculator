// Generate the demo on demand. No exported account history is distributed.
window.SAMPLE_DATA = (() => {
    let seed = 20150101;
    function random() {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 4294967296;
    }
    const actions = ['likes', 'story', 'comments', 'messages', 'messages', 'saved', 'searches'];
    const events = [];
    const day = new Date(2015, 0, 1, 12);
    const last = new Date(2026, 6, 31, 12);
    const windows = [7, 10, 13, 16, 19, 22];
    let remaining = 323780;
    while (day <= last) {
        const daysLeft = Math.round((last - day) / 86400000) + 1;
        const season = 1 + .35 * Math.sin(day.getMonth() + day.getFullYear() * 1.7);
        const count = daysLeft === 1 ? remaining : random() < .12 ? 0 :
            Math.min(remaining, Math.round(remaining / daysLeft * season * (.65 + random())));
        for (let i = 0; i < count; i++) {
            const hour = windows[i % windows.length];
            const stamp = new Date(day);
            stamp.setHours(hour, Math.floor(i / windows.length) * 2, Math.floor(random() * 55), 0);
            events.push({t: stamp.getTime(), s: actions[Math.floor(random() * actions.length)]});
        }
        remaining -= count;
        day.setDate(day.getDate() + 1);
    }
    return events;
})();
