import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const host = '127.0.0.1:8789';
const categories = new Map();
let settings = { defaultLiveTitle: '테스트 방송', tags: ['소통'] };
let start = Date.now() - 1800000;
let live = true, failure = false, n = 0;
const controls = `<aside style="background:#472e12;padding:8px;border-radius:10px;margin-bottom:12px">
<strong>로컬 테스트 · 모의 방송</strong>
<div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:6px">
${['방송 종료', '새 방송', '조회 오류', '복구', '외부 설정 변경'].map((name, i) =>
    '<button onclick="simulate(' + i + ')">' + name + '</button>').join('')}
</div></aside>
<script type="module">
window.simulate = async i => {
    await fetch('/control/' + i, { method:'POST' });
    if (i === 4) return (await import('/js/settings.js')).syncSettings();
    const btn = document.querySelector('#refresh-stats-btn');
    btn.disabled = false;
    btn.click();
};
</script>`;

createServer(async (req, res) => {
    if (req.headers.host !== host || (req.method !== 'GET' && req.headers.origin !== 'http://' + host)) {
        res.writeHead(403).end();
        return;
    }
    const url = new URL(req.url, 'http://' + host);
    const path = url.pathname;
    res.setHeader('Cache-Control', 'no-store');
    const json = content => {
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ code: 200, collectedAt: Date.now(), content }));
    };
    try {
        if (req.method === 'POST' && path.startsWith('/control/')) {
            switch (path.slice(9)) {
                case '0': live = false; failure = false; break;
                case '1': live = true; start = Date.now(); failure = false; n = 0; break;
                case '2': failure = true; break;
                case '3': failure = false; break;
                case '4': settings.defaultLiveTitle = '외부 변경 ' + new Date().toLocaleTimeString('ko-KR');
            }
            return json({});
        }
        if (path === '/api/users/me') return json({ channelId: '000000000000abcd' });
        if (path === '/api/live-status') {
            if (failure) return res.writeHead(503).end();
            n++;
            return json({ status: live ? 'OPEN' : 'CLOSE', liveId: start,
                openDate: new Date(start).toISOString(), concurrentUserCount: 120 + Math.round(30 * Math.sin(n)),
                followerCount: 950 + n });
        }
        if (path === '/api/categories/search') {
            const categoryValue = url.searchParams.get('query');
            const categoryId = 'demo' + categories.size;
            categories.set(categoryId, { categoryValue, categoryType: 'GAME', categoryId });
            return json({ data: [categories.get(categoryId)] });
        }
        if (path === '/api/lives/setting') {
            if (req.method === 'PATCH') {
                let body = '';
                for await (const chunk of req) {
                    body += chunk;
                    if (body.length > 8192) return res.writeHead(413).end();
                }
                const data = JSON.parse(body);
                settings = { ...data, category: categories.get(data.categoryId) ?? settings.category };
            }
            return json(settings);
        }
        if (path === '/api/auth/revoke') return json({});
        if (path === '/api/auth/login') return res.writeHead(302, { Location: '/' }).end();
        if (path === '/') {
            res.setHeader('Set-Cookie', 'chzzk_csrf=demo; Path=/; SameSite=Strict');
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            return res.end((await readFile('index.html', 'utf8')).replace('<body>', '<body>' + controls));
        }
        if (!/^\/(js\/[\w-]+\.js|assets\/style\.css|assets\/icons\/icon_\w+\.png)$/.test(path)) return res.writeHead(404).end();
        res.setHeader('Content-Type', path.endsWith('.js') ? 'text/javascript' :
            path.endsWith('.css') ? 'text/css' : 'image/png');
        res.end(await readFile('.' + path));
    } catch {
        res.writeHead(400).end();
    }
}).listen(8789, '127.0.0.1', () => console.log('http://' + host + '/'));
