import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
    const page = await browser.newPage({ viewport: { width: 320, height: 800 } });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', err => { errors.push(err.message); console.error(err); });
    const origin = 'https://dock.test';
    let settings = { defaultLiveTitle: 'original', tags: ['game'] };
    let channelId = '0123456789abcdef';
    let saves = 0, closed = false, time = Date.now() - 10000;
    await page.context().addCookies([{ name: 'chzzk_csrf', value: 'test', url: origin }]);
    await page.route('**/*', async route => {
        const req = route.request();
        const url = new URL(req.url());
        if (url.origin !== origin) return route.abort();
        const path = url.pathname;
        const json = content => route.fulfill({ json: { code: 200, content } });
        if (path === '/api/users/me') return json({ channelId });
        if (path === '/api/live-status') return route.fulfill({ headers: { 'X-Cache': closed ? 'MISS' : 'STALE' }, json: {
            code: 200, collectedAt: ++time, content: { status: closed ? 'CLOSE' : 'OPEN',
                liveId: 45, concurrentUserCount: 123, followerCount: 480 }
        } });
        if (path === '/api/lives/setting') {
            if (req.method() === 'PATCH') { saves++; settings = req.postDataJSON(); }
            return json(settings);
        }
        if (path === '/api/categories/search') {
            const name = url.searchParams.get('query');
            if (name === 'slow') await new Promise(resolve => setTimeout(resolve, 800));
            return json({ data: [{ categoryValue: name, categoryType: 'GAME', categoryId: name }] });
        }
        const file = path === '/' ? 'index.html' : path.slice(1);
        const type = { html: 'text/html', js: 'text/javascript', css: 'text/css', png: 'image/png' }[file.split('.').pop()];
        if (!type) return route.abort();
        return route.fulfill({ body: await readFile(file), contentType: type });
    });
    await page.goto(origin);
    await page.waitForFunction(() => document.querySelector('#live-title-input').value === 'original');
    assert.equal(await page.textContent('#average-viewers'), '123');
    assert.equal(await page.isVisible('.freshness'), false);
    assert.equal(await page.getAttribute('.header-logo', 'src'), 'assets/icons/icon_green.png');
    await page.click('#privacy');
    assert.equal(await page.textContent('#average-viewers'), '가려짐');
    assert.equal(await page.isVisible('#trend'), false);
    await page.click('#privacy');
    assert.equal(await page.locator('.stat-item.value-hidden').count(), 0);
    await page.click('#peak-viewers-item');
    await page.click('#privacy');
    assert.equal(await page.locator('.stat-item.value-hidden').count(), 4);
    assert.match(await page.textContent('#clock'), /\d+:\d\d:\d\d/);
    await page.reload();
    await page.waitForSelector('#dashboard-section');
    assert.equal(await page.locator('.stat-item.value-hidden').count(), 4);
    await page.click('#peak-viewers-item');
    assert.equal(await page.textContent('#peak-viewers'), '123');
    assert.equal(await page.locator('.stat-item.value-hidden').count(), 3);
    await page.click('#peak-viewers-item');
    await page.click('#privacy');
    assert.equal(await page.locator('.stat-item.value-hidden').count(), 0);
    await page.click('.presets summary');
    await page.fill('#preset-name', 'test');
    await page.click('#add-preset');
    await page.fill('#preset-name', 'two');
    await page.click('#add-preset');
    const chips = page.locator('.preset-chip');
    assert.equal((await chips.first().boundingBox()).y, (await chips.last().boundingBox()).y);
    await chips.first().locator('button').first().dragTo(chips.last());
    assert.equal(await page.textContent('#presets button:first-child'), 'two');
    await page.dragAndDrop('#concurrent-viewers-item', '#peak-viewers-item');
    assert.equal(await page.getAttribute('#stats-container > :first-child', 'id'), 'peak-viewers-item');
    assert.match(await page.textContent('#trend-label'), /동시 시청자/);
    assert.match(await page.textContent('#trend-summary'), /123명/);
    await page.fill('#live-title-input', 'draft');
    settings.defaultLiveTitle = 'external';
    await page.evaluate(async () => (await import('/js/settings.js')).syncSettings());
    assert.equal(await page.inputValue('#live-title-input'), 'draft');
    await page.click('#use-remote');
    assert.equal(await page.inputValue('#live-title-input'), 'external');
    await page.click('#presets button:first-child');
    assert.equal(await page.inputValue('#live-title-input'), 'original');
    assert.equal(saves, 0);

    const slow = page.waitForResponse(r => r.url().includes('query=slow'));
    const request = page.waitForRequest(r => r.url().includes('query=slow'));
    await page.fill('#category-search-input', 'slow');
    await request;
    await page.fill('#category-search-input', 'fast');
    await page.waitForSelector('#category-search-results li');
    await slow;
    assert.equal(await page.textContent('#category-search-results'), 'fast');
    await page.click('#category-search-results li');
    await page.fill('#category-search-input', 'other');
    assert.equal(await page.inputValue('#live-category-id'), '');
    await page.click('#save-live-settings');
    assert.equal(saves, 0);
    await page.click('#recent button');
    await page.click('#save-live-settings');
    await page.waitForSelector('.success-msg');
    await page.waitForSelector('#settings-status-msg', { state: 'hidden', timeout: 6500 });
    assert.equal(saves, 1);
    assert.equal(settings.categoryId, 'fast');
    assert.equal(await page.locator('.toolbar #size').count(), 1);
    assert.equal(await page.locator('.stats-heading:has(#privacy) + #stats-container').count(), 1);
    assert.equal(await page.locator('#mini, #preferences').count(), 0);
    await page.selectOption('#size', 'large');
    for (const width of [220, 280, 320, 420]) {
        await page.setViewportSize({ width, height: 800 });
        assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('#dashboard-section *')]
            .filter(n => n.clientWidth && n.scrollWidth > n.clientWidth + 2 && !n.matches('input,select'))
            .map(n => [n.id || n.className, n.clientWidth, n.scrollWidth])), []);
    }
    assert.equal(await page.isVisible('#settings-panel'), true);
    closed = true;
    await page.click('#refresh-stats-btn');
    await page.waitForSelector('#report');
    await page.click('#report summary');
    assert.equal(await page.locator('#stats-container + #refresh-stats-btn').count(), 1);
    assert.equal(await page.textContent('#report-peak'), '123명');
    assert.equal(await page.textContent('#report-average'), '123명');
    assert.equal(await page.textContent('#report-delta'), '0명');
    assert.equal(await page.textContent('#report-time-label'), '관측 시간');
    for (const width of [220, 320, 420]) {
        await page.setViewportSize({ width, height: 800 });
        assert.ok(await page.locator('#report').evaluate(node => node.scrollWidth <= node.clientWidth));
    }
    const download = page.waitForEvent('download');
    await page.click('#export');
    assert.match((await download).suggestedFilename(), /csv$/);
    await page.reload();
    await page.waitForSelector('#report');
    assert.equal(await page.textContent('#presets button:first-child'), 'two');
    assert.equal(await page.getAttribute('#stats-container > :first-child', 'id'), 'peak-viewers-item');
    assert.equal(await page.inputValue('#size'), 'large');
    channelId = 'fedcba9876543210';
    await page.reload();
    await page.waitForSelector('#dashboard-section');
    assert.equal(await page.isVisible('#report'), false);
    assert.equal(await page.locator('#presets button').count(), 0);
    assert.equal(await page.inputValue('#size'), 'normal');
    assert.deepEqual(errors, []);
    console.log('Dock browser checks passed');
} finally {
    await browser.close();
}
