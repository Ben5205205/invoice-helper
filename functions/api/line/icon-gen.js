// 管理用：做帳號頭像、背景圖（Ben 12/26 換成田伯光）。要帶 x-key（＝kv icongen:key）；kv 沒設 key 就整個關著。
//   {name, prompt, size?, quality?, format?} → OpenAI 生圖，存成 kv icon:<name>（/api/line/icon/<name>.png 拿得到）
//   {name, b64}                              → 直接存（瀏覽器縮好的圖：LINE 訊息頭像要 PNG、1:1、1MB 以內）
import { kv } from "../../../lib/assistant.js";
import { MODELS, imageCost } from "../../../lib/imagegen.js";

export async function onRequestPost({ request, env }) {
  const db = env.DB, key = await kv.get(db, "icongen:key");
  if (!key || request.headers.get("x-key") !== key) return new Response("forbidden", { status: 403 });
  const b = await request.json().catch(() => ({}));
  const name = String(b.name || "");
  if (!/^[a-z0-9_-]{1,30}$/.test(name)) return Response.json({ error: "名稱只能用小寫英數、-、_，30 字內" }, { status: 400 });
  if (b.b64) {
    const s = String(b.b64).replace(/^data:[^,]+,/, "");
    if (s.length > 1_800_000 || !/^[A-Za-z0-9+/=]+$/.test(s)) return Response.json({ error: "圖太大或不是 base64" }, { status: 400 });
    await kv.set(db, "icon:" + name, s);
    return Response.json({ ok: true, name, len: s.length });
  }
  const prompt = String(b.prompt || "").trim().slice(0, 4000);
  if (!prompt || !env.OPENAI_API_KEY) return Response.json({ error: "沒有 prompt，或 Cloudflare 缺 OPENAI_API_KEY" }, { status: 400 });
  const fmt = b.format === "png" ? "png" : "jpeg";   // D1 一列最多約 2MB：大張的先存 JPEG，瀏覽器再縮成要用的 PNG
  let last = null;
  for (const model of (b.model ? [String(b.model)] : MODELS)) {
    const r = await fetch("https://api.openai.com/v1/images/generations", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + env.OPENAI_API_KEY },
      body: JSON.stringify({ model, prompt, size: b.size || "1024x1024", quality: b.quality || "high", n: 1, moderation: "low", output_format: fmt, ...(fmt === "jpeg" ? { output_compression: 92 } : {}) }) })
      .catch(e => ({ ok: false, status: 0, json: async () => ({ error: { message: String(e.message || e) } }) }));
    const j = await r.json().catch(() => ({}));
    const img = j?.data?.[0]?.b64_json;
    if (r.ok && img) {
      if (img.length > 1_800_000) return Response.json({ error: "圖太大存不下（換 format=jpeg 或小一點的 size）", len: img.length }, { status: 413 });
      await kv.set(db, "icon:" + name, img);
      const usd = imageCost(j.usage);
      await db.prepare("INSERT INTO line_usage(ts,month,kind,chat_id,user_id,model,usd) VALUES(?,?,'ai',NULL,NULL,?,?)").bind(Date.now(), new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 7), model, usd).run().catch(() => {});
      return Response.json({ ok: true, name, model, format: fmt, len: img.length, usd });
    }
    last = { status: r.status, msg: String(j?.error?.message || "").slice(0, 300), code: String(j?.error?.code || ""), model };
    if (/moderation|safety|content_policy|blocked/i.test(last.code + " " + last.msg)) break;
    if (!(r.status === 404 || r.status === 403 || /model/i.test(last.msg))) break;
  }
  return Response.json({ error: last }, { status: 502 });
}
