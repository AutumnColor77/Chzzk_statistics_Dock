import { isBroadcastLive } from './state.js';

export const WINDOW_MS = 30 * 60 * 1000;
const count = n => Number.isSafeInteger(n) && n >= 0;

export function emptyStats() {
    return {
        broadcast: null, report: null, collectedAt: 0, liveStatus: 'UNKNOWN',
        concurrentViewers: 0, averageViewers: 0, peakViewers: 0, followers: null
    };
}

function startTime(raw) {
    if (typeof raw !== 'string') return null;
    const date = raw.replace(' ', 'T');
    const ms = Date.parse(/(Z|[+-]\d\d:?\d\d)$/.test(date) ? date : date + '+09:00');
    return Number.isFinite(ms) ? ms : null;
}

export function finish(b, end) {
    return {
        start: b.start, end, observed: b.observed, peak: b.peak,
        average: Math.round(b.sum / b.samples), delta: b.delta
    };
}

// A cached response can restore the display, but cannot close a broadcast.
export function observe(prev, result) {
    const { data, source, cacheStatus } = result;
    const content = data.content;
    const live = isBroadcastLive(content?.status);
    if (data.code !== 200 || (!live && content?.status !== 'CLOSE') ||
        (live && !count(content.concurrentUserCount))) throw new Error('Invalid live status');

    const stale = source === 'local-cache' || ['ERROR', 'STALE_429'].includes(cacheStatus);
    // A background refresh can carry a newer sample, but cannot confirm the end of a live.
    if (cacheStatus === 'STALE' && !live && prev.broadcast) return prev;
    const at = data.collectedAt;
    if (!Number.isFinite(at) || at <= prev.collectedAt || (stale && (prev.collectedAt || !live))) return prev;
    const followers = count(content.followerCount) ? content.followerCount : null;
    let b = prev.broadcast;
    let report = prev.report;
    const started = startTime(content.openDate || content.liveOpenDate);
    const id = content.liveId ? String(content.liveId) : null;
    const changed = b && ((id && b.id && id !== b.id) ||
        (started && !b.observed && started !== b.start) || (started && started > prev.collectedAt));
    if (b && (!live || changed)) {
        report = finish(b, live ? prev.collectedAt : at);
        b = null;
    }
    if (!live) return { ...emptyStats(), liveStatus: 'CLOSE', followers, report, collectedAt: at };

    const viewers = content.concurrentUserCount;
    const start = started && started <= at ? started : null;
    b ??= { sum: 0, samples: 0, peak: 0, points: [], start: at, observed: true };
    const base = b.base ?? followers;
    const points = b.points.filter(([time]) => time >= at - WINDOW_MS);
    points.push([at, viewers]);
    const broadcast = {
        id: id ?? b.id, start: start ?? b.start, observed: !start && b.observed,
        sum: b.sum + viewers, samples: b.samples + 1, peak: Math.max(b.peak, viewers),
        base, delta: followers === null ? b.delta ?? null : followers - base, points
    };
    return {
        broadcast, report, collectedAt: at, liveStatus: 'OPEN',
        concurrentViewers: viewers, followers: followers ?? prev.followers,
        averageViewers: Math.round(broadcast.sum / broadcast.samples), peakViewers: broadcast.peak
    };
}

export function duration(ms) {
    const n = Math.max(0, Math.floor(ms / 1000));
    return [Math.floor(n / 3600), Math.floor(n / 60) % 60, n % 60]
        .map(v => String(v).padStart(2, '0')).join(':');
}

export function readLocal(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}

export function writeLocal(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}

export function restoreStats(channel) {
    const saved = readLocal('dock:stats:' + channel, null);
    if (!saved || !Number.isFinite(saved.collectedAt)) return emptyStats();
    const b = saved.broadcast;
    if (b && (!Array.isArray(b.points) || (!b.id && b.observed))) {
        return { ...emptyStats(), report: saved.report };
    }
    return saved;
}
