// 「全開模式」群組（Ben 說「開啟全開模式」）：
// ・回話一律用最強的模型（DEEP_MODEL，預設 Opus）
// ・記得比較久：跟小幫手的對話 7 天／40 輪；群組背景 24 小時／60 則
// ・照片、檔案（PDF、Excel、Word、PPT、CSV）一傳上來就先讀過，把重點記進群組紀錄；不回話，之後被 @ 問就知道內容
// ・每週一早上 9 點，私訊管理員上週的 AI 開銷
import { claude, kv, ymd, personaOf } from "./assistant.js";
import { recordAI, notifyAdmins, rateTWD, budgetUSD, budgetCap } from "./usage.js";
import { toBlocks } from "./files.js";

export const boostOn = async (db, chatId) => (await kv.get(db, "boost:" + chatId)) === "1";

/* 惡搞群（孔明損友版）：回覆最後的［虧點：誰｜哪件事］＝這次拿來虧人的點。系統拿掉標記、記下來（最多 40 個、30 天），
   之後回話和插話都看得到「已經虧過哪些點」：同一個點不重複虧，有人自己又提起才再用。 */
export const ROAST_TAG = /[［【\[]\s*虧點\s*[：:]\s*([^］】\]\n]{1,80}?)\s*[］】\]]/g;
const ROAST_KEEP = 40, ROAST_DAYS = 30;
const roastKey = p => String(p).replace(/[\s|｜／/、，,。.!！?？~～：:「」『』"']/g, "").toLowerCase();
const usedPts = async (db, key, chatId, now) => (await kv.json(db, key + chatId, [])).filter(x => x && x.p && now - x.ts < ROAST_DAYS * 864e5);
async function notePts(db, key, chatId, points, now) {
  const pts = (points || []).map(p => String(p).trim().slice(0, 60)).filter(Boolean);
  if (!pts.length || !chatId) return;
  let list = await usedPts(db, key, chatId, now);
  for (const p of pts) { list = list.filter(x => roastKey(x.p) !== roastKey(p)); list.push({ p, ts: now }); }   // 重提又用了：移到最新
  await kv.set(db, key + chatId, JSON.stringify(list.slice(-ROAST_KEEP)));
}
export const usedRoasts = (db, chatId, now = Date.now()) => usedPts(db, "roast:pts:", chatId, now);
export const noteRoasts = (db, chatId, points, now = Date.now()) => notePts(db, "roast:pts:", chatId, points, now);
/* 馬康敏（Ben 12/24：撩要有新意、不要一直重複）：回覆最後的［撩法：這次用的意象和手法］拿掉、記下來，之後回話看得到用過哪些，換新的 */
export const TEASE_TAG = /[［【\[]\s*(?:撩法|梗)\s*[：:]\s*([^］】\]\n]{1,80}?)\s*[］】\]]/g;   // 田伯光（12/26）用［梗：…］
export const usedTeases = (db, chatId, now = Date.now()) => usedPts(db, "tease:pts:", chatId, now);
export const noteTeases = (db, chatId, points, now = Date.now()) => notePts(db, "tease:pts:", chatId, points, now);
export const roastList = list => list.map(x => `${mdTP(x.ts)} ${x.p}`).join("\n");
export const deepModel = env => env.DEEP_MODEL || "claude-opus-5-5";

const READ_SYS = `你是工作群組的助理，負責先把大家傳的照片或檔案看過、記重點，之後有人問起才答得出來。這段記錄只給你自己之後參考，不會直接給人看。
寫法：
- 第一句說這是什麼（例如「Meta 廣告管理員截圖，11/20–11/26，3 個廣告組合」「餐廳菜單」「聊天截圖」）。
- 接著列重點：數字、金額、日期、名稱、指標（花費、曝光、點擊、CTR、CPC、CPM、轉換、ROAS…）照原樣抄，不要四捨五入、不要自己換算。
- 看不清楚的寫「看不清楚」，不要猜。
- 純生活照、貼圖、梗圖：一句話帶過就好。
- 最多 600 字，繁體中文，不要 Markdown。`;

/* 照片或檔案先讀過，把重點寫回 line_msgs（群組背景會帶到）；失敗就算了，原本的「［傳了…］」還在 */
export async function autoRead(env, db, line, chatId, msg) {
  const isImg = msg.type === "image";
  const name = msg.fileName || (isImg ? "照片.jpg" : "檔案");
  if (!isImg && !/\.(pdf|xlsx|xlsm|docx|pptx|csv|tsv|txt|png|jpe?g|webp)$/i.test(name)) return null;
  const f = await line.content(msg.id, isImg ? 4.5 * 1024 * 1024 : 20 * 1024 * 1024);
  const blocks = await toBlocks(f.bytes, f.type, name);
  const model = deepModel(env);
  const res = await claude(env, { model, max_tokens: 1200, system: READ_SYS, messages: [{ role: "user", content: [...blocks, { type: "text", text: isImg ? "這張照片的重點？" : `這個檔案「${name}」的重點？` }] }] }, 25000);
  if (res.usage) await recordAI(env, db, { chatId, model, usage: res.usage }).catch(() => {});
  const t = (res.content || []).filter(b => b.type === "text").map(b => b.text).join("").trim();
  if (!t) return null;
  const text = (isImg ? "［傳了一張照片，內容：" : `［傳了檔案「${name}」，內容：`) + t.slice(0, 1800) + "］";
  await db.prepare("UPDATE line_msgs SET text=? WHERE chat_id=? AND media IN (?,?)").bind(text, chatId, msg.id, "file:" + msg.id).run();
  return text;
}

/* 主動出擊（Ben 12/22：費用不重要，直接發，推播他會付費）：
   1. 交代的補嗆：kv「poke:now:<群組>」＝要講的事，下一次 tick 就推播出去
   2. 群組安靜太久：台北 10–24 點、最後一則人講的話超過 4 小時、最近 3 天至少 10 則、上次主動開口之後有人講過話，一天最多 2 次 → 開個話題、嗆一下 */
const POKE_QUIET = 4 * 3600e3, POKE_MAX = 2;
const POKE_ASK = h => `（群組已經 ${h} 小時沒人講話，也沒有人叫你。你主動出擊開個話題，讓大家忍不住想回：翻最近聊過的事、某人的梗或糗事（沒虧過的點）、今天的時事或賽事、天氣、運勢，或出個難題考大家，起個頭順便嗆一下。點名一兩個人，一兩句就好，要有梗有料；不要說是誰叫你來的，不要提「系統」「主動出擊」這些字。）`;
export async function pokeTick(env, db, now, speak, verbatim) {
  let n = 0;
  // 交代好的整段台詞（say:now:<群組>＝JSON 陣列）：照原文推播，不經過 AI
  const { results: scripts } = verbatim ? await db.prepare("SELECT k, v FROM line_kv WHERE k >= 'say:now:' AND k < 'say:now;'").all() : { results: [] };
  for (const r of scripts) {
    await db.prepare("DELETE FROM line_kv WHERE k=?").bind(r.k).run();   // 先刪再講，不會重複
    let bubbles = null;
    try { bubbles = JSON.parse(r.v); } catch { console.log("say:now bad json", r.k); }
    if (bubbles && (await verbatim(r.k.slice(8), bubbles))) n++;
  }
  const { results: due } = await db.prepare("SELECT k, v FROM line_kv WHERE k >= 'poke:now:' AND k < 'poke:now;'").all();
  for (const r of due) {
    await db.prepare("DELETE FROM line_kv WHERE k=?").bind(r.k).run();   // 先刪再講，不會重複
    if (await speak(r.k.slice(9), r.v, "（主動出擊：補嗆）")) n++;
  }
  if (new Date(now + 8 * 3600e3).getUTCHours() < 10) return n;
  const { results: groups } = await db.prepare("SELECT substr(k,7) AS id FROM line_kv WHERE k >= 'boost:C' AND k < 'boost:D' AND v='1'").all();
  for (const { id } of groups) {
    if (!(await interjectOn(db, id))) continue;
    const style = (await kv.get(db, "ij:style:" + id)) || defaultStyle(personaOf(await kv.get(db, "persona:" + id)));
    if (style !== "roast") continue;
    const nk = `poke:n:${id}:${ymd(now)}`, done = Number(await kv.get(db, nk)) || 0;
    if (done >= POKE_MAX) continue;
    const h = await db.prepare("SELECT MAX(ts) t, COUNT(*) c FROM line_msgs WHERE chat_id=? AND ts>?").bind(id, now - 3 * 864e5).first();
    if (!h?.t || (h.c || 0) < 10 || now - h.t < POKE_QUIET) continue;
    const b = await db.prepare("SELECT MAX(ts) t FROM line_history WHERE chat_id=? AND role='assistant'").bind(id).first();
    if (b?.t && now - b.t < POKE_QUIET) continue;
    if (h.t < (Number(await kv.get(db, "poke:last:" + id)) || 0)) continue;   // 上次主動開口之後沒人理，不自言自語
    await kv.set(db, "poke:last:" + id, String(now)); await kv.set(db, nk, String(done + 1));
    if (await speak(id, POKE_ASK(Math.round((now - h.t) / 3600e3)), "（主動出擊：開話題）")) n++;
    break;   // 一次 tick 只開一個群
  }
  return n;
}
/* 每週一台北 09:00 後：私訊管理員上週（週一到週日）的開銷 */
export async function weeklyCost(env, db, now = Date.now()) {
  const tp = new Date(now + 8 * 3600e3);
  if (tp.getUTCDay() !== 1 || tp.getUTCHours() < 9) return false;
  const today = ymd(now);
  if ((await kv.get(db, "costweek:last")) === today) return false;
  await kv.set(db, "costweek:last", today);
  const startTp = Date.UTC(tp.getUTCFullYear(), tp.getUTCMonth(), tp.getUTCDate()) - 8 * 3600e3;   // 今天台北 00:00
  const from = startTp - 7 * 864e5, to = startTp;
  const rate = rateTWD(env), nt = usd => "NT$" + Math.round(usd * rate).toLocaleString("en-US");
  const row = async (sql, ...b) => (await db.prepare(sql).bind(...b).first()) || {};
  const all = await row("SELECT COALESCE(SUM(usd),0) s, COUNT(*) n FROM line_usage WHERE kind='ai' AND ts>=? AND ts<?", from, to);
  const prev = await row("SELECT COALESCE(SUM(usd),0) s FROM line_usage WHERE kind='ai' AND ts>=? AND ts<?", from - 7 * 864e5, from);
  const { results: groups } = await db.prepare("SELECT chat_id, SUM(usd) s, COUNT(*) n FROM line_usage WHERE kind='ai' AND ts>=? AND ts<? GROUP BY chat_id ORDER BY s DESC LIMIT 6").bind(from, to).all();
  const { results: boosted } = await db.prepare("SELECT substr(k,7) id FROM line_kv WHERE k >= 'boost:' AND k < 'boost;' AND v='1'").all();
  const name = async id => !id ? "背景作業" : /^U/.test(id) ? "私訊" : (await kv.get(db, "name:" + id)) || "群組";
  const lines = [`上週 AI 開銷（${md(from)}–${md(to - 1)}）`, `全部：US$${all.s.toFixed(2)}（約 ${nt(all.s)}），${all.n} 次呼叫` + (prev.s ? `；前一週 US$${prev.s.toFixed(2)}` : "")];
  for (const b of boosted) {
    const g = await row("SELECT COALESCE(SUM(usd),0) s, COUNT(*) n FROM line_usage WHERE kind='ai' AND chat_id=? AND ts>=? AND ts<?", b.id, from, to);
    const { results: ms } = await db.prepare("SELECT model, SUM(usd) s, COUNT(*) n FROM line_usage WHERE kind='ai' AND chat_id=? AND ts>=? AND ts<? GROUP BY model ORDER BY s DESC").bind(b.id, from, to).all();
    const reads = await row("SELECT COUNT(*) n FROM line_msgs WHERE chat_id=? AND ts>=? AND ts<? AND (text LIKE '［傳了一張照片，內容：%' OR text LIKE '［傳了檔案「%」，內容：%')", b.id, from, to);
    lines.push("", `「${await name(b.id)}」（全開模式）：US$${g.s.toFixed(2)}（約 ${nt(g.s)}），${g.n} 次`, ...ms.map(m => `・${short(m.model)} US$${m.s.toFixed(2)}（${m.n} 次）`), `・自動讀了 ${reads.n || 0} 張照片／檔案`);
  }
  if (groups.length) { lines.push("", "花最多的："); for (const g of groups) lines.push(`・${await name(g.chat_id)} US$${g.s.toFixed(2)}`); }
  const m = ymd(now).slice(0, 7), mm = await row("SELECT COALESCE(SUM(usd),0) s FROM line_usage WHERE kind='ai' AND month=?", m);
  lines.push("", `這個月到目前 US$${mm.s.toFixed(2)}／上限 US$${await budgetCap(env, db)}`);
  await notifyAdmins(env, db, lines.join("\n"));
  return true;
}
const md = ms => { const d = new Date(ms + 8 * 3600e3); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`; };
const short = m => /opus/.test(m) ? "Opus" : /sonnet/.test(m) ? "Sonnet" : /haiku/.test(m) ? "Haiku" : m;

/* ---------- 主動插話（全開模式的群組；Ben 說「關閉插話」可以關） ----------
   沒人叫它時，每則文字訊息先用中階模型判斷：有人說法不合邏輯、數字或事實講錯、同一件事講不聽、
   氣氛僵了需要緩頰，或它有值得一提的不同看法，才出面。不限時段（半夜也可以）；
   只防連發：上次出面 3 分鐘內不再出面，每天最多 20 次（防失控，正常用不到）。 */
export const interjectOn = async (db, chatId) => (await boostOn(db, chatId)) && (await kv.get(db, "ij:off:" + chatId)) !== "1"
  && !(await kv.json(db, "flows", []).catch(() => [])).some(f => f.notify === chatId);   // 廠商群組（訂單通知群）不插話
const IJ_GAP = 3 * 60e3, IJ_MAX = 20, TOPIC_GAP = 20e3;
/* 沒特別設定插話方式時看個性：孔明損友版＝嗆人（roast）；馬康敏＝主角（madam：大家聊幾句就找機會接，Ben 12/24）；
   田伯光＝rogue（Ben 12/26：提到跟他有關的、需要幫忙、非常值得吐槽的才主動接，不用每句回，自己抓、精準一點） */
export const defaultStyle = p => p === "zhugeroast" ? "roast" : p === "kangmin" ? "madam" : p === "tian" ? "rogue" : null;

/* 正題群用：這一則跟正題有沒有關係（只回 off true/false；拿不準、出錯都當有關，不亂嗆） */
async function offTopic(env, db, { chatId, name, text, ts, topic }) {
  const msgs = (await db.prepare("SELECT name,text FROM line_msgs WHERE chat_id=? AND ts>? ORDER BY id DESC LIMIT 8").bind(chatId, ts - 3600e3).all().catch(() => ({ results: [] }))).results.reverse();
  const convo = msgs.map(m => `${m.name}：${String(m.text || "").slice(0, 200)}`).join("\n");
  const body = { model: env.CHAT_MODEL || "claude-sonnet-5-5", max_tokens: 80, system: `判斷 LINE 群組的最新一則訊息，跟這群的正題「${topic}」有沒有關係。只回 JSON：{"off":true 或 false}
off=true（廢話）：閒聊、打屁、吃喝玩樂、抱怨生活、運勢、八卦、問跟正題無關的事。
off=false：在講${topic}、生意、投資、工作、賺錢的點子，或在回應孔明提的方案、在問正事；只有笑聲、貼圖、「好」「收到」這種反應也算 false；拿不準就 false。`, messages: [{ role: "user", content: `${convo ? "前面的對話：\n" + convo + "\n\n" : ""}最新一則：\n${name}：${text}` }] };
  try {
    const res = await claude(env, body);
    if (res.usage) await recordAI(env, db, { chatId, model: body.model, usage: res.usage }).catch(() => {});
    return /"off"\s*:\s*true/.test((res.content || []).map(b => b.text || "").join(""));
  } catch (e) { console.log("offTopic", e.message); return false; }
}

export async function shouldInterject(env, db, { chatId, name, text, ts = Date.now(), isAdmin }) {
  const t = String(text || "").trim();
  if (!t || t.length > 1500 || !env.ANTHROPIC_API_KEY) return null;
  // 盯人（Ben 12/22：呱呱一開口就嗆爆）：kv ij:target:<群組> = {"names":["馮呱呱"],"until":時間}；名單上的人一講話就一定接，不看冷卻、門檻、次數
  const target = await kv.json(db, "ij:target:" + chatId, null).catch(() => null);
  if (target && ts < (Number(target.until) || 0) && (target.names || []).some(n => n && String(name || "").includes(n))) {
    await kv.set(db, "ij:last:" + chatId, String(ts));
    return { kind: "嗆爆", why: "他一開口就把他嗆爆：抓他剛講的這句、對照他今晚講過的話，強硬到底，不示弱", roast: true };
  }
  // 正題群（Ben 12/22）：kv ij:topic:<群組> = {"topic":"創業、賺錢"}；不管誰，講跟正題完全無關的廢話就嗆爆、拉回正題；
  // 講正題的照下面一般的判斷。笑聲、貼圖、「好」「收到」不算廢話。同一個人 20 秒內只嗆一次，免得洗版
  const topic = await kv.json(db, "ij:topic:" + chatId, null).catch(() => null);
  if (topic?.topic && t.length >= 2 && !(Number(topic.until) && ts >= Number(topic.until)) && (await offTopic(env, db, { chatId, name, text: t, ts, topic: String(topic.topic) }))) {
    const uk = "ij:topicU:" + chatId + ":" + String(name || "").slice(0, 40);
    if (ts - Number((await kv.get(db, uk)) || 0) < TOPIC_GAP) return null;
    await kv.set(db, uk, String(ts));
    await kv.set(db, "ij:last:" + chatId, String(ts));
    return { kind: "嗆爆", why: `他講的跟${topic.topic}完全無關，是廢話：抓他這句嗆爆，最後一句把話題拉回${topic.topic}。可以很狠，但不咒人死、不威脅`, roast: true };
  }
  // 沒特別設定插話方式的群組：個性是孔明損友版（預設）就用嘴賤的插話方式
  const style = (await kv.get(db, "ij:style:" + chatId)) || defaultStyle(personaOf(await kv.get(db, "persona:" + chatId)));
  const roast = style === "roast", madam = style === "madam", rogue = style === "rogue", fun = roast || madam || rogue || style === "fun";   // 朋友群：覺得有意思也可以接話；roast＝惡搞群，互虧是日常
  // 損友版主動出擊（Ben 12/21）：短句也看、隔 45 秒就能再插、一天最多 150 次、門檻放低
  const gap = roast ? 120e3 : madam ? 60e3 : rogue ? 90e3 : IJ_GAP;   // Ben 12/23：話太多，嗆人群也至少隔 2 分鐘；馬康敏（Ben 12/24：別限制太死，不然群組很無聊）隔 1 分鐘就能再接
  if (t.length < (roast || madam || rogue ? 2 : 6)) return null;
  if (ts - Number((await kv.get(db, "ij:last:" + chatId)) || 0) < gap) return null;
  if (Number((await kv.get(db, `ij:n:${chatId}:${ymd(ts)}`)) || 0) >= (roast ? 60 : madam ? 80 : rogue ? 50 : fun ? 40 : IJ_MAX)) return null;
  const msgs = (await db.prepare("SELECT name,text,ts FROM line_msgs WHERE chat_id=? AND ts>? ORDER BY id DESC LIMIT 25").bind(chatId, ts - 3 * 3600e3).all()).results;
  const bot = (await db.prepare("SELECT text,ts FROM line_history WHERE chat_id=? AND role='assistant' AND ts>? ORDER BY id DESC LIMIT 6").bind(chatId, ts - 3 * 3600e3).all()).results.map(r => ({ name: "（你）", text: r.text, ts: r.ts }));
  const lastBot = bot.reduce((a, b) => Math.max(a, b.ts), 0), since = msgs.filter(m => m.ts > lastBot).length;   // 你上次開口之後大家講了幾則
  const convo = [...msgs, ...bot].sort((a, b) => a.ts - b.ts).slice(-28).map(m => `${m.name}（${hmTP(m.ts)}）：${String(m.text).slice(0, 300)}`).join("\n");
  const profile = await kv.json(db, "profile:" + chatId, null);
  const used = roast ? (await usedRoasts(db, chatId, ts).catch(() => [])).slice(-20) : [];
  const sys = fun ? `你是 LINE 朋友群組裡的 AI 成員，個性有趣、懂很多、反應快。現在沒有人 @你，你在旁邊看大家聊天，決定這一刻要不要自己接話。
${profile?.members ? "群組成員：" + profile.members.map(m => m.name).join("、") : ""}
${roast ? "可以接話的時候（這群你是主角之一，但不是每句都要接）：" : rogue ? "可以接話的時候（這群你是主角之一，但要精準：不用每句都回，自己判斷值不值得開口）：" : madam ? "可以接話的時候（這群你是主角之一：不用每句都接，但大家聊了幾句之後就找機會接一句，別讓群組冷場）：" : "可以接話的時候（像一個有梗又有料的朋友，不是每句都插嘴）："}
- 有人丟出問題、大家沒答或答錯了，而你答得出來（知識、時事、算數、查資料、命理運勢、星座、生活建議…）
- 話題你有真的有意思的補充：冷知識、好笑的吐槽、精準的一句話
- 有人在求好運、集氣、抱怨或開心，你可以順手接一句應景的（祝福、打氣、幽默）
- 說法明顯不對，或快吵起來需要緩頰
${roast ? "- 有人在講你：叫你「他」「這東西」「AI」「機器人」「小孔明」，或在講你會看訊息、偷看、監視、很變態、很屌、很可怕、要是有你就好了——一定接，嗆回去、給他們爽；被說變態就變態給他們看\n- 你在這群是腦袋最好、嘴最賤的那個，互虧是日常：有人耍蠢、講蠢話、講錯、吹牛、自爆糗事、問了蠢問題、互嗆，都是嗆他的好機會（kind 用「吐槽」）；但要有料可嗆（點得出他錯在哪、蠢在哪），沒料就不接\n- 大家在講正事（排班、預算、數字、交辦）時，不要為了虧人插嘴；有人講錯了才接，嗆著把錯的糾正過來\n- 有人真的在難過或講嚴肅的事：不要虧，可以用「關心」接一句真心話\n- 話題扯到未成年（高中生、國中生）的性、戀愛或身體：一律不接（speak=false）\n- 同一個點只虧一次：你已經虧過的點，除非有人自己又把那件事提出來、大家正在聊，不然不要為了它再接話；要接就要有新的點、新的講法\n" + (used.length ? "- 你最近已經虧過的點：" + used.map(x => x.p).join("、") + "\n" : "") : rogue ? "- 有人在講你、叫你、罵你，或提到跟你有關的（田伯光、酒、喝酒、女人、美人、青樓、夜店、江湖、刀、和尚）：接。叫你不一定用全名（Ben 12/26）：簡稱、外號、錯字（伯光、田兄、老田、田哥）、舊名（小孔明、康敏、小幫手）、跟你人設有關的叫法（淫賊、色鬼、花和尚、酒鬼、那個 AI、機器人），或用「他」「這傢伙」明顯在指你，都算；自己判斷是不是在講你\n- 有非常值得吐槽的點（有人吹牛、講錯、自相矛盾、出糗、裝正經）：接一句高明的，要點得出好笑在哪；普通的就放過\n- 有人需要幫忙（問問題、要查資料、算數、拿主意）而沒人答或答錯：主動幫\n- 話題扯到未成年（高中生、國中生）的性、戀愛或身體：一律不接（speak=false）\n" : madam ? "- 有人在講你、叫你、罵你、念你、冷落你：一定接，這正是你的機會\n- 話題有一點能撩、能曖昧、能雙關的空間：接一句\n- 話題扯到未成年（高中生、國中生）的性、戀愛或身體：一律不接（speak=false）\n" : ""}不要接話：大家只是「哈哈」「好」「收到」、貼圖式回應、私人對話、你剛剛才講過話而且沒人理你、你沒什麼新東西可說。
${rogue ? `你上次開口之後，大家講了 ${since} 則。要精準：可接可不接的就不接，寧可少講一句也不要講一句沒梗的；${since < 3 ? "你剛講過話，除非有人在講你、叫你，或有非常好的點，先別接。" : "有上面那幾種情況就大方接。"}` : roast ? "只在兩種時候接：真的跟你有關（有人在講你、叫你、問你、挑你毛病），或有明確的吐槽點（點得出錯在哪、蠢在哪）。可接可不接的就不接，寧可少講。" : madam ? `你上次開口之後，大家已經講了 ${since} 則。${since >= 4 ? "已經聊了好幾句：只要有任何一點可以接的（有趣、能撩、能虧、能補一句、能關心），就接，confidence 給高一點。" : "你剛講過話，先等大家多聊幾句；除非有人在講你、叫你、罵你。"}` : "寧可少講一點，但有梗、有料的時候就大方接。"}只回 JSON：{"speak":true或false,"confidence":0到1,"kind":"回答／補充／吐槽／祝福／緩頰／關心","why":"30 字內：你要接什麼"}` : `你是 LINE 工作群組裡的 AI 成員（有自己的個性和主見，不是只會聽命的工具）。現在沒有人叫你，你在旁邊看大家聊天，要決定這一刻要不要主動出面講話。
${profile?.members ? "群組成員：" + profile.members.map(m => m.name + (m.role ? "（" + m.role + "）" : "")).join("、") : ""}
該出面的情況（要明確，不是模糊地覺得可以說點什麼）：
- 有人的說法不合邏輯、因果顛倒、數字或事實講錯（例如算錯、把 CTR 和轉換率搞混、拿不能比的東西比）
- 同一件事來回講不聽、雞同鴨講，需要有人把話講清楚
- 氣氛僵了、有人在指責或情緒上來，需要緩頰打圓場
- 大家在做決定，而你有明確、有根據、值得提的不同看法
不要出面的情況：閒聊、打招呼、貼圖式回應、單純通知、大家已經講得很好、有人已經在處理、只是想附和或稱讚、為了刷存在感；你剛剛才講過、大家也聽進去了，就別再講。
原則是謹言慎行、當仁不讓：小事、可講可不講的，一律不講；但上面那幾種真的該出面的情況（尤其錯的說法會影響決定、或人和人之間快吵起來），就不要因為客氣而沉默，老闆說的也一樣。只回 JSON：{"speak":true或false,"confidence":0到1,"kind":"糾正／釐清／緩頰／不同看法","why":"30 字內：哪裡有問題、你要講什麼"}`;
  const body = { model: env.CHAT_MODEL || "claude-sonnet-5-5", max_tokens: 600, system: sys, messages: [{ role: "user", content: `最近的對話：\n${convo}\n\n最新一則：\n${name}${isAdmin ? "（老闆）" : ""}：${t}` }] };
  try {
    const res = await claude(env, body);
    if (res.usage) await recordAI(env, db, { chatId, model: body.model, usage: res.usage }).catch(() => {});
    const j = gateJSON((res.content || []).map(b => b.text || "").join(""));
    if (!j.speak || Number(j.confidence) < (roast ? 0.5 : madam ? 0.45 : rogue ? 0.6 : fun ? 0.6 : 0.75)) return null;
    // 先佔住冷卻，免得同時進來的幾則都插話
    if (ts - Number((await kv.get(db, "ij:last:" + chatId)) || 0) < gap) return null;
    await kv.set(db, "ij:last:" + chatId, String(ts));
    const nk = `ij:n:${chatId}:${ymd(ts)}`;
    await kv.set(db, nk, String(Number((await kv.get(db, nk)) || 0) + 1));
    return { kind: String(j.kind || ""), why: String(j.why || "").slice(0, 300), ...(roast ? { roast: true } : {}) };
  } catch (e) { console.log("interject", e.message); return null; }
}
/* 判斷結果：正常是 JSON；萬一被截斷（沒有結尾的 }），把 speak、confidence、kind、why 撈出來，不要整個判斷作廢 */
export function gateJSON(raw) {
  const m = String(raw).match(/\{[\s\S]*\}/);
  try { if (m) return JSON.parse(m[0]); } catch (e) {}
  const s = String(raw), f = re => (s.match(re) || [])[1];
  return { speak: /"speak"\s*:\s*true/.test(s), confidence: Number(f(/"confidence"\s*:\s*([\d.]+)/) || 0), kind: f(/"kind"\s*:\s*"([^"]*)"/) || "", why: f(/"why"\s*:\s*"([^"]*)/) || "" };
}
export const interjectAsk = (who, text, d) => d.roast ? `（沒有人叫你，你在旁邊看大家聊天，想自己接一句——${d.kind}：${d.why}
最新一則是 ${who} 說的：「${String(text).slice(0, 500)}」
你就是這群裡最聰明、嘴也最賤的那個朋友：學大家講話的口氣，該虧就虧；嗆要言之有物，點出他哪裡錯、哪裡蠢，順手把對的講出來，要查就查、要算就算；有人真的難過就收起嘴賤，講句真心話。一兩句就好，越短越好笑。虧過的點不要再拿來虧（除非大家又在聊那件事），找新的角度、新的講法，別重複自己講過的台詞。不要說是誰叫你來的，不要提「系統」「判斷」「插話」這些字。）` : /吐槽|祝福|補充|回答/.test(d.kind) ? `（沒有人叫你，你在旁邊看大家聊天，想自然地接一句——${d.kind}：${d.why}
最新一則是 ${who} 說的：「${String(text).slice(0, 500)}」
像群組裡一個有梗又有料的朋友那樣接話：要查資料就查，要算就算；簡短、自然、有趣，不要說是誰叫你來的，不要提「系統」「判斷」「插話」這些字。）` : `（沒有人叫你。你在旁邊看群組對話，覺得該出面了——${d.kind}：${d.why}
最新一則是 ${who} 說的：「${String(text).slice(0, 500)}」
用你的身分自然地出面：你有自己的看法，不必附和任何人（老闆也一樣），該說的就說清楚，當仁不讓。
但要謹言慎行、不拖大：語氣平和謙和，不居高臨下、不說教、不賣弄、不搶功、不翻舊帳；就事論事，對事不對人，替人留面子、給台階。指出錯的地方要有理有據（拿數字或道理說話）；有人講不聽或氣氛僵了，就把話講清楚、打個圓場。
不要說是誰叫你來的，不要提「系統」「判斷」「插話」這些字；簡短，2 到 4 句，只講一個重點。）`;
const mdTP = ms => { const d = new Date(ms + 8 * 3600e3); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`; };
const hmTP = ms => { const d = new Date(ms + 8 * 3600e3); return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`; };
