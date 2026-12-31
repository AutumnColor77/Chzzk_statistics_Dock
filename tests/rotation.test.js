import { afterEach, expect, it, vi } from 'vitest';
import { authorizedFetch } from '../functions/_lib/authorized-fetch.js';
import { sampleLiveRequest, readLiveRequests } from '../functions/_lib/metrics.js';

afterEach(() => vi.unstubAllGlobals());

function fixture() {
    const data = { accessToken: 'old', refreshToken: 'once', createdAt: 1, expiresIn: 86400, csrfToken: 'csrf' };
    const session = { sessionId: 'a'.repeat(64), data };
    let value = JSON.stringify(data);
    const env = { CLIENT_ID: 'client', CLIENT_SECRET: 'secret', SESSION_STORE: {
        get: async () => value, put: async (_, next) => { value = next; }
    } };
    return { env, session, request: () => authorizedFetch(env, session, 'https://example.com', { method: 'GET' }) };
}

it('rotates once across concurrent requests and reuses KV for a delayed reader', async () => {
    const { env, request } = fixture();
    let rotations = 0;
    vi.stubGlobal('fetch', vi.fn(async (url, options) => {
        if (url.endsWith('/token')) {
            rotations++;
            expect(JSON.parse(options.body)).toMatchObject({ grantType: 'refresh_token', refreshToken: 'once' });
            return Response.json({ content: { accessToken: 'new', refreshToken: 'next', expiresIn: '86400' } });
        }
        expect(options.headers.Authorization).toBe('Bearer new');
        return Response.json({});
    }));
    await Promise.all([request(), request()]);
    await request();
    expect(rotations).toBe(1);
    expect(JSON.parse(await env.SESSION_STORE.get())).toMatchObject({
        accessToken: 'new', refreshToken: 'next', csrfToken: 'csrf'
    });
});

it('retries one rejected access token only once', async () => {
    const { session, request } = fixture();
    session.data.createdAt = Date.now();
    const mock = vi.fn()
        .mockResolvedValueOnce(Response.json({}, { status: 401 }))
        .mockResolvedValueOnce(Response.json({ content: { accessToken: 'new', refreshToken: 'next', expiresIn: 3600 } }))
        .mockResolvedValueOnce(Response.json({}, { status: 401 }));
    vi.stubGlobal('fetch', mock);
    expect((await request()).status).toBe(401);
    expect(mock).toHaveBeenCalledTimes(3);
});

it('distinguishes invalid grants and temporary service failures', async () => {
    const { request } = fixture();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json({}, { status: 400 }))
        .mockResolvedValueOnce(Response.json({}, { status: 503 })));
    expect((await request()).status).toBe(401);
    await expect(request()).rejects.toThrow(/unavailable/);
});

it('samples anonymous cache and failure markers', async () => {
    const keys = [];
    const env = { LIVE_STATUS_CACHE: {
        put: async name => keys.push({ name }), list: async () => ({ keys, list_complete: true })
    } };
    vi.spyOn(Math, 'random').mockReturnValueOnce(.8).mockReturnValue(0);
    for (const cache of ['MISS', 'HIT', 'STALE_429', 'MISS']) {
        sampleLiveRequest({ env, waitUntil() {} }, new Response('', { headers: { 'X-Cache': cache } }));
    }
    expect(await readLiveRequests(env)).toEqual({ samples: 3, estimatedRequests: 300, hits: 2, errors: 1 });
});
