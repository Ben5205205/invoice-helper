// 畫圖（田伯光，原小孔明、馬康敏）：用 OpenAI 的 GPT Image（gpt-image-2.6-flare 為主，不能用時依序退回舊一點的模型）。
// 畫好的圖存在 D1 的 line_images（base64），LINE 從 /api/line/img?id=… 拿圖；保留 30 天（每天清晨清掉）。
// 費用記進 line_usage（kind='ai'），算進每月預算和每週開銷報告。每個聊天室一天最多畫 30 張（kv img:max 可改）。
import { kv, ymd, claude } from "./assistant.js";
import { recordAI } from "./usage.js";
import { budgetLeft } from "./audio.js";
import { lineClient, textMessage } from "./line.js";

export const MODELS = ["gpt-image-2.6-flare", "gpt-image-2.5-flare", "gpt-image-2"];
const SIZES = { square: "1024x1024", landscape: "1536x1024", portrait: "1024x1536" };
const DAY_MAX = 30;
// GPT Image 2.6 每百萬 token 的美元價格：文字輸入 5、圖片輸入 8、圖片輸出 30；拿不到用量時一張抓 0.045
export const imageCost = u => u && u.output_tokens ? ((u.input_tokens_details?.text_tokens ?? u.input_tokens ?? 0) * 5 + (u.input_tokens_details?.image_tokens ?? 0) * 8 + u.output_tokens * 30) / 1e6 : 0.045;

export const IMAGE_TOOL = { name: "draw_image",
  description: "畫一張圖，貼到這個聊天室（OpenAI 生圖，一張約台幣 1.5 元）。有人叫你畫圖、生圖、做梗圖、海報、頭像、插畫時才用，沒人要就不要畫。prompt 把畫面寫具體：主角、動作、表情、場景、風格（寫實照片、漫畫、水墨、3D、像素風…）、構圖、要放進圖裡的文字。畫面裡有你自己就設 self=true（臉照你的大頭貼畫，才會是同一張臉）。不能畫：看起來未成年的人物的性感或性暗示畫面；真實的人（群友、明星、任何真人）的色情、裸露或性暗示畫面；露點、性器官、性行為。被擋下來就換個題目，不要改寫字眼去繞過安全檢查。要畫好幾張就在同一次回覆裡一起呼叫（會同時畫，比較快）。",
  input_schema: { type: "object", properties: {
    prompt: { type: "string", description: "畫面描述，越具體越好（中英文都可以）" },
    shape: { type: "string", enum: ["square", "landscape", "portrait"], description: "方形、橫的、直的；沒特別要求用方形" },
    self: { type: "boolean", description: "畫面裡有你自己（你的自拍、照片、你在做什麼、你穿什麼）就設 true：會拿你的大頭貼當臉部參考，畫出來才會是同一張臉。只畫別人、風景、物品就不要設。" } }, required: ["prompt"] } };

/* 畫自己（Ben 12/24：「一定要用他自己頭像的那個人臉，不能長不一樣」）：走 images/edits，把大頭貼（kv icon:<img:self>）當臉部參考。
   這條路不能用（模型不支援、參數不對）就改一般生圖，附上文字寫的長相（kv img:selflook）；被安全檢查擋下就照實回，不換路繞過。
   帳號換人（12/24 馬康敏 → 12/26 田伯光）只要換這兩個 kv，不用改程式。 */
const SELF_LOOK = "He is Tian Boguang (田伯光), a roguish Chinese wuxia swordsman in his mid-thirties: rugged sun-tanned face with a strong jaw, bold slanted eyebrows, narrow mischievous eyes, a cocky crooked grin, short stubble beard and mustache, long black hair tied in a loose topknot with a few strands falling over his forehead; dark Song-dynasty martial robe, a single broadsword (dao) on his back.";
const selfLook = async db => (await kv.get(db, "img:selflook")) || SELF_LOOK;
const selfPrompt = (p, look) => `The reference image is a portrait of this character: ${look}\nCreate a new image, not a copy or crop of the reference, in which this same person appears with exactly the same face: same face shape, eyes, eyebrows, nose, mouth, skin tone, facial hair and any marks. Keep the same hairstyle unless the scene says otherwise. The character is an adult.\nScene: ${p}`;
async function selfRef(ctx) {
  const name = (await kv.get(ctx.db, "img:self")) || "tian640";
  const b64 = await kv.get(ctx.db, "icon:" + name);
  return b64 ? "data:image/png;base64," + b64 : `${ctx.origin || "https://taxtools.tw"}/api/line/icon/${name}.png`;
}
/* 依序試每個模型：畫好回 { b64, usage, model }；被安全檢查擋回 { blocked, last }；都不行回 { last } */
async function tryModels(env, models, path, bodyOf) {
  let last = null;
  for (const model of models) {
    let r, j;
    try {
      r = await fetch("https://api.openai.com/v1/images/" + path, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + env.OPENAI_API_KEY }, body: JSON.stringify(bodyOf(model)) });
      j = await r.json().catch(() => ({}));
    } catch (e) { last = { status: 0, msg: String(e.message || e), model, path }; continue; }
    const b64 = j?.data?.[0]?.b64_json;
    if (r.ok && b64) return { b64, usage: j.usage, model };
    const msg = String(j?.error?.message || r.statusText || r.status), code = String(j?.error?.code || j?.error?.type || "");
    last = { status: r.status, msg: msg.slice(0, 300), code, model, path };
    if (/moderation|safety|content_policy|blocked/i.test(code + " " + msg)) return { blocked: true, last };
    // 這個模型不能用（不存在、沒開權限）就換下一個；帶參考圖時每個模型支援的參數不一樣，400 也換下一個
    if (r.status === 404 || r.status === 403 || (path === "edits" && r.status === 400) || /model/i.test(code + " " + msg) && /not found|does not exist|unsupported|no access|not available/i.test(msg)) continue;
    break;
  }
  return { last };
}

export async function drawImage(ctx, input) {
  const { env, db, chatId, userId } = ctx;
  const prompt = String(input?.prompt || "").trim().slice(0, 4000);
  if (!prompt) return { error: "沒有畫面描述" };
  if (!env.OPENAI_API_KEY) { await alertAdmin(env, db, ymd(Date.now()), "畫圖失敗：Cloudflare 缺 OPENAI_API_KEY"); return { error: "畫圖服務還沒設定好，已經通知管理員" }; }
  const day = ymd(Date.now()), nk = `img:n:${chatId}:${day}`;
  const used = Number(await kv.get(db, nk)) || 0, max = Number(await kv.get(db, "img:max")) || DAY_MAX;
  if (used >= max) return { error: `這裡今天已經畫了 ${used} 張，到上限了，明天再畫` };
  if (!(await budgetLeft(env, db).catch(() => true))) return { error: "這個月的 AI 預算用完了，先不畫" };
  const models = env.IMAGE_MODEL ? [env.IMAGE_MODEL] : MODELS;
  const base = { size: SIZES[input.shape] || SIZES.square, quality: "medium", n: 1, moderation: "low", output_format: "jpeg", output_compression: 85 };
  const self = !!input.self && ctx.selfFace !== false;   // 換成別的個性的群組（不是帳號本人）不套這張臉
  const look = self ? await selfLook(db).catch(() => SELF_LOOK) : "";
  let res = null;
  if (self) {
    const ref = await selfRef(ctx).catch(() => null);
    if (ref) {
      res = await tryModels(env, models, "edits", model => ({ ...base, model, prompt: selfPrompt(prompt, look), images: [{ image_url: ref }] }));
      if (!res.b64 && !res.blocked) await kv.set(db, "img:selferr", JSON.stringify({ ts: Date.now(), ...(res.last || {}) }));   // 參考圖這條路不通：留紀錄查原因
    }
  }
  if (!res?.b64 && !res?.blocked) res = await tryModels(env, models, "generations", model => ({ ...base, model, prompt: self ? `${prompt}\n\n${look}` : prompt }));
  if (res.b64) {
    const id = [...crypto.getRandomValues(new Uint8Array(10))].map(b => b.toString(16).padStart(2, "0")).join("");
    await db.prepare("INSERT INTO line_images(id,chat_id,b64,created) VALUES(?,?,?,?)").bind(id, chatId || null, res.b64, Date.now()).run();
    await kv.set(db, nk, String(used + 1));
    await db.prepare("INSERT INTO line_usage(ts,month,kind,chat_id,user_id,model,usd) VALUES(?,?,'ai',?,?,?,?)").bind(Date.now(), day.slice(0, 7), chatId || null, userId || null, res.model, imageCost(res.usage)).run().catch(() => {});
    const url = `${ctx.origin || "https://taxtools.tw"}/api/line/img?id=${id}`;
    (ctx.cards ||= []).push({ type: "image", originalContentUrl: url, previewImageUrl: url });
    return { ok: true, note: "圖畫好了，會跟你的回覆一起貼出去。回覆一兩句話帶過就好，不要描述整張圖。" };
  }
  const last = res.last;
  if (res.blocked) {
    await kv.set(db, "img:err", JSON.stringify({ ts: Date.now(), ...last, kind: "blocked" }));
    return { error: "這張圖被 OpenAI 的安全檢查擋下來了", blocked: true };
  }
  await kv.set(db, "img:err", JSON.stringify({ ts: Date.now(), ...(last || {}) }));
  if (last && (last.status === 401 || last.status === 403)) {
    const why = `OpenAI 回 ${last.status}：${last.msg.slice(0, 160)}（可能要到 OpenAI 後台做組織驗證）`;
    await alertAdmin(env, db, day, "畫圖失敗：" + why);
    return { error: "畫圖服務的帳號權限有問題，已經通知管理員" };
  }
  return { error: "畫圖服務暫時有問題，等一下再試" };
}
/* 全群合照（Ben 12/22）：讀每個人的 LINE 大頭貼，只取外觀（髮型、眼鏡、鬍子、臉型…）寫成文字，再畫成一張卡通合照。
   大頭貼不是本人、不只一個人、有小孩，或本人拒絕被記錄的，不讀他的照片，改用名字畫成卡通角色。照片只在當下讀，不存。 */
export const GROUP_PHOTO_TOOL = { name: "group_photo",
  description: "畫這個群組成員的合照：會讀每個人的 LINE 大頭貼，照長相畫成一張卡通合照。有人叫你畫全群合照、大家的合照、把群友畫在一起時用，場景照他要的寫（例如撲克室打德州、尾牙、畢業照）。",
  input_schema: { type: "object", properties: { scene: { type: "string", description: "場景與畫面，例如「撲克室，大家圍著桌子打德州，你在一旁發牌」" } }, required: ["scene"] } };
const LOOK_SYS = `你會看到一個 LINE 群組成員的大頭貼，每張前面標了編號和名字。要畫一張卡通合照，請只描述每張照片裡那個人的外觀。
規則：
- use=true 只限：照片裡清楚是一個成年人的臉或上半身。
- 這些情況 use=false、look 留空：不是真人（動物、風景、卡通、文字、物品）、看不清楚臉、不只一個人、照片裡有小孩或看起來未成年的人。
- look 只寫畫卡通用得到的外觀（髮型髮色、眼鏡、鬍子、臉型、膚色、明顯的穿著），30 字內；不猜身分、年紀、職業、種族，不評論長相。
只回 JSON 陣列：[{"i":1,"use":true,"look":"短黑髮、黑框眼鏡、圓臉、留落腮鬍"}]`;
export async function groupPhoto(ctx, input) {
  const { env, db, chatId } = ctx;
  if (!/^[CR]/.test(String(chatId || ""))) return { error: "只能在群組裡畫合照" };
  const scene = String(input?.scene || "").trim().slice(0, 600) || "大家站在一起合照";
  const { results } = await db.prepare("SELECT user_id, name FROM line_members WHERE chat_id=? AND optout=0 ORDER BY updated DESC LIMIT 12").bind(chatId).all();
  if (!results.length) return { error: "這群還沒有成員資料" };
  const path = u => (chatId.startsWith("C") ? `/group/${chatId}/member/` : `/room/${chatId}/member/`) + u;
  const people = (await Promise.all(results.map(async m => {
    const p = await fetch("https://api.line.me/v2/bot" + path(m.user_id), { headers: { authorization: "Bearer " + env.LINE_CHANNEL_TOKEN } }).then(r => r.ok ? r.json() : null).catch(() => null);
    if (!p) return null;   // 已經不在群組
    let pic = null;
    if (p.pictureUrl) {
      const r = await fetch(p.pictureUrl).catch(() => null);
      const type = r?.headers?.get("content-type") || "";
      if (r && r.ok && /^image\/(jpeg|png|webp|gif)/.test(type)) { const b = new Uint8Array(await r.arrayBuffer()); if (b.length && b.length < 4.5e6) pic = { type: type.split(";")[0], b64: b64of(b) }; }
    }
    return { name: p.displayName || m.name || "群友", pic };
  }))).filter(Boolean).slice(0, 10);
  if (!people.length) return { error: "找不到這群的成員" };
  let looks = [];
  const withPic = people.map((p, i) => ({ ...p, i: i + 1 })).filter(p => p.pic);
  if (withPic.length) {
    const content = withPic.flatMap(p => [{ type: "text", text: `${p.i}. ${p.name}` }, { type: "image", source: { type: "base64", media_type: p.pic.type, data: p.pic.b64 } }]);
    try {
      const res = await claude(env, { model: env.CHAT_MODEL || "claude-sonnet-5-5", max_tokens: 1200, system: LOOK_SYS, messages: [{ role: "user", content: [...content, { type: "text", text: "照規則回 JSON。" }] }] }, 20000);
      if (res.usage) await recordAI(env, db, { chatId, model: env.CHAT_MODEL || "claude-sonnet-5-5", usage: res.usage }).catch(() => {});
      const m = (res.content || []).map(b => b.text || "").join("").match(/\[[\s\S]*\]/);
      looks = m ? JSON.parse(m[0]) : [];
    } catch (e) { console.log("group photo looks", e.message); }
  }
  const lookOf = i => looks.find(x => Number(x.i) === i && x.use && x.look);
  const lines = people.map((p, k) => { const l = lookOf(k + 1); return `${k + 1}. ${l ? String(l.look).slice(0, 60) : "一個表情誇張、很有戲的朋友（照他的名字「" + p.name + "」自由發揮）"}`; });
  const me = ctx.selfFace !== false;   // 合照裡也有帳號本人（12/26 起是田伯光），臉照大頭貼
  const prompt = `Funny cartoon caricature group illustration (not photorealistic), warm lighting, everyone clearly visible, adults only, no text in the image. Scene: ${scene}. Include these ${people.length} friends, each drawn to match the look described:\n${lines.join("\n")}${me ? "\nAlso include the group's own AI friend (the character in the reference image or description), in the middle of the fun, drawn in the same cartoon style." : ""}`;
  const r = await drawImage(ctx, { prompt, shape: "landscape", self: me });
  if (r.error) return r;
  const used = people.filter((p, k) => lookOf(k + 1)).map(p => p.name), skipped = people.filter((p, k) => !lookOf(k + 1)).map(p => p.name);
  return { ok: true, drawn: people.map(p => p.name), from_photo: used, no_photo: skipped,
    note: "合照畫好了，會跟你的回覆一起貼出去。照大頭貼畫的是 from_photo 這幾個；no_photo 的大頭貼不是本人（或沒有），照名字畫成卡通，可以順手虧他們連大頭貼都不敢放本人。回覆一兩句就好。" };
}
const b64of = bytes => { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
/* 畫圖服務設定有問題：一天私訊管理員一次 */
async function alertAdmin(env, db, day, text) {
  if ((await kv.get(db, "img:alerted")) === day || !env.LINE_CHANNEL_TOKEN) return;
  await kv.set(db, "img:alerted", day);
  const line = lineClient(env.LINE_CHANNEL_TOKEN);
  for (const a of await kv.json(db, "admins", [])) await line.push(a, [textMessage(text)]).catch(() => {});
}
