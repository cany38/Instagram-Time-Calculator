let monthWidth = 32;
let selectedPeriod = 'all';

function svgNode(parent, name, attrs, text) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', name);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    if (text !== undefined) node.textContent = text;
    parent.appendChild(node);
    return node;
}

function plot(container, width, series, description) {
    container.replaceChildren();
    const svg = svgNode(container, 'svg', { width, height: 280, 'aria-label': description, role: 'group' });
    const max = Math.max(1, ...series);
    const scale = max >= 3600 ? 3600 : 60;
    const step = Math.max(1, Math.ceil(max / scale / 4)) * scale;
    const y = v => 238 - v * 52 / step;
    for (let i = 0; i <= 4; i++) {
        const top = y(i * step);
        svgNode(svg, 'line', { x1: 54, x2: width - 10, y1: top, y2: top, stroke: '#303844' });
        svgNode(svg, 'text', { x: 47, y: top + 4, fill: '#acb6c5', 'text-anchor': 'end' },
            `${i * step / scale}${scale === 60 ? 'm' : 'h'}`);
    }
    return { svg, y };
}

function inspectPoint(node, text) {
    node.setAttribute('tabindex', '0');
    node.setAttribute('class', 'datum');
    node.setAttribute('role', 'img');
    node.setAttribute('aria-label', text);
    const tip = el('chart-tip');
    function show() {
        const r = node.getBoundingClientRect();
        tip.textContent = text;
        tip.hidden = false;
        tip.style.left = `${Math.max(4, Math.min(r.left + r.width / 2 - tip.offsetWidth / 2, innerWidth - tip.offsetWidth - 4))}px`;
        tip.style.top = `${Math.max(4, r.top - 38)}px`;
    }
    node.onpointerenter = node.onfocus = show;
    node.onpointerleave = node.onblur = () => { tip.hidden = true; };
}

function durationText(seconds) {
    return seconds >= 3600 ? `${number(seconds / 3600)} h` : `${number(seconds / 60)} min`;
}

function drawMonths() {
    const scroll = el('monthly-chart-scroll');
    const data = Object.entries(stats.months);
    const width = Math.max(scroll.clientWidth, data.length * monthWidth + 64);
    const slot = (width - 64) / data.length;
    const bar = Math.min(90, slot * .74);
    const {svg, y} = plot(el('monthlyChart'), width, data.map(d => d[1]), 'Estimated time by month');
    const avg = stats.seconds / data.length;
    el('monthly-chart-subtitle').textContent = `${data.length} ${data.length === 1 ? 'month' : 'months'} · Average ${durationText(avg)}`;
    const labelStep = Math.ceil(67 / slot);
    data.forEach(([label, seconds], i) => {
        const x = 54 + slot * (i + .5);
        const h = seconds / 3600;
        const fill = h >= 100 ? '#fb696d' : h >= 80 ? '#fa983f' : h >= 60 ? '#f5d05b' : '#879bb6';
        const top = Math.min(236, y(seconds));
        const rect = svgNode(svg, 'rect', { x: x-bar/2, y: top, width: bar, height: 238-top, rx: 2, fill });
        const [year, month] = label.split('-');
        const name = new Date(+year, +month-1, 1).toLocaleDateString('en-US', {month:'short', year:'2-digit'});
        inspectPoint(rect, `${label} · ${durationText(seconds)}`);
        if (i % labelStep === 0 && x < width - 18) {
            svgNode(svg, 'text', {x, y: 261, fill: '#acb6c5', 'text-anchor': 'middle'}, name);
        }
    });
    svgNode(svg, 'line', { x1: 54, x2: width-10, y1: y(avg), y2: y(avg), stroke: '#54dfb1',
        'stroke-dasharray': '5 4', 'pointer-events': 'none' });
    el('zoom-in').disabled = monthWidth >= 140 || data.length < 2;
    el('zoom-out').disabled = width <= scroll.clientWidth || monthWidth <= 8;
}

function drawHours() {
    const data = stats.hourly[selectedPeriod];
    const container = el('hourlyChart');
    const width = container.clientWidth;
    const {svg, y} = plot(container, width, data, 'Estimated time by local hour');
    const total = data.reduce((sum, v) => sum + v, 0);
    const range = selectedPeriod === 'all' ? 'All time' : `Last ${selectedPeriod} days in export`;
    el('hourly-chart-subtitle').textContent = `${range} · ${durationText(total)}`;
    for (const button of document.querySelectorAll('[data-range]')) {
        button.setAttribute('aria-pressed', String(button.dataset.range === selectedPeriod));
    }
    const x = i => 56 + i * (width - 72) / 23;
    const points = data.map((v,i) => `${x(i)},${y(v)}`).join(' ');
    svgNode(svg, 'polygon', {points: `${x(0)},238 ${points} ${x(23)},238`, fill: '#54dfb114'});
    svgNode(svg, 'polyline', {points, fill: 'none', stroke: '#54dfb1', 'stroke-width': 2, 'stroke-linejoin':'round'});
    const step = width < 450 ? 4 : width < 850 ? 2 : 1;
    data.forEach((seconds, i) => {
        const dot = svgNode(svg, 'circle', {cx: x(i), cy: y(seconds), r: width < 450 ? 3 : 5, fill: '#54dfb1'});
        inspectPoint(dot, `${pad(i)}:00 · ${durationText(seconds)}`);
        if (i % step === 0) svgNode(svg, 'text', {x: x(i), y: 261, fill: '#acb6c5', 'text-anchor': 'middle'}, `${pad(i)}h`);
    });
}

function renderDevices(rows, counts) {
    const palette = ['#54dfb1', '#829efa', '#f5be61', '#bf9ef0', '#ff818e'];
    const ring = document.createElement('div');
    const legend = document.createElement('div');
    ring.className = 'ring';
    legend.className = 'legend';
    const total = Object.values(counts).reduce((a,b) => a+b, 0);
    let pos = 0;
    const stops = rows.map(([name, count, percent, h], i) => {
        const line = document.createElement('div');
        const mark = document.createElement('i');
        const color = palette[i % palette.length];
        mark.style.background = color;
        line.append(mark, `${name} · ${percent} · ${h} h`);
        line.title = `${count} logins`;
        legend.append(line);
        const from = pos;
        pos += counts[name] / total * 100;
        return `${color} ${from}% ${pos}%`;
    });
    ring.style.background = `conic-gradient(${stops.join(',')})`;
    el('deviceChart').replaceChildren(ring, legend);
}

function resetCharts() {
    selectedPeriod = 'all';
    monthWidth = 32;
    el('monthly-chart-scroll').scrollLeft = 0;
    drawMonths();
    drawHours();
}

function enableCharts() {
    const scroll = el('monthly-chart-scroll');
    function zoom(factor, center = scroll.clientWidth / 2) {
        const anchor = (scroll.scrollLeft + center) / scroll.scrollWidth;
        const fit = (scroll.clientWidth - 64) / Object.keys(stats.months).length;
        monthWidth = Math.min(140, Math.max(8, Math.max(monthWidth, fit) * factor));
        drawMonths();
        scroll.scrollLeft = scroll.scrollWidth * anchor - center;
    }
    el('zoom-in').onclick = () => zoom(1.25);
    el('zoom-out').onclick = () => zoom(.8);
    scroll.addEventListener('wheel', e => {
        if (!e.altKey || !stats) return;
        e.preventDefault();
        zoom(e.deltaY < 0 ? 1.25 : .8, e.clientX - scroll.getBoundingClientRect().left);
    }, { passive: false });
    for (const button of document.querySelectorAll('[data-range]')) {
        button.onclick = () => { selectedPeriod = button.dataset.range; drawHours(); };
    }
    window.addEventListener('scroll', () => { el('chart-tip').hidden = true; }, true);
    window.addEventListener('resize', () => {
        el('chart-tip').hidden = true;
        if (stats) { drawMonths(); drawHours(); }
    });
}
