// 메모 첨부파일 저장 API (기기 연동 코드별)
// GET/PUT/DELETE /api/file/<code>/<fileId>
const CODE = /^[a-z0-9]{12}$/;
const FID = /^[a-z0-9]{6,32}$/;
const MAX = 20 * 1024 * 1024;

const bad = (msg, status = 400) => new Response(JSON.stringify({ error: msg }), { status, headers: { 'content-type': 'application/json' } });

function keyOf(params) {
  const code = String(params.code || '').toLowerCase();
  const fid = String(params.fid || '').toLowerCase();
  return CODE.test(code) && FID.test(fid) ? `f:${code}:${fid}` : null;
}

export async function onRequestGet({ params, env }) {
  if (!env.SYNC) return bad('storage not configured', 500);
  const key = keyOf(params);
  if (!key) return bad('bad key');
  const { value, metadata } = await env.SYNC.getWithMetadata(key, { type: 'arrayBuffer' });
  if (!value) return bad('not found', 404);
  return new Response(value, {
    headers: {
      'content-type': (metadata && metadata.type) || 'application/octet-stream',
      'cache-control': 'private, max-age=31536000, immutable',
    },
  });
}

export async function onRequestPut({ params, env, request }) {
  if (!env.SYNC) return bad('storage not configured', 500);
  const key = keyOf(params);
  if (!key) return bad('bad key');
  const len = Number(request.headers.get('content-length') || 0);
  if (len > MAX) return bad('too large', 413);
  const buf = await request.arrayBuffer();
  if (buf.byteLength > MAX) return bad('too large', 413);
  const type = (request.headers.get('content-type') || 'application/octet-stream').slice(0, 100);
  await env.SYNC.put(key, buf, { metadata: { type, size: buf.byteLength } });
  return new Response(JSON.stringify({ ok: true }), { headers: { 'content-type': 'application/json' } });
}

export async function onRequestDelete({ params, env }) {
  if (!env.SYNC) return bad('storage not configured', 500);
  const key = keyOf(params);
  if (!key) return bad('bad key');
  await env.SYNC.delete(key);
  return new Response(JSON.stringify({ ok: true }), { headers: { 'content-type': 'application/json' } });
}

export async function onRequest() { return bad('method not allowed', 405); }
