// 기기 연동용 저장 API (Cloudflare Pages Functions + KV)
// GET  /api/sync/<code>  → { rev, data }
// PUT  /api/sync/<code>  body { baseRev, data } → { rev } | 409 { conflict, rev, data }
// 연동 코드(영문 소문자+숫자 12자리)가 곧 열쇠 역할을 해요.

const CODE = /^[a-z0-9]{12}$/;
const MAX_BYTES = 4 * 1024 * 1024;

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

function keyOf(params) {
  const code = String(params.code || '').toLowerCase();
  return CODE.test(code) ? `u:${code}` : null;
}

export async function onRequestGet({ params, env }) {
  if (!env.SYNC) return json({ error: 'storage not configured' }, 500);
  const key = keyOf(params);
  if (!key) return json({ error: 'bad code' }, 400);
  const cur = await env.SYNC.get(key, 'json');
  return json(cur || { rev: 0, data: null });
}

export async function onRequestPut({ params, env, request }) {
  if (!env.SYNC) return json({ error: 'storage not configured' }, 500);
  const key = keyOf(params);
  if (!key) return json({ error: 'bad code' }, 400);
  const text = await request.text();
  if (text.length > MAX_BYTES) return json({ error: 'too large' }, 413);
  let body;
  try { body = JSON.parse(text); } catch { return json({ error: 'bad json' }, 400); }
  if (!body || typeof body.data !== 'object' || body.data === null) return json({ error: 'no data' }, 400);

  const cur = (await env.SYNC.get(key, 'json')) || { rev: 0, data: null };
  if ((Number(body.baseRev) || 0) !== (Number(cur.rev) || 0)) {
    return json({ conflict: true, rev: cur.rev, data: cur.data }, 409);
  }
  const next = { rev: (Number(cur.rev) || 0) + 1, data: body.data, at: Date.now() };
  await env.SYNC.put(key, JSON.stringify(next));
  return json({ rev: next.rev });
}

export async function onRequest() {
  return json({ error: 'method not allowed' }, 405);
}
