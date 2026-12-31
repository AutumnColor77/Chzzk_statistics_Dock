import { expect, it } from 'vitest';
import { observe, emptyStats, duration, WINDOW_MS } from '../js/statistics.js';

function sample(collectedAt, viewers, extra = {}) {
    return { data: { code: 200, collectedAt, content: {
        status: viewers === null ? 'CLOSE' : 'OPEN',
        concurrentUserCount: viewers, liveId: 7, followerCount: 100, ...extra
    } } };
}

it('keeps cumulative totals while pruning the graph by elapsed time', () => {
    let stats = emptyStats();
    for (let i = 1; i <= 121; i++) stats = observe(stats, sample(i * 15000, i));
    expect(stats.averageViewers).toBe(61);
    stats = observe(stats, sample(121 * 15000 + WINDOW_MS + 1, 0, { followerCount: 98 }));
    expect(stats.broadcast.points).toHaveLength(1);
    expect(stats.broadcast.samples).toBe(122);
    expect(stats.peakViewers).toBe(121);
    expect(stats.broadcast.delta).toBe(-2);
});

it('ignores duplicate or older snapshots, cache fallback and invalid responses', () => {
    const stats = observe(emptyStats(), sample(10, 20));
    expect(observe(stats, sample(10, 30))).toBe(stats);
    expect(observe(stats, sample(9, null))).toBe(stats);
    for (const cacheStatus of ['ERROR', 'STALE', 'STALE_429']) {
        expect(observe(stats, { ...sample(20, null), cacheStatus })).toBe(stats);
    }
    expect(observe(stats, { ...sample(21, 500), source: 'local-cache' })).toBe(stats);
    expect(() => observe(stats, sample(30, undefined))).toThrow();
    expect(observe(stats, sample(40, 10)).averageViewers).toBe(15);
});

it('counts a newer background sample once and waits for confirmed close', () => {
    const first = observe(emptyStats(), sample(10, 20));
    const next = { ...sample(20, 30), cacheStatus: 'STALE' };
    const stats = observe(first, next);
    expect(stats.averageViewers).toBe(25);
    expect(observe(stats, sample(20, 30))).toBe(stats);
    expect(observe(stats, { ...sample(30, null), cacheStatus: 'STALE' })).toBe(stats);
});

it('separates broadcasts with and without an observed close', () => {
    const first = observe(emptyStats(), sample(10, 200));
    const second = observe(first, sample(20, 5, { liveId: 8 }));
    expect(second.report.peak).toBe(200);
    expect(second.peakViewers).toBe(5);
    const ended = observe(second, sample(30, null));
    expect(ended.report.average).toBe(5);
    expect(ended.broadcast).toBeNull();
    expect(observe(ended, sample(40, 1)).peakViewers).toBe(1);
});

it('uses KST dates when present and labels observation-only clocks', () => {
    const now = Date.parse('2026-12-31T05:00:00Z');
    const stats = observe(emptyStats(), sample(now, 0, { openDate: '2026-12-30 13:00:00' }));
    expect(duration(now - stats.broadcast.start)).toBe('25:00:00');
    expect(stats.broadcast.observed).toBe(false);
    expect(observe(emptyStats(), sample(now, 0)).broadcast.observed).toBe(true);
});
