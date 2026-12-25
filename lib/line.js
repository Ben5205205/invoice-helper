// LINE Messaging API helpers: signature check, reply/push, loading indicator, image download.
const API = "https://api.line.me/v2/bot";
const DATA = "https://api-data.line.me/v2/bot";

const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));

/* LINE signs the raw request body with the channel secret (HMAC-SHA256, base64). */
/* 自己排進隊伍的工作（例如主動開口）用同一把鑰匙簽，排隊服務送回來時一樣驗得過 */
export async function signBody(secret, body) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)));
}
export async function verifySignature(secret, body, signature) {
  if (!secret || !signature) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = b64(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)));
  if (mac.length !== signature.length) return false;
  let diff = 0;
  for (let i = 0; i < mac.length; i++) diff |= mac.charCodeAt(i) ^ signature.charCodeAt(i);
  return diff === 0;
}

/* 回覆時「引用」對方那則訊息（像長按→回覆）：放在第一則文字訊息上（LINE 只有文字和貼圖能引用） */
export function withQuote(messages, quoteToken) {
  if (!quoteToken || !Array.isArray(messages)) return messages;
  const i = messages.findIndex(m => m && (m.type === "text" || m.type === "textV2" || m.type === "sticker") && !m.quoteToken);
  return i < 0 ? messages : messages.map((m, j) => (j === i ? { ...m, quoteToken } : m));
}
/* 回覆要不要引用觸發它的那則訊息：中間有別的訊息插進來（別人講話、小幫手先回了別的）才引用；
   直接接著回，一看就知道在回誰，就不引用 */
export async function interrupted(db, chatId, ev, seen = Date.now()) {
  const t = Number(ev?.timestamp) || 0;
  if (!db || !chatId || !t) return false;
  const after = t + 1500, me = ev?.source?.userId || "", mid = String(ev?.message?.id || ""), txt = String(ev?.message?.text || "");
  // 自己這則被記下來的時間可能晚一點（排隊處理）：照片／檔案比訊息代碼，文字比內容，那一筆不算
  const m = await db.prepare("SELECT 1 FROM line_msgs WHERE chat_id=? AND ts>? AND COALESCE(media,'') NOT LIKE ? AND NOT (COALESCE(user_id,'')=? AND media IS NULL AND ts<=? AND text=?) LIMIT 1")
    .bind(chatId, after, "%" + (mid || "\u0000") + "%", me, seen + 2000, txt.slice(0, 2000)).first().catch(() => null);
  if (m) return true;
  const h = await db.prepare("SELECT 1 FROM line_history WHERE chat_id=? AND ts>? LIMIT 1").bind(chatId, after).first().catch(() => null);
  return !!h;
}
export function quoting(client, ev, db, chatId) {
  const qt = ev?.message?.quoteToken;
  const seen = Date.now();
  return qt && client ? { ...client, reply: async (tok, msgs) => client.reply(tok, (await interrupted(db, chatId, ev, seen)) ? withQuote(msgs, qt) : msgs) } : client;
}
/* 傳出訊息後要做的事（由入口設定：webhook／排程把「記住傳出的訊息」掛上來）；senderFor：推播到某個聊天室時要用的顯示名稱 */
export const lineHooks = { sent: null, senderFor: null };
/* 群組換顯示名稱／頭像：kv sender:<聊天室> = {"name":"小孔明","iconUrl":"https://…png"}（LINE 會顯示成「小孔明 from 帳號名稱」） */
/* 聊天室自己的設定優先；沒有就用 kv sender:default（12/24：帳號名稱鎖到 12/28 改不了，先讓每個聊天室都顯示現在的名字；改名後要刪掉，免得變成「田伯光 from 田伯光」）。聊天室設成 {} 表示這裡不換 */
export async function senderOf(db, chatId) {
  if (!db || !chatId) return null;
  const rows = (await db.prepare("SELECT k, v FROM line_kv WHERE k IN (?, 'sender:default')").bind("sender:" + chatId).all().catch(() => null))?.results || [];
  const r = rows.find(x => x.k === "sender:" + chatId) || rows.find(x => x.k === "sender:default");
  try { const s = r && JSON.parse(r.v); return s && s.name ? { name: String(s.name).slice(0, 20), ...(s.iconUrl ? { iconUrl: String(s.iconUrl) } : {}) } : null; } catch (e) { return null; }
}
export const withSender = (messages, s) => s && Array.isArray(messages) ? messages.map(m => m && typeof m === "object" && !m.sender ? { ...m, sender: s } : m) : messages;
export const branded = (client, s) => s && client ? { ...client, reply: (tok, msgs) => client.reply(tok, withSender(msgs, s)) } : client;
/* 帳號 12/21 改名「小孔明」、12/24「馬康敏」、12/26「田伯光」：程式裡寫死的「小幫手」，送出前一律換成現在的名字（文字、卡片上的字；按鈕送出的指令不動） */
export const BOT_NAME = "田伯光";
const swapName = s => typeof s === "string" ? s.replace(/小幫手/g, BOT_NAME) : s;
const flexNames = n => Array.isArray(n) ? n.map(flexNames) : n && typeof n === "object" ? Object.fromEntries(Object.entries(n).map(([k, v]) => [k, k === "action" ? v : k === "text" && (n.type === "text" || n.type === "span") ? swapName(v) : flexNames(v)])) : n;
export const renamed = messages => Array.isArray(messages) ? messages.map(m => {
  if (!m || typeof m !== "object") return m;
  let o = m;
  if ((o.type === "text" || o.type === "textV2") && typeof o.text === "string") o = { ...o, text: swapName(o.text) };
  if (typeof o.altText === "string") o = { ...o, altText: swapName(o.altText) };
  if (o.type === "flex" && o.contents) o = { ...o, contents: flexNames(o.contents) };
  return o;
}) : messages;
export function lineClient(token) {
  const call = async (path, body, base = API) => {
    const r = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + token }, body: JSON.stringify(body) });
    if (!r.ok) { const t = await r.text().catch(() => ""); const e = new Error(`LINE ${path} ${r.status} ${t.slice(0, 200)}`); e.status = r.status; throw e; }
    return r.json().catch(() => ({}));
  };
  // 每則傳出去的訊息都記下來（訊息代碼 → 內容），有人引用小幫手的任何一則訊息時才看得到原文
  const sent = async (res, messages) => { if (lineHooks.sent) await lineHooks.sent(res, messages).catch(() => {}); return res; };
  return {
    reply: (replyToken, messages) => { const m = renamed(messages); return call("/message/reply", { replyToken, messages: m }).then(r => sent(r, m)); },
    push: async (to, messages) => {
      const s = lineHooks.senderFor ? await lineHooks.senderFor(to).catch(() => null) : null;
      const m = renamed(withSender(messages, s));
      return call("/message/push", { to, messages: m }).then(r => sent(r, m));
    },
    loading: (chatId, loadingSeconds = 20) => call("/chat/loading/start", { chatId, loadingSeconds }).catch(() => null),
    /* 顯示名稱：群組成員、多人聊天成員或好友（免費、不計則數） */
    async name(chatId, userId) {
      const path = chatId.startsWith("C") ? `/group/${chatId}/member/${userId}` : chatId.startsWith("R") ? `/room/${chatId}/member/${userId}` : `/profile/${userId}`;
      const r = await fetch(API + path, { headers: { authorization: "Bearer " + token } });
      if (!r.ok) return null;
      return (await r.json()).displayName || null;
    },
    /* 還在不在群組：true／false（LINE 回 404）；其他錯誤回 null＝不確定，當作還在 */
    async isMember(chatId, userId) {
      const p = String(chatId).startsWith("C") ? `/group/${chatId}/member/${userId}` : String(chatId).startsWith("R") ? `/room/${chatId}/member/${userId}` : null;
      if (!p) return true;
      const r = await fetch(API + p, { headers: { authorization: "Bearer " + token } }).catch(() => null);
      return r ? (r.ok ? true : r.status === 404 ? false : null) : null;
    },
    async memberCount(chatId) {
      const p = String(chatId).startsWith("C") ? `/group/${chatId}/members/count` : String(chatId).startsWith("R") ? `/room/${chatId}/members/count` : null;
      if (!p) return 1;
      const r = await fetch(API + p, { headers: { authorization: "Bearer " + token } }).catch(() => null);
      return r && r.ok ? ((await r.json()).count || 1) : 1;
    },
    async groupName(groupId) {
      if (!String(groupId).startsWith("C")) return null;
      const r = await fetch(`${API}/group/${groupId}/summary`, { headers: { authorization: "Bearer " + token } }).catch(() => null);
      return r && r.ok ? (await r.json()).groupName || null : null;
    },
    async quota() {
      const [a, b] = await Promise.all(["/message/quota", "/message/quota/consumption"].map(p => fetch(API + p, { headers: { authorization: "Bearer " + token } }).then(r => r.json()).catch(() => ({}))));
      return { limit: a.type === "limited" ? a.value : null, used: b.totalUsage ?? null };
    },
    leaveGroup: id => call(`/group/${id}/leave`, {}).catch(() => null),
    leaveRoom: id => call(`/room/${id}/leave`, {}).catch(() => null),
    /* 原始檔案（照片、檔案）：{ type, bytes } */
    async content(messageId, max = 20 * 1024 * 1024) {
      const r = await fetch(`${DATA}/message/${messageId}/content`, { headers: { authorization: "Bearer " + token } });
      if (!r.ok) throw new Error("content " + r.status);
      const buf = await r.arrayBuffer();
      if (buf.byteLength > max) throw new Error(`檔案太大（超過 ${Math.round(max / 1048576)}MB）`);
      return { type: (r.headers.get("content-type") || "").split(";")[0], bytes: new Uint8Array(buf) };
    },
    /* 影片／照片的預覽圖（影片就是封面畫面） */
    async preview(messageId) {
      const r = await fetch(`${DATA}/message/${messageId}/content/preview`, { headers: { authorization: "Bearer " + token } });
      if (!r.ok) throw new Error("preview " + r.status);
      return { type: (r.headers.get("content-type") || "image/jpeg").split(";")[0], bytes: new Uint8Array(await r.arrayBuffer()) };
    },
    async image(messageId) {
      const r = await fetch(`${DATA}/message/${messageId}/content`, { headers: { authorization: "Bearer " + token } });
      if (!r.ok) throw new Error("image " + r.status);
      const type = (r.headers.get("content-type") || "image/jpeg").split(";")[0];
      const buf = await r.arrayBuffer();
      if (buf.byteLength > 4.5 * 1024 * 1024) throw new Error("image too large");
      let s = ""; const bytes = new Uint8Array(buf);
      for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return { type, data: btoa(s) };
    },
  };
}

/* A text message, cut to LINE's 5000-character limit, with optional quick-reply chips. */
export function textMessage(text, quick) {
  const m = { type: "text", text: String(text || "").slice(0, 4900) || "（沒有內容）" };
  if (quick && quick.length) m.quickReply = { items: quick.slice(0, 13).map(q => ({ type: "action", action: q })) };
  return m;
}
/* 文字裡的 {who} 會變成 @某人：who 可以是一個 userId、多個（陣列或逗號分隔）、或 "all"（@All）。LINE textV2 mention */
export function mentionMessage(text, who, quick) {
  const list = who === "all" ? ["all"] : (Array.isArray(who) ? who : String(who || "").split(",")).map(s => String(s).trim()).filter(Boolean).slice(0, 20);
  const safe = s => String(s).replace(/\{/g, "｛").replace(/\}/g, "｝");   // 內容裡的大括號會被當成 mention 代號
  if (!list.length || !text.includes("{who}")) return textMessage(safe(text.replace("{who}", "")).trim(), quick);
  const keys = list.map((_, i) => "m" + i);
  const body = String(text).split("{who}").map(safe).join(keys.map(k => `{${k}}`).join(" "));
  const sub = Object.fromEntries(list.map((id, i) => [keys[i], { type: "mention", mentionee: id === "all" ? { type: "all" } : { type: "user", userId: id } }]));
  const m = { type: "textV2", text: body.slice(0, 4900), substitution: sub };
  if (quick && quick.length) m.quickReply = { items: quick.slice(0, 13).map(q => ({ type: "action", action: q })) };
  return m;
}
/* 待辦到期／逾期提醒下面那張「✓ 已完成」小卡（按鈕不會像快速回覆一樣被新訊息蓋掉） */
export function doneCard(todoId, task) {
  return {
    type: "flex", altText: "做完了按「已完成」：" + String(task || "").slice(0, 60),
    contents: { type: "bubble", size: "kilo",
      body: { type: "box", layout: "vertical", paddingAll: "12px", contents: [{ type: "text", text: "做完了按下面，之後就不再提醒。", size: "sm", color: "#555555", wrap: true }] },
      footer: { type: "box", layout: "vertical", paddingAll: "8px", contents: [{ type: "button", style: "primary", color: "#12524F", height: "sm",
        action: { type: "postback", label: "✓ 已完成", data: "done:" + todoId, displayText: "✓ 已完成：" + String(task || "").slice(0, 40) } }] } },
  };
}
/* 會議錄音整理後附的卡片：2. 逐字稿（連結）、3. 是否需要提醒（要／不用） */
export function meetingCard({ txId, minutes, speakers, url }) {
  const C = { brand: "#12524F", ink: "#1F2937", sub: "#6B7280", line: "#E5E7EB" };
  return {
    type: "flex", altText: "會議錄音整理：逐字稿、是否需要提醒",
    contents: { type: "bubble", size: "kilo",
      header: { type: "box", layout: "vertical", backgroundColor: C.brand, paddingAll: "14px", contents: [
        { type: "text", text: "會議錄音整理", color: "#FFFFFF", weight: "bold", size: "md" },
        { type: "text", text: `約 ${Math.max(1, Math.round(minutes || 1))} 分鐘${speakers ? "・已分辨說話者" : ""}`, color: "#CFE3E1", size: "xs", margin: "xs" }] },
      body: { type: "box", layout: "vertical", paddingAll: "14px", spacing: "md", contents: [
        { type: "box", layout: "horizontal", alignItems: "center", contents: [
          { type: "text", text: "2. 逐字稿", weight: "bold", size: "sm", color: C.ink, flex: 0 },
          url ? { type: "text", text: "開啟 Google 文件 ›", size: "sm", color: C.brand, weight: "bold", align: "end", action: { type: "uri", label: "開啟逐字稿", uri: url } }
              : { type: "text", text: "留在小幫手 30 天，可直接問", size: "xs", color: C.sub, align: "end", wrap: true }] },
        { type: "separator", color: C.line },
        { type: "text", text: "3. 是否需要提醒？", weight: "bold", size: "sm", color: C.ink }] },
      footer: { type: "box", layout: "horizontal", spacing: "sm", paddingAll: "14px", paddingTop: "0px", contents: [
        { type: "button", style: "primary", color: C.brand, height: "sm", flex: 3, action: { type: "postback", label: "要，設提醒", data: "txr:yes:" + txId, displayText: "要，幫我設提醒" } },
        { type: "button", style: "secondary", color: "#EEF2F1", height: "sm", flex: 2, action: { type: "postback", label: "不用", data: "txr:no:" + txId, displayText: "不用提醒" } }] } },
  };
}
/* 報告存好後附的卡片：標題＋「開啟文件」按鈕（不貼一長串網址，也不會出現 Google 登入的預覽） */
export function docCard(title, url) {
  return {
    type: "flex", altText: "文件：" + String(title).slice(0, 80),
    contents: { type: "bubble", size: "kilo",
      body: { type: "box", layout: "horizontal", paddingAll: "14px", spacing: "md", alignItems: "center", contents: [
        { type: "box", layout: "vertical", width: "36px", height: "36px", cornerRadius: "8px", backgroundColor: "#12524F", justifyContent: "center", contents: [{ type: "text", text: "文", color: "#FFFFFF", align: "center", weight: "bold" }] },
        { type: "box", layout: "vertical", contents: [
          { type: "text", text: String(title).slice(0, 60), weight: "bold", size: "sm", color: "#1F2937", wrap: true, maxLines: 2 },
          { type: "text", text: "Google 文件", size: "xs", color: "#6B7280" }] }] },
      footer: { type: "box", layout: "vertical", paddingAll: "14px", paddingTop: "0px", contents: [
        { type: "button", style: "primary", color: "#12524F", height: "sm", action: { type: "uri", label: "開啟文件", uri: url } }] } },
  };
}
/* 選群組的卡片：最可能的排第一（深綠），其他灰色 */
export function groupPicker(pid, groups, best) {
  return {
    type: "flex", altText: "要發到哪個群組？",
    contents: { type: "bubble", size: "kilo",
      body: { type: "box", layout: "vertical", paddingAll: "14px", spacing: "sm", contents: [
        { type: "text", text: "要發到哪個群組？", weight: "bold", size: "sm", color: "#12524F" },
        { type: "text", text: "點了才會設定，設定好會回報。", size: "xs", color: "#6B7280", wrap: true }] },
      footer: { type: "box", layout: "vertical", spacing: "sm", paddingAll: "14px", paddingTop: "0px", contents: groups.slice(0, 10).map(g => ({
        type: "button", style: g.id === best ? "primary" : "secondary", color: g.id === best ? "#12524F" : "#EEF2F1", height: "sm",
        action: { type: "postback", label: g.name.slice(0, 20), data: `grp:${pid}:${g.id}`, displayText: "發到「" + g.name.slice(0, 30) + "」" } })) } },
  };
}
export const say = label => ({ type: "message", label: label.slice(0, 20), text: label });
export const postback = (label, data, displayText) => ({ type: "postback", label: label.slice(0, 20), data, displayText: displayText || label });
/* 自我介紹／「說明」卡片：群組版（要 @我）和私訊版（直接說、完整 Claude 模式） */
export function helpCard(group, { keepDays = 30, join = false, split = false } = {}) {
  const C = { brand: "#12524F", ink: "#1F2937", sub: "#6B7280", soft: "#EEF2F1", line: "#E5E7EB" };
  const items = group ? [
    ["交辦與提醒", "「週五前小陳交報價單」我會記成待辦，到期 @他，做完按已完成"],
    ["整理討論", "「整理今天的討論」「剛剛說的交期是哪天？」"],
    ["會議錄音", "回覆那段錄音 @我「整理一下」：重點＋逐字稿文件"],
    ["檔案與連結", "照片、PDF、Excel、Word、Google 文件連結都能讀"],
    ["報表與查資料", "廣告報表算 CTR、ROAS；平台政策查官方來源"],
    ["每週回顧", "「這週回顧」整理決定、完成和逾期的事"],
    ...(split ? [["拆帳單", "回覆帳單照片說「拆帳」，我讀完給你拆帳表單"]] : []),
  ] : [
    ["什麼都能問", "私訊我就是完整的 AI 助理：寫作、分析、翻譯、算數"],
    ["提醒與待辦", "「明天 9 點提醒我回電王會計」"],
    ["會議錄音", "直接傳錄音，我轉成逐字稿並整理重點"],
    ["檔案與連結", "照片、PDF、Excel、Word、Google 文件連結都能讀"],
    ["排到群組", "「明天 9 點在廣告群提醒 Amy 交報表」"],
  ];
  const row = ([t, d], i) => ({ type: "box", layout: "horizontal", spacing: "md", contents: [
    { type: "box", layout: "vertical", width: "22px", height: "22px", cornerRadius: "11px", backgroundColor: C.soft, justifyContent: "center", flex: 0,
      contents: [{ type: "text", text: String(i + 1), size: "xxs", color: C.brand, weight: "bold", align: "center" }] },
    { type: "box", layout: "vertical", contents: [
      { type: "text", text: t, size: "sm", weight: "bold", color: C.ink },
      { type: "text", text: d, size: "xs", color: C.sub, wrap: true }] }] });
  const btn = (label, text, primary) => ({ type: "button", height: "sm", style: primary ? "primary" : "secondary", color: primary ? C.brand : C.soft,
    action: { type: "message", label, text } });
  return {
    type: "flex", altText: group ? "小幫手：有事 @我，像跟同事講話一樣就好" : "小幫手：有事直接說就好",
    contents: { type: "bubble", size: "mega",
      header: { type: "box", layout: "vertical", backgroundColor: C.brand, paddingAll: "16px", contents: [
        { type: "text", text: join ? "大家好，我是小幫手" : "小幫手可以幫你", color: "#FFFFFF", weight: "bold", size: "lg" },
        { type: "text", text: group ? "有事 @小幫手，像跟同事講話一樣就好" : "有事直接說，不用指令", color: "#CFE3E1", size: "xs", margin: "sm", wrap: true }] },
      body: { type: "box", layout: "vertical", paddingAll: "16px", spacing: "lg", contents: [
        ...items.map(row),
        { type: "separator", color: C.line },
        { type: "text", text: group ? `群組訊息我會記 ${keepDays} 天，之後可以隨時問我。不想被記錄，@我 說「不要記錄我」。` : "我記得這段私訊最近一週聊過的內容。", size: "xxs", color: C.sub, wrap: true }] },
      footer: { type: "box", layout: "horizontal", spacing: "sm", paddingAll: "16px", paddingTop: "0px", contents: group
        ? [btn("整理今天討論", "/總結", true), btn("看待辦", "/待辦", false)]
        : [btn("看待辦", "待辦", true), btn("我的提醒", "我有哪些提醒？", false)] } },
  };
}
/* 群組裡有人說「我明天交」：私訊（或在群組裡）問他要不要加成待辦 */
export function commitCard(id, { task, due, where, quote }) {
  const C = { brand: "#12524F", ink: "#1F2937", sub: "#6B7280", soft: "#EEF2F1" };
  return {
    type: "flex", altText: "要加成待辦嗎？" + String(task).slice(0, 60),
    contents: { type: "bubble", size: "kilo",
      body: { type: "box", layout: "vertical", paddingAll: "14px", spacing: "sm", contents: [
        { type: "text", text: "要加成待辦嗎？", weight: "bold", size: "sm", color: C.brand },
        { type: "text", text: String(task).slice(0, 120), size: "sm", color: C.ink, wrap: true, weight: "bold" },
        ...(due ? [{ type: "text", text: "期限 " + due, size: "xs", color: C.ink }] : []),
        { type: "text", text: `${where ? "在「" + where + "」" : ""}你說：「${String(quote).slice(0, 60)}」`, size: "xs", color: C.sub, wrap: true },
        { type: "text", text: "加了會在前一天 16:00 和到期時提醒你。", size: "xxs", color: C.sub, wrap: true }] },
      footer: { type: "box", layout: "horizontal", spacing: "sm", paddingAll: "14px", paddingTop: "0px", contents: [
        { type: "button", style: "primary", color: C.brand, height: "sm", flex: 3, action: { type: "postback", label: "加入待辦", data: "cm:yes:" + id, displayText: "加入待辦" } },
        { type: "button", style: "secondary", color: C.soft, height: "sm", flex: 2, action: { type: "postback", label: "不用", data: "cm:no:" + id, displayText: "不用" } }] } },
  };
}
