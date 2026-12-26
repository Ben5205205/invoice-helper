// 全開模式：照片／檔案自動讀過寫回群組紀錄、每週一 09:00 私訊上週開銷（只發一次）、開關
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
const R = new URL("../..", import.meta.url).pathname.replace(/\/$/, "");
const sq = new DatabaseSync(":memory:");
sq.exec(readFileSync(R + "/db/line.sql", "utf8"));
const db = { prepare(q) { const st = sq.prepare(q); let a = []; const o = {
  bind(...x) { a = x.map(v => v === undefined ? null : v); return o; },
  async first() { return st.get(...a) ?? null; }, async all() { return { results: st.all(...a) }; },
  async run() { const r = st.run(...a); return { meta: { changes: Number(r.changes) } }; } }; return o; } };
let ok = 0, bad = 0; const t = (c, m) => { if (c) ok++; else { bad++; console.log("FAIL", m); } };
const calls = [], pushes = [];
globalThis.fetch = async (url, init) => {
  url = String(url);
  if (url.includes("anthropic")) { const b = JSON.parse(init.body); calls.push(b); return new Response(JSON.stringify({ content: [{ type: "text", text: "Meta 廣告截圖，花費 1,234、CTR 2.1%" }], usage: { input_tokens: 1500, output_tokens: 100 } })); }
  if (url.includes("/content")) return new Response(new Uint8Array([255, 216, 255, 0]), { headers: { "content-type": "image/jpeg" } });
  if (url.includes("/push")) { pushes.push(JSON.parse(init.body)); return new Response(JSON.stringify({ sentMessages: [{ id: "1" }] })); }
  return new Response("{}");
};
const env = { ANTHROPIC_API_KEY: "x", LINE_CHANNEL_TOKEN: "x" };
const B = await import(R + "/lib/boost.js"), A = await import(R + "/lib/assistant.js"), L = await import(R + "/lib/line.js");
const line = L.lineClient("x");
t(!(await B.boostOn(db, "C1")), "off by default");
await A.kv.set(db, "boost:C1", "1");
t(await B.boostOn(db, "C1"), "on");
sq.prepare("INSERT INTO line_msgs(chat_id,user_id,name,text,ts,media) VALUES(?,?,?,?,?,?)").run("C1", "U1", "旻", "［傳了一張照片］", Date.now(), "m1");
await B.autoRead(env, db, line, "C1", { type: "image", id: "m1" });
const row = sq.prepare("SELECT text FROM line_msgs WHERE media='m1'").get();
t(row.text.startsWith("［傳了一張照片，內容：Meta 廣告截圖") && row.text.endsWith("］"), "photo text replaced " + row.text);
t(calls[0].model === "claude-opus-5-5" && calls[0].messages[0].content[0].type === "image", "uses opus + image block");
t(sq.prepare("SELECT COUNT(*) n FROM line_usage WHERE chat_id='C1'").get().n === 1, "usage recorded");
t((await B.autoRead(env, db, line, "C1", { type: "file", id: "f1", fileName: "a.zip" })) === null, "skip unknown file");
// 每週開銷：週一 08:59 不發、09:00 發一次、再跑不重發、週二不發
await A.kv.set(db, "admins", JSON.stringify(["Uadmin"]));
await A.kv.set(db, "name:C1", "96廣告分析");
const mon9 = Date.UTC(2026, 10, 30, 1, 0);   // 台北 11/30（一）09:00
sq.prepare("INSERT INTO line_usage(ts,month,kind,chat_id,model,usd) VALUES(?,?,?,?,?,?)").run(mon9 - 2 * 864e5, "2026-11", "ai", "C1", "claude-opus-5-5", 1.5);
sq.prepare("INSERT INTO line_usage(ts,month,kind,chat_id,model,usd) VALUES(?,?,?,?,?,?)").run(mon9 - 3 * 864e5, "2026-11", "ai", "C2", "claude-sonnet-5-5", 0.5);
sq.prepare("INSERT INTO line_usage(ts,month,kind,chat_id,model,usd) VALUES(?,?,?,?,?,?)").run(mon9 - 9 * 864e5, "2026-11", "ai", "C1", "claude-opus-5-5", 9);   // 上上週，不算
t(!(await B.weeklyCost(env, db, mon9 - 60e3)), "not before 9");
t(await B.weeklyCost(env, db, mon9 + 60e3), "sends at 9");
t(!(await B.weeklyCost(env, db, mon9 + 3600e3)), "only once");
t(!(await B.weeklyCost(env, db, mon9 + 864e5)), "not tuesday");
const txt = pushes[0]?.messages?.[0]?.text || "";
t(pushes.length === 1 && pushes[0].to === "Uadmin", "pushed to admin once");
t(/上週 AI 開銷（11\/23–11\/29）/.test(txt) && /全部：US\$2\.0\d/.test(txt) && /「96廣告分析」（全開模式）：US\$1\.5\d/.test(txt) && /Opus US\$1\.5\d/.test(txt) && /自動讀了 [01] 張/.test(txt) && !/US\$9\.00（/.test(txt), "report text\n" + txt);
// 主動插話：判斷要出面才出面、3 分鐘內不連發、半夜也可以、關掉就不插、短訊息不判斷
let judge = { speak: true, kind: "釐清", why: "CTR 和轉換率搞混了", confidence: 0.9 };
const realFetch = globalThis.fetch;
const gates = [];   // 插話判斷時送出的系統提示
globalThis.fetch = async (url, init) => String(url).includes("anthropic") && JSON.parse(init.body).max_tokens === 600 && gates.push(JSON.parse(init.body).system)
  ? new Response(JSON.stringify({ content: [{ type: "text", text: JSON.stringify(judge) }], usage: { input_tokens: 800, output_tokens: 40 } })) : realFetch(url, init);
const day = Date.UTC(2026, 10, 28, 6, 0);   // 台北 14:00
await A.kv.set(db, "persona:C1", "zhuge");   // 這段測工作群的插話（預設的孔明損友版會主動出擊，另外測）
t(await B.interjectOn(db, "C1") && !(await B.interjectOn(db, "C9")), "interject follows boost");
let d = await B.shouldInterject(env, db, { chatId: "C1", name: "旻", text: "CTR 高就代表賣得好啊", ts: day });
t(d && /CTR/.test(d.why), "speaks when judged");
t(!(await B.shouldInterject(env, db, { chatId: "C1", name: "旻", text: "CTR 高就代表賣得好啊", ts: day + 60e3 })), "no double within 3 min");
t(!!(await B.shouldInterject(env, db, { chatId: "C1", name: "旻", text: "CTR 高就代表賣得好啊", ts: day + 4 * 60e3 })), "after 3 min");
t(!(await B.shouldInterject(env, db, { chatId: "C1", name: "旻", text: "好", ts: day + 60 * 60e3 })), "short msg skipped");
t(!!(await B.shouldInterject(env, db, { chatId: "C1", name: "旻", text: "CTR 高就代表賣得好啊", ts: Date.UTC(2026, 10, 28, 19, 0) })), "midnight ok (03:00)");
judge = { speak: false, confidence: 0.9 };
t(!(await B.shouldInterject(env, db, { chatId: "C1", name: "旻", text: "今天午餐吃什麼好呢大家", ts: day + 120 * 60e3 })), "stays quiet when judged no");
judge = { speak: true, kind: "緩頰", why: "x", confidence: 0.5 };
t(!(await B.shouldInterject(env, db, { chatId: "C1", name: "旻", text: "你到底有沒有在聽啊", ts: day + 180 * 60e3 })), "low confidence quiet");
// 朋友群（ij:style=fun）：門檻低一點、接話口吻不同
await A.kv.set(db, "ij:style:C1", "fun");
judge = { speak: true, kind: "回答", why: "有人問明天天氣", confidence: 0.65 };
t(!!(await B.shouldInterject(env, db, { chatId: "C1", name: "旻", text: "明天台北會下雨嗎有人知道", ts: day + 20 * 3600e3 })), "fun style lower threshold");
t(/朋友群組/.test(gates.at(-1)), "fun prompt");
t(/有梗又有料/.test(B.interjectAsk("旻", "x", { kind: "回答", why: "y" })), "fun ask text");
// 惡搞群（ij:style=roast）：一樣會接話，口吻是損友
await A.kv.set(db, "ij:style:C1", "roast");
judge = { speak: true, kind: "吐槽", why: "阿明在吹牛", confidence: 0.65 };
const rd = await B.shouldInterject(env, db, { chatId: "C1", name: "阿明", text: "我昨天一個人喝了三手啤酒還能開會", ts: day + 22 * 3600e3 });
t(rd && rd.roast && rd.kind === "吐槽", "roast style speaks");
t(/嘴最賤/.test(gates.at(-1)) && !/嘴最賤/.test(gates.at(-2)), "roast gate prompt");
t(/嘴也最賤/.test(B.interjectAsk("阿明", "x", rd || { roast: true, kind: "吐槽", why: "y" })), "roast ask text");
const zr = A.groupPersona("zhugeroast", "Ben", false, { men: true });
t(zr.includes("主公（Ben") && zr.includes("不露骨") && zr.includes("only_here=true") && zr.includes("讀空氣"), "roast persona");
const zrw = A.groupPersona("zhugeroast", "Ben", false);
t(zrw.includes("不開黃腔") && !zrw.includes("這群全是男生") && !zrw.includes("不露骨") && zrw.includes("言之有物") && zrw.includes("辦得又快又準"), "roast persona without all-male flag: no dirty jokes");
// 群組的梗只記在這個群組（管理員說的也一樣）
const mr = await A.runTool({ env, db, chatId: "C1", userId: "Uadm", isAdmin: true }, "remember", { text: "阿明的口頭禪是「穩的啦」", only_here: true, sure: true });
t(mr.ok && mr.scope === "這個聊天室", "meme memory stays in group");
const mg = await A.runTool({ env, db, chatId: "C1", userId: "Uadm", isAdmin: true }, "remember", { text: "回覆用繁體中文" });
t(mg.ok && mg.scope === "所有群組", "admin memory still global");
// 小孔明：群組換顯示名稱／頭像（回覆、推播都套用），叫「小孔明」「孔明」也算在叫它
await A.kv.set(db, "sender:C9", JSON.stringify({ name: "小孔明", iconUrl: "https://taxtools.tw/assets/kongming.png" }));
const snd = await L.senderOf(db, "C9");
t(snd && snd.name === "小孔明" && /kongming\.png$/.test(snd.iconUrl) && !(await L.senderOf(db, "C1")), "sender lookup");
let rep = null;
await L.branded({ reply: async (tok, msgs) => { rep = msgs; } }, snd).reply("tok", [L.textMessage("亮來也")]);
t(rep && rep[0].sender?.name === "小孔明" && rep[0].text === "亮來也", "branded reply");
L.lineHooks.senderFor = to => L.senderOf(db, to);
await L.lineClient("x").push("C9", [L.textMessage("推播")]);
t(pushes.at(-1)?.messages?.[0]?.sender?.iconUrl === "https://taxtools.tw/assets/kongming.png", "branded push");
await L.lineClient("x").push("C1", [L.textMessage("一般群組")]);
t(!pushes.at(-1)?.messages?.[0]?.sender, "other groups keep the normal name");
// 12/24：帳號名稱鎖到 12/28，先讓每個聊天室預設都顯示「馬康敏」（sender:default）；聊天室自己的設定優先，設成 {} 表示這裡不換
await A.kv.set(db, "sender:default", JSON.stringify({ name: "馬康敏", iconUrl: "https://taxtools.tw/api/line/icon/kangmin.png" }));
await A.kv.set(db, "sender:C8", "{}");
const sdA = await L.senderOf(db, "C1"), sd9 = await L.senderOf(db, "C9"), sd8 = await L.senderOf(db, "C8"), sdU = await L.senderOf(db, "Uprivate");
t(sdA?.name === "馬康敏" && /kangmin\.png$/.test(sdA.iconUrl) && sd9?.name === "小孔明" && sd8 === null && sdU?.name === "馬康敏", "default name for every chat; a chat's own setting wins");
await L.lineClient("x").push("C1", [L.textMessage("預設")]);
t(pushes.at(-1)?.messages?.[0]?.sender?.name === "馬康敏", "default name on pushes too");
await db.prepare("DELETE FROM line_kv WHERE k IN ('sender:default','sender:C8')").run();
t(!(await L.senderOf(db, "C1")), "no default, no overlay");
L.lineHooks.senderFor = null;
// 帳號改名小孔明：送出的文字、卡片上的「小幫手」換成小孔明，按鈕送出的指令不動
const rn = L.renamed([L.textMessage("我是小幫手"), { type: "flex", altText: "小幫手說明", contents: { type: "bubble", body: { type: "box", layout: "vertical", contents: [{ type: "text", text: "@小幫手 就好" }, { type: "button", action: { type: "message", label: "叫小幫手", text: "小幫手 說明" } }] } } }]);
t(rn[0].text === "我是田伯光" && rn[1].altText === "田伯光說明" && rn[1].contents.body.contents[0].text === "@田伯光 就好" && rn[1].contents.body.contents[1].action.text === "小幫手 說明", "renamed outgoing");
await L.lineClient("x").push("C1", [L.textMessage("小幫手報到")]);
t(pushes.at(-1)?.messages?.[0]?.text === "田伯光報到", "push uses new name");
const AD = await import(R + "/lib/address.js");
t(AD.callsName("小孔明，幫我查天氣") && AD.callsName("孔明 你說呢") && !AD.callsName("孔明真的很聰明") && AD.stripName("小孔明，幫我算命") === "幫我算命", "calls 小孔明");
t(AD.callsName("老田，幫我查天氣") && AD.callsName("田哥 你說呢") && AD.callsName("伯光！") && !AD.callsName("老田家的狗") && AD.stripName("老田，今晚喝哪") === "今晚喝哪", "calls 田伯光 by nickname too (Ben 12/26)");
t(zr.includes("未成年一律不碰") && /未成年/.test(gates.find(g => /嘴最賤/.test(g)) || ""), "minors off-limits");
t(zr.includes("小孔明") && zr.includes("主公沒批預算") && zr.includes("不能假裝做了") && zr.includes("不扯到他們的老婆"), "roast persona v2");
await A.kv.set(db, "ij:style:C1", "");
await A.kv.set(db, "ij:off:C1", "1");
t(!(await B.interjectOn(db, "C1")), "off switch");
t(/不必附和/.test(B.interjectAsk("旻", "x", { kind: "k", why: "y" })) && /不拖大/.test(B.interjectAsk("旻", "CTR 高就代表賣得好啊", { kind: "釐清", why: "y" })), "ask text");
// 周瑜個性
t(A.groupPersona("zhouyu", "Ben", false).includes("美周郎"), "zhouyu persona");
t(A.groupPersona("zhuge", "Ben", false).includes("當仁不讓") && !A.groupPersona("zhuge", "Ben", false).includes("勿以惡小"), "zhuge persona");
t(A.groupPersona("dongpo", "Ben", false).includes("不合時宜") && A.groupPersona("dongpo", "Ben", false).includes("東家（Ben）"), "dongpo persona");
// 小孔明畫圖：OpenAI 生圖 → 存 D1 → 圖片網址跟回覆一起貼；被擋、模型不能用就換下一個、權限問題通知管理員、一天上限
const prevFetch = globalThis.fetch; const imgCalls = []; let imgMode = "ok";
globalThis.fetch = async (url, init) => {
  if (String(url).includes("api.openai.com/v1/images")) {
    const b = JSON.parse(init.body); imgCalls.push({ ...b, _path: String(url).split("/v1/images/")[1] });
    if (imgMode === "editfail" && String(url).endsWith("/edits")) return new Response(JSON.stringify({ error: { code: "invalid_value", message: "Invalid value for 'images'." } }), { status: 400 });
    if (imgMode === "editblocked" && String(url).endsWith("/edits")) return new Response(JSON.stringify({ error: { code: "moderation_blocked", message: "Your request was rejected by the safety system." } }), { status: 400 });
    if (imgMode === "blocked") return new Response(JSON.stringify({ error: { code: "moderation_blocked", message: "Your request was rejected by the safety system." } }), { status: 400 });
    if (imgMode === "fallback" && b.model === "gpt-image-2.6-flare") return new Response(JSON.stringify({ error: { code: "model_not_found", message: "The model does not exist" } }), { status: 404 });
    if (imgMode === "forbidden") return new Response(JSON.stringify({ error: { message: "Your organization must be verified to use this model." } }), { status: 403 });
    return new Response(JSON.stringify({ data: [{ b64_json: "/9j/AAA=" }], usage: { input_tokens: 50, input_tokens_details: { text_tokens: 50, image_tokens: 0 }, output_tokens: 1400 } }));
  }
  return prevFetch(url, init);
};
const ictx = { env: { ...env, OPENAI_API_KEY: "k" }, db, chatId: "C1", userId: "U1", origin: "https://taxtools.tw" };
const ir = await A.runTool(ictx, "draw_image", { prompt: "孔明拿羽扇在賭場收米", shape: "landscape" });
const img = (ictx.cards || [])[0];
t(ir.ok && img?.type === "image" && /^https:\/\/taxtools\.tw\/api\/line\/img\?id=[0-9a-f]{20}$/.test(img.originalContentUrl) && imgCalls.at(-1).size === "1536x1024" && imgCalls.at(-1).moderation === "low" && imgCalls.at(-1).model === "gpt-image-2.6-flare", "draws and attaches image");
const IMG = await import(R + "/functions/api/line/img.js");
const iresp = await IMG.onRequestGet({ request: new Request(img.originalContentUrl), env: { DB: db } });
t(iresp.status === 200 && iresp.headers.get("content-type") === "image/jpeg" && (await iresp.arrayBuffer()).byteLength > 0, "serves image");
t((await IMG.onRequestGet({ request: new Request("https://taxtools.tw/api/line/img?id=zzz"), env: { DB: db } })).status === 404, "bad image id is 404");
t(Number(await A.kv.get(db, "img:n:C1:" + A.ymd(Date.now()))) === 1, "image daily count");
imgMode = "blocked"; t((await A.runTool({ ...ictx, cards: [] }, "draw_image", { prompt: "x" })).blocked, "blocked by safety check");
imgMode = "fallback"; t((await A.runTool({ ...ictx, cards: [] }, "draw_image", { prompt: "x" })).ok && imgCalls.at(-1).model === "gpt-image-2.5-flare", "falls back to an older image model");
imgMode = "forbidden"; t(/通知管理員/.test((await A.runTool({ ...ictx, cards: [] }, "draw_image", { prompt: "x" })).error || ""), "permission problem tells admin");
// 畫她自己（Ben 12/24：一定要是大頭貼那張臉）：images/edits 帶大頭貼當參考；有快取就用 data URL，沒有就用公開網址
imgMode = "ok"; imgCalls.length = 0;
const sr1 = await A.runTool({ ...ictx, cards: [] }, "draw_image", { prompt: "她在燭光下回眸", self: true });
t(sr1.ok && imgCalls.length === 1 && imgCalls[0]._path === "edits" && imgCalls[0].images?.[0]?.image_url === "https://taxtools.tw/api/line/icon/tian640.png" && /reference image is a portrait of this character: He is Tian Boguang/.test(imgCalls[0].prompt) && imgCalls[0].prompt.includes("她在燭光下回眸"), "self-portrait uses the avatar as face reference");
await A.kv.set(db, "icon:tian640", "iVBORw0KGgo=");
imgCalls.length = 0; await A.runTool({ ...ictx, cards: [] }, "draw_image", { prompt: "她在撫琴", self: true });
t(imgCalls[0].images?.[0]?.image_url === "data:image/png;base64,iVBORw0KGgo=", "cached avatar goes as a data URL");
imgMode = "editfail"; imgCalls.length = 0;
const sr2 = await A.runTool({ ...ictx, cards: [] }, "draw_image", { prompt: "她在賞雪", self: true });
t(sr2.ok && imgCalls.filter(c => c._path === "edits").length === 3 && imgCalls.at(-1)._path === "generations" && /Tian Boguang/.test(imgCalls.at(-1).prompt) && /stubble/.test(imgCalls.at(-1).prompt) && /invalid_value/.test(await A.kv.get(db, "img:selferr")), "reference path fails: falls back to a described face and logs why");
imgMode = "editblocked"; imgCalls.length = 0;
const sr3 = await A.runTool({ ...ictx, cards: [] }, "draw_image", { prompt: "y", self: true });
t(sr3.blocked && imgCalls.length === 1, "blocked with the reference: no second try another way");
imgMode = "ok"; imgCalls.length = 0;
await A.runTool({ ...ictx, cards: [], selfFace: false }, "draw_image", { prompt: "z", self: true });
t(imgCalls.length === 1 && imgCalls[0]._path === "generations" && imgCalls[0].prompt === "z", "no avatar face where she isn't 馬康敏");
imgCalls.length = 0; await A.runTool({ ...ictx, cards: [] }, "draw_image", { prompt: "風景" });
t(imgCalls.length === 1 && imgCalls[0]._path === "generations" && imgCalls[0].prompt === "風景", "other drawings unchanged");
await A.kv.set(db, "img:max", "2"); imgMode = "ok"; t(/上限/.test((await A.runTool({ ...ictx, cards: [] }, "draw_image", { prompt: "x" })).error || ""), "image daily cap");
t(A.groupPersona("zhugeroast", "Ben", false).includes("draw_image") && A.groupPersona("zhugeroast", "Ben", false).includes("不畫成性感"), "persona drawing rules");
// 管理用的頭像產生器（Ben 12/26 換田伯光）：kv 沒設 key 就整個關著；帶對的 key 才能生圖、存圖
{ const IG = await import(R + "/functions/api/line/icon-gen.js");
  const igReq = (body, key) => IG.onRequestPost({ request: new Request("https://x.dev/api/line/icon-gen", { method: "POST", body: JSON.stringify(body), headers: key ? { "x-key": key } : {} }), env: { DB: db, OPENAI_API_KEY: "sk" } });
  t((await igReq({ name: "tian", b64: "AAAA" }, "k")).status === 403, "icon maker is closed without a key in kv");
  await A.kv.set(db, "icongen:key", "secret-k");
  t((await igReq({ name: "tian", b64: "AAAA" }, "wrong")).status === 403 && (await igReq({ name: "Bad Name", b64: "AAAA" }, "secret-k")).status === 400 && (await igReq({ name: "tian", b64: "not base64!" }, "secret-k")).status === 400, "wrong key, bad name, bad data refused");
  const igs = await (await igReq({ name: "tianx", b64: "data:image/png;base64,iVBORw0KGgo=" }, "secret-k")).json();
  t(igs.ok && (await A.kv.get(db, "icon:tianx")) === "iVBORw0KGgo=", "stores an image resized in the browser");
  imgMode = "ok"; imgCalls.length = 0;
  const igg = await (await igReq({ name: "tiangen", prompt: "a rogue swordsman portrait" }, "secret-k")).json();
  t(igg.ok && imgCalls.length === 1 && imgCalls[0]._path === "generations" && imgCalls[0].output_format === "jpeg" && imgCalls[0].quality === "high" && (await A.kv.get(db, "icon:tiangen")) === "/9j/AAA=", "generates and stores an avatar " + JSON.stringify(igg));
  await db.prepare("DELETE FROM line_kv WHERE k='icongen:key'").run(); }
globalThis.fetch = prevFetch;
// 群組頭像網址（sender.iconUrl）：kv icon:<名稱> 的 PNG；名稱不對、沒有就 404
{ const IC = await import(R + "/functions/api/line/icon/[name].js");
  await A.kv.set(db, "icon:madam", Buffer.from([137, 80, 78, 71, 1, 2, 3]).toString("base64"));
  const r1 = await IC.onRequestGet({ params: { name: "madam.png" }, env: { DB: db } }), b1 = new Uint8Array(await r1.arrayBuffer());
  t(r1.status === 200 && r1.headers.get("content-type") === "image/png" && b1[0] === 137 && b1.length === 7, "icon served as png");
  t((await IC.onRequestGet({ params: { name: "../x" }, env: { DB: db } })).status === 404 && (await IC.onRequestGet({ params: { name: "nope.png" }, env: { DB: db } })).status === 404, "icon 404s");
  // 只設了雲端檔案 ID：第一次從 Apps Script 讀進來、存成 icon:<名稱>，之後不再讀雲端
  const png = Buffer.from([137, 80, 78, 71, 9, 9]).toString("base64"); let reads = 0;
  await A.kv.set(db, "gas:conf", JSON.stringify({ url: "https://gas.example/exec", key: "k" }));
  await A.kv.set(db, "iconsrc:fromdrive", "FILEID123");
  const f0 = globalThis.fetch;
  globalThis.fetch = async (url, init) => { if (String(url).startsWith("https://gas.example")) { reads++; const b = JSON.parse(init.body); return new Response(JSON.stringify({ ok: true, result: b.fn === "readFile" && b.args[0] === "FILEID123" ? { kind: "blob", mime: "image/png", data: png } : null })); } return f0(url, init); };
  const r2 = await IC.onRequestGet({ params: { name: "fromdrive.png" }, env: { DB: db } }), b2 = new Uint8Array(await r2.arrayBuffer());
  const r3 = await IC.onRequestGet({ params: { name: "fromdrive.png" }, env: { DB: db } });
  globalThis.fetch = f0;
  t(r2.status === 200 && b2[4] === 9 && r3.status === 200 && reads === 1 && (await A.kv.get(db, "icon:fromdrive")) === png, "icon loaded once from Drive then cached"); }
console.log(`${ok} passed, ${bad} failed`); if (bad) process.exit(1);
