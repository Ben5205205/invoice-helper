// POST /api/line/webhook — LINE 官方帳號 Webhook（群組小助理，每個人都能用）。
// 先回 200 給 LINE，再在背景處理；所有回覆都用回覆權杖（不計每月則數）。
import { vendorReply } from "../../../lib/orders.js";
import { toBlocks } from "../../../lib/files.js";
import { verifySignature, signBody, lineClient, lineHooks, quoting, branded, senderOf, textMessage, say, postback, meetingCard, docCard, groupPicker, helpCard } from "../../../lib/line.js";
import { watchCommit, settleCommit } from "../../../lib/commit.js";
import { splitOn, splitMode, looksLikeBill, startSplit, askMessages, openSplit, splitPostback, splitToken, formLink, sameBill, redoMessages, replyCard, doneElsewhere, elsewhereMessages, elsewhereAfterRead, combineCmd, combinedForChat, elsewhereArrive, noteImage, noteImages, markImage, decideBurst, burstMessages, flushBurst, pickMessages, quoteBill, billLabel, rememberQuote } from "../../../lib/split.js";
import { chat, member, isGroup, kv, rid, personaOf, rememberSent, quotedBot, when, applyGroupPick, todoText, completeByText, KEEP_DAYS, HELP_GROUP, HELP_USER, JOIN_NOTICE } from "../../../lib/assistant.js";
import { gas, getBook, saveBook, admins, isAdmin, settlePending } from "../../../lib/books.js";
import { buildReport, reportText, recordPush } from "../../../lib/usage.js";
import { adminFor, decisionCard, newDecision, toAdmin, watchAdmin } from "../../../lib/escalate.js";
import { normStore, facts, sampleCard } from "../../../lib/billstats.js";
import { isPrivate, archive, addPending, saveCmd, savePending, fileMessages, sharedChat } from "../../../lib/vault.js";
import { staffOn, watchStaff } from "../../../lib/staffing.js";
import { rosterOn, sheetLink, startRoster, goRoster } from "../../../lib/roster.js";
import { callsName, stripName, isForBot, buildProfile } from "../../../lib/address.js";
import { storeListText } from "../../../lib/stores.js";
import { rankCmd, rankMessages } from "../../../lib/guests.js";
import { setOwner } from "../../bo/index.js";
import { handleMiao } from "../../../lib/miao.js";
import { boostOn, autoRead, interjectOn, shouldInterject, interjectAsk } from "../../../lib/boost.js";
import { isAudioName, transcribe, saveTranscript, recordTranscribe, budgetLeft, findTranscripts, MAX_AUDIO } from "../../../lib/audio.js";

const AUDIO_ASK = "（請整理這段錄音。第一行寫「1. 重點」，下面先一句話說這是什麼會議或在談什麼，再條列重點；有決定、待辦（誰／做什麼／何時）就在重點裡標明，沒有就省略。明確的待辦（有人、有事）直接用 add_todos 加入。有適合提醒的時間點（會議、截止日）就在最後一行寫「可提醒：」列出建議的時間和事項，但不要問要不要設。不要寫「2. 逐字稿」「3. 是否需要提醒」，也不要貼逐字稿或連結：這兩項系統會用卡片和按鈕附在下面。）";
const VIDEO_ASK = "（使用者傳來一支影片。上面附了影片封面（第一個畫面）和語音逐字稿；你看不到中間的畫面，回答時要說清楚是根據封面和聲音判斷的。先說影片在講什麼；如果是廣告或宣傳影片，評估開頭三秒的吸引力、主要訊息、CTA，給具體的改進建議。）";
const REMIND_ASK = "（使用者在會議錄音整理的卡片上按了「要，設提醒」。依你剛剛那則整理裡「可提醒」的建議設好提醒：會議照開會提醒的規則（前一天 18:00 請大家先提出要討論的事項＋會議前 30 分鐘，都用 set_reminder、auto=true）；有人要完成的事（截止日）用 add_todos 加成待辦，系統會自動在前一天和到期時提醒，對話紀錄裡已經加過的待辦不要重複加；已經過了的時間跳過。設完用「時間＋內容」簡短列出。沒有可提醒的事就直接說沒有，問他要提醒什麼。）";

const DM_CLOSED = "小幫手目前只在工作群組裡使用，私訊不開放。有事請在群組裡 @小幫手。";
const GROUP_CHIPS = [];
const USER_CHIPS = [];

// 田伯光（Ben 12/26 帳號換人）的開場白：進新群組、有新成員加入。只打招呼，不介紹功能；工作群也會用到，所以不開玩笑
const JOIN_GREETS = ["大家好，在下田伯光，江湖人稱「萬里獨行」。往後有事，喊一聲「田兄」就行。", "各位好，田某來了，請多指教。有事叫一聲「田伯光」，辦事包快。", "大家好，我是田伯光。有什麼要幫忙的，喊我一聲「伯光」便是。"];
const WELCOME_GREETS = ["歡迎！在下田伯光，有事喊一聲「田兄」就行。", "歡迎加入，我是田伯光，往後請多指教。", "新朋友好，田某在此。有事叫我一聲「伯光」。"];
const pickGreet = list => list[Math.floor(Math.random() * list.length)];

export async function onRequestPost({ request, env, waitUntil }) {
  const body = await request.text();
  // 兩個帳號共用這個入口：簽章對得上小幫手就是小幫手，對得上拆帳喵（/api/line/miao 也指到這裡）就是拆帳喵
  const sig = request.headers.get("x-line-signature");
  const bot = (await verifySignature(env.LINE_CHANNEL_SECRET, body, sig)) ? "main"
    : env.MIAO_CHANNEL_SECRET && (await verifySignature(env.MIAO_CHANNEL_SECRET, body, sig)) ? "miao" : null;
  if (!bot) return new Response("bad signature", { status: 401 });
  let events = [];
  try { events = JSON.parse(body).events || []; } catch (e) { return new Response("bad json", { status: 400 }); }
  const origin = new URL(request.url).origin;
  // 有排隊服務（Cloudflare Queues）時：先排隊、立刻回 LINE；排隊服務再把同一包（含 LINE 簽章）送回來，
  // 這時連線會一直開著，可以慢慢想（最多 15 分鐘），不受「回覆後只剩 30 秒」的限制。
  lineHooks.sent = (res, msgs) => rememberSent(env.DB, res, msgs);   // 小幫手傳出的每則訊息都記下來，之後被引用才看得到
  lineHooks.senderFor = to => senderOf(env.DB, to);   // 有換名字的群組（例如「小孔明」），推播也用新名字
  const fromQueue = request.headers.get("x-from-queue") === "1";
  // 照片一收到就先記下來（排隊處理是一張一張來的，這樣才知道「同一批貼了幾張」）
  if (bot === "main") await noteImages(env.DB, events).catch(() => {});
  if (!fromQueue && env.JOBS && events.length) {
    try { await env.JOBS.send({ body, sig: request.headers.get("x-line-signature") }); return new Response("queued"); }
    catch (e) { console.log("queue send failed, handling inline", e.message); }
  }
  const runEnv = fromQueue ? { ...env, LONG_RUN: "1" } : env;
  const one = ev => (bot === "miao" ? handleMiao(runEnv, ev, origin) : handle(runEnv, ev, origin)).catch(e => console.log("line event error", e.stack || e.message));
  // 一次送來好幾張照片（例如同時貼兩張帳單）：一起處理，才看得出是「同時貼了好幾張」；其他訊息照順序
  const allImages = events.length > 1 && events.every(ev => ev.type === "message" && ev.message?.type === "image");
  const work = allImages ? Promise.all(events.map(one)) : (async () => { for (const ev of events) await one(ev); })();
  if (fromQueue || !waitUntil) await work; else waitUntil(work);
  return new Response("ok");
}

export async function forgetChat(db, chatId) {
  for (const t of ["line_msgs", "line_members", "line_todos", "line_reminders", "line_history", "line_pending", "line_books", "line_digests"])
    await db.prepare(`DELETE FROM ${t} WHERE chat_id=?`).bind(chatId).run();
}

async function handle(env, ev, origin) {
  const db = env.DB, src0 = ev.source || {};
  const chat0 = src0.groupId || src0.roomId || src0.userId;
  // 中間有別的訊息插進來才引用對方那則；有換名字的群組，回覆用新名字
  const line = branded(quoting(lineClient(env.LINE_CHANNEL_TOKEN), ev, db, chat0), await senderOf(db, chat0));
  if (ev.webhookEventId) {
    const r = await db.prepare("INSERT OR IGNORE INTO line_events(id,ts) VALUES(?,?)").bind(ev.webhookEventId, Date.now()).run();
    if ((r.meta?.changes ?? 1) === 0) return;
  }
  const src = ev.source || {};
  const chatId = src.groupId || src.roomId || src.userId;
  const userId = src.userId;
  if (!chatId) return;
  const group = isGroup(chatId);
  const priv = group && (await isPrivate(db, chatId));   // 只有 Ben 和小幫手的私人助理群：不用 @、照片檔案自動存檔
  const chips = group ? GROUP_CHIPS : USER_CHIPS;
  const reply = (text, quick = chips) => ev.replyToken ? line.reply(ev.replyToken, [textMessage(text, quick)]).catch(e => console.log("reply failed", e.message)) : null;

  switch (ev.type) {
    case "x-speak":   // 主站自己排進隊伍的主動開口（只有主站簽得出這個簽章）
      if (group && env.LONG_RUN === "1") await speakUp(env, db, chatId, String(ev.ask || ""), String(ev.logText || "（主動出擊）"), origin);
      return;
    case "join": {
      // 只有 Ben（管理員）在的群組才留下：LINE 不會告訴我們是誰邀請的，所以看管理員在不在群組裡
      const adms = await admins(db);
      let inside = !adms.length;
      for (const a of adms) { if (inside) break; for (let i = 0; i < 2 && !inside; i++) inside = (await line.isMember(chatId, a)) === true; }
      if (!inside) {
        console.log("join refused: admin not in", chatId);
        if (ev.replyToken) await line.reply(ev.replyToken, [textMessage("小幫手目前只在指定的工作群組使用，先離開了。")]).catch(() => null);
        await (chatId.startsWith("R") ? line.leaveRoom(chatId) : line.leaveGroup(chatId));
        return forgetChat(db, chatId);
      }
      const n = await line.groupName(chatId);
      if (n) await kv.set(db, "name:" + chatId, n);
      // Ben 事先交代好的群組設定（照群組名稱）：一進群組就套用，例如全開模式、愛聊天的插話方式
      const pre = n ? await kv.json(db, "autoset:" + n.replace(/\s+/g, ""), null) : null;
      if (pre && typeof pre === "object") for (const [k, v] of Object.entries(pre)) if (/^(boost|ij:style|ij:off|persona|talkall|split:on|roster:on|sender|men)$/.test(k)) await kv.set(db, k + ":" + chatId, typeof v === "string" ? v : JSON.stringify(v));
      // 新群組預設全開模式（最強模型、記得久、會自己插話；Ben 12/21：不在乎費用，把事做好）
      if (!(pre && typeof pre === "object" && "boost" in pre) && (await kv.get(db, "boost:" + chatId)) === null) await kv.set(db, "boost:" + chatId, "1");
      // 進群組只打招呼，不介紹功能；事先設好名字（例如「小孔明」）和開場白的群組，用新名字講開場白
      if (!ev.replyToken) return null;
      return branded(line, await senderOf(db, chatId)).reply(ev.replyToken, [textMessage(pre?.greet ? String(pre.greet) : pickGreet(JOIN_GREETS), chips)]).catch(e => console.log("reply failed", e.message));
    }
    case "leave": return forgetChat(db, chatId);
    case "memberJoined": { const s = await senderOf(db, chatId); return reply(s ? pickGreet(WELCOME_GREETS).replace(/小幫手/g, s.name) : pickGreet(WELCOME_GREETS)); }
    case "memberLeft":
      for (const m of ev.left?.members || []) await db.prepare("DELETE FROM line_members WHERE chat_id=? AND user_id=?").bind(chatId, m.userId).run();
      return;
    case "follow":
      // 只有管理員能用私訊；其他人加了好友也只回一句（LINE 沒辦法禁止別人加好友）
      if (!(await isAdmin(db, userId)) && (await admins(db)).length) return reply(DM_CLOSED, []);
      return ev.replyToken ? line.reply(ev.replyToken, [helpCard(false, { join: true })]).catch(() => reply("嗨，我是小幫手。" + HELP_USER)) : null;
    case "unfollow": return;
    case "postback": {
      const d = String(ev.postback?.data || "");
      if (!group && !/^cm:/.test(d) && !(await isAdmin(db, userId)) && (await admins(db)).length) return;   // 私訊只給管理員
      if (group) await watchAdmin(env, db, { chatId, userId, name: "", text: "" }).catch(() => null);
      if (d === "wipe:" + chatId) { await forgetChat(db, chatId); return reply("好，這個群組的紀錄、待辦和提醒都清掉了。"); }
      if (d === "keep") return reply("好，不清。");
      if (d === "split:no") return;
      const gp = d.match(/^grp:(\w+):([CR]\w+)$/);
      if (gp) return reply(await applyGroupPick(env, db, { pid: gp[1], groupId: gp[2], userId, isAdmin: await isAdmin(db, userId) }));
      // 名冊確認卡：確定製作／取消（開了名冊的群組，大家都可以按；12/9）
      const ro = d.match(/^roster:(go|no):(\w+)$/);
      if (ro) {
        if (group && !(await rosterOn(db, chatId))) return;   // 沒開名冊的群組（朋友群、娛樂群，Ben 12/24）：舊卡片按了也不理、不回話
        if (!group && !(await isAdmin(db, userId))) return reply("名冊只有 Ben 能確定。");
        if (ro[1] === "no") { await db.prepare("UPDATE line_roster_jobs SET status='cancelled', updated=? WHERE id=? AND chat_id=? AND status='draft'").bind(Date.now(), ro[2], chatId).run(); return reply("好，這份名冊取消。"); }
        return reply(await goRoster(env, db, { chatId, id: ro[2] }));
      }
      const ad = d.match(/^adm:(ok|all|no):(\w+)$/);
      if (ad) return reply(await adminDecision(env, db, line, chatId, userId, ad[2], ad[1]));
      const tr = d.match(/^txr:(yes|no):(\w+)$/);
      if (tr) return remindButton(env, db, line, ev, chatId, userId, tr[2], tr[1] === "yes", origin, chips, reply);
      if (d.startsWith("sp:")) {
        const out = await splitPostback(env, db, { chatId, userId, data: d, isAdmin: await isAdmin(db, userId), origin });
        return out && ev.replyToken ? line.reply(ev.replyToken, out).catch(e => console.log("split reply failed", e.message)) : null;
      }
      const cm = d.match(/^cm:(yes|no):(\w+)$/);
      if (cm) return reply(await settleCommit(db, { id: cm[2], userId, yes: cm[1] === "yes" }));
      const dn = d.match(/^done:([0-9a-f]{4})$/);
      if (dn) return reply(await doneByButton(db, line, chatId, userId, dn[1]));
      const m = d.match(/^(ok|no):(\w+)$/);
      if (m) {
        const nm = group ? (await member(db, line, chatId, userId)).name : "你";
        return reply(await settlePending(env, db, chatId, userId, m[2], m[1] === "ok", nm));
      }
      return;
    }
    case "message": break;
    default: return;
  }

  const msg = ev.message || {};
  // 私訊只給管理員：其他人只能用「管理員代碼」（新增管理員用），其餘一律回一句
  if (!group && (await admins(db)).length && !(await isAdmin(db, userId)) && !(msg.type === "text" && /^管理員代碼\s*\d{6}$/.test((msg.text || "").trim()))) return reply(DM_CLOSED, []);
  const who = group ? await member(db, line, chatId, userId) : { name: (await line.name(chatId, userId).catch(() => null)) || "你", optout: 0 };
  // 有人找管理員：3 小時沒回就再 @ 他一次（管理員自己在群組說話就算回了）
  if (group) await watchAdmin(env, db, { chatId, userId, name: who.name, text: msg.type === "text" ? msg.text : "", mentionees: msg.mention?.mentionees }).catch(e => console.log("watchAdmin", e.message));

  if (msg.type !== "text") {
    const audio = msg.type === "audio" || (msg.type === "file" && isAudioName(msg.fileName));
    const video = msg.type === "video" || (msg.type === "file" && /\.(mp4|mov|m4v|webm)$/i.test(msg.fileName || ""));
    if (group) {
      // 錄音只記下來不自動轉（要轉：回覆那段錄音 @我，或說「整理剛剛的錄音」），免得每則語音都花錢
      if (video && !who.optout) await record(db, chatId, userId, who.name, `［傳了影片${msg.duration ? "，約 " + Math.max(1, Math.round(msg.duration / 60e3)) + " 分鐘" : ""}${msg.fileName ? "：" + msg.fileName : ""}］`, "video:" + msg.id);
      else if (audio && !who.optout) await record(db, chatId, userId, who.name, `［傳了錄音${msg.duration ? "，約 " + Math.max(1, Math.round(msg.duration / 60e3)) + " 分鐘" : ""}${msg.fileName ? "：" + msg.fileName : ""}］`, "audio:" + msg.id);
      else if (msg.type === "image" && !who.optout) await record(db, chatId, userId, who.name, "［傳了一張照片］", msg.id);
      // 帳單不再自動判斷：要拆帳時，回覆（引用）帳單照片說「拆帳」才拆（Ben 12/1）
      if (msg.type === "file" && !who.optout) await record(db, chatId, userId, who.name, `［傳了檔案：${msg.fileName || "檔案"}］`, "file:" + msg.id);
      // 全開模式：不是帳單的照片、還有檔案，先讀過記重點（不回話），之後 @ 問就知道內容
      if ((msg.type === "image" || (msg.type === "file" && !audio && !video)) && !who.optout && !priv && env.ANTHROPIC_API_KEY && (await boostOn(db, chatId)) && (await budgetLeft(env, db))) {
        await autoRead(env, db, line, chatId, msg).catch(e => console.log("auto read", e.message));
        return;
      }
      // 私人助理群：照片、檔案先記著不存、不回；老闆說「存 標題」才存
      if (priv && ["image", "file", "audio", "video"].includes(msg.type)) { await addPending(db, chatId, { id: msg.id, type: msg.type, fileName: msg.fileName || "", ts: ev.timestamp || Date.now() }); return; }
      return;   // 群組裡的貼圖、照片、錄音不回應
    }
    // 私訊傳照片、檔案：先記著不回話（回覆那張照片再說要做什麼：拆帳、記帳、看內容、「存 標題」存雲端）
    if (msg.type === "image" || (msg.type === "file" && !audio && !video)) {
      const fn = msg.fileName || "檔案";
      await record(db, chatId, userId, who.name, msg.type === "image" ? "［傳了一張照片］" : `［傳了檔案：${fn}］`, msg.type === "image" ? msg.id : "file:" + msg.id);
      await addPending(db, chatId, { id: msg.id, type: msg.type, fileName: msg.fileName || "", ts: ev.timestamp || Date.now() });
      return;
    }
    if (video) return answer({ env, db, line, ev, chatId, userId, userName: who.name, origin, chips }, VIDEO_ASK, "（傳了影片）", { id: msg.id, name: msg.fileName || "", video: true, duration: msg.duration, file: msg.type === "file" });
    if (audio) return answer({ env, db, line, ev, chatId, userId, userName: who.name, origin, chips }, AUDIO_ASK, "（傳了錄音）", { id: msg.id, name: msg.fileName || "", audio: true, duration: msg.duration });
    if (msg.type === "image") return answer({ env, db, line, ev, chatId, userId, userName: who.name, origin, chips }, "（使用者傳來一張照片，請說明內容；如果是文件或公文，整理重點和要注意的期限。）", "（傳了一張照片）", { id: msg.id, name: "照片.jpg" });
    if (msg.type === "file") return answer({ env, db, line, ev, chatId, userId, userName: who.name, origin, chips }, `（使用者傳來檔案「${msg.fileName}」，整理重點；如果有期限、金額或要處理的事，列出來。）`, `（傳了檔案：${msg.fileName}）`, { id: msg.id, name: msg.fileName || "" });
    return reply(msg.type === "sticker" ? "👍" : "這個我還看不懂，打字跟我說吧。");
  }

  const raw = msg.text || "";
  const self = (msg.mention?.mentionees || []).filter(m => m.isSelf);
  // 拿掉 @小助理 本身，剩下的才是要問的內容
  let text = raw;
  for (const m of [...self].sort((a, b) => b.index - a.index)) text = text.slice(0, m.index) + text.slice(m.index + m.length);
  // 電腦版 LINE 常常 @ 不到官方帳號：打字寫「@小幫手」也算在叫它（真正的 @ 已經在上面拿掉了）
  const typedAt = /[@＠]\s?(小幫手|小孔明|孔明|馬康敏|馬夫人|康敏|田伯光|伯光|田兄)/.test(text);
  if (typedAt) text = text.replace(/[@＠]\s?(小幫手|小孔明|孔明|馬康敏|馬夫人|康敏|田伯光|伯光|田兄)/g, "");
  text = text.trim();
  const command = text.startsWith("/") || text.startsWith("／") ? text.replace(/^[/／]\s*/, "") : null;
  let addressed = !group || priv || self.length > 0 || typedAt || command !== null;   // @小幫手、按鈕送出的「/」指令；下面再判斷沒 @ 但是在跟它說話的

  // 群組裡的一般訊息只記錄，不回應
  if (group && !who.optout && !(command && /^(不要記錄我|恢復記錄|清除紀錄)$/.test(command))) await record(db, chatId, userId, who.name, raw, null, msg.id);   // 記訊息代碼：之後有人引用這句，小幫手才知道引用的是什麼
  if (group) await vendorReply(env, db, line, chatId, userId, who.name, text).catch(e => console.log("vendor reply", e.message));
  // 沒叫小幫手、但說了自己要做的事（「我明天交報價」）：私訊問他要不要加成待辦
  // 疏文人員管理群：排班、工作表現不用 @，看懂就記下來並貼排班卡
  const staff = group && (await staffOn(db, chatId));
  const staffCmd = /^(開啟|啟用|關閉|停用)人員管理$/.test(text.replace(/[。！!～~\s]+$/g, ""));
  // 回覆的是照片／檔案（例如「這張圖是法會日期，幫忙新增」）：交給一般對話，它看得到圖片，也能用新增法會的工具
  const quotesMedia = !!msg.quotedMessageId && !!(await db.prepare("SELECT 1 FROM line_msgs WHERE chat_id=? AND media IN (?,?,?,?) LIMIT 1").bind(chatId, msg.quotedMessageId, "file:" + msg.quotedMessageId, "audio:" + msg.quotedMessageId, "video:" + msg.quotedMessageId).first());
  // 貼試算表連結、或回覆名冊確認卡：是做名冊，不是排班
  const rosterTalk = /(拆|分)成?.{0,4}[份分]|名冊|唱名|順序|第一份|多\s*\d+\s*個名字|公司.{0,4}算/.test(raw) && !/(開啟|打開|啟用|關閉|關掉|停用)名冊/.test(raw);
  const rosterMsg = group && (!!sheetLink(raw) || rosterTalk || (!!msg.quotedMessageId && !!(await kv.get(db, "roster:card:" + msg.quotedMessageId))));
  if (staff && !who.optout && command === null && !staffCmd && !quotesMedia && !rosterMsg) { if (await watchStaff(env, db, line, { chatId, userId, name: who.name, text: raw.replace(/[@＠]\s?小幫手/g, "").trim(), replyToken: ev.replyToken, ts: ev.timestamp || Date.now(), quotedId: msg.quotedMessageId || null }).catch(e => { console.log("watchStaff", e.message); return false; })) return; }
  // 疏文法會名冊：開了名冊的群組，有人貼試算表連結（或回覆確認卡修改）不用 @（Ben 和同事都可以，12/9）
  if (group && command === null && !who.optout && (await rosterOn(db, chatId))) {
    const link = sheetLink(raw);
    let qj = msg.quotedMessageId ? await kv.get(db, "roster:card:" + msg.quotedMessageId) : null;
    // 沒回覆卡片、但在講名冊（拆份、改順序）：套用這個群組 12 小時內最近的那份名冊
    if (!link && !qj && !msg.quotedMessageId && rosterTalk) {
      const last = await db.prepare("SELECT id FROM line_roster_jobs WHERE chat_id=? AND updated>? ORDER BY updated DESC LIMIT 1").bind(chatId, Date.now() - 12 * 3600e3).first();
      if (last) qj = last.id;
    }
    if (link || qj) {
      await line.loading(chatId, 60).catch(() => {});
      return startRoster(env, db, line, { chatId, userId, text: raw.replace(/https?:\/\/\S+/g, "").replace(/[@＠]\s?小幫手/g, "").trim(), link, replyToken: ev.replyToken, quotedJob: link ? null : qj });
    }
  }
  // 沒 @ 也聽得懂：A 回覆小幫手的訊息、B 開頭叫「小幫手」、C 剛跟它講完接著說／依上下文看出是在問它（廠商群組只認 A、B）
  if (group && !addressed && !who.optout) {
    if (callsName(text)) { addressed = true; text = stripName(text); }
    else if (msg.quotedMessageId && (await quotedBot(db, msg.quotedMessageId))) addressed = true;
    else if (!(await kv.json(db, "flows", []).catch(() => [])).some(f => f.notify === chatId)
      && (await isForBot(env, db, { chatId, userId, name: who.name, text, ts: ev.timestamp || Date.now(), isAdmin: await isAdmin(db, userId) }))) addressed = true;
  }
  // 「每句都要反應」的群組（Ben 設定）：沒叫它也當成在跟它說話；只是「好／收到」這類就不理，AI 判斷不用回時會回［略過］
  let passive = false;
  if (group && !addressed && !who.optout && command === null && (await kv.get(db, "talkall:" + chatId)) === "1" && !/^(好|好的|好喔|好唷|ok|okay|收到|了解|瞭解|謝謝|感謝|嗯+|喔+|哦+|哈+|讚|👍|🙏|～|~)[!！。.～~\s]*$/i.test(text)) { addressed = true; passive = true; }
  if (group && !addressed && !who.optout) await watchCommit(env, db, line, { chatId, userId, name: who.name, text: raw, replyToken: ev.replyToken, chatName: await kv.get(db, "name:" + chatId) }).catch(e => console.log("watchCommit", e.message));
  // 全開模式的群組：沒人叫它，但說法不合邏輯、講不聽、氣氛僵了，可以自己出面（Ben 說「關閉插話」就不會）
  if (group && !addressed && !who.optout && command === null && !priv && (await interjectOn(db, chatId)) && (await budgetLeft(env, db))) {
    const d = await shouldInterject(env, db, { chatId, name: who.name, text: raw, ts: ev.timestamp || Date.now(), isAdmin: await isAdmin(db, userId) });
    if (d) return answer({ env, db, line, ev, chatId, userId, userName: who.name, origin, chips: undefined, rawText: raw }, interjectAsk(who.name, raw, d), "（主動出面）");
  }
  if (!addressed) return;

  // ---- 快速指令（不用 AI、不計費）----
  const c = command ?? text;
  // 孔明損友版的群組：不亮功能表，讓它自己用角色的口吻打太極（Ben：不要讓大家知道它會做什麼、不會做什麼）
  if (/^(說明|help|怎麼用|使用說明|你會什麼|你會做什麼|功能|\?|？)$/i.test(c) && !(group && ["zhugeroast", "kangmin", "tian"].includes(personaOf(await kv.get(db, "persona:" + chatId)))))
    return ev.replyToken ? line.reply(ev.replyToken, [helpCard(group, { keepDays: KEEP_DAYS, split: group && (await splitOn(db, chatId)) })]).catch(() => reply(group ? HELP_GROUP : HELP_USER)) : null;
  if (/^(店家(清單|列表|資料)|所有店家|有哪些店[?？]?)$/.test(c)) return reply(await storeListText(db));
  if (combineCmd(c) && ev.replyToken) { const cc = await combinedForChat(db, chatId, origin).catch(() => null); if (cc) return line.reply(ev.replyToken, [cc]).catch(e => console.log("combine", e.message)); }
  if (rankCmd(c) && ev.replyToken) return line.reply(ev.replyToken, await rankMessages(db, { chatId, all: !group && (await isAdmin(db, userId)), which: rankCmd(c) })).catch(e => console.log("rank", e.message));
  if (/^(待辦(清單|事項)?|有哪些待辦[?？]?)$/.test(c)) return reply(await todoText(db, chatId), await todoChips(db, chatId));
  if (/^完成\s*[0-9a-f]{4}/i.test(c)) return reply(await completeByText(db, chatId, c));
  if (group && /^(請)?(不要|別|停止)(再)?(記錄|紀錄)我(的訊息)?$/.test(c)) {
    await db.prepare("UPDATE line_members SET optout=1 WHERE chat_id=? AND user_id=?").bind(chatId, userId).run();
    await db.prepare("DELETE FROM line_msgs WHERE chat_id=? AND user_id=?").bind(chatId, userId).run();
    return reply(`好，${who.name}，之後不會記錄你的訊息，之前的也刪了。要恢復跟我說一聲。`);
  }
  if (group && /^(恢復|重新)(記錄|紀錄)(我)?$/.test(c)) {
    await db.prepare("UPDATE line_members SET optout=0 WHERE chat_id=? AND user_id=?").bind(chatId, userId).run();
    return reply(`好，${who.name}，你的訊息會再開始記錄。`);
  }
  if (group && /^(清除|刪除|清空)(群組|這裡的|所有)?(聊天)?(紀錄|記錄)$/.test(c)) return reply("要清掉這個群組的聊天紀錄、待辦和提醒嗎？清了就救不回來。", [postback("清除", "wipe:" + chatId, "清除"), postback("不要", "keep", "不要")]);
  if (c === "不用") return reply("好。");
  // ---- 記帳確認（打字也可以）----
  if (/^(確認|取消)(記帳)?$/.test(c)) {
    const p = await db.prepare("SELECT id FROM line_pending WHERE chat_id=? AND user_id=? AND status='open' AND kind='rows' ORDER BY created DESC LIMIT 1").bind(chatId, userId).first();
    if (p) return reply(await settlePending(env, db, chatId, userId, p.id, c.startsWith("確認"), who.name));
  }
  // ---- 管理員：本月用量 ----
  // 只有很明確在問「目前花多少」才直接給數字；問來源、平台、為什麼、或是引用某則訊息在問，交給 AI
  if (!group && !msg.quotedMessageId && c.length <= 20 && /(用量|花費|開銷|費用|花了多少|花多少|token)/i.test(c) && !/記帳|報價|運費|單價|什麼|甚麼|哪|誰|平台|怎麼|為什麼|如何|收取|來源|從哪|差|比較|\?|？/.test(c) && (await isAdmin(db, userId)))
    return reply(reportText(await buildReport(env, db, new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 7))).replace("開銷報表", "開銷（到目前為止）"));
  // ---- 管理員與記帳表 ----
  if (!group && c === "我是管理員") {
    const list = await admins(db);
    if (list.includes(userId)) return reply("你已經是管理員了。");
    if (list.length) return reply("已經有管理員了；需要的話請現有管理員私訊我「新增管理員」，再把代碼轉給你。");
    await kv.set(db, "admins", JSON.stringify([userId]));
    return reply("好，你是管理員了。費用快到上限、每月 1 號的開銷報表都會傳給你；想知道目前花多少直接問我。");
  }
  if (!group && c === "新增管理員" && (await isAdmin(db, userId))) {
    const code = Math.random().toString().slice(2, 8);
    await kv.set(db, "admincode", JSON.stringify({ code, exp: Date.now() + 10 * 60e3 }));
    return reply(`請把這段話轉給要當管理員的人，請他私訊我（10 分鐘內有效）：\n管理員代碼 ${code}`);
  }
  if (!group && /^管理員代碼\s*\d{6}$/.test(c)) {
    const want = await kv.json(db, "admincode", null), code = c.replace(/\D/g, "");
    if (!want || want.exp < Date.now() || want.code !== code) return reply("代碼不對或已過期。");
    const list = await admins(db); if (!list.includes(userId)) list.push(userId);
    await kv.set(db, "admins", JSON.stringify(list)); await kv.set(db, "admincode", "null");
    return reply("好，你是管理員了。");
  }
  if (group && /^(記帳表|紀錄表|記錄表)$/.test(c)) {
    const b = await getBook(db, chatId), kind = b?.type === "log" ? "紀錄表" : "記帳表";
    return reply(b ? `這個群組的${kind}：${b.name}\n${b.url}\n（要有 Google 共用權限才打得開）` : "這個群組還沒有表格，要的話 @我 說「設定紀錄表」或「設定記帳表」。");
  }
  if (group && /^(設定|取消)(記帳|紀錄|記錄)/.test(c)) {
    if (await isAdmin(db, userId)) return reply(await bookCommand(env, db, chatId, c, userId));
    // 不是管理員：直接 @管理員，附按鈕讓他決定
    const adm = await adminFor(env, db, chatId);
    const id = await newDecision(db, { chatId, userId, kind: "book", payload: { c }, summary: c });
    const kind = /紀錄|記錄/.test(c) ? "紀錄表" : "記帳表", ask = c.startsWith("取消") ? `取消這個群組的${kind}` : `幫這個群組設定${kind}`;
    const r = await toAdmin(env, db, { chatId, chatName: await kv.get(db, "name:" + chatId), adm, text: `${who.name} 想${ask}：「${c}」`, card: decisionCard(ask + "？", c, id, { yes: c.startsWith("取消") ? "取消" : "設定" }) });
    const head = textMessage(r.how === "none" ? "這個要設定的人確認，目前還沒有人能確認。" : `好，我請 ${adm.name} 確認一下。`);
    return ev.replyToken ? line.reply(ev.replyToken, [head, ...r.msgs].slice(0, 5)).catch(e => console.log("reply failed", e.message)) : null;
  }

  // ---- 拆帳 ----（「賬」「单」也算；說法放寬：啟動／開始／啟用、幫我拆帳…）
  const sc = c.replace(/賬/g, "帳").replace(/单/g, "單").replace(/[。！!～~\s]+$/g, "").replace(/^(請|幫我|麻煩)?/, "");
  // ---- 疏文人員管理 ----
  if (group && /^(開啟|啟用|關閉|停用)人員管理$/.test(sc)) {
    if (!(await isAdmin(db, userId))) return reply("這個只有 Ben 能設定。");
    if (/關閉|停用/.test(sc)) { await db.prepare("DELETE FROM line_kv WHERE k=?").bind("staff:on:" + chatId).run(); return reply("好，這裡不再自動記排班和表現。"); }
    await kv.set(db, "staff:on:" + chatId, "1");
    return reply("好，這裡開始管人員：大家貼排班、貼工作表現不用 @我，我會自動記下來、貼排班卡；說「排班」「表現統計」「法會」隨時看。");
  }
  // ---- 群組成員和關係：每天清晨自動整理；Ben 說「整理群組關係」馬上整理並列出來 ----
  if (group && /^(整理|更新|看看?)(一下)?(群組|這群)?(成員|關係|人物|人)(關係)?$/.test(sc)) {
    if (!(await isAdmin(db, userId))) return reply("這個只有 Ben 能用。");
    const p = await buildProfile(env, db, chatId).catch(e => { console.log("profile", e.message); return null; });
    if (!p) return reply("這裡的對話還太少，看不出大家的關係。");
    return reply("我目前的理解：\n" + p.members.map(m => `・${m.name}${m.gender && m.gender !== "?" ? "（" + m.gender + "）" : ""}${m.role ? "：" + m.role : ""}${m.notes ? "，" + m.notes : ""}`).join("\n") + (p.relations ? "\n" + p.relations : "") + (p.bot_role ? "\n我在這裡：" + p.bot_role : "") + "\n有不對的直接跟我說，例如「蚊子是幹部」。");
  }
  // ---- 群組個性（撩人女秘書）：每個群組預設開，Ben 可以關掉或再打開 ----
  if (group && /^(開啟|打開|關閉|關掉)(秘書|酒局|夜場)?個性$|^(輕佻|放開|正經)一點$/.test(sc)) {
    if (!(await isAdmin(db, userId))) return reply("這個只有 Ben 能設定。");
    const off = /關|正經/.test(sc), night = !off && /酒局|夜場|輕佻|放開/.test(sc);
    await kv.set(db, "persona:" + chatId, off ? "off" : night ? "night" : "charm");
    return reply(off ? "好，這裡我就正經一點說話。" : night ? "收到～這裡我就再放開一點 🥂" : "好呀～這裡照平常的我 😏");
  }
  // ---- 全開模式：最強模型、記比較久、照片檔案自動先讀（只有管理員） ----
  if (group && /^(開啟|打開|啟用|關閉|關掉|停用)全開(模式)?$/.test(sc)) {
    if (!(await isAdmin(db, userId))) return reply("這個只有 Ben 能設定。");
    if (/關|停/.test(sc)) { await db.prepare("DELETE FROM line_kv WHERE k=?").bind("boost:" + chatId).run(); return reply("好，這裡改回一般模式。"); }
    await kv.set(db, "boost:" + chatId, "1");
    return reply("好，這裡開成全開模式：回話用最強的模型、記得最近 7 天的對話；大家傳的照片和檔案我會先看過記重點，之後 @我 問就知道。每週一早上會私訊你上週的開銷。");
  }
  // ---- 每句都反應：開啟／關閉（只有管理員） ----
  if (group && /^(開啟|打開|啟用|關閉|關掉|停用)(每句都?反應|每句都?回|全部回應)$/.test(sc)) {
    if (!(await isAdmin(db, userId))) return reply("這個只有 Ben 能設定。");
    if (/關|停/.test(sc)) { await db.prepare("DELETE FROM line_kv WHERE k=?").bind("talkall:" + chatId).run(); return reply("好，之後要 @我 或叫我，我才回。"); }
    await kv.set(db, "talkall:" + chatId, "1");
    return reply("好，這裡大家說的話我都會看，要做事或要回答的我就直接處理；只是聊天我就不插嘴。");
  }
  // ---- 主動插話：開啟／關閉（全開模式才有；只有管理員） ----
  if (group && /^(開啟|打開|啟用|關閉|關掉|停用)(主動)?插話$/.test(sc)) {
    if (!(await isAdmin(db, userId))) return reply("這個只有 Ben 能設定。");
    if (/關|停/.test(sc)) { await kv.set(db, "ij:off:" + chatId, "1"); return reply("好，沒人叫我我就不出聲。"); }
    await db.prepare("DELETE FROM line_kv WHERE k=?").bind("ij:off:" + chatId).run();
    return reply((await boostOn(db, chatId)) ? "好，看到說不通、講不聽或氣氛僵的時候，我會自己出面。" : "好。不過主動插話要在全開模式才有，先說「開啟全開模式」。");
  }
  // ---- 疏文法會名冊：開啟／關閉（只有管理員） ----
  if (group && /^(開啟|啟用|關閉|停用)名冊(功能)?$/.test(sc)) {
    if (!(await isAdmin(db, userId))) return reply("這個只有 Ben 能設定。");
    if (/關閉|停用/.test(sc)) { await kv.set(db, "roster:on:" + chatId, "0"); return reply("好，這裡不再做名冊。"); }
    await kv.set(db, "roster:on:" + chatId, "1");
    return reply("好，這裡可以做名冊了：Ben 貼試算表連結（要哪一頁就貼那一頁的連結），再交代一句，例如「刪掉王小明，分五份，第一份多 30」，不用 @我。我會先貼確認卡，按「確定製作」才開始排版。");
  }
  // ---- 私人助理群：只有管理員能設定 ----
  if (group && /^(設成|設為|變成|開啟|取消|關閉)?私人助理群$/.test(sc)) {
    if (!(await isAdmin(db, userId))) return reply("這個只有 Ben 能設定。");
    if (/取消|關閉/.test(sc)) { await db.prepare("DELETE FROM line_kv WHERE k=?").bind("private:" + chatId).run(); return reply("好，這裡變回一般群組：要 @我 才會回，照片不自動存。"); }
    const cnt = await line.memberCount(chatId).catch(() => 0);
    if (cnt > 1) return reply("私人助理群只能有你和我兩個，這個群組還有別人，先不設。");
    await kv.set(db, "private:" + chatId, "1");
    return reply("好，這裡是你的私人助理群了：\n・不用 @我，說什麼我都回\n・傳照片、檔案後說「存 標題」，我就存進雲端硬碟同名資料夾；之後說「找…的照片」我就傳回來\n・說「記一下…」我會記在記事本\n・這裡的紀錄不會 30 天後刪掉");
  }
  // ---- 私人助理群：「存 標題」把剛剛傳的照片／檔案存進雲端硬碟的「標題」資料夾 ----
  const svc = priv ? saveCmd(c) : null;
  if (svc) {
    const r = await savePending(env, db, line, { owner: (await isAdmin(db, userId)) ? "admin" : chatId, chatId, userId, title: svc.title, quoted: msg.quotedMessageId });
    if (r) return reply(r);
  }
  // ---- 後台（只有管理員，私訊）：自己的連結、新增／取消內部人員 ----
  if (!group && /^(後台|後臺)(連結)?$/.test(sc) && (await isAdmin(db, userId))) {
    let t = await kv.get(db, "bome:" + userId);
    if (!t) { t = rid(16) + rid(16); await kv.set(db, "botok:" + t, JSON.stringify({ name: who.name || "Ben", by: userId, at: Date.now() })); await kv.set(db, "bome:" + userId, t); }
    return reply(`後台（帳單存檔、各店行情、誰的單）：\n${origin}/bo?k=${t}\n這個連結等於鑰匙，不要外流。要給內部人員，說「新增後台 名字」。`);
  }
  const bo = !group && sc.match(/^(新增|取消|刪除|停用)後台(人員)?\s*(.+)?$/);
  if (bo && (await isAdmin(db, userId))) {
    const nm = (bo[3] || "").trim().slice(0, 20), list = await kv.json(db, "bostaff", []);
    if (!nm) return reply(`要加誰？例如「新增後台 小王」。目前：${list.map(x => x.name).join("、") || "沒有"}`);
    if (bo[1] === "新增") {
      const t = rid(16) + rid(16);
      await kv.set(db, "botok:" + t, JSON.stringify({ name: nm, by: userId, at: Date.now() }));
      await kv.set(db, "bostaff", JSON.stringify([...list.filter(x => x.name !== nm), { name: nm, t }]));
      return reply(`給 ${nm} 的後台連結（轉給他就好，不要貼在群組）：\n${origin}/bo?k=${t}\n要停用就說「取消後台 ${nm}」。`);
    }
    const hit = list.find(x => x.name === nm);
    if (!hit) return reply(`沒有叫「${nm}」的後台人員。目前：${list.map(x => x.name).join("、") || "沒有"}`);
    await db.prepare("DELETE FROM line_kv WHERE k=?").bind("botok:" + hit.t).run();
    await kv.set(db, "bostaff", JSON.stringify(list.filter(x => x.name !== nm)));
    return reply(`好，${nm} 的後台連結已停用。`);
  }
  if (!group && /^後台人員$/.test(sc) && (await isAdmin(db, userId))) return reply(`後台人員：${(await kv.json(db, "bostaff", [])).map(x => x.name).join("、") || "只有你"}`);

  // ---- 這是 XX 的單：標在這個聊天室最近一張帳單（7 天內） ----
  const own = sc.match(/^(這|這張|那張)?(單|帳單)?(是|算)\s*(.{1,12}?)\s*的(單|客人?|帳單?)$/);
  if (own && !/^(誰|什麼|哪|哪位|哪個)/.test(own[4])) {
    if (own[4].trim() === "我") own[4] = who.name || "我";
    const r = await db.prepare("SELECT * FROM line_splits WHERE chat_id=? AND status!='cancelled' AND created>? ORDER BY created DESC LIMIT 1").bind(chatId, Date.now() - 7 * 864e5).first();
    if (!r) return reply("這裡 7 天內沒有帳單，先貼帳單再說一次。");
    await setOwner(db, r, own[4].trim(), who.name);
    const f = facts(r);
    return reply(`好，${[f.rawStore || f.store, f.date, f.bill_no ? "單號 " + f.bill_no : ""].filter(Boolean).join(" ")}（現金 ${f.cash.toLocaleString("en-US")}）記為「${own[4].trim()}的單」。`);
  }

  // ---- 消費範例：「SS 範例」「範例 SS」，人名換假名（店名對不上就交給 AI，免得「合約範例」被當成店名） ----
  const ex1 = sc.match(/^(?:消費)?範例\s*(.{0,12})$/), ex2 = !ex1 && sc.match(/^(.{1,12}?)\s*的?(?:消費)?範例$/);
  const ex = ex1 || ex2;
  let exHit = null, exStores = [];
  if (ex) {
    const want = normStore(ex[1] || "");
    const { results } = await db.prepare("SELECT id,chat_id,status,created,data,result FROM line_splits WHERE status='done' ORDER BY created DESC LIMIT 500").all();
    const all = results.map(r => ({ r, f: facts(r) })).filter(x => x.f.cash > 0).sort((a, b) => (b.f.payers > 0) - (a.f.payers > 0));   // 拆完、有請款的優先
    exStores = [...new Set(all.map(x => x.f.store))].filter(x => x !== "未知");
    if (ex1 && !ex[1]) return reply(exStores.length ? "要看哪一家的消費範例？" : "還沒有結算過的帳單可以當範例。", exStores.slice(0, 12).map(st => say(st + " 範例")));
    exHit = all.find(x => x.f.store === want) || (want.length >= 2 ? all.find(x => x.f.store.includes(want) || want.includes(x.f.store)) : null);
    if (!exHit && ex1) return reply(`還沒有「${ex[1]}」的帳單。` + (exStores.length ? `目前有：${exStores.slice(0, 12).join("、")}` : ""));
  }
  if (exHit) {
    const hit = exHit;
    return line.reply(ev.replyToken, [sampleCard(hit.r)]).catch(e => console.log("sample reply failed", e.message));
  }

  if (group && /^(開啟|打開|啟動|啟用|開始|開|關閉|關掉|停止|停用|取消)(自動)?(拆帳|分帳|拆單)(功能|模式)?$/.test(sc)) {
    if (!(await isAdmin(db, userId))) return reply("拆帳設定只有 Ben 能改。");
    const on = !/關|停|取消/.test(sc);
    await kv.set(db, "split:on:" + chatId, on ? "1" : "0");
    return reply((on ? "好，這個群組開啟拆帳。" : "好，這個群組關閉拆帳。") + "帳單照片不會自動讀：要拆帳時，回覆那張帳單照片 @我 說「拆帳」就好。");
  }
  // 「請款單」：用回覆貼出這裡最近一張已結算、還沒貼的請款卡（免費）；都貼過了就貼最近一張
  if (/^(貼出)?(請款單|請款卡)$/.test(c.replace(/[。！!～~\s]+$/g, "").trim())) {
    const { results } = await db.prepare("SELECT * FROM line_splits WHERE chat_id=? AND status='done' AND done_at>? ORDER BY done_at DESC LIMIT 5").bind(chatId, Date.now() - 7 * 864e5).all();
    const r = results.find(x => JSON.parse(x.data || "{}").cardAt === null) || results[0];
    if (!r) return reply("這裡 7 天內沒有拆好的帳單。");
    return line.reply(ev.replyToken, await replyCard(db, { ...r, d: JSON.parse(r.data) })).catch(e => console.log("card reply failed", e.message));
  }
  if (/^(拆帳|分帳)(紀錄|記錄|明細|網頁)$/.test(sc)) return reply(`${group ? "這個群組" : "私訊"}的拆帳紀錄：\n${origin}/split?t=${await splitToken(db, chatId)}`);
  const splitAsk = /^(拆帳|拆單|分帳|拆這張|拆一下|算一下|拆帳單|這張拆帳)$/.test(sc) || (!!msg.quotedMessageId && /拆帳|拆賬|拆單|分帳|分賬|拆一下|拆這張/.test(c) && !/紀錄|記錄|明細|網頁|怎麼|如何|為什麼|嗎[？?]?$/.test(c));
  if (splitAsk) {
    // 回覆某張照片，或抓最近 15 分鐘的照片（最多 2 張，同一張單的明細＋結帳單）
    const ids = [];
    if (msg.quotedMessageId) {
      ids.push(msg.quotedMessageId);
      // 說「這兩張／這些／一起」：同一個人前後 90 秒內傳的照片一起拆（明細＋結帳單）
      if (/兩張|2張|二張|這些|一起|全部/.test(c)) {
        const q = await db.prepare("SELECT user_id,ts FROM line_msgs WHERE chat_id=? AND media=? LIMIT 1").bind(chatId, msg.quotedMessageId).first();
        if (q) { const { results } = await db.prepare("SELECT media FROM line_msgs WHERE chat_id=? AND user_id IS ? AND media IS NOT NULL AND media NOT LIKE '%:%' AND media<>? AND ts BETWEEN ? AND ? ORDER BY id LIMIT 3").bind(chatId, q.user_id, msg.quotedMessageId, q.ts - 90e3, q.ts + 90e3).all(); ids.push(...results.map(r => r.media)); }
      }
    } else {
      // 已經有讀好、還沒拆完的單：再貼一次「開始拆帳」卡片就好，不重讀
      const sp = await openSplit(db, chatId);
      if (sp) {
        const adm = await adminFor(env, db, chatId).catch(() => null);
        return line.reply(ev.replyToken, askMessages(sp, adm?.inChat ? adm.id : null, false, await formLink(db, origin, chatId, sp.id))).catch(e => console.log("ask reply failed", e.message));
      }
      const { results } = await db.prepare("SELECT media FROM line_msgs WHERE chat_id=? AND media IS NOT NULL AND media NOT LIKE '%:%' AND ts>? ORDER BY id DESC LIMIT 2").bind(chatId, Date.now() - 15 * 60e3).all();
      ids.push(...results.map(r => r.media).reverse());
    }
    if (!ids.length) return reply("先貼帳單照片，再回覆那張照片 @我 說「拆帳」。");
    if (!(await budgetLeft(env, db))) return reply("這個月的費用已經到上限，先不讀帳單。");
    const imgs = [];
    for (const id of ids) { try { imgs.push(await line.content(id, 4.5 * 1024 * 1024)); } catch (e) { console.log("bill img", e.message); } }
    if (!imgs.length) return reply("照片讀不到了，可能已經過期，再貼一次？");
    // 先看單號（便宜）：同一張單拆過了就直接給結果，不重讀
    const hit = await looksLikeBill(env, db, chatId, imgs[0]).catch(() => null);
    if (!isGroup(chatId)) await line.loading(userId, 60).catch(() => {});
    return billReply(env, db, line, ev, chatId, userId, imgs, hit?.bill_no || "", origin);
  }

  // ---- 交給 AI ----
  const ask = c === "詳細分析" ? "（請把你上一則回答展開成詳細分析：需要就上網多查幾個來源、補充數據、比較和具體建議；官方資料附網址；內容長就用 save_report 存成文件，LINE 裡回重點和連結。）" : c === "加入待辦" ? "請把你剛剛整理出來的待辦加入待辦清單（用 add_todos），然後列出加入的項目。" : c === "總結" ? "請總結這個群組最近 24 小時的討論。" : c.startsWith("總結") ? "請總結這個群組的討論：" + c.slice(2) : text;
  // 回覆（引用）某張照片、檔案或錄音再 @ 它：直接把那個照片／檔案／錄音一起給它
  let attach = null;
  if (msg.quotedMessageId) {
    const q = await db.prepare("SELECT text,media FROM line_msgs WHERE chat_id=? AND (media=? OR media=? OR media=? OR media=?) LIMIT 1").bind(chatId, msg.quotedMessageId, "file:" + msg.quotedMessageId, "audio:" + msg.quotedMessageId, "video:" + msg.quotedMessageId).first();
    if (q) attach = q.media.startsWith("video:") ? { id: msg.quotedMessageId, name: (q.text.match(/：(.*)］/) || [])[1] || "", video: true } : q.media.startsWith("audio:") ? { id: msg.quotedMessageId, name: (q.text.match(/：(.*)］/) || [])[1] || "", audio: true }
      : { id: msg.quotedMessageId, name: q.media.startsWith("file:") ? (q.text.match(/檔案：(.*)］/) || [])[1] || "" : "照片.jpg" };
    // 沒記到的（例如以前私訊傳的照片）：直接跟 LINE 拿；拿得到照片或檔案就當附件，拿不到（文字訊息）就算了
    else if (!(await quotedBot(db, msg.quotedMessageId))) {
      try { const f = await line.content(msg.quotedMessageId, 4.5 * 1024 * 1024); if (/^image\/|pdf/.test(f.type || "")) attach = { id: msg.quotedMessageId, name: /pdf/.test(f.type) ? "檔案.pdf" : "照片.jpg" }; }
      catch (e) { /* 不是照片或已過期 */ }
    }
  }
  // 「整理剛剛的錄音」「會議錄音轉文字」：沒引用時抓最近 24 小時的錄音（先找自己傳的）
  if (!attach && group && /錄音|語音/.test(c) && /整理|轉|逐字|摘要|重點|紀錄|記錄|會議/.test(c)) {
    const q = await db.prepare("SELECT text,media FROM line_msgs WHERE chat_id=? AND media LIKE 'audio:%' AND ts>? ORDER BY (user_id=?) DESC, id DESC LIMIT 1").bind(chatId, Date.now() - 864e5, userId).first();
    if (q) attach = { id: q.media.slice(6), name: (q.text.match(/：(.*)］/) || [])[1] || "", audio: true };
  }
  // 「看一下剛剛的影片」：沒引用時抓最近 24 小時的影片
  if (!attach && group && /影片|影音|短影音|video/i.test(c)) {
    const q = await db.prepare("SELECT text,media FROM line_msgs WHERE chat_id=? AND media LIKE 'video:%' AND ts>? ORDER BY (user_id=?) DESC, id DESC LIMIT 1").bind(chatId, Date.now() - 864e5, userId).first();
    if (q) attach = { id: q.media.slice(6), name: (q.text.match(/：(.*)］/) || [])[1] || "", video: true };
  }
  if (!ask && attach?.video) return answer({ env, db, line, ev, chatId, userId, userName: who.name, origin, chips, rawText: raw }, VIDEO_ASK, "（請看這支影片）", attach);
  if (!ask && attach) return answer({ env, db, line, ev, chatId, userId, userName: who.name, origin, chips, rawText: raw }, attach.audio ? AUDIO_ASK : "（看一下這個，整理重點）", attach.audio ? "（請整理這段錄音）" : "（@了小助理）", attach);
  if (!ask) {
    // 只 @ 沒說事：通常是要它處理前面剛說過的內容，交給 AI 從最近的對話判斷
    const q = `（${who.name} 只 @ 了你，沒有另外說內容。看最近的群組對話，特別是 ${who.name} 剛才說的話，判斷他要你做什麼並直接處理。只處理他最新、還沒處理過的那件事，已經處理過的（標了［已完成］）不要再做；真的看不出來才簡短問一句。）`;
    return answer({ env, db, line, ev, chatId, userId, userName: who.name, origin, chips, rawText: raw }, q, "（@了小助理）");
  }
  // 回覆（引用）的是小幫手自己傳的訊息：把那則內容一起給 AI，才知道「這些」「上面那個」指什麼
  const qb = !attach && msg.quotedMessageId ? await quotedBot(db, msg.quotedMessageId) : null;
  // 引用的是群組裡別人（或自己）說的話：把那句話和誰說的一起給 AI，才不會答非所問
  const qh = !attach && !qb && msg.quotedMessageId ? await db.prepare("SELECT name,text FROM line_msgs WHERE chat_id=? AND msg_id=? LIMIT 1").bind(chatId, msg.quotedMessageId).first().catch(() => null) : null;
  const ask2 = qb ? `（${who.name} 是回覆你之前傳的這則訊息在問：「${qb.slice(0, 2500)}」）\n${ask}`
    : qh ? `（${who.name} 引用了 ${qh.name} 說的這句話：「${String(qh.text).slice(0, 1500)}」，他的問題是針對這句話；先弄懂這句話在說什麼，再回答他。）\n${ask}`
    : msg.quotedMessageId && !attach ? `（${who.name} 引用了群組裡的一則訊息在問你，但那則訊息你看不到內容；看最近的對話推測他引用的是哪句，推測不出來就簡短問他是哪一句。）\n${ask}` : ask;
  const ask3 = passive ? `（這則沒有人特別叫你。只是同事之間聊天、不需要你做事或回答，就只回「［略過］」三個字，不要硬插話；需要你記錄、查看、整理、提醒、做名冊或回答的，就直接做。）\n${ask2}` : ask2;
  return answer({ env, db, line, ev, chatId, userId, userName: who.name, origin, chips, rawText: raw, quotedId: msg.quotedMessageId || null, passive }, ask3, ask, attach);
}

/* 讀帳單並在群組 @Ben 問人名（讀帳單要 20～40 秒，回覆權杖過期就改推播） */
async function billReply(env, db, line, ev, chatId, userId, imgs, billNo, origin) {
  // 同一張單又貼一次：拆過了→問要不要重新拆；拆到一半（超過 15 分鐘，不是補第二張）→再給表單。都不重讀帳單
  const ex = await sameBill(db, chatId, billNo).catch(() => null);
  // 這群拆到一半的單又貼一次（超過 15 分鐘，不是補第二張）：再給表單
  if (ex && ex.status !== "done" && Date.now() - ex.created > 15 * 60e3) {
    await flushBurst(db, line, chatId, ev.message?.type === "image" ? ev.message.id : null, { k: "new" }, origin);
    const url = await formLink(db, origin, chatId, ex.id);
    const qt = ev.message?.quoteToken;
    const m = ex.status === "done" ? quoteBill(redoMessages(ex, url), qt, `${billLabel(ex.d)} 單已拆過帳，要重新拆嗎？`) : quoteBill(askMessages(ex, null, false, url), qt, `${billLabel(ex.d)} 單還沒拆完，請填表單`);
    return line.reply(ev.replyToken, m).catch(e => console.log("same bill reply failed", e.message));
  }
  // 已經拆好的單（這群拆過的，或別的群組拆好的）：一樣處理，同時貼好幾張就一起問合併／分開／重新修改
  const other = ex?.status === "done" ? ex : ex ? null : await doneElsewhere(db, chatId, billNo).catch(() => null);
  const mid = ev.message?.type === "image" ? ev.message.id : null;
  if (other) {
    // 同一批貼了好幾張：最後判斷完的那張一起回（2 張以上問合併／分開／重新修改）
    const qt = ev.message?.quoteToken;
    await rememberQuote(db, chatId, other.id, qt);
    const st = await decideBurst(db, chatId, mid, { k: "done", id: other.id, qt });
    if (st.mode !== "go") return;
    const em = await burstMessages(db, chatId, st.done, origin);
    if (!em.length) return;
    return line.reply(ev.replyToken, em).catch(async e => { console.log("elsewhere reply failed, pushing", e.message); await line.push(chatId, em).then(() => recordPush(db, chatId, 1)).catch(() => {}); });
  }
  await flushBurst(db, line, chatId, mid, { k: "new" }, origin);
  let r;
  try { r = await startSplit(env, db, { chatId, userId, imgs, billNo }); }
  catch (e) { console.log("split failed", e.message); r = { error: "帳單讀取失敗，等一下再試一次。" }; }
  const ew = await elsewhereAfterRead(db, chatId, r, origin).catch(() => null);
  if (ew && !ew.length) return;   // 同時貼了好幾張：由最後一張回話
  if (ew) { await rememberQuote(db, chatId, ew.otherId, ev.message?.quoteToken); const q = quoteBill(ew, ev.message?.quoteToken, ew.lead); return line.reply(ev.replyToken, q).catch(async e => { console.log("elsewhere reply failed, pushing", e.message); await line.push(chatId, q).then(() => recordPush(db, chatId, 1)).catch(() => {}); }); }
  const adm = await adminFor(env, db, chatId).catch(() => null);
  const formUrl = !r.error ? (await formLink(db, origin, chatId, r.split.id)) || null : null;
  if (!r.error && !r.merged) await rememberQuote(db, chatId, r.split.id, ev.message?.quoteToken);
  const msgs = r.error ? [textMessage(r.error)] : quoteBill(askMessages(r.split, adm?.inChat ? adm.id : null, r.merged, formUrl), ev.message?.quoteToken,
    r.merged ? `${billLabel(r.split.d)} 第二張也讀進來了，要拆帳請填表單` : `${billLabel(r.split.d)} 單：要拆帳請填表單`);
  await line.reply(ev.replyToken, msgs).catch(async e => {
    console.log("bill reply failed, pushing", e.message);
    await line.push(chatId, msgs).then(() => recordPush(db, chatId, 1)).catch(e2 => console.log("bill push failed", e2.message));
  });
}

/* 提醒卡或待辦清單上按「✓ 已完成」：負責人、交辦的人或管理員按了就劃掉，之後不再提醒 */
async function doneByButton(db, line, chatId, userId, id) {
  let t = await db.prepare("SELECT * FROM line_todos WHERE id=? AND chat_id=?").bind(id, chatId).first();
  // 提醒被搬到別的聊天室（例如私訊的待辦提醒搬到私人助理群）：本人或管理員按的，照樣找得到
  if (!t && (await db.prepare("SELECT 1 FROM line_reminders WHERE todo_id=? AND chat_id=? LIMIT 1").bind(id, chatId).first())) {
    const o = await db.prepare("SELECT * FROM line_todos WHERE id=?").bind(id).first();
    if (o && (o.created_by === userId || o.assignee_id === userId || (await isAdmin(db, userId)))) t = o;
  }
  if (!t) return "找不到這件待辦，可能已經刪掉了。";
  if (t.status !== "open") return `這件已經完成了：${t.task}`;
  if (t.assignee_id && t.assignee_id !== userId && t.created_by !== userId && !(await isAdmin(db, userId)))
    return `這件是 ${t.assignee_name || "負責人"} 的，請本人按「已完成」，或跟我說一聲。`;
  const r = await db.prepare("UPDATE line_todos SET status='done', done_at=? WHERE id=? AND status='open'").bind(Date.now(), id).run();
  if ((r.meta?.changes ?? 1) === 0) return `這件已經完成了：${t.task}`;
  await db.prepare("UPDATE line_reminders SET status='cancelled' WHERE todo_id=? AND status='open'").bind(id).run();
  const who = isGroup(chatId) ? await member(db, line, chatId, userId) : { name: "你", optout: 0 };
  if (isGroup(chatId) && !who.optout) await record(db, chatId, userId, who.name, `［按了已完成：${t.task}］`);
  return `✓ ${isGroup(chatId) ? who.name + " " : ""}完成了：${t.task}\n之後不會再提醒這件。`;
}

/* 記帳表設定／取消（管理員本人，或管理員按了「設定」之後） */
const LOG_HEADERS = ["日期", "項目", "類型", "假設／內容", "版本", "數據", "結果", "結論", "負責人", "備註", "記錄人", "原始訊息", "記錄時間"];
async function bookCommand(env, db, chatId, c, userId) {
  const log = /紀錄|記錄/.test(c), kind = log ? "紀錄表" : "記帳表";
  if (/^取消/.test(c)) { await db.prepare("DELETE FROM line_books WHERE chat_id=?").bind(chatId).run(); return "✓ 已取消綁定，之後不會再寫入。表格本身和裡面的資料都保留在雲端硬碟。"; }
  const url = (c.match(/https:\/\/docs\.google\.com\/spreadsheets\/d\/[\w-]+[^\s]*/) || [])[0];
  const tab = (c.match(/分頁[:：]?\s*(\S+)/) || [])[1];
  try {
    const old = await getBook(db, chatId);
    if (old && !url) return `這個群組已經綁定「${old.name}」。\n${old.url}\n要換表格：@我 說「設定${kind}」加上試算表網址；要取消：說「取消${kind.slice(0, 2)}」。`;
    const title = (await kv.get(db, "name:" + chatId)) || "群組";
    let info, note = "";
    if (url) info = await gas(env, "linkBook", url, tab || null);
    else if (log) {
      try { info = await gas(env, "createLog", title, LOG_HEADERS); }
      catch (e) { if (!/unknown function/.test(e.message)) throw e; info = await gas(env, "createBook", title); note = "\n（Apps Script 還沒更新，先用記帳表的欄位建立；直接改第一列的欄位名稱就好）"; }
    } else info = await gas(env, "createBook", title);
    // 有別人的群組：小幫手新建的表直接開成知道連結可看；表要留在主資料夾小幫手才寫得進去，所以不搬家。綁定現成的表不動（Ben 12/24）
    let open = false;
    if (!url && info?.id && (await sharedChat(db, chatId))) open = await gas(env, "shareSheet", info.id).then(() => true, e => (console.log("shareSheet", e.message), false));
    await saveBook(db, chatId, info, userId);
    await kv.set(db, "booktype:" + chatId, log ? "log" : "book");
    const how = log ? "大家可以 @我 說「記一筆：標題 A/B 測試，A 版 CTR 2.1%、B 版 1.4%，結論 A 勝」，或傳報表後 @我 說「把結果記下來」。"
      : "大家可以 @我 說「記帳：碳粉 2 盒 3,200」，或傳單據照片後 @我 說「記這張」。";
    return `✓ ${url ? "已綁定" : "已建立"}${kind}「${info.name}」（分頁：${info.tab}）\n欄位：${info.headers.join("、")}\n${info.url}${open ? "\n（知道連結的人都能看，群組的人點了就能開）" : ""}\n\n${how}` + (url ? "" : "\n要改欄位，直接改第一列的欄位名稱就好。") + note;
  } catch (e) { return "設定沒有成功：" + e.message; }
}

/* 管理員在卡片上按「設定／所有群組都套用／不設定」 */
async function adminDecision(env, db, line, chatId, userId, id, act) {
  const p = await db.prepare("SELECT * FROM line_pending WHERE id=? AND kind IN ('memory','forget','book')").bind(id).first();
  if (!p) return "找不到這件事，可能已經過期了。";
  if (!(await isAdmin(db, userId))) { const adm = await adminFor(env, db, chatId); return `這個要等 ${adm?.name || "負責的人"} 決定。`; }
  if (p.status !== "open") return p.status === "done" ? "這件已經設定好了。" : "這件已經決定不設定了。";
  const lock = await db.prepare("UPDATE line_pending SET status=? WHERE id=? AND status='open'").bind(act === "no" ? "cancelled" : "done", id).run();
  if ((lock.meta?.changes ?? 1) === 0) return "這件正在處理中。";
  const pl = JSON.parse(p.payload || "{}"), asker = p.user_id ? (await member(db, line, p.chat_id, p.user_id).catch(() => null))?.name || "對方" : "對方";
  let out;
  if (act === "no") out = `好，不設定。`;
  else if (p.kind === "memory") {
    const now = Date.now(), scope = act === "all" ? null : p.chat_id;
    if (pl.replaces) await db.prepare("UPDATE line_memory SET text=?, updated=?, created_by=?, chat_id=? WHERE id=?").bind(pl.text, now, p.user_id, scope, pl.replaces).run();
    else await db.prepare("INSERT INTO line_memory(id,text,created_by,created,updated,chat_id) VALUES(?,?,?,?,?,?)").bind(crypto.randomUUID().slice(0, 4), pl.text, p.user_id, now, now, scope).run();
    out = `✓ 記住了（${scope ? "只用在這個群組" : "所有群組都套用"}）：${pl.text}`;
  } else if (p.kind === "forget") { await db.prepare("DELETE FROM line_memory WHERE id=?").bind(pl.id).run(); out = `✓ 刪掉了：${p.summary}`; }
  else out = await bookCommand(env, db, p.chat_id, pl.c, p.user_id);
  // 管理員是在私訊裡按的：也讓原本的群組知道結果
  if (p.chat_id !== chatId) {
    await line.push(p.chat_id, [textMessage(act === "no" ? `${asker} 提的「${p.summary.slice(0, 60)}」先不設定。` : out)]).then(() => recordPush(db, p.chat_id, 1)).catch(e => console.log("push failed", e.message));
  }
  return out;
}

/* 會議卡片的「要，設提醒／不用」：可以改主意。
   狀態存在 txr:<逐字稿id>：no＝不設；yes:[提醒id…]＝設了哪些。不用→要：照建議設；要→不用：把剛設的取消；同一個按兩次才說處理過了。 */
async function remindButton(env, db, line, ev, chatId, userId, txId, want, origin, chips, reply) {
  const k = "txr:" + txId, cur = (await kv.get(db, k)) || "";
  if (cur === "busy") return reply("正在設提醒，等我一下。");
  if (want ? cur.startsWith("yes") : cur === "no") return reply(want ? "提醒已經設好了。要改直接跟我說。" : "已經是不設提醒了。");
  if (!want) {
    let got = {}; try { got = JSON.parse(cur.slice(4) || "{}"); } catch (e) {}
    const ids = Array.isArray(got) ? got : got.r || [], todos = Array.isArray(got) ? [] : got.t || [];
    await kv.set(db, k, "no");
    const lines = [];
    if (ids.length) {
      const { results } = await db.prepare(`SELECT id,due,text FROM line_reminders WHERE status='open' AND id IN (${ids.map(() => "?").join(",")})`).bind(...ids).all();
      for (const r of results) { await db.prepare("UPDATE line_reminders SET status='cancelled' WHERE id=? AND status='open'").bind(r.id).run(); lines.push(`・${when(r.due)} ${r.text}`); }
    }
    for (const id of todos) {
      const t = await db.prepare("SELECT task FROM line_todos WHERE id=? AND status='open'").bind(id).first();
      if (!t) continue;
      await db.prepare("UPDATE line_todos SET status='cancelled' WHERE id=?").bind(id).run();
      await db.prepare("UPDATE line_reminders SET status='cancelled' WHERE todo_id=? AND status='open'").bind(id).run();
      lines.push(`・待辦：${t.task}`);
    }
    return reply(lines.length ? "好，剛剛設的提醒都取消了：\n" + lines.join("\n") : "好，不設提醒。");
  }
  await kv.set(db, k, "busy");
  const t0 = Date.now();
  const who = isGroup(chatId) ? await member(db, line, chatId, userId) : { name: "你" };
  try { await answer({ env, db, line, ev, chatId, userId, userName: who.name, origin, chips }, REMIND_ASK, "（按了：要，幫我設提醒）"); }
  finally {
    const { results } = await db.prepare("SELECT id FROM line_reminders WHERE (chat_id=? OR chat_id=?) AND created_by=? AND created>=? AND todo_id IS NULL AND status='open'").bind(chatId, userId, userId, t0).all();
    const { results: td } = await db.prepare("SELECT id FROM line_todos WHERE chat_id=? AND created_by=? AND created>=? AND status='open'").bind(chatId, userId, t0).all();
    await kv.set(db, k, "yes:" + JSON.stringify({ r: results.map(r => r.id), t: td.map(r => r.id) }));
  }
}

/* 待辦清單下面的「✓ 完成」快速按鈕（最多 10 件） */
async function todoChips(db, chatId) {
  const { results } = await db.prepare("SELECT id,task FROM line_todos WHERE chat_id=? AND status='open' ORDER BY due IS NULL, due LIMIT 10").bind(chatId).all();
  return results.map(t => postback("✓ " + t.task, "done:" + t.id, "✓ 已完成：" + String(t.task).slice(0, 40)));
}

async function record(db, chatId, userId, name, text, media, msgId) {
  await db.prepare("INSERT INTO line_msgs(chat_id,user_id,name,text,ts,media,msg_id) VALUES(?,?,?,?,?,?,?)").bind(chatId, userId || null, name, String(text).slice(0, 2000), Date.now(), media || null, msgId || null).run();
}

/* 沒人觸發、小孔明自己開口（主動出擊、補嗆）：沒有回覆權杖，直接推播（Ben 12/22：費用不重要，直接發） */
export async function speakUp(env, db, chatId, ask, logText = "（主動出擊）", origin = "https://taxtools.tw") {
  if (!env.LINE_CHANNEL_TOKEN || !env.ANTHROPIC_API_KEY || !isGroup(chatId)) return false;
  // 有排隊服務：排進去在那邊跑（可以想很久，畫合照、好幾張圖都來得及）；排隊服務送回來時 LONG_RUN=1，就直接講
  if (env.JOBS && env.LONG_RUN !== "1" && env.LINE_CHANNEL_SECRET) {
    const body = JSON.stringify({ events: [{ type: "x-speak", webhookEventId: "speak-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8), timestamp: Date.now(), source: { type: "group", groupId: chatId }, ask, logText }] });
    try { await env.JOBS.send({ body, sig: await signBody(env.LINE_CHANNEL_SECRET, body) }); return true; } catch (e) { console.log("speak queue failed, inline", e.message); }
  }
  const line = branded(lineClient(env.LINE_CHANNEL_TOKEN), await senderOf(db, chatId));
  await answer({ env, db, line, ev: {}, chatId, userId: null, userName: "（沒人叫）", origin, chips: undefined, proactive: true }, ask, logText);
  return true;
}
/* 照稿發言（Ben 12/22：分裂成多個角色辯論）：kv「say:now:<群組>」＝[{name, text}]，原文推播、每則可換顯示名稱（LINE 顯示「司馬懿 from 帳號」），
   一次推 5 則；整段也寫進對話紀錄，之後有人接話它知道自己講過什麼 */
export async function sayVerbatim(env, db, chatId, bubbles, logText = "（照稿發言）") {
  if (!env.LINE_CHANNEL_TOKEN || !isGroup(chatId) || !Array.isArray(bubbles)) return false;
  const items = bubbles.map(b => (typeof b === "string" ? { text: b } : b || {})).filter(b => String(b.text || "").trim());
  if (!items.length) return false;
  const line = branded(lineClient(env.LINE_CHANNEL_TOKEN), await senderOf(db, chatId));
  const msgs = items.map(b => ({ ...textMessage(String(b.text).slice(0, 4800)), ...(b.name ? { sender: { name: String(b.name).slice(0, 20), ...(/^https:\/\//.test(b.icon || "") ? { iconUrl: b.icon } : {}) } } : {}) }));
  const n = Number((await db.prepare("SELECT COUNT(*) n FROM line_members WHERE chat_id=?").bind(chatId).first().catch(() => null))?.n) || 1;
  let sent = 0;
  for (let i = 0; i < msgs.length; i += 5) {
    const batch = msgs.slice(i, i + 5);
    const ok = await line.push(chatId, batch).catch(() => line.push(chatId, batch.map(({ sender, ...m }) => m))).then(() => true).catch(e => (console.log("verbatim push failed", e.message), false));
    if (!ok) break;
    sent += batch.length;
    await recordPush(db, chatId, n).catch(() => null);
  }
  if (!sent) return false;
  const said = items.slice(0, sent).map(b => (b.name ? `【${b.name}】` : "") + b.text).join("\n\n");
  await db.prepare("INSERT INTO line_history(chat_id,role,text,ts) VALUES(?,?,?,?)").bind(chatId, "user", logText, Date.now()).run();
  await db.prepare("INSERT INTO line_history(chat_id,role,text,ts) VALUES(?,?,?,?)").bind(chatId, "assistant", said.slice(0, 8000), Date.now()).run();
  return true;
}
async function answer(ctx, text, logText, attach) {
  const { env, db, line, ev, chatId, userId, chips } = ctx;
  const send = t => (ev.replyToken ? line.reply(ev.replyToken, [textMessage(t, chips)]) : Promise.resolve()).catch(e => console.log("reply failed", e.message));   // 主動開口出錯就安靜，不把錯誤訊息推到群組
  if (!env.ANTHROPIC_API_KEY) return send("我還在設定中，晚點再找我。");
  if (!isGroup(chatId)) await line.loading(userId, 30);
  ctx.isAdmin = await isAdmin(db, userId);
  if (isGroup(chatId)) { const g = await kv.get(db, "name:" + chatId); ctx.chatName = g || null; ctx.book = await getBook(db, chatId); }
  let content = [{ type: "text", text }], tail = "", card = null;
  if (attach?.audio) {
    // 同一段錄音轉過就直接用存好的逐字稿，不重複花錢
    const prev = (await findTranscripts(db, chatId)).find(x => x.src === attach.id);
    if (!prev && !(await budgetLeft(env, db))) return tellAdmin(ctx, "這個月的費用已經到上限，錄音先不轉。", `${ctx.userName || "有人"} 傳了錄音，但這個月的預算已經用完，沒有轉。要調高預算嗎？`);
    if (!isGroup(chatId)) await line.loading(userId, 60);
    try {
      let t, saved;
      if (prev) { t = { text: prev.text, seconds: (prev.minutes || 1) * 60, speakers: prev.speakers }; saved = prev; }
      else {
        const f = await line.content(attach.id, MAX_AUDIO);
        t = await transcribe(env, f.bytes, f.type, attach.name, { durationMs: attach.duration, timeoutMs: env.LONG_RUN === "1" ? 280e3 : 20e3 });
        await recordTranscribe(db, { chatId, userId, model: t.model, seconds: t.seconds }).catch(e => console.log("usage", e.message));
        if (!t.text) return send("這段錄音裡沒聽到說話內容。");
        saved = await saveTranscript(env, db, { chatId, chatName: ctx.chatName, userId, userName: ctx.userName, t, src: attach.id });
      }
      const min = Math.max(1, Math.round(t.seconds / 60));
      const body = t.text.length > 60000 ? t.text.slice(0, 60000) + "\n（後面太長，略）" : t.text;
      content = [{ type: "text", text: `（以下是那段錄音的逐字稿，約 ${min} 分鐘。${t.speakers ? "「說話者 A、B…」是系統自動分辨的不同人，不知道真名；對話裡聽得出名字就對應起來，聽不出就照代號寫。" : ""}）\n${body}` }, { type: "text", text }];
      tail = saved.url ? `\n\n完整逐字稿（約 ${min} 分鐘）：${saved.url}` : `\n\n（${saved.docErr || "雲端備份沒存成功"}；逐字稿我先留 ${KEEP_DAYS} 天，可以直接問我）`;
      card = meetingCard({ txId: saved.id, minutes: t.seconds / 60, speakers: t.speakers, url: saved.url });
    } catch (e) {
      if (e.admin) return tellAdmin(ctx, "錄音轉文字暫時不能用。", e.message);
      return send(/^content \d/.test(e.message) ? "錄音沒讀到，可能已經過期了，再傳一次？" : e.message);
    }
  } else if (attach?.video) {
    if (!isGroup(chatId)) await line.loading(userId, 60);
    const blocks = [];
    try { const pv = await line.preview(attach.id); blocks.push(...(await toBlocks(pv.bytes, pv.type, "封面.jpg"))); } catch (e) { console.log("video preview", e.message); }
    let heard = "（沒有取得聲音內容）";
    try {
      if (!(await budgetLeft(env, db))) heard = "（這個月預算用完，聲音沒有轉文字）";
      else {
        const f = await line.content(attach.id, MAX_AUDIO);
        const t = await transcribe(env, f.bytes, f.type || "video/mp4", /\.(mp4|webm|m4a)$/i.test(attach.name) ? attach.name : "影片.mp4", { durationMs: attach.duration, timeoutMs: env.LONG_RUN === "1" ? 280e3 : 20e3 });
        await recordTranscribe(db, { chatId, userId, model: t.model, seconds: t.seconds }).catch(e => console.log("usage", e.message));
        heard = t.text ? `語音逐字稿（約 ${Math.max(1, Math.round(t.seconds / 60))} 分鐘）：\n${t.text.slice(0, 40000)}` : "（影片裡沒有聽到說話，可能只有音樂）";
      }
    } catch (e) {
      if (e.admin) await escalateErr(ctx, e.message);
      heard = /太大/.test(e.message) ? "（影片超過 25MB，聲音沒辦法轉文字，只看得到封面）" : /^content \d/.test(e.message) ? "（影片已經過期，讀不到）" : "（聲音轉文字失敗：" + e.message + "）";
    }
    if (!blocks.length && /過期|讀不到/.test(heard)) return send("影片沒讀到，可能已經過期了，再傳一次？");
    content = [...blocks, { type: "text", text: heard }, { type: "text", text }];
  } else if (attach) {
    try {
      const f = await line.content(attach.id);
      content = [...(await toBlocks(f.bytes, f.type, attach.name)), { type: "text", text }];
    } catch (e) { return send(/讀不了|太大/.test(e.message) ? e.message : "檔案沒讀到，可能已經過期了，再傳一次？"); }
  }
  let out, pending = null, more = false;
  try { const r = await chat(ctx, content, logText); if (ctx.passive && /^\s*[［\[]略過[］\]]\s*$/.test(r.text || "") && !(ctx.cards || []).length && !r.pending) return; if (!ev.replyToken && ctx.timedOut && !(ctx.cards || []).length) return; out = r.text + (card && !/雲端備份/.test(tail) ? "" : tail); pending = r.pending; more = !!r.more; }   // 主動開口想不完又沒圖：不講話，不示弱
  catch (e) {
    console.log("chat error", e.message);
    if (!ev.replyToken) return;   // 主動開口出錯：安靜就好
    card = null;
    if (e.status === 401) { await escalateErr(ctx, "Claude 金鑰好像失效了（401），我現在回不了話。"); }
    out = (e.status === 401 ? "我這邊連線出了問題，暫時回不了。" : e.status === 429 || e.status === 529 ? "我這邊塞車了，過一分鐘再找我。" : "我這邊出了點狀況，等一下再找我一次。") + (tail ? "\n錄音已經轉好了，晚點叫我整理就好。" + tail : "");
  }
  let quick = pending ? [postback(pending.label, "ok:" + pending.id, "確認"), postback("✕ 取消", "no:" + pending.id, "取消")] : /(要不要|需要).{0,12}待辦.{0,8}(加入|放進|清單)|(加入|放進)待辦清單[嗎？?]/.test(out) ? [say("/加入待辦"), say("/不用")] : chips;
  // 「詳細分析」按鈕：只有 AI 判斷這題值得再深入（回答最後寫了〔可詳細〕）才放；按了＝請它把這則展開
  // 存了文件：網址從文字拿掉（放進卡片）
  const docs = (ctx.savedDocs || []).slice(0, 2);
  if (docs.length) out = out.replace(/[：:]?[ \t]*\n?[ \t]*https:\/\/docs\.google\.com\/\S+/g, "").replace(/\n{3,}/g, "\n\n").trim() || "好了。";
  if (more && !pending && !ctx.deep && !card && !docs.length && !ctx.groupPick) quick = [...(quick || []), { type: "message", label: "詳細分析", text: "/詳細分析" }];
  // 長回答切成最多 5 則（LINE 每則約 5,000 字上限），快速回覆按鈕放在最後一則
  const extra = [...(card ? [card] : []), ...(ctx.groupPick ? [groupPicker(ctx.groupPick.id, ctx.groupPick.groups, ctx.groupPick.best)] : []), ...docs.map(d => docCard(d.title, d.url)), ...(ctx.cards || []), ...(ctx.adminMsgs || [])].slice(0, 3);
  // 從存檔叫出來的照片／檔案接在回覆後面（LINE 一次最多 5 則）
  const files = ctx.sendFiles?.length ? (await fileMessages(env, ctx.origin, ctx.sendFiles)).slice(0, 4) : [];
  const parts = splitText(out, 4800).slice(0, Math.max(1, 5 - extra.length - files.length));
  const msgs = parts.map((p, i) => textMessage(p, i === parts.length - 1 && !files.length ? quick : undefined));
  msgs.push(...files, ...extra);
  if (files.length && quick?.length) { const last = msgs[msgs.length - 1]; if (last.type === "text") last.quickReply = { items: quick.slice(0, 13).map(q => ({ type: "action", action: q })) }; }
  msgs.splice(5);
  if (!ev.replyToken) {   // 主動開口（沒有人觸發、沒有回覆權杖）：直接推播；傳到群組按人數算額度
    const n = Number((await db.prepare("SELECT COUNT(*) n FROM line_members WHERE chat_id=?").bind(chatId).first().catch(() => null))?.n) || 1;
    await line.push(chatId, msgs).catch(() => line.push(chatId, msgs.filter(m => m.type === "text"))).then(() => recordPush(db, chatId, n)).catch(e => console.log("proactive push failed", e.message));
    return;
  }
  await line.reply(ev.replyToken, msgs).then(res => rememberSent(db, res, msgs)).catch(async e => {
    console.log("reply failed, pushing", e.message);
    // 回覆權杖過期 → 用推播；卡片或 @ 被拒 → 只送文字
    const plain = msgs.filter(m => m.type === "text");
    const ok = await line.reply(ev.replyToken, plain).then(() => true).catch(() => false);
    if (!ok) await line.push(chatId, msgs).catch(() => line.push(chatId, plain)).then(() => recordPush(db, chatId, 1)).catch(() => null);
  });
}

/* 出了要管理員處理的問題：在群組就 @他，不在就私訊他（同一種問題一小時只通知一次） */
async function escalateErr(ctx, adminText) {
  const { env, db, chatId } = ctx, k = "admwarn:" + adminText.slice(0, 20) + ":" + Math.floor(Date.now() / 3600e3);
  ctx.adm = ctx.adm !== undefined ? ctx.adm : await adminFor(env, db, chatId).catch(() => null);
  if (!ctx.adm) return;
  if (!ctx.adm.inChat) { if (await kv.get(db, k)) return; await kv.set(db, k, "1"); }
  const r = await toAdmin(env, db, { chatId, chatName: ctx.chatName, adm: ctx.adm, text: adminText, chase: true });
  (ctx.adminMsgs ||= []).push(...r.msgs);
}
async function tellAdmin(ctx, userText, adminText) {
  const { line, ev, chatId } = ctx;
  await escalateErr(ctx, adminText);
  const isAdm = ctx.adm && ctx.adm.id === ctx.userId;
  const msgs = [textMessage(isAdm ? userText + "\n" + adminText : userText + (ctx.adm ? (ctx.adm.inChat ? "" : `我已經跟 ${ctx.adm.name} 說了。`) : "")), ...(isAdm ? [] : ctx.adminMsgs || [])];
  return line.reply(ev.replyToken, msgs.slice(0, 5)).catch(e => console.log("reply failed", e.message));
}

function splitText(t, max) {
  const out = []; let rest = String(t || "");
  while (rest.length > max) {
    let cut = rest.lastIndexOf("\n\n", max); if (cut < max * 0.5) cut = rest.lastIndexOf("\n", max); if (cut < max * 0.5) cut = max;
    out.push(rest.slice(0, cut).trim()); rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out.length ? out : [""];
}
