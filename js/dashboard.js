import { enableReorder } from './reorder.js';
import { state, subscribe } from './state.js';
import { dom, updateUi } from './ui.js';
import { duration, readLocal, writeLocal, WINDOW_MS } from './statistics.js';

const el = id => document.getElementById(id);
const ids = Array.from(dom.statItems, item => item.id);
let prefs, key;
const signed = n => n == null ? '—' : n.toLocaleString('ko-KR', { signDisplay: 'exceptZero' });
const hidden = id => el(id).hidden || el(id).classList.contains('value-hidden');

function tick() {
    if (!state.channelId || document.hidden) return;
    const { broadcast, dataSource, cacheStatus } = state;
    const now = Date.now();
    const warning = { STALE: '캐시 갱신 중', STALE_429: '요청 제한 · 캐시', ERROR: '조회 실패 · 캐시' };
    const status = !state.online ? '연결 끊김' : dataSource === 'error' ? '재연결 중' :
        warning[cacheStatus] || (dataSource === 'local-cache' ? '기기 캐시' : '');
    el('freshness').textContent = status;
    el('freshness').parentElement.hidden = !status;
    el('clock').textContent = broadcast ? ((broadcast.observed ? '관측 ' : 'LIVE ') + duration(now - broadcast.start)) :
        state.liveStatus === 'CLOSE' ? '오프라인' : '확인 중';
}

function render() {
    if (!prefs || !state.channelId) return;
    tick();
    const { broadcast: b, report: r } = state;
    const hideFollowers = hidden('followers-item');
    const hideViewers = ids.slice(0, 3).some(hidden);
    el('followers-item').querySelector('.label').textContent = b && !hideFollowers ?
        '팔로워  ' + signed(b.delta) : '팔로워';
    const points = b?.points.filter(([at]) => at >= Date.now() - WINDOW_MS) || [];
    el('trend').hidden = hideViewers || !points.length;
    if (!el('trend').hidden) {
        const values = points.map(p => p[1]);
        const max = Math.max(1, ...values);
        const mean = Math.round(values.reduce((a, n) => a + n, 0) / values.length);
        el('trend-summary').textContent = '최근 값 ' + values.at(-1).toLocaleString() +
            '명 · 평균 ' + mean.toLocaleString() + '명';
        el('scale-max').textContent = max.toLocaleString() + '명';
        const now = Date.now();
        const coords = points.map(([at, v]) => [297 - Math.max(0, now - at) / WINDOW_MS * 294, 57 - 54 * v / max].join(','));
        const [x, y] = coords.at(-1).split(',');
        el('latest').setAttribute('cx', x);
        el('latest').setAttribute('cy', y);
        el('plot').setAttribute('points', coords.join(' '));
    }
    el('report').hidden = !r || hideViewers || hideFollowers;
    if (el('report').hidden) {
        el('report').querySelectorAll('dd').forEach(field => { field.textContent = ''; });
        return;
    }
    const basis = r.observed ? '관측' : '방송';
    el('report-start-label').textContent = basis + ' 시작';
    el('report-time-label').textContent = basis + ' 시간';
    el('report-start').textContent = new Date(r.start).toLocaleString('ko-KR', {
        dateStyle: 'medium', timeStyle: 'short', hour12: false
    });
    el('report-time').textContent = duration(r.end - r.start);
    el('report-delta').textContent = r.delta == null ? '—' : signed(r.delta) + '명';
    el('report-peak').textContent = r.peak.toLocaleString('ko-KR') + '명';
    el('report-average').textContent = r.average.toLocaleString('ko-KR') + '명';
}

function download() {
    const r = state.report;
    if (!r || el('report').hidden) return;
    const row = [new Date(r.start).toISOString(), new Date(r.end).toISOString(),
        r.observed ? '관측' : '방송', duration(r.end - r.start), r.peak, r.average, r.delta];
    const csv = '\uFEFF시작(UTC),종료 관측(UTC),기준,경과,최고,평균,팔로워 증감\r\n' + row.join(',');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'cheese-stick-' + r.end + '.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function apply() {
    dom.dashboardSection.dataset.size = prefs.size;
    for (const item of dom.statItems) {
        const masked = prefs.masked.includes(item.id);
        item.classList.toggle('value-hidden', masked);
        item.setAttribute('aria-pressed', String(masked));
    }
    el('privacy').textContent = prefs.masked.length === ids.length ? '전체 가리기 해제' : '전체 가리기';
    prefs.order.forEach((id, index) => {
        if (dom.statsContainer.children[index].id !== id) {
            dom.statsContainer.insertBefore(el(id), dom.statsContainer.children[index]);
        }
    });
    updateUi();
    render();
}

function save() {
    writeLocal(key, prefs);
    apply();
}

export function loadPreferences(channel) {
    key = 'dock:display:' + channel;
    const saved = readLocal(key, {});
    const order = Array.isArray(saved.order) ? saved.order : [];
    prefs = {
        size: saved.size || 'normal',
        masked: ids.filter(id => saved.private || (Array.isArray(saved.masked)
            ? saved.masked.includes(id) : readLocal('value-hidden-' + id, false))),
        order: [...new Set([...order.filter(id => ids.includes(id)), ...ids])]
    };
    el('size').value = prefs.size;
    apply();
}

export function setupDashboard() {
    el('privacy').onclick = () => {
        prefs.masked = prefs.masked.length === ids.length ? [] : [...ids];
        save();
    };
    el('size').onchange = e => { prefs.size = e.target.value; save(); };
    dom.statItems.forEach(item => {
        item.draggable = true;
        item.tabIndex = 0;
        item.setAttribute('role', 'button');
        item.onkeydown = e => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); item.click(); }
        };
        item.onclick = () => {
            prefs.masked = prefs.masked.includes(item.id)
                ? prefs.masked.filter(id => id !== item.id) : [...prefs.masked, item.id];
            save();
        };
        item.title = '클릭하여 수치 가리기 · 드래그하여 순서 변경';
    });
    enableReorder(dom.statsContainer, (from, to) => {
        prefs.order.splice(to, 0, ...prefs.order.splice(from, 1));
        save();
    });
    el('export').onclick = download;
    document.addEventListener('visibilitychange', render);
    subscribe(render);
    setInterval(tick, 1000);
    setInterval(render, 30000);
}
