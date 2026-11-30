// 朋友欠我：只有管理員能用、記錄上一筆、復原會帶正確資料
import { FRIEND_TOOLS, runFriendTool } from "../../lib/friends.js";
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : (fail++, console.log("FAIL", m)); };
const store = new Map([["ar:conf", JSON.stringify({ url: "https://script.google.com/macros/s/x/exec", key: "k" })]]);
const db = { prepare: sql => ({ bind: (...a) => ({
  first: async () => (/SELECT v FROM line_kv/.test(sql) && store.has(a[0])) ? { v: store.get(a[0]) } : null,
  run: async () => { if (/INSERT INTO line_kv/.test(sql)) store.set(a[0], a[1]); if (/DELETE FROM line_kv/.test(sql)) store.delete(a[0]); return {}; },
}) }) };
const calls = [];
globalThis.fetch = async (url, o) => { const b = JSON.parse(o.body); calls.push(b);
  const r = { arList: { people: [] }, arCreate: { id: "AR-1", owedNow: 3000 }, arReceive: { payments: [{ id: "AR-1", paymentId: "AR-9" }], owedNow: 0 }, arUndo: { done: ["x"] } }[b.fn];
  return { status: 200, text: async () => JSON.stringify({ ok: true, result: r }) }; };
const ctx = (isAdmin) => ({ env: { DB: db }, db, chatId: "C1", isAdmin });
ok(FRIEND_TOOLS.map(t => t.name).join() === "friend_debts,friend_lend,friend_repay,friend_undo", "tool names");
ok((await runFriendTool(ctx(false), "friend_repay", { person: "IF", amount: 1 })).error, "non-admin blocked");
ok(calls.length === 0, "non-admin made no call");
await runFriendTool(ctx(true), "friend_repay", { person: "IF", amount: 5000, account: "國泰銀行", channel: "銀行轉帳" });
ok(calls[0].fn === "arReceive" && calls[0].args[0].amount === 5000, "repay calls arReceive");
const u = await runFriendTool(ctx(true), "friend_undo", {});
ok(calls[1].fn === "arUndo" && calls[1].args[0].payments[0].paymentId === "AR-9", "undo sends payment ids");
ok(u.undone === "IF 還 5000", "undo reports what");
ok((await runFriendTool(ctx(true), "friend_undo", {})).error, "nothing left to undo");
console.log(`${pass} passed, ${fail} failed`);
