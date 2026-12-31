import { enableReorder } from './reorder.js';
import { dom, renderCategoryResults } from './ui.js';
import { fetchLiveSettings, searchCategories, updateLiveSettings } from './api.js';
import { readLocal, writeLocal } from './statistics.js';

const byId = id => document.getElementById(id);
let channel, baseline, pending, presets, recent, expire;
let generation = 0, searchId = 0, timer, saving = false, syncing = false;

let messageTimer;
function message(text, kind = 'info-msg') {
    clearTimeout(messageTimer);
    dom.statusMsg.textContent = text;
    dom.statusMsg.className = text ? kind : '';
    if (text) messageTimer = setTimeout(() => message(''), 5000);
}

function failure(status) {
    return ({
        400: '입력한 제목, 카테고리 및 태그를 확인해 주세요.',
        401: '세션이 만료되었습니다. 다시 연동해 주세요.',
        403: '방송 설정 권한을 확인하고 다시 연동해 주세요.',
        429: '요청이 많습니다. 잠시 후 다시 시도해 주세요.'
    })[status] || '연결 실패 · 잠시 후 다시 시도해 주세요.';
}

function snapshot() {
    return {
        defaultLiveTitle: dom.liveTitleInput.value,
        category: {
            categoryType: dom.categoryTypeSelect.value,
            categoryId: dom.liveCategoryIdInput.value,
            categoryValue: dom.categorySearchInput.value
        },
        tags: dom.liveTagsInput.value.split(',').map(t => t.trim()).filter(Boolean)
    };
}

function cancelSearch() {
    searchId++;
    clearTimeout(timer);
    dom.categorySearchResults.classList.add('is-hidden');
}

function select(category = {}) {
    cancelSearch();
    dom.categoryTypeSelect.value = category.categoryType || 'GAME';
    dom.liveCategoryIdInput.value = category.categoryId || '';
    dom.categorySearchInput.value = category.categoryValue || '';
    dom.selectedCategoryName.textContent = category.categoryValue || '';
    dom.selectedCategoryDisplay.classList.toggle('is-hidden', !category.categoryId);
}

function fill(settings) {
    dom.liveTitleInput.value = settings.defaultLiveTitle || '';
    dom.liveTagsInput.value = (settings.tags || []).join(', ');
    select(settings.category ?? { categoryType: settings.categoryType });
}

function accept(settings) {
    fill(settings);
    baseline = JSON.stringify(snapshot());
    pending = null;
    byId('conflict').hidden = true;
    message('');
}

export function changeChannel(id) {
    generation++;
    channel = id;
    saving = syncing = false;
    dom.saveSettingsBtn.disabled = false;
    accept({});
    byId('preset-name').value = '';
    presets = readLocal('dock:presets:' + id, []);
    recent = readLocal('dock:recent:' + id, []);
    if (!Array.isArray(presets)) presets = [];
    if (!Array.isArray(recent)) recent = [];
    renderLists();
}

export async function syncSettings() {
    if (syncing || saving || !channel || document.hidden) return;
    const epoch = generation;
    syncing = true;
    try {
        const res = await fetchLiveSettings();
        if (epoch !== generation || document.hidden) return;
        if (res.status === 401) return expire();
        if (!res.ok) return message(failure(res.status), 'error-msg');
        const { content } = await res.json();
        if (epoch !== generation || !content || document.hidden) return;
        const remote = JSON.stringify({
            defaultLiveTitle: content.defaultLiveTitle || '',
            category: {
                categoryType: content.category?.categoryType || content.categoryType || 'GAME',
                categoryId: content.category?.categoryId || '',
                categoryValue: content.category?.categoryValue || ''
            },
            tags: content.tags || []
        });
        const draft = JSON.stringify(snapshot());
        if (remote === baseline) {
            pending = null;
            byId('conflict').hidden = true;
        } else if (draft === baseline || draft === remote) {
            accept(content);
        } else {
            pending = content;
            byId('conflict').hidden = false;
        }
    } catch {
        if (epoch === generation) message(failure(), 'error-msg');
    } finally {
        if (epoch === generation) syncing = false;
    }
}

function valid(form) {
    if (form.category.categoryValue.trim() && !form.category.categoryId) {
        message('검색 결과에서 카테고리를 선택해 주세요.', 'error-msg');
        return false;
    }
    if (form.tags.length > 10 || form.tags.some(t => t.length > 30)) {
        message('태그는 최대 10개, 각 30자까지 가능합니다.', 'error-msg');
        return false;
    }
    return true;
}

async function save() {
    const form = snapshot();
    if (!channel || saving || !valid(form)) return;
    if (pending && !confirm('외부 변경 내용을 현재 초안으로 덮어쓸까요?')) return;
    const epoch = ++generation;
    syncing = false;
    saving = dom.saveSettingsBtn.disabled = true;
    message('업데이트 중…');
    const { categoryId, categoryType } = form.category;
    const body = { defaultLiveTitle: form.defaultLiveTitle.trim(), tags: form.tags };
    if (categoryId) Object.assign(body, { categoryId, categoryType });
    try {
        const res = await updateLiveSettings(body);
        if (epoch !== generation) return;
        if (res.status === 401) return expire();
        if (!res.ok) return message(failure(res.status), 'error-msg');
        baseline = JSON.stringify(form);
        pending = null;
        byId('conflict').hidden = true;
        message(JSON.stringify(snapshot()) === baseline ? '방송 설정을 저장했습니다.' : '저장 후 변경한 내용이 있습니다.', 'success-msg');
    } catch {
        if (epoch === generation) message(failure(), 'error-msg');
    } finally {
        if (epoch === generation) saving = dom.saveSettingsBtn.disabled = false;
    }
}

function button(label, action, title = label) {
    const el = document.createElement('button');
    el.textContent = label;
    el.title = title;
    el.setAttribute('aria-label', title);
    el.addEventListener('click', action);
    return el;
}

function persist(next) {
    if (!writeLocal('dock:presets:' + channel, next)) return message('기기 저장 공간을 확인해 주세요.', 'error-msg');
    presets = next;
    renderLists();
    message('프리셋 목록을 저장했습니다.');
}

function renderLists() {
    const list = byId('presets');
    list.replaceChildren();
    presets.forEach(({ name, form }, i) => {
        const row = document.createElement('div');
        row.className = 'dock-row preset-chip';
        row.draggable = true;
        row.append(button(name, () => {
            fill(form);
            byId('preset-name').value = name;
            message('초안을 불러왔습니다. 설정 업데이트를 눌러 적용하세요.');
        }));
        row.append(button('×', () => {
            if (confirm(name + ' 프리셋을 삭제할까요?')) persist(presets.filter((_, j) => j !== i));
        }, name + ' 삭제'));
        list.append(row);
    });
    byId('recent').replaceChildren(...recent.map(item => button(item.categoryValue, () => select(item))));
}

export function setupEditor(onExpired) {
    expire = onExpired;
    enableReorder(byId('presets'), (from, to) => {
        const next = presets.slice();
        next.splice(to, 0, ...next.splice(from, 1));
        persist(next);
    });
    byId('use-remote').onclick = () => { if (pending) accept(pending); };
    dom.saveSettingsBtn.onclick = save;
    byId('add-preset').onclick = () => {
        const name = byId('preset-name').value.trim();
        if (!name) return message('프리셋 이름을 입력해 주세요.', 'error-msg');
        const form = snapshot();
        if (!valid(form)) return;
        const index = presets.findIndex(p => p.name === name);
        if (index >= 0 && !confirm(name + ' 프리셋을 수정할까요?')) return;
        const next = presets.slice();
        next[index < 0 ? next.length : index] = { name, form };
        persist(next);
    };
    dom.categorySearchInput.oninput = () => {
        cancelSearch();
        dom.liveCategoryIdInput.value = '';
        dom.selectedCategoryDisplay.classList.add('is-hidden');
        const query = dom.categorySearchInput.value.trim();
        if (!query) return;
        const seq = searchId;
        timer = setTimeout(async () => {
            try {
                const data = await searchCategories(query);
                if (seq !== searchId) return;
                const items = data?.content?.data || data?.data || [];
                if (!items.length) message('검색 결과가 없습니다.');
                renderCategoryResults(items, () => {
                    cancelSearch();
                    const item = snapshot().category;
                    if (!item.categoryId) return;
                    recent = [item, ...recent.filter(c => c.categoryId !== item.categoryId)].slice(0, 4);
                    writeLocal('dock:recent:' + channel, recent);
                    renderLists();
                    message('');
                });
            } catch (err) {
                if (seq === searchId) message(failure(err.status), 'error-msg');
            }
        }, 300);
    };
    document.addEventListener('click', e => {
        if (e.target !== dom.categorySearchInput && !dom.categorySearchResults.contains(e.target)) cancelSearch();
    });
}
