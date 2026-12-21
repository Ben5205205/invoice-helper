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
let calls = [], bodies = [], reply = "好的", sentN = 0, gateReply = { speak: false, kind: "吐槽", why: "", confidence: 0.2 };
globalThis.fetch = async (url, init = {}) => {
  url = String(url); const body = typeof init.body === "string" ? JSON.parse(init.body) : null; calls.push({ url, body });
  const J = j => new Response(JSON.stringify(j), { status: 200 });
  if (/\/members\/count/.test(url)) return J({ count: 9 });
  if (/\/member\/|\/profile\//.test(url)) return J({ displayName: url.includes("U_ben") ? "Ben Wu" : "馮呱呱" });
  if (url.endsWith("/message/reply") || url.endsWith("/message/push")) return J({ sentMessages: (body.messages || []).map(() => ({ id: "s" + (++sentN) })) });
  if (url.includes("api.anthropic.com")) {
    bodies.push(body);
    const sys = JSON.stringify(body.system);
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
t(A.personaOf(null) === "zhugeroast" && A.personaOf("charm") === "zhugeroast" && A.personaOf("off") === "off" && A.personaOf("zhuge") === "zhuge", "default persona is roast");
reply = "好。";
await send("U_ben", "小孔明，在嗎", "Cnew");
t(/你就是諸葛亮/.test(sysOf(chatted())) && /言之有物/.test(sysOf(chatted())) && /不開黃腔/.test(sysOf(chatted())) && !/這群全是男生/.test(sysOf(chatted())), "new group gets roast persona, no dirty jokes");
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
// 沒設插話方式的群組：個性是孔明就用嘴賤插話；嗆要有料
bodies = [];
await B.shouldInterject(env, db, { chatId: "Cnew2", name: "阿明", text: "地球是平的啦你們都被騙了", ts: Date.now() });
const g2 = bodies.find(b => b.max_tokens === 600);
t(g2 && /嘴最賤/.test(sysOf(g2)) && /沒料就不接/.test(sysOf(g2)) && /講正事/.test(sysOf(g2)), "default interjection is roast, with substance");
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
  t((await A.kv.get(db, "boost:Cjoined")) === "1" && /小孔明|亮/.test(greet) && !/小幫手|😊/.test(greet), "new group: full mode on, 孔明 greeting: " + greet); }
// 主動出擊（Ben 12/21）：短句也看、有人講到他一定接、門檻低、45 秒後就能再插
gateReply = { speak: true, kind: "吐槽", why: "有人在講亮", confidence: 0.4 };
bodies = []; const t0 = Date.now();
const d1 = await B.shouldInterject(env, db, { chatId: "Cpounce", name: "Joe", text: "變態", ts: t0 });
const gp = bodies.find(b => b.max_tokens === 600);
t(d1 && d1.roast && /主動出擊/.test(sysOf(gp)) && /有人在講你/.test(sysOf(gp)) && !/寧可少講一點/.test(sysOf(gp)), "roast pounces on short lines at low confidence");
t(!(await B.shouldInterject(env, db, { chatId: "Cpounce", name: "Joe", text: "他好像會偷看我們的訊息", ts: t0 + 20e3 })), "45s gap between interjections");
t(!!(await B.shouldInterject(env, db, { chatId: "Cpounce", name: "Joe", text: "他好像會偷看我們的訊息", ts: t0 + 50e3 })), "can interject again after 45s");
await A.kv.set(db, "ij:style:Cfun", "fun");
t(!(await B.shouldInterject(env, db, { chatId: "Cfun", name: "Joe", text: "今天天氣真的很好耶", ts: t0 })), "fun style keeps the higher bar");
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
bodies = []; await B.shouldInterject(env, db, { chatId: "Cpervy", name: "Stanley", text: "這東西太變態了", ts: Date.now() });
t(/變態就變態給他們看/.test(sysOf(bodies.find(b => b.max_tokens === 600))), "gate: called 變態 → lean in");
// 主動開口：沒有回覆權杖，直接推播（費用不重要）
reply = "哈哈哈哈哈！汝等凡夫！！";
calls = [];
t(await wh.speakUp(env, db, G, "（測試：主動開口）", "（主動出擊）"), "speakUp runs");
const pushed = calls.filter(c => c.url.endsWith("/message/push")), replied = calls.filter(c => c.url.endsWith("/message/reply"));
t(pushed.length === 1 && pushed[0].body.to === G && /汝等凡夫/.test(pushed[0].body.messages[0].text) && !replied.length, "proactive message is pushed, not replied");
t(sq.prepare("SELECT COUNT(*) n FROM line_usage WHERE kind='push' AND chat_id=?").get(G).n >= 1, "proactive push counted");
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
// 推播額度留一份
await U.checkQuota(env, db, { quota: async () => ({ used: 37, limit: 200 }) }, at);
t(JSON.parse(await A.kv.get(db, "quota:last")).used === 37, "quota snapshot saved");
console.log(`${ok} passed, ${bad} failed`); if (bad) process.exit(1);
