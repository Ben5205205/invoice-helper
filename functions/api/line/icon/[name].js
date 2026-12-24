// 群組頭像（LINE 訊息的 sender.iconUrl 用）：/api/line/icon/<名稱>.png → kv icon:<名稱>（PNG 的 base64）。
// LINE 規定頭像要 PNG、1:1、1MB 以內。換頭像只要改 kv，不用改程式：
//   直接放 kv icon:<名稱>；或放 kv iconsrc:<名稱>＝雲端硬碟檔案 ID，第一次被要的時候從雲端讀進來、存成 icon:<名稱>。
import { gas } from "../../../../lib/books.js";
export async function onRequestGet({ params, env }) {
  const n = String(params.name || "").replace(/\.png$/i, "");
  if (!/^[a-z0-9_-]{1,30}$/.test(n)) return new Response("not found", { status: 404 });
  const get = k => env.DB.prepare("SELECT v FROM line_kv WHERE k=?").bind(k).first().then(r => r?.v || "", () => "");
  let b64 = await get("icon:" + n);
  if (!b64) {
    const src = await get("iconsrc:" + n);
    if (src) {
      const f = await gas(env, "readFile", src, false).catch(e => (console.log("icon", e.message), null));
      if (f?.kind === "blob" && /png/i.test(f.mime || "") && f.data) {
        b64 = f.data;
        await env.DB.prepare("INSERT OR REPLACE INTO line_kv(k,v) VALUES(?,?)").bind("icon:" + n, b64).run().catch(() => {});
      }
    }
  }
  if (!b64) return new Response("not found", { status: 404 });
  const bin = atob(b64), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Response(bytes, { headers: { "content-type": "image/png", "cache-control": "public, max-age=86400" } });
}
