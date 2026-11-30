// 朋友欠我：老闆在私訊或私人助理群說「IF 還我 5000」「小明欠我 3000」，直接記進 Ben 主帳「個人應收明細」。
// 透過 Ben 自己帳號的 Apps Script「Ben 主帳｜朋友欠我 API（LINE 小幫手）」，連線設定存在 line_kv 的 ar:conf（由該程式 register() 登記）。
// 只給管理員本人用；群組裡其他人說還錢，只會用 ask_admin 轉告老闆，不會記。
import { kv } from "./assistant.js";
import { gasRaw } from "./books.js";

async function call(env, fn, arg) {
  const c = await kv.json(env.DB, "ar:conf", null);
  if (!c || !c.url || !c.key) throw new Error("朋友欠款的連線還沒設定（Apps Script 要先執行 register）");
  return gasRaw(c, fn, arg);
}

const CH = ["銀行轉帳", "現金", "LINE Pay／電子錢包", "其他"];
export const FRIEND_TOOLS = [
  { name: "friend_debts", description: "查朋友欠老闆多少錢（Ben 主帳「朋友欠我」）。不給 person 就列出所有還欠錢的人；給 person 就列那個人每一筆。記帳前先用它確認名字寫法：person 一定要完全照 knownNames 裡的寫法（例如老闆說「if」而名單是「IF」就用「IF」）；名單裡找不到就問老闆是不是新的人。",
    input_schema: { type: "object", properties: { person: { type: "string" } } } },
  { name: "friend_lend", description: "記一筆朋友欠老闆的錢（老闆幫他付、借他錢）。account 是錢從哪個帳戶或哪張卡出去（例如 國泰銀行、國泰CUBE卡、台新FLY GO）；老闆沒說就先問他，不要猜。channel：銀行轉帳、現金、LINE Pay／電子錢包、其他（刷卡用「其他」）；現金時 account 可空白。date 是 YYYY-MM-DD，沒說就是今天、不用填。",
    input_schema: { type: "object", properties: { person: { type: "string" }, amount: { type: "number" }, reason: { type: "string", description: "事由，例如 晚餐、代墊機票" }, account: { type: "string" }, channel: { type: "string", enum: CH }, date: { type: "string" }, notes: { type: "string" } }, required: ["person", "amount", "channel"] } },
  { name: "friend_repay", description: "記朋友還老闆錢：系統會自動從這個人最舊的欠款開始扣。account 是錢進到哪個帳戶（例如 國泰銀行）；老闆沒說錢進哪裡、也沒說是現金，一定要先問他，不要猜、不要預設。channel：銀行轉帳、現金、LINE Pay／電子錢包、其他；現金時 account 可空白。date 是 YYYY-MM-DD，沒說就是今天、不用填。",
    input_schema: { type: "object", properties: { person: { type: "string" }, amount: { type: "number" }, account: { type: "string" }, channel: { type: "string", enum: CH }, date: { type: "string" }, notes: { type: "string" } }, required: ["person", "amount", "channel"] } },
  { name: "friend_undo", description: "復原這個聊天室裡最近一次用 friend_lend 或 friend_repay 記的帳（老闆說「取消上一筆」「剛剛記錯了」）。只能復原最近一次。",
    input_schema: { type: "object", properties: {} } },
];

export async function runFriendTool(ctx, name, input) {
  const { env, db, chatId } = ctx;
  if (!ctx.isAdmin) return { error: "朋友欠款只有老闆本人可以記；請用 ask_admin 轉告他" };
  const last = "ar:last:" + chatId;
  try {
    if (name === "friend_debts") return await call(env, "arList", String(input.person || ""));
    if (name === "friend_lend") {
      const r = await call(env, "arCreate", input);
      await kv.set(db, last, JSON.stringify({ created: [r.id], what: `${input.person} 欠 ${input.amount}`, at: Date.now() }));
      return r;
    }
    if (name === "friend_repay") {
      const r = await call(env, "arReceive", input);
      await kv.set(db, last, JSON.stringify({ payments: r.payments, what: `${input.person} 還 ${input.amount}`, at: Date.now() }));
      return r;
    }
    if (name === "friend_undo") {
      const l = await kv.json(db, last, null);
      if (!l) return { error: "這裡沒有可以復原的上一筆" };
      const r = await call(env, "arUndo", { payments: l.payments || [], created: l.created || [] });
      await db.prepare("DELETE FROM line_kv WHERE k=?").bind(last).run();
      return { undone: l.what, ...r };
    }
  } catch (e) { return { error: e.message }; }
  return { error: "unknown tool" };
}
