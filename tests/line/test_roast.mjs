// 孔明損友版：同一個點只虧一次。回覆裡的［虧點：誰｜哪件事］拿掉、記下來；之後回話和插話判斷都看得到虧過哪些點
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { createHmac } from "node:crypto";
const R = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
const sq = new DatabaseSync(":memory:");
sq.exec(readFileSync(R + "/db/line.sql", "utf8"));
try { sq.exec("ALTER TABLE line_memory ADD COLUMN chat_id TEXT"); } catch (e) {}
sq.prepare("INSERT OR IGNORE INTO line_reports(month,data,created) VALUES(?,?,?)").run(new Date(Date.now() + 8 * 3600e3 - 2 * 864e5).toISOString().slice(0, 7), "{}", Date.now());
const db = { prepare(q) { const st = sq.prepare(q); let a = []; const o = {
  bind(...x) { a = x.map(v => v === undefined ? null : v); return o; },
  async first() { return st.get(...a) ?? null; }, async all() { return { results: st.all(...a) }; },
  async run() { const r = st.run(...a); return { meta: { changes: Number(r.changes) } }; } }; return o; } };
sq.prepare("INSERT INTO line_kv VALUES('admins',?)").run(JSON.stringify(["U_ben"]));
const G = "Croast", G2 = "Cplain";
sq.prepare("INSERT INTO line_kv VALUES(?,?)").run("persona:" + G, "zhugeroast");
let imgPrompts = [], toolTurn = null, calls = [], bodies = [], reply = "好的", sentN = 0, gateReply = { speak: false, kind: "吐槽", why: "", confidence: 0.2 };
let topicOff = false;
globalThis.fetch = async (url, init = {}) => {
  url = String(url); const body = typeof init.body === "string" ? JSON.parse(init.body) : null; calls.push({ url, body });
  const J = j => new Response(JSON.stringify(j), { status: 200 });
  if (/\/members\/count/.test(url)) return J({ count: 9 });
  if (/\/member\/|\/profile\//.test(url)) return J({ displayName: url.includes("U_ben") ? "Ben Wu" : "馮呱呱", pictureUrl: "https://profile.line-scdn.net/pic-" + url.split("/").pop() });
  if (url.startsWith("https://profile.line-scdn.net/")) return new Response(new Uint8Array([255, 216, 255, 224, 1, 2, 3]), { status: 200, headers: { "content-type": "image/jpeg" } });
  if (url.includes("api.openai.com/v1/images")) { imgPrompts.push(body?.prompt || ""); return J({ data: [{ b64_json: "QUJD" }], usage: { input_tokens: 10, output_tokens: 100 } }); }
  if (url.endsWith("/message/reply") || url.endsWith("/message/push")) return J({ sentMessages: (body.messages || []).map(() => ({ id: "s" + (++sentN) })) });
  if (url.includes("api.anthropic.com")) {
    bodies.push(body);
    if (/請只描述每張照片裡那個人的外觀/.test(JSON.stringify(body.system || ""))) return J({ content: [{ type: "text", text: JSON.stringify([{ i: 1, use: true, look: "短黑髮、黑框眼鏡" }, { i: 2, use: false, look: "" }]) }], stop_reason: "end_turn", usage: { input_tokens: 10, output_tokens: 5 } });
    if (toolTurn && body.tools) { const c = toolTurn; toolTurn = null; return J({ content: c, stop_reason: "tool_use", usage: { input_tokens: 10, output_tokens: 5 } }); }
    const sys = JSON.stringify(body.system);
    if (body.max_tokens === 80) return J({ content: [{ type: "text", text: JSON.stringify({ off: topicOff }) }], stop_reason: "end_turn", usage: { input_tokens: 10, output_tokens: 3 } });
    if (body.max_tokens === 600) return J({ content: [{ type: "text", text: typeof gateReply === "string" ? gateReply : JSON.stringify(gateReply) }], stop_reason: "end_turn", usage: { input_tokens: 10, output_tokens: 5 } });
    if (/整理一個 LINE 群組/.test(sys)) return J({ content: [{ type: "text", text: JSON.stringify({ members: [{ name: "馮呱呱", gender: "男", role: "朋友" }], relations: "好兄弟", bot_role: "損友" }) }], stop_reason: "end_turn", usage: { input_tokens: 10, output_tokens: 5 } });
    return J({ content: [{ type: "text", text: body.tools ? reply : "好的" }], stop_reason: "end_turn", usage: { input_tokens: 10, output_tokens: 5 } });
  }
  return J({});
};
const env = { DB: db, LINE_CHANNEL_TOKEN: "t", LINE_CHANNEL_SECRET: "s", ANTHROPIC_API_KEY: "a", LONG_RUN: "1" };
const wh = await import(R + "/functions/api/line/webhook.js");
const B = await import(R + "/lib/boost.js"), A = await import(R + "/lib/assistant.js");
let n = 0;
const send = async (u, text, chat = G) => { const ev = { type: "message", source: { type: "group", groupId: chat, userId: u }, message: { type: "text", id: "m" + n, text } };
  const body = JSON.stringify({ events: [{ webhookEventId: "e" + (n++), replyToken: "rt", timestamp: Date.now(), ...ev }] }); calls = []; bodies = [];
  await wh.onRequestPost({ request: new Request("https://x.dev/api/line/webhook", { method: "POST", body, headers: { "x-line-signature": createHmac("sha256", "s").update(body).digest("base64"), "x-from-queue": "1" } }), env });
  return calls.filter(c => c.url.endsWith("/message/reply")).flatMap(c => c.body.messages); };
const chatted = () => bodies.find(b => b.tools);
const sysOf = b => JSON.stringify(b?.system || "");
let ok = 0, bad = 0; const t = (c, m) => { if (c) ok++; else { bad++; console.log("FAIL", m); } };

// 虧人：標記拿掉、大家看不到，點記下來
reply = "呱呱又輸到脫褲了吧，汝等凡夫。\n［虧點：呱呱｜打牌又輸光］";
let ms = await send("U_gua", "小孔明，你評評理，我昨天手氣不錯");
const said = ms.map(m => m.text || "").join("\n");
t(/呱呱又輸到脫褲了吧/.test(said) && !/虧點/.test(said), "tag hidden from group: " + said);
t((await B.usedRoasts(db, G)).map(x => x.p).join() === "呱呱｜打牌又輸光", "point recorded");
t(!/虧點/.test(sq.prepare("SELECT text FROM line_history WHERE chat_id=? AND role='assistant' ORDER BY id DESC").get(G).text), "history without tag");
t(sysOf(chatted()).includes("同一個點只嗆一次") && sysOf(chatted()).includes("［虧點：誰｜哪件事］"), "persona asks for fresh jokes and tags");
// 下一次回話：看得到虧過的點
reply = "換個新的虧你。";
ms = await send("U_gua", "小孔明，再來啊");
t(/你最近已經拿來虧過人的點/.test(sysOf(chatted())) && sysOf(chatted()).includes("呱呱｜打牌又輸光") && /這些點都用過了/.test(sysOf(chatted())), "used points in prompt");
// 沒設損友版的群組：不放這段
await B.noteRoasts(db, G2, ["某人｜某件事"]);
sq.prepare("INSERT INTO line_kv VALUES(?,?)").run("persona:" + G2, "zhuge");
reply = "好的。";
await send("U_ben", "小孔明，幫我想一下", G2);
t(chatted() && !/你最近已經拿來虧過人的點/.test(sysOf(chatted())), "other personas unaffected");
// 同一個點再虧（有人重提）：不重複記，移到最新；最多 40 個；30 天前的不算
await B.noteRoasts(db, G, ["老喬｜又遲到"]);
await B.noteRoasts(db, G, ["呱呱 | 打牌又輸光"]);
let used = await B.usedRoasts(db, G);
t(used.length === 2 && used.at(-1).p === "呱呱 | 打牌又輸光", "re-raised point refreshed, not duplicated");
for (let i = 0; i < 45; i++) await B.noteRoasts(db, "Cmany", ["人" + i + "｜點" + i]);
used = await B.usedRoasts(db, "Cmany");
t(used.length === 40 && used.at(-1).p === "人44｜點44", "keeps latest 40");
await B.noteRoasts(db, "Cold", ["舊人｜舊點"], Date.now() - 31 * 864e5);
t(!(await B.usedRoasts(db, "Cold")).length, "older than 30 days dropped");
t(/^\d{1,2}\/\d{1,2} 老喬｜又遲到$/m.test(B.roastList(await B.usedRoasts(db, G))), "list shows date and point");
// 插話判斷（惡搞群）：附上虧過的點、同一個點不再為它插話
await A.kv.set(db, "ij:style:" + G, "roast");
bodies = [];
await B.shouldInterject(env, db, { chatId: G, name: "馮呱呱", text: "我今天打牌又輸了啦幹", ts: Date.now() });
const gate = bodies.find(b => b.max_tokens === 600);
t(gate && /同一個點只虧一次/.test(sysOf(gate)) && sysOf(gate).includes("你最近已經虧過的點：老喬｜又遲到、呱呱 | 打牌又輸光"), "gate knows used points");
t(/虧過的點不要再拿來虧/.test(B.interjectAsk("馮呱呱", "x", { roast: true, kind: "吐槽", why: "y" })), "interjection asks for new angle");
t(A.groupPersona("zhuge", "Ben", false).includes("調侃人也要求新"), "work persona avoids repeats too");
const zr = A.groupPersona("zhugeroast", "Ben", false);
t(zr.includes("「從未見過如此厚顏無恥之人」") && zr.includes("不要每則都用「某某，」開頭") && zr.includes("打太極") && zr.includes("在主公的其他群組做什麼"), "no stock lines, no listing abilities");
// 工作群的孔明：不談廣告、不撩女同事；其餘跟工作版孔明一樣
const zw = A.groupPersona("zhugework", "Ben", false), zg = A.groupPersona("zhuge", "Ben", false);
t(zw.includes("你就是諸葛亮") && zw.includes("跟男同事一樣真心敬重") && !/撩撥|愛慕|情話或/.test(zw) && !zw.includes("廣告") && zw.includes("排班＝調兵遣將") && zg.includes("小小撩撥"), "work-group zhuge variant");
sq.prepare("INSERT INTO line_kv VALUES(?,?)").run("persona:Cwork", "zhugework");
reply = "好。";
await send("U_ben", "小孔明，明天誰到？", "Cwork");
t(sysOf(chatted()).includes("跟男同事一樣真心敬重") && !sysOf(chatted()).includes("小小撩撥"), "work-group persona used");
// 預設個性（Ben 12/21）：沒設定的群組、新群組一律孔明損友版；黃腔只在標記全是男生的群
t(A.personaOf(null) === "tianwork" && A.personaOf("charm") === "tianwork" && A.personaOf("off") === "off" && A.personaOf("zhuge") === "zhuge" && A.personaOf("kangmin") === "kangmin", "default persona is the normal 田伯光 (12/26)");
reply = "好。";
await send("U_ben", "小孔明，在嗎", "Cnew");
t(/你是田伯光/.test(sysOf(chatted())) && /萬里獨行/.test(sysOf(chatted())) && /不開黃腔、不講葷段子/.test(sysOf(chatted())) && !/你就是諸葛亮/.test(sysOf(chatted())) && /from 小孔明/.test(sysOf(chatted())) && !/母狗|風流帳/.test(sysOf(chatted())), "new group gets the normal 田伯光, no dirty jokes") ;
sq.prepare("INSERT INTO line_kv VALUES(?,?)").run("men:" + G, "1");
await send("U_gua", "小孔明，在嗎");
t(/這群全是男生/.test(sysOf(chatted())) && !/不開黃腔/.test(sysOf(chatted())), "all-male group keeps dirty jokes");
// 功能表：孔明群組不亮（打太極）；私訊管理員照樣有
ms = await send("U_ben", "說明", "Cnew");
t(!ms.some(m => m.type === "flex"), "no feature menu in roast group");
const dm = async (u, text) => { const ev = { type: "message", source: { type: "user", userId: u }, message: { type: "text", id: "m" + n, text } };
  const body = JSON.stringify({ events: [{ webhookEventId: "e" + (n++), replyToken: "rt", timestamp: Date.now(), ...ev }] }); calls = [];
  await wh.onRequestPost({ request: new Request("https://x.dev/api/line/webhook", { method: "POST", body, headers: { "x-line-signature": createHmac("sha256", "s").update(body).digest("base64"), "x-from-queue": "1" } }), env });
  return calls.filter(c => c.url.endsWith("/message/reply")).flatMap(c => c.body.messages); };
ms = await dm("U_ben", "說明");
t(ms.some(m => m.type === "flex" || /小孔明|小幫手/.test(m.text || "")), "admin DM still gets the menu");
// 馬夫人（Ben 12/24）：全是男生的群才有成人暗示、其他群乾淨版；一樣不亮功能表；插話用朋友群的方式（不嗆人）
sq.prepare("INSERT OR REPLACE INTO line_kv VALUES(?,?)").run("persona:Cmadam", "kangmin");
await send("U_ben", "小孔明，在嗎", "Cmadam");
t(/馬夫人/.test(sysOf(chatted())) && /不講性暗示/.test(sysOf(chatted())) && !/推到最滿/.test(sysOf(chatted())) && !/骨子裡極其淫蕩/.test(sysOf(chatted())) && !/那些夜裡的事/.test(sysOf(chatted())) && !/你就是諸葛亮/.test(sysOf(chatted())) && /你是孔明先生派來的/.test(sysOf(chatted())) && !/母狗/.test(sysOf(chatted())), "madam clean version in unmarked group");
sq.prepare("INSERT OR REPLACE INTO line_kv VALUES(?,?)").run("men:Cmadam", "1");
await send("U_ben", "小孔明，在嗎", "Cmadam");
t(/推到最滿/.test(sysOf(chatted())) && /骨子裡極其淫蕩/.test(sysOf(chatted())) && /粗俗就輸了/.test(sysOf(chatted())) && /反差是你最厲害的一招/.test(sysOf(chatted())) && /照原著拿捏康敏/.test(sysOf(chatted())) && /杏子林/.test(sysOf(chatted())) && /［撩法/.test(sysOf(chatted())) && /直接描寫性行為/.test(sysOf(chatted())) && /馬康敏/.test(sysOf(chatted())) && /未成年一律不碰/.test(sysOf(chatted())) && /絕不為了討罵故意答錯/.test(sysOf(chatted())), "madam adult hints only in all-male group");
// Ben 12/24：說話像金庸小說（不要太現代、也不要整段文言），詩詞偶爾點一句；有人要裸照就聰明地擋，再畫一張看得到的自己（self=true，臉照大頭貼）
{ const s = sysOf(chatted());
  t(/你是孔明先生派來的/.test(s) && /from 小孔明/.test(s) && /苦肉計/.test(s) && /母狗/.test(s), "madam says 孔明 sent her (explains the from-小孔明 label), plays the pity card");
  t(/金庸小說/.test(s) && /兩頭都不要走極端/.test(s) && /偶爾（不是每次）借一句唐宋詩詞/.test(s) && /馬滑霜濃/.test(s) && /要你脫/.test(s) && /draw_image（self=true）/.test(s) && /畫你自己.*一定設 self=true/.test(s), "madam: Jin Yong voice, poetry sparingly, clever refusal with her own face"); }
// 撩法（Ben 12/24：要有新意、不要一直重複）：［撩法：…］拿掉、記下來；下一次回話看得到用過哪些
reply = "（以扇掩唇）公子這話……妾身記下了。\n［撩法：以扇掩唇裝記仇］";
ms = await send("U_ben", "小孔明，夫人今天好美", "Cmadam");
{ const said = ms.map(m => m.text || "").join("");
  t(/妾身記下了/.test(said) && !/撩法/.test(said) && (await B.usedTeases(db, "Cmadam")).map(x => x.p).join() === "以扇掩唇裝記仇", "tease tag hidden and recorded: " + said); }
reply = "好。";
await send("U_ben", "小孔明，再說一次", "Cmadam");
t(/你最近已經用過的撩法/.test(sysOf(chatted())) && /以扇掩唇裝記仇/.test(sysOf(chatted())), "next reply sees used teases");
ms = await send("U_ben", "說明", "Cmadam");
t(!ms.some(m => m.type === "flex"), "no feature menu in madam group");
t(B.defaultStyle("kangmin") === "madam" && B.defaultStyle("zhugeroast") === "roast" && B.defaultStyle("zhuge") === null, "madam has her own interjection pace");
// 田伯光（Ben 12/26 帳號換人）：朋友群（tian）豪爽、好酒、愛吹牛、講義氣；葷段子只在全男群；原著的惡行和儀琳一律不提
sq.prepare("INSERT OR REPLACE INTO line_kv VALUES(?,?)").run("persona:Ctian", "tian");
await send("U_ben", "田兄，在嗎", "Ctian");
{ const s = sysOf(chatted());
  t(/你就是田伯光/.test(s) && /萬里獨行/.test(s) && /不可不戒/.test(s) && /好色那一面在這裡收起來/.test(s) && !/吹自己的風流帳/.test(s) && !/酒色之徒/.test(s) && /金庸小說/.test(s), "tian clean version in unmarked group"); }
sq.prepare("INSERT OR REPLACE INTO line_kv VALUES(?,?)").run("men:Ctian", "1");
await send("U_ben", "伯光，喝一杯", "Ctian");
{ const s = sysOf(chatted());
  t(/極為好色的酒色之徒/.test(s) && /三句不離酒色/.test(s) && /好色就好色到底/.test(s), "tian in all-male group is an all-out lecher and drunkard (Ben 12/26)");
  t(/幽默要高級/.test(s) && /葷而不俗/.test(s) && /不浮誇/.test(s) && /敢於表現/.test(s) && /同一種招式不要連用/.test(s), "tian humor: classy, fresh, bold, not over the top");
  t(/吹自己的風流帳/.test(s) && /強迫、下藥、偷襲、擄人、跟蹤女人都不是梗/.test(s) && /跟儀琳有關的事（她是未成年的小尼姑）一律不提/.test(s) && /［梗：/.test(s) && /一定設 self=true/.test(s) && /from 小孔明/.test(s), "tian full version only in all-male group, with hard limits"); }
reply = "哈哈，這酒田某包了！\n［梗：吹在衡陽城喝倒三條大漢］";
ms = await send("U_ben", "田兄，今晚誰請", "Ctian");
{ const said = ms.map(m => m.text || "").join("");
  t(/這酒田某包了/.test(said) && !/梗：/.test(said) && (await B.usedTeases(db, "Ctian")).map(x => x.p).join() === "吹在衡陽城喝倒三條大漢", "gag tag hidden and recorded: " + said); }
reply = "好。";
await send("U_ben", "田兄，再來", "Ctian");
t(/你最近已經用過的梗/.test(sysOf(chatted())) && /喝倒三條大漢/.test(sysOf(chatted())), "next reply sees used gags");
ms = await send("U_ben", "說明", "Ctian");
t(!ms.some(m => m.type === "flex") && B.defaultStyle("tian") === "rogue" && B.defaultStyle("tianwork") === null, "no feature menu in tian group; tian has his own precise chat-in style");
// 沒設插話方式的群組：個性是孔明就用嘴賤插話；嗆要有料
bodies = [];
await A.kv.set(db, "persona:Cnew2", "zhugeroast");   // 孔明損友版的群組（現在要明確設定；預設是正常版馬康敏）
await B.shouldInterject(env, db, { chatId: "Cnew2", name: "阿明", text: "地球是平的啦你們都被騙了", ts: Date.now() });
const g2 = bodies.find(b => b.max_tokens === 600);
t(g2 && /嘴最賤/.test(sysOf(g2)) && /沒料就不接/.test(sysOf(g2)) && /講正事/.test(sysOf(g2)), "roast group interjects with substance");
t(/言之有物/.test(B.interjectAsk("阿明", "x", { roast: true, kind: "吐槽", why: "y" })), "roast interjection has substance");
// 預算上限可以從 kv 調（Ben：不在乎費用）；超過上限才停插話、讀檔
const U = await import(R + "/lib/usage.js"), AU = await import(R + "/lib/audio.js");
const mon = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 7);
sq.prepare("INSERT INTO line_usage(ts,month,kind,chat_id,model,usd) VALUES(?,?,'ai','Cx','m',150)").run(Date.now(), mon);
t(!(await AU.budgetLeft(env, db)) && (await U.budgetCap(env, db)) === 100, "default cap 100");
await A.kv.set(db, "budget:usd", "1000");
t((await AU.budgetLeft(env, db)) && (await U.budgetCap(env, db)) === 1000 && (await U.buildReport(env, db, mon)).budget === 1000, "cap raised from kv");
// 廠商群組不插話；新群組預設全開
sq.prepare("INSERT OR REPLACE INTO line_kv VALUES('flows',?)").run(JSON.stringify([{ notify: "Cvend" }]));
await A.kv.set(db, "boost:Cvend", "1"); await A.kv.set(db, "boost:Cfriends", "1");
t(!(await B.interjectOn(db, "Cvend")) && (await B.interjectOn(db, "Cfriends")), "no interjection in vendor groups");
{ const body = JSON.stringify({ events: [{ webhookEventId: "ejoin", replyToken: "rt", timestamp: Date.now(), type: "join", source: { type: "group", groupId: "Cjoined" } }] }); calls = [];
  await wh.onRequestPost({ request: new Request("https://x.dev/api/line/webhook", { method: "POST", body, headers: { "x-line-signature": createHmac("sha256", "s").update(body).digest("base64"), "x-from-queue": "1" } }), env });
  const greet = calls.filter(c => c.url.endsWith("/message/reply")).flatMap(c => c.body.messages)[0]?.text || "";
  t((await A.kv.get(db, "boost:Cjoined")) === "1" && /田伯光|伯光|田兄/.test(greet) && !/小幫手|😊|亮/.test(greet), "new group: full mode on, 田伯光 greeting: " + greet); }
// 嗆人群（Ben 12/21 主動出擊；12/23 改：話太多，不用每句都回）：短句也看、有人講到他一定接；真的跟他有關或有明確吐槽點才接，兩次之間至少 2 分鐘
gateReply = { speak: true, kind: "吐槽", why: "有人在講亮", confidence: 0.4 };
bodies = []; const t0 = Date.now();
for (const c of ["Cpounce", "Ctrunc", "Cquiet"]) await A.kv.set(db, "persona:" + c, "zhugeroast");
t(!(await B.shouldInterject(env, db, { chatId: "Cpounce", name: "Joe", text: "變態", ts: t0 - 600e3 })), "roast skips low-confidence lines");
gateReply = { speak: true, kind: "吐槽", why: "有人在講亮", confidence: 0.6 };
bodies = [];
const d1 = await B.shouldInterject(env, db, { chatId: "Cpounce", name: "Joe", text: "變態", ts: t0 });
const gp = bodies.find(b => b.max_tokens === 600);
t(d1 && d1.roast && /有人在講你/.test(sysOf(gp)) && /寧可少講/.test(sysOf(gp)) && /不是每句都要接/.test(sysOf(gp)), "roast answers when it is about him or there is a clear roast point");
t(!(await B.shouldInterject(env, db, { chatId: "Cpounce", name: "Joe", text: "他好像會偷看我們的訊息", ts: t0 + 60e3 })), "2-minute gap between interjections");
t(!!(await B.shouldInterject(env, db, { chatId: "Cpounce", name: "Joe", text: "他好像會偷看我們的訊息", ts: t0 + 130e3 })), "can interject again after 2 minutes");
gateReply = { speak: true, kind: "吐槽", why: "有人在講亮", confidence: 0.55 };
await A.kv.set(db, "ij:style:Cfun", "fun");
t(!(await B.shouldInterject(env, db, { chatId: "Cfun", name: "Joe", text: "今天天氣真的很好耶", ts: t0 })), "fun style keeps the higher bar");
// 馬康敏的插話（Ben 12/24：別限制太死，不然群組很無聊）：門檻 0.45、隔 1 分鐘、大家聊了幾句就提醒她找機會接
await A.kv.set(db, "persona:Cmd", "kangmin");
for (let i = 0; i < 5; i++) sq.prepare("INSERT INTO line_msgs(chat_id,name,text,ts) VALUES(?,?,?,?)").run("Cmd", "Joe", "今晚要不要喝一杯 " + i, t0 - 300e3 + i * 1000);
gateReply = { speak: true, kind: "撩", why: "大家聊開了", confidence: 0.5 }; bodies = [];
const dm1 = await B.shouldInterject(env, db, { chatId: "Cmd", name: "Joe", text: "好啊", ts: t0 });
const mp = bodies.find(b => b.max_tokens === 600);
t(!!dm1 && !dm1.roast && /大家聊了幾句之後就找機會接一句/.test(sysOf(mp)) && /已經聊了好幾句/.test(sysOf(mp)) && /一定接，這正是你的機會/.test(sysOf(mp)), "madam speaks up after a few messages");
t(!(await B.shouldInterject(env, db, { chatId: "Cmd", name: "Joe", text: "那幾點", ts: t0 + 30e3 })) && !!(await B.shouldInterject(env, db, { chatId: "Cmd", name: "Joe", text: "那幾點", ts: t0 + 65e3 })), "madam waits 1 minute between interjections");
gateReply = { speak: true, kind: "撩", why: "x", confidence: 0.4 };
t(!(await B.shouldInterject(env, db, { chatId: "Cmd", name: "Joe", text: "那幾點", ts: t0 + 200e3 })), "madam still skips low-confidence lines");
// 田伯光的插話（Ben 12/26：提到跟他有關的、需要幫忙、非常值得吐槽的才主動接；不用每句回，自己抓、精準一點）：門檻 0.6、隔 90 秒
await A.kv.set(db, "persona:Crg", "tian");
for (let i = 0; i < 5; i++) sq.prepare("INSERT INTO line_msgs(chat_id,name,text,ts) VALUES(?,?,?,?)").run("Crg", "Joe", "今晚去哪喝 " + i, t0 - 300e3 + i * 1000);
gateReply = { speak: true, kind: "吐槽", why: "普通的點", confidence: 0.55 }; bodies = [];
t(!(await B.shouldInterject(env, db, { chatId: "Crg", name: "Joe", text: "隨便啦", ts: t0 })), "tian skips so-so moments (needs 0.6)");
const rp = bodies.find(b => b.max_tokens === 600);
t(/要精準：不用每句都回/.test(sysOf(rp)) && /提到跟你有關的（田伯光、酒/.test(sysOf(rp)) && /非常值得吐槽的點/.test(sysOf(rp)) && /需要幫忙/.test(sysOf(rp)) && /可接可不接的就不接/.test(sysOf(rp)) && /叫你不一定用全名/.test(sysOf(rp)) && /淫賊、色鬼/.test(sysOf(rp)), "tian's chat-in rules: his topics, help, really good jabs; nicknames count");
gateReply = { speak: true, kind: "吐槽", why: "Joe 吹牛", confidence: 0.7 };
const rg1 = await B.shouldInterject(env, db, { chatId: "Crg", name: "Joe", text: "我一個人喝兩打", ts: t0 + 1e3 });
t(!!rg1 && !rg1.roast, "tian jumps in on a good one");
t(!(await B.shouldInterject(env, db, { chatId: "Crg", name: "Joe", text: "真的啦", ts: t0 + 61e3 })) && !!(await B.shouldInterject(env, db, { chatId: "Crg", name: "Joe", text: "真的啦", ts: t0 + 95e3 })), "tian waits 90 seconds between interjections");
// 判斷結果被截斷（沒有結尾的 }）也照樣插話；之前三分之一的判斷因為這樣作廢
gateReply = '{"speak":true,"confidence":0.8,"kind":"吐槽","why":"Ian 說訊息被看光，亮要嗆他那些訊息根本沒營養，看了還傷眼';
bodies = [];
const d3 = await B.shouldInterject(env, db, { chatId: "Ctrunc", name: "李柏毅 Ian Lee", text: "我們毫無營養的訊息已經被看光了", ts: Date.now() });
const g3 = bodies.find(b => b.max_tokens === 600);
t(d3 && d3.roast && /沒營養/.test(d3.why) && g3 && /偷看、監視/.test(sysOf(g3)) && String(g3.system).includes('"confidence":0到1,"kind"'), "truncated gate answer still counts");
t(B.gateJSON('{"speak":false,"confidence":0.9}').speak === false && B.gateJSON('前言 {"speak":true,"confidence":0.5,"kind":"吐槽","why":"x"} 後記').confidence === 0.5, "gate JSON parse");
gateReply = { speak: false, kind: "吐槽", why: "", confidence: 0.2 };
// 變態給他們看、講話帶點發狂（Ben 12/22）
const zr2 = A.groupPersona("zhugeroast", "Ben", false);
t(zr2.includes("就變態給他們看") && zr2.includes("search_chat") && zr2.includes("不要編") && zr2.includes("發狂") && zr2.includes("走火入魔"), "persona: unhinged and creepy-omniscient, no making things up");
await A.kv.set(db, "persona:Cpervy", "zhugeroast");
bodies = []; await B.shouldInterject(env, db, { chatId: "Cpervy", name: "Stanley", text: "這東西太變態了", ts: Date.now() });
t(/變態就變態給他們看/.test(sysOf(bodies.find(b => b.max_tokens === 600))), "gate: called 變態 → lean in");
// 主動開口：沒有回覆權杖，直接推播（費用不重要）
reply = "哈哈哈哈哈！汝等凡夫！！";
calls = [];
t(await wh.speakUp(env, db, G, "（測試：主動開口）", "（主動出擊）"), "speakUp runs");
const pushed = calls.filter(c => c.url.endsWith("/message/push")), replied = calls.filter(c => c.url.endsWith("/message/reply"));
t(pushed.length === 1 && pushed[0].body.to === G && /汝等凡夫/.test(pushed[0].body.messages[0].text) && !replied.length, "proactive message is pushed, not replied");
t(sq.prepare("SELECT COUNT(*) n FROM line_usage WHERE kind='push' AND chat_id=?").get(G).n >= 1, "proactive push counted");
// Ben 12/23：吐槽每句都先「哈哈哈哈」太重複——最近三則笑過，這則的笑聲拿掉；沒笑過就可以笑一次
for (const x of ["一", "二", "三"]) sq.prepare("INSERT INTO line_history(chat_id,role,text,ts) VALUES(?,?,?,?)").run(G, "assistant", "沒笑" + x, Date.now());
calls = []; await wh.speakUp(env, db, G, "（測試：主動開口）", "（主動出擊）");
const laugh1 = calls.filter(c => c.url.endsWith("/message/push"))[0]?.body.messages[0].text || "";
calls = []; await wh.speakUp(env, db, G, "（測試：主動開口）", "（主動出擊）");
const laugh2 = calls.filter(c => c.url.endsWith("/message/push"))[0]?.body.messages[0].text || "";
t(/^哈哈哈/.test(laugh1) && /^汝等凡夫/.test(laugh2) && !/哈哈哈/.test(laugh2), "laugh at most once in a row: " + laugh1 + " / " + laugh2);
// 交代的補嗆、群組安靜太久就開話題
const spoken = [], speak = async (id, ask, log) => { spoken.push({ id, ask, log }); return true; };
await A.kv.set(db, "poke:now:" + G, "（補嗆：Joe 說要是有你世界盃就穩了）");
const at = Date.UTC(2026, 11, 22, 7, 0);   // 台北 15:00
await B.pokeTick(env, db, at, speak);
t(spoken[0]?.id === G && /世界盃/.test(spoken[0].ask) && !(await A.kv.get(db, "poke:now:" + G)), "catch-up roast sent once");
await A.kv.set(db, "boost:Cquiet", "1");
for (let i = 0; i < 12; i++) sq.prepare("INSERT INTO line_msgs(chat_id,user_id,name,text,ts) VALUES('Cquiet','U_x','阿明',?,?)").run("聊天" + i, at - 5 * 3600e3 - i * 60e3);
spoken.length = 0;
await B.pokeTick(env, db, at, speak);
t(spoken.length === 1 && spoken[0].id === "Cquiet" && /5 小時沒人講話/.test(spoken[0].ask) && /主動出擊：開話題/.test(spoken[0].log), "quiet group gets poked");
await B.pokeTick(env, db, at + 5 * 3600e3, speak);
t(spoken.length === 1, "no talking to an empty room after a poke");
sq.prepare("INSERT INTO line_msgs(chat_id,user_id,name,text,ts) VALUES('Cquiet','U_x','阿明','有人嗎',?)").run(at + 3600e3);
await B.pokeTick(env, db, at + 5.5 * 3600e3, speak);
t(spoken.length === 2, "pokes again after someone spoke and it went quiet");
await B.pokeTick(env, db, at + 10 * 3600e3, speak);
t(spoken.length === 2, "at most 2 pokes a day, none before 10am");
// 照稿發言：多角色辯論，每則換顯示名稱，超過 5 則分兩次推，整段寫進對話紀錄
const roles = ["司馬懿", "周瑜", "曹操", "魏延", "馬謖", "阿斗", "王朗的鬼魂"].map((name, i) => ({ name, text: `反方第${i + 1}位：${name}嗆你` }));
const script = [{ text: "辯論開始" }, ...roles, { name: "孔明（正方）", text: "正方結辯" }, { text: "結論：先看規則" }];
calls = [];
t(await wh.sayVerbatim(env, db, G, script, "（照稿）"), "sayVerbatim runs");
const vp = calls.filter(c => c.url.endsWith("/message/push"));
t(vp.length === 2 && vp[0].body.messages.length === 5 && vp[1].body.messages.length === 5, "10 bubbles go out as 5 + 5");
t(vp[0].body.messages[1].sender?.name === "司馬懿" && vp[1].body.messages[3].sender?.name === "孔明（正方）" && vp[0].body.messages[1].text.includes("嗆你"), "each role keeps its own display name");
const hist = sq.prepare("SELECT text FROM line_history WHERE chat_id=? AND role='assistant' ORDER BY id DESC LIMIT 1").get(G);
t(hist && hist.text.includes("【王朗的鬼魂】") && hist.text.includes("結論：先看規則"), "the whole script is remembered");
const scripted = [];
await A.kv.set(db, "say:now:" + G, JSON.stringify(script));
await A.kv.set(db, "say:now:Cbroken", "{not json");
spoken.length = 0;
await B.pokeTick(env, db, at, speak, async (id, b) => { scripted.push({ id, b }); return true; });
t(scripted.length === 1 && scripted[0].id === G && scripted[0].b.length === 10 && !(await A.kv.get(db, "say:now:" + G)) && !(await A.kv.get(db, "say:now:Cbroken")), "scripted debate sent once from the tick, bad JSON dropped");
// 想不完不示弱（Ben 12/22）：損友版換成嗆人的話；主動開口想不完又沒圖就安靜；其他人設照舊
const envSlow = { ...env, LONG_RUN: "0", AI_BUDGET_MS: "3000" };
const sendWith = async (e, u, text, chat) => { const ev = { type: "message", source: { type: "group", groupId: chat, userId: u }, message: { type: "text", id: "m" + n, text } };
  const body = JSON.stringify({ events: [{ webhookEventId: "e" + (n++), replyToken: "rt", timestamp: Date.now(), ...ev }] }); calls = []; bodies = [];
  await wh.onRequestPost({ request: new Request("https://x.dev/api/line/webhook", { method: "POST", body, headers: { "x-line-signature": createHmac("sha256", "s").update(body).digest("base64") } }), env: e });
  return calls.filter(c => c.url.endsWith("/message/reply")).flatMap(c => c.body.messages).map(m => m.text || "").join("\n"); };
const slow = await sendWith(envSlow, "U_gua", "小孔明，一次幫我查十件事", G);
t(slow.includes("一題一題來") && !/沒能在時間內想完/.test(slow), "roast persona never says it ran out of time: " + slow);
const slowPlain = await sendWith(envSlow, "U_gua", "小孔明，一次幫我查十件事", G2);
t(/沒能在時間內想完/.test(slowPlain), "other personas keep the plain timeout note");
calls = [];
await wh.speakUp(envSlow, db, G, "（測試：主動開口想不完）", "（主動出擊）");
t(!calls.some(c => c.url.endsWith("/message/push")), "proactive timeout stays silent");
// 一次畫好幾張：同一輪的 draw_image 全部跑完再回（同時畫）
toolTurn = [1, 2, 3].map(i => ({ type: "tool_use", id: "img" + i, name: "draw_image", input: { prompt: "第" + i + "張" } }));
reply = "三張給你。";
await send("U_gua", "小孔明，畫三張圖", G);
const after = bodies.filter(b => b.tools).pop();
const results = (after?.messages?.slice(-1)[0]?.content || []).filter(c => c.type === "tool_result");
t(results.length === 3 && results.map(r => r.tool_use_id).join() === "img1,img2,img3", "three drawings run in one round, in order");
// 盯人：名單上的人一講話就接，不看冷卻（Ben 12/22：呱呱一開口就嗆爆）
await A.kv.set(db, "ij:target:Ctarget", JSON.stringify({ names: ["馮呱呱"], until: Date.now() + 3600e3 }));
const tNow = Date.now();
const d1t = await B.shouldInterject(env, db, { chatId: "Ctarget", name: "馮呱呱", text: "你就這樣？", ts: tNow });
const d2t = await B.shouldInterject(env, db, { chatId: "Ctarget", name: "馮呱呱", text: "再來啊", ts: tNow + 5e3 });
t(d1t?.roast && d1t.kind === "嗆爆" && d2t?.roast, "target is always answered, even 5s apart");
gateReply = { speak: false, kind: "吐槽", why: "", confidence: 0.2 };
t(!(await B.shouldInterject(env, db, { chatId: "Ctarget", name: "Joe", text: "哈哈", ts: tNow + 9e3 })), "others still go through the gate");
await A.kv.set(db, "ij:target:Ctarget", JSON.stringify({ names: ["馮呱呱"], until: tNow - 1 }));
t(!(await B.shouldInterject(env, db, { chatId: "Ctarget", name: "馮呱呱", text: "還在嗎", ts: tNow + 60e3 })), "target expires");
// 全群合照：讀大頭貼的外觀畫進去；拒絕被記錄的人不讀
for (const [u, nm, opt] of [["U_gua", "馮呱呱", 0], ["U_ben", "Ben Wu", 0], ["U_opt", "不想入鏡", 1]]) sq.prepare("INSERT OR REPLACE INTO line_members(chat_id,user_id,name,optout,updated) VALUES(?,?,?,?,?)").run("Cgp", u, nm, opt, Date.now());
const IG = await import(R + "/lib/imagegen.js");
calls = []; imgPrompts = [];
const gctx = { env: { ...env, OPENAI_API_KEY: "k" }, db, chatId: "Cgp", origin: "https://x.dev" };
const gph = await IG.groupPhoto(gctx, { scene: "撲克室，大家圍著桌子打德州" });
t(gph.ok && gctx.cards?.length === 1 && gctx.cards[0].type === "image", "group photo drawn and attached");
t(imgPrompts.length === 1 && imgPrompts[0].includes("撲克室") && imgPrompts[0].includes("短黑髮、黑框眼鏡") && /adults only/.test(imgPrompts[0]), "looks from profile pictures go into the prompt");
t(!calls.some(c => c.url.includes("U_opt")), "opted-out member's picture is never read");
t(gph.from_photo.length === 1 && gph.no_photo.length === 1, "reports who came from a photo");
// 主動開口走排隊服務：自己簽章排進去，排隊服務送回來（LONG_RUN）才真的講
const jobs = [], envQ = { ...env, LONG_RUN: undefined, JOBS: { send: async m => { jobs.push(m); } } };
calls = [];
t(await wh.speakUp(envQ, db, G, "（測試：排隊開口）", "（主動出擊）") && jobs.length === 1 && !calls.some(c => c.url.endsWith("/message/push")), "proactive speech is queued, not pushed inline");
reply = "排隊回來，照嗆不誤！";
calls = [];
await wh.onRequestPost({ request: new Request("https://x.dev/api/line/webhook", { method: "POST", body: jobs[0].body, headers: { "x-line-signature": jobs[0].sig, "x-from-queue": "1" } }), env: envQ });
t(calls.some(c => c.url.endsWith("/message/push") && /排隊回來/.test(JSON.stringify(c.body))), "queued speech is spoken when it comes back from the queue");
const forged = JSON.stringify({ events: [{ type: "x-speak", webhookEventId: "forged", source: { type: "group", groupId: G }, ask: "亂講" }] });
const fr = await wh.onRequestPost({ request: new Request("https://x.dev/api/line/webhook", { method: "POST", body: forged, headers: { "x-line-signature": "bad", "x-from-queue": "1" } }), env: envQ });
t(fr.status === 401, "a forged speak job is rejected");
// 每分鐘的 tick 只讀需要的那幾筆（範圍查詢）：前綴相近的 key 不會被誤抓
await A.kv.set(db, "poke:nowhere", "x"); await A.kv.set(db, "say:nowx", "[]");
const pkBefore = sentN;
await B.pokeTick(env, db, Date.now(), async () => { throw new Error("should not speak"); }, async () => { throw new Error("should not say"); });
t(await A.kv.get(db, "poke:nowhere") === "x" && await A.kv.get(db, "say:nowx") === "[]" && sentN === pkBefore, "look-alike keys are left alone");
// 正題群（Ben 12/22）：不管誰，講跟創業、賺錢無關的廢話就嗆爆；講正題照一般判斷；同一個人 20 秒內只嗆一次
await A.kv.set(db, "ij:topic:Ctopic", JSON.stringify({ topic: "創業、賺錢" }));
const tp0 = Date.now() + 7200e3;
topicOff = true; bodies = [];
const dt1 = await B.shouldInterject(env, db, { chatId: "Ctopic", name: "阿德", text: "今天好冷喔大家", ts: tp0 });
t(dt1?.roast && dt1.kind === "嗆爆" && /創業、賺錢/.test(dt1.why) && /不咒人死/.test(dt1.why), "off-topic chatter is roasted");
t(bodies.some(b => b.max_tokens === 80 && /創業、賺錢/.test(JSON.stringify(b.system)) && /今天好冷/.test(JSON.stringify(b.messages))), "the topic check sees the topic and the message");
t(!(await B.shouldInterject(env, db, { chatId: "Ctopic", name: "阿德", text: "我要去吃火鍋", ts: tp0 + 5e3 })), "same person within 20s is roasted once");
t(!!(await B.shouldInterject(env, db, { chatId: "Ctopic", name: "Jim", text: "火鍋讚喔", ts: tp0 + 6e3 }))?.roast, "someone else is roasted right away");
t(!!(await B.shouldInterject(env, db, { chatId: "Ctopic", name: "阿德", text: "火鍋要沾沙茶", ts: tp0 + 26e3 }))?.roast, "same person again after 20s");
topicOff = false; gateReply = { speak: false, kind: "吐槽", why: "", confidence: 0.2 };
t(!(await B.shouldInterject(env, db, { chatId: "Ctopic", name: "Jake", text: "我覺得 v3 的客群可以再窄一點", ts: tp0 + 600e3 })), "on-topic talk goes through the normal gate (gate says no)");
gateReply = { speak: true, kind: "不同看法", why: "客群太廣", confidence: 0.9 };
const dt6 = await B.shouldInterject(env, db, { chatId: "Ctopic", name: "Jake", text: "我覺得 v3 的客群可以再窄一點", ts: tp0 + 1200e3 });
t(dt6 && dt6.kind === "不同看法" && !/廢話/.test(dt6.why), "on-topic talk is answered the normal way when the gate says yes");
gateReply = { speak: false, kind: "吐槽", why: "", confidence: 0.2 };
bodies = [];
await B.shouldInterject(env, db, { chatId: "Cnotopic", name: "阿德", text: "今天好冷喔大家", ts: tp0 });
t(!bodies.some(b => b.max_tokens === 80), "groups without a topic skip the topic check");
// 推播額度留一份
await U.checkQuota(env, db, { quota: async () => ({ used: 37, limit: 200 }) }, at);
t(JSON.parse(await A.kv.get(db, "quota:last")).used === 37, "quota snapshot saved");
console.log(`${ok} passed, ${bad} failed`); if (bad) process.exit(1);
