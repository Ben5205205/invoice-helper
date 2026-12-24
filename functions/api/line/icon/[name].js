// 群組頭像（LINE 訊息的 sender.iconUrl 用）：/api/line/icon/<名稱>.png → kv icon:<名稱>（PNG 的 base64）。
// LINE 規定頭像要 PNG、1:1、1MB 以內。換頭像只要改 kv，不用改程式。
export async function onRequestGet({ params, env }) {
  const n = String(params.name || "").replace(/\.png$/i, "");
  if (!/^[a-z0-9_-]{1,30}$/.test(n)) return new Response("not found", { status: 404 });
  const r = await env.DB.prepare("SELECT v FROM line_kv WHERE k=?").bind("icon:" + n).first().catch(() => null);
  if (!r?.v) return new Response("not found", { status: 404 });
  const bin = atob(r.v), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Response(bytes, { headers: { "content-type": "image/png", "cache-control": "public, max-age=86400" } });
}
