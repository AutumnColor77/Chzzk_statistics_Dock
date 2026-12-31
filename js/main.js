import { state, globals, patchState, getPollingIntervalMs } from './state.js';
import { fetchLiveStatus, fetchUserChannel, getLiveStatusRetryDelayMs, resetLiveStatusClient } from './api.js';
import { login, logout, handleOAuthReturn } from './auth.js';
import { dom, updateUi, updateAuthUi, setupHideValuesFeature } from './ui.js';
import { setText } from './dom-safe.js';
import { emptyStats, observe, restoreStats, writeLocal } from './statistics.js';
import { setupDashboard, loadPreferences } from './dashboard.js';
import { setupEditor, changeChannel, syncSettings } from './settings.js';

const POLL_JITTER_RATIO = 0.08;
const SETTINGS_POLL_INTERVAL_MS = 45000;
const FETCH_TIMEOUT_MS = 12000;
const RECONNECT_BASE_MS = 1000;
const RECONNECT_MAX_MS = 30000;

let stats = emptyStats();
let generation = 0;
let reconnectAttempt = 0;
let pollingPaused = false;

function randomInt(maxExclusive) {
    if (maxExclusive <= 0) return 0;
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    return buf[0] % maxExclusive;
}

function currentVisibilityState() {
    return typeof document !== 'undefined' && document.visibilityState === 'hidden'
        ? 'hidden'
        : 'visible';
}

function getAdaptiveIntervalMs() {
    const base = getPollingIntervalMs(state.liveStatus, currentVisibilityState());
    const span = Math.max(250, Math.round(base * POLL_JITTER_RATIO));
    return base + randomInt(span * 2 + 1) - span;
}

function nextBackoffMs() {
    const exp = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * (2 ** reconnectAttempt));
    reconnectAttempt = Math.min(reconnectAttempt + 1, 8);
    return exp + randomInt(300);
}

function resetBackoff() {
    reconnectAttempt = 0;
}

function withTimeout(promise, ms) {
    let timer = 0;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('timeout')), ms);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function fetchChzzkData(force = false) {
    if (!state.channelId) {
        updateUi(state);
        return;
    }

    const epoch = generation;
    try {
        const result = await withTimeout(fetchLiveStatus(state.channelId, force), FETCH_TIMEOUT_MS);
        if (epoch !== generation) return;
        if (result.data.collectedAt < stats.collectedAt) {
            if (result.source === 'local-cache') patchState({ dataSource: result.source, cacheStatus: result.cacheStatus });
            return;
        }
        const next = observe(stats, result);
        if (next !== stats) {
            stats = next;
            writeLocal('dock:stats:' + state.channelId, stats);
        }
        const stale = ['STALE', 'STALE_429', 'ERROR'].includes(result.cacheStatus);
        patchState({ ...stats, dataSource: stale ? 'local-cache' : result.source,
            cacheStatus: result.cacheStatus, uiError: null });
    } catch {
        if (epoch === generation) patchState({ dataSource: 'error', cacheStatus: '' });
    }
}

function scheduleNextFetch(delayMs) {
    stopFetching();
    if (pollingPaused || !state.channelId) return;

    const interval = typeof delayMs === 'number' ? delayMs : getAdaptiveIntervalMs();
    globals.fetchTimeout = setTimeout(async () => {
        globals.fetchTimeout = null;
        if (pollingPaused || !state.channelId || navigator.onLine === false) return;
        await fetchChzzkData();
        if (pollingPaused || !state.channelId) return;
        if (state.dataSource === 'error') {
            const retryMs = Math.max(getLiveStatusRetryDelayMs(), nextBackoffMs());
            scheduleNextFetch(retryMs);
            return;
        }
        resetBackoff();
        scheduleNextFetch();
    }, interval);
}

function startFetching() {
    stopFetching();
    if (!state.channelId || pollingPaused) return;
    const epoch = generation;
    fetchChzzkData().then(() => {
        if (epoch !== generation || pollingPaused || globals.fetchTimeout) return;
        scheduleNextFetch(state.dataSource === 'error' ? nextBackoffMs() : undefined);
    });
}

function stopFetching() {
    if (globals.fetchTimeout) {
        clearTimeout(globals.fetchTimeout);
        globals.fetchTimeout = null;
    }
}

function pausePolling() {
    pollingPaused = true;
    stopFetching();
    stopSettingsPolling();
}

function resumePolling(immediate) {
    if (navigator.onLine === false) return;
    pollingPaused = false;
    if (!state.channelId) {
        handleLogin();
        return;
    }
    if (immediate) {
        resetBackoff();
        startFetching();
        startSettingsPolling();
        return;
    }
    scheduleNextFetch(nextBackoffMs());
}

function setupConnectionWatchers() {
    window.addEventListener('offline', () => {
        patchState({ online: false, dataSource: 'error' });
        pausePolling();
    });

    window.addEventListener('online', () => {
        patchState({ online: true });
        resumePolling(true);
    });

    document.addEventListener('visibilitychange', () => {
        if (navigator.onLine === false) return;
        pollingPaused = false;

        if (document.visibilityState === 'hidden') {
            stopSettingsPolling();
            if (state.channelId) scheduleNextFetch();
            return;
        }

        if (!state.channelId) {
            handleLogin();
            return;
        }

        resetBackoff();
        startFetching();
        startSettingsPolling();
    });

    window.addEventListener('pageshow', () => {
        if (navigator.onLine === false) return;
        pollingPaused = false;
        if (state.channelId && !globals.fetchTimeout) startFetching();
    });

    document.addEventListener('freeze', pausePolling);
    document.addEventListener('resume', () => resumePolling(true));
}

async function handleLogin() {
    if (dom.loginBtn.disabled) return;
    const epoch = ++generation;
    try {
        const response = await withTimeout(fetchUserChannel(), FETCH_TIMEOUT_MS);
        if (epoch !== generation) return;
        if (response.ok) {
            const data = await response.json();
            if (epoch !== generation) return;
            const verifiedChannelId = data?.content?.channelId;
            if (typeof verifiedChannelId === 'string' && /^[a-f0-9]{10,64}$/i.test(verifiedChannelId)) {
                pollingPaused = false;
                stats = restoreStats(verifiedChannelId);
                changeChannel(verifiedChannelId);
                loadPreferences(verifiedChannelId);
                patchState({
                    ...stats, dataSource: stats.collectedAt ? 'local-cache' : 'server',
                    authenticated: true,
                    channelId: verifiedChannelId,
                    uiError: null
                });
                updateAuthUi(true, state);
                try { localStorage.setItem('chzzkChannelId', verifiedChannelId); } catch (_e) {}
                resetBackoff();
                startFetching();
                startSettingsPolling();
            } else {
                setText(document.getElementById('auth-message'), '채널 정보를 찾을 수 없습니다.');
            }
        } else if (response.status === 401) {
            updateAuthUi(false, state);
        } else if (response.status === 403) {
            patchState({ uiError: '권한 부족 (유저정보)' });
            setText(document.getElementById('auth-message'), '앱 설정에서 유저 정보 조회 권한을 추가해주세요.');
            dom.statusMsg.className = 'error-msg';
        } else {
            setText(document.getElementById('auth-message'), response.status === 429 ? '요청이 많습니다. 잠시 후 새로고침해 주세요.' : '연동 확인 실패 · 잠시 후 새로고침해 주세요.');
        }
    } catch (_error) {
        setText(document.getElementById('auth-message'), '연결을 확인하고 새로고침해 주세요.');
        if (state.channelId) scheduleNextFetch(nextBackoffMs());
    }
}

function endSession(expired = true) {
    generation++;
    pausePolling();
    resetLiveStatusClient();
    resetBackoff();
    changeChannel(null);
    stats = emptyStats();
    patchState({ ...stats, dataSource: 'server', cacheStatus: '' });
    updateAuthUi(false, state);
    setText(document.getElementById('auth-message'), expired ? '세션이 만료되었습니다. 다시 연동해 주세요.' : '');
}

async function handleLogout() {
    endSession(false);
    dom.loginBtn.disabled = true;
    try {
        if (!await logout()) setText(document.getElementById('auth-message'), '연동 해제를 확인하지 못했습니다. 연결 상태를 확인한 후 새로고침해 주세요.');
    } finally {
        dom.loginBtn.disabled = false;
    }
}

function handleAuthSuccess() {
    handleLogin();
}

dom.loginBtn.addEventListener('click', login);
dom.logoutBtn.addEventListener('click', handleLogout);

dom.refreshStatsBtn.addEventListener('click', async () => {
    if (dom.refreshStatsBtn.disabled || !state.channelId) return;
    dom.refreshStatsBtn.disabled = true;
    dom.refreshStatsBtn.classList.add('refreshing');
    await fetchChzzkData(true);
    setTimeout(() => {
        dom.refreshStatsBtn.disabled = false;
        dom.refreshStatsBtn.classList.remove('refreshing');
    }, 5000);
});

const LEGACY_HOSTNAMES = ['chzzk-statistics-dock.pages.dev'];
const NEW_DOCK_URL = 'https://cheese-stick-dock.pages.dev';

function setupMigrationNotice() {
    if (!LEGACY_HOSTNAMES.includes(window.location.hostname)) return;

    const modal = document.getElementById('migration-modal');
    const oldHostEl = document.getElementById('migration-old-host');
    const copyBtn = document.getElementById('migration-copy-btn');
    const dismissBtn = document.getElementById('migration-dismiss-btn');
    if (!modal) return;

    setText(oldHostEl, window.location.hostname);
    modal.classList.remove('is-hidden');

    copyBtn?.addEventListener('click', async () => {
        try {
            await navigator.clipboard.writeText(NEW_DOCK_URL);
            setText(copyBtn, '복사됨!');
            setTimeout(() => { setText(copyBtn, '복사'); }, 2000);
        } catch (_e) {
            setText(copyBtn, '실패');
            setTimeout(() => { setText(copyBtn, '복사'); }, 2000);
        }
    });

    dismissBtn?.addEventListener('click', () => {
        modal.classList.add('is-hidden');
    });
}

function initialize() {
    setupMigrationNotice();
    setupHideValuesFeature(state);
    setupConnectionWatchers();
    setupDashboard();
    setupEditor(endSession);

    if (handleOAuthReturn(handleAuthSuccess)) return;

    updateAuthUi(false, state);
    handleLogin();
}

function startSettingsPolling() {
    stopSettingsPolling();
    if (pollingPaused || !state.channelId || currentVisibilityState() === 'hidden') return;
    syncSettings();
    globals.settingsPollingTimeout = setInterval(syncSettings, SETTINGS_POLL_INTERVAL_MS);
}

function stopSettingsPolling() {
    if (globals.settingsPollingTimeout) {
        clearInterval(globals.settingsPollingTimeout);
        globals.settingsPollingTimeout = null;
    }
}

initialize();
