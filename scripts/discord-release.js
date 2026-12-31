import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const dock = 'https://cheese-stick-dock.pages.dev/';
const pattern = /^release-notes\/RELEASE_NOTES_(v\d+\.\d+\.\d+)\.md$/;

export function newest(files) {
    return files.filter(file => pattern.test(file))
        .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))[0];
}

export function announcement(file, notes) {
    const version = pattern.exec(file)?.[1];
    if (!version) throw new Error('버전 형식을 확인하세요.');
    const sections = notes.split(/^###\s+/m);
    const section = ['사용자 영향', '변경 사항'].map(title =>
        sections.find(s => s.startsWith(title + '\n'))).find(Boolean);
    const bullets = section?.split(/^##? /m)[0].split('\n').filter(line => /^[-*] /.test(line)) ?? [];
    if (!bullets.length) throw new Error('사용자 영향 또는 변경 사항에 목록을 추가하세요.');
    const summary = bullets.slice(0, 6).join('\n');
    return {
        username: 'Cheese Stick Dock',
        allowed_mentions: { parse: [] },
        embeds: [{
            title: 'Cheese Stick Dock ' + version + ' 업데이트',
            url: dock,
            color: 0x00ffa3,
            description: (summary.length > 3200 ? summary.slice(0, 3197) + '…' : summary)
                + '\n\nOBS에서 독을 새로고침하면 업데이트가 적용됩니다.',
            fields: [{ name: '바로가기', value: '[독 열기](' + dock + ') · [전체 변경 사항](' + dock + file + ')' }]
        }]
    };
}

const normalize = text => text.replaceAll('\r\n', '\n').trim();

async function verifyProduction(file, notes) {
    for (let i = 0; i < 20; i++) {
        try {
            const res = await fetch(dock + file + '?check=' + Date.now(), {
                signal: AbortSignal.timeout(6000), redirect: 'error'
            });
            if (res.ok && normalize(await res.text()) === notes) return;
        } catch { /* Deployment may still be propagating. */ }
        if (i < 19) await new Promise(resolve => setTimeout(resolve, 10000));
    }
    throw new Error('운영 사이트에서 동일한 릴리스 노트를 확인하지 못해 전송을 중단했습니다.');
}

async function main() {
    const { BEFORE, VERSION, SEND, DISCORD_WEBHOOK_URL: webhook } = process.env;
    let file;
    if (BEFORE) {
        if (!/^[0-9a-f]{40}$/.test(BEFORE) || /^0+$/.test(BEFORE)) return;
        const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim().split('\n');
        file = newest(git('ls-files', 'release-notes'));
        const previous = new Set(git('ls-tree', '-r', '--name-only', BEFORE));
        if (!file || previous.has(file) || previous.has(file.split('/')[1])) {
            console.log('새 최신 버전 없음');
            return;
        }
    } else {
        file = 'release-notes/RELEASE_NOTES_' + VERSION + '.md';
        if (!pattern.test(file)) throw new Error('예시 버전 v0.8.0');
    }
    const notes = normalize(readFileSync(file, 'utf8'));
    const payload = announcement(file, notes);
    console.log(JSON.stringify(payload, null, 2));
    if (SEND !== 'true') return;
    if (!/^https:\/\/discord\.com\/api\/webhooks\/\d+\/[\w-]+$/.test(webhook ?? '')) {
        throw new Error('DISCORD_WEBHOOK_URL 시크릿을 확인하세요.');
    }
    await verifyProduction(file, notes);
    const response = await fetch(webhook + '?wait=true', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload), redirect: 'error', signal: AbortSignal.timeout(15000)
    }).catch(() => { throw new Error('Discord 연결 실패. 재전송 전에 채널을 확인하세요.'); });
    if (!response.ok) throw new Error('Discord HTTP ' + response.status);
    console.log(file + ' 공지 전송 완료');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main().catch(err => { console.error(err.message); process.exitCode = 1; });
}
