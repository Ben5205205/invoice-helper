// 小孔明畫的圖：LINE 用這個網址拿圖（/api/line/img?id=…）。圖存在 D1 的 line_images（base64），保留 30 天。
export async function onRequestGet({ request, env }) {
  const id = new URL(request.url).searchParams.get("id") || "";
  if (!/^[0-9a-f]{20}$/.test(id)) return new Response("not found", { status: 404 });
  const r = await env.DB.prepare("SELECT b64 FROM line_images WHERE id=?").bind(id).first().catch(() => null);
  if (!r) return new Response("not found", { status: 404 });
  const bin = atob(r.b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Response(bytes, { headers: { "content-type": "image/jpeg", "cache-control": "public, max-age=2592000, immutable" } });
}
