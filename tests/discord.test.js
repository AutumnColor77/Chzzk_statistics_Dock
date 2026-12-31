import { it, expect } from 'vitest';
import { announcement, newest } from '../scripts/discord-release.js';

const file = 'release-notes/RELEASE_NOTES_v0.8.0.md';

it('chooses the newest numeric version and ignores unrelated files', () => {
    const next = 'release-notes/RELEASE_NOTES_v0.10.0.md';
    expect(newest([file, next, 'README.md', 'RELEASE_NOTES_v1.0.0.md'])).toBe(next);
    expect(newest(['README.md'])).toBeUndefined();
});

it('prefers user changes, disables mentions and omits internal details', () => {
    const payload = announcement(file, '### 변경 사항\n- internal\n### 사용자 영향\n- 공개\n### 기타\n- internal');
    expect(payload.allowed_mentions.parse).toEqual([]);
    expect(payload.embeds[0].fields[0].value).toContain('/' + file);
    expect(payload.embeds[0].description).toContain('공개');
    expect(payload.embeds[0].description).not.toContain('internal');
});

it('bounds fallback notes and rejects empty or invalid announcements', () => {
    expect(announcement(file, '### 변경 사항\n- ' + 'a'.repeat(5000)).embeds[0].description.length).toBeLessThan(4096);
    expect(() => announcement(file, '')).toThrow();
    expect(() => announcement('../notes.md', '### 사용자 영향\n- test')).toThrow();
});
