import { getEnvValue, updateSession } from './security.js';

// One-use refresh tokens must not be submitted twice by concurrent handlers.
const rotations = new Map();

async function rotate(env, session) {
  const kv = env.SESSION_STORE || env.LIVE_STATUS_CACHE;
  const read = async () => JSON.parse(await kv.get('session:' + session.sessionId));
  const latest = await read();
  if (!latest) return null;
  if (latest.refreshToken !== session.data.refreshToken) return latest.accessToken;
  const clientId = getEnvValue(env, 'CLIENT_ID');
  const clientSecret = getEnvValue(env, 'CLIENT_SECRET');
  if (!clientId || !clientSecret) throw new Error('OAuth configuration missing');
  const response = await fetch('https://openapi.chzzk.naver.com/auth/v1/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    signal: AbortSignal.timeout(7000),
    body: JSON.stringify({ grantType: 'refresh_token', clientId, clientSecret, refreshToken: latest.refreshToken })
  });
  if (!response.ok) {
    if (![400, 401, 403].includes(response.status)) throw new Error('Token service unavailable');
    const current = await read();
    return current && current.refreshToken !== latest.refreshToken ? current.accessToken : null;
  }
  const { content } = await response.json();
  const expiresIn = Number(content?.expiresIn);
  if (typeof content?.accessToken !== 'string' || !content.accessToken ||
      typeof content.refreshToken !== 'string' || !content.refreshToken || !(expiresIn > 0)) {
    throw new Error('Invalid token response');
  }
  const saved = await updateSession(env, session.sessionId, {
    accessToken: content.accessToken, refreshToken: content.refreshToken,
    tokenIssuedAt: Date.now(), expiresIn
  });
  if (!saved) throw new Error('Session update failed');
  return content.accessToken;
}

function refresh(env, session) {
  const id = session.sessionId;
  if (!rotations.has(id)) {
    rotations.set(id, rotate(env, session).finally(() => rotations.delete(id)));
  }
  return rotations.get(id);
}

export async function authorizedFetch(env, session, url, options) {
  const send = token => fetch(url, {
    ...options, headers: { ...options.headers, Authorization: 'Bearer ' + token }
  });
  const data = session.data;
  if (!data.refreshToken) return send(data.accessToken);
  const expires = (data.tokenIssuedAt ?? data.createdAt) + Number(data.expiresIn) * 1000;
  if (!(Date.now() >= expires - 60000)) {
    const response = await send(data.accessToken);
    if (response.status !== 401) return response;
    await response.body?.cancel();
  }
  const token = await refresh(env, session);
  if (!token) return Response.json({ message: 'Session expired' }, { status: 401 });
  return send(token);
}
