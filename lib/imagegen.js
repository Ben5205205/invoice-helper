// 小孔明畫圖：用 OpenAI 的 GPT Image（gpt-image-2.6-flare 為主，不能用時依序退回舊一點的模型）。
// 畫好的圖存在 D1 的 line_images（base64），LINE 從 /api/line/img?id=… 拿圖；保留 30 天（每天清晨清掉）。
// 費用記進 line_usage（kind='ai'），算進每月預算和每週開銷報告。每個聊天室一天最多畫 30 張（kv img:max 可改）。
import { kv, ymd } from "./assistant.js";
import { budgetLeft } from "./audio.js";
import { lineClient, textMessage } from "./line.js";

const MODELS = ["gpt-image-2.6-flare", "gpt-image-2.5-flare", "gpt-image-2"];
const SIZES = { square: "1024x1024", landscape: "1536x1024", portrait: "1024x1536" };
const DAY_MAX = 30;
// GPT Image 2.6 每百萬 token 的美元價格：文字輸入 5、圖片輸入 8、圖片輸出 30；拿不到用量時一張抓 0.045
const imageCost = u => u && u.output_tokens ? ((u.input_tokens_details?.text_tokens ?? u.input_tokens ?? 0) * 5 + (u.input_tokens_details?.image_tokens ?? 0) * 8 + u.output_tokens * 30) / 1e6 : 0.045;

export const IMAGE_TOOL = { name: "draw_image",
  description: "畫一張圖，貼到這個聊天室（OpenAI 生圖，一張約台幣 1.5 元）。有人叫你畫圖、生圖、做梗圖、海報、頭像、插畫時才用，沒人要就不要畫。prompt 把畫面寫具體：主角、動作、表情、場景、風格（寫實照片、漫畫、水墨、3D、像素風…）、構圖、要放進圖裡的文字。不能畫：看起來未成年的人物的性感或性暗示畫面；真實的人（群友、明星、任何真人）的色情、裸露或性暗示畫面；露點、性器官、性行為。被擋下來就換個題目，不要改寫字眼去繞過安全檢查。要畫好幾張就在同一次回覆裡一起呼叫（會同時畫，比較快）。",
  input_schema: { type: "object", properties: {
    prompt: { type: "string", description: "畫面描述，越具體越好（中英文都可以）" },
    shape: { type: "string", enum: ["square", "landscape", "portrait"], description: "方形、橫的、直的；沒特別要求用方形" } }, required: ["prompt"] } };

export async function drawImage(ctx, input) {
  const { env, db, chatId, userId } = ctx;
  const prompt = String(input?.prompt || "").trim().slice(0, 4000);
  if (!prompt) return { error: "沒有畫面描述" };
  if (!env.OPENAI_API_KEY) { await alertAdmin(env, db, ymd(Date.now()), "小孔明畫圖失敗：Cloudflare 缺 OPENAI_API_KEY"); return { error: "畫圖服務還沒設定好，已經通知管理員" }; }
  const day = ymd(Date.now()), nk = `img:n:${chatId}:${day}`;
  const used = Number(await kv.get(db, nk)) || 0, max = Number(await kv.get(db, "img:max")) || DAY_MAX;
  if (used >= max) return { error: `這裡今天已經畫了 ${used} 張，到上限了，明天再畫` };
  if (!(await budgetLeft(env, db).catch(() => true))) return { error: "這個月的 AI 預算用完了，先不畫" };
  const size = SIZES[input.shape] || SIZES.square;
  let last = null;
  for (const model of (env.IMAGE_MODEL ? [env.IMAGE_MODEL] : MODELS)) {
    let r, j;
    try {
      r = await fetch("https://api.openai.com/v1/images/generations", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + env.OPENAI_API_KEY },
        body: JSON.stringify({ model, prompt, size, quality: "medium", n: 1, moderation: "low", output_format: "jpeg", output_compression: 85 }) });
      j = await r.json().catch(() => ({}));
    } catch (e) { last = { status: 0, msg: String(e.message || e), model }; continue; }
    const b64 = j?.data?.[0]?.b64_json;
    if (r.ok && b64) {
      const id = [...crypto.getRandomValues(new Uint8Array(10))].map(b => b.toString(16).padStart(2, "0")).join("");
      await db.prepare("INSERT INTO line_images(id,chat_id,b64,created) VALUES(?,?,?,?)").bind(id, chatId || null, b64, Date.now()).run();
      await kv.set(db, nk, String(used + 1));
      await db.prepare("INSERT INTO line_usage(ts,month,kind,chat_id,user_id,model,usd) VALUES(?,?,'ai',?,?,?,?)").bind(Date.now(), day.slice(0, 7), chatId || null, userId || null, model, imageCost(j.usage)).run().catch(() => {});
      const url = `${ctx.origin || "https://taxtools.tw"}/api/line/img?id=${id}`;
      (ctx.cards ||= []).push({ type: "image", originalContentUrl: url, previewImageUrl: url });
      return { ok: true, note: "圖畫好了，會跟你的回覆一起貼出去。回覆一兩句話帶過就好，不要描述整張圖。" };
    }
    const msg = String(j?.error?.message || r.statusText || r.status), code = String(j?.error?.code || j?.error?.type || "");
    last = { status: r.status, msg: msg.slice(0, 300), code, model };
    if (/moderation|safety|content_policy|blocked/i.test(code + " " + msg)) {
      await kv.set(db, "img:err", JSON.stringify({ ts: Date.now(), ...last, kind: "blocked" }));
      return { error: "這張圖被 OpenAI 的安全檢查擋下來了", blocked: true };
    }
    if (r.status === 404 || r.status === 403 || /model/i.test(code + " " + msg) && /not found|does not exist|unsupported|no access|not available/i.test(msg)) continue;   // 這個模型不能用（不存在、沒開權限），換下一個
    break;
  }
  await kv.set(db, "img:err", JSON.stringify({ ts: Date.now(), ...(last || {}) }));
  if (last && (last.status === 401 || last.status === 403)) {
    const why = `OpenAI 回 ${last.status}：${last.msg.slice(0, 160)}（可能要到 OpenAI 後台做組織驗證）`;
    await alertAdmin(env, db, day, "小孔明畫圖失敗：" + why);
    return { error: "畫圖服務的帳號權限有問題，已經通知管理員" };
  }
  return { error: "畫圖服務暫時有問題，等一下再試" };
}
/* 畫圖服務設定有問題：一天私訊管理員一次 */
async function alertAdmin(env, db, day, text) {
  if ((await kv.get(db, "img:alerted")) === day || !env.LINE_CHANNEL_TOKEN) return;
  await kv.set(db, "img:alerted", day);
  const line = lineClient(env.LINE_CHANNEL_TOKEN);
  for (const a of await kv.json(db, "admins", [])) await line.push(a, [textMessage(text)]).catch(() => {});
}
