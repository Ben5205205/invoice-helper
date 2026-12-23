// GET /api/roster/next — GitHub Actions（OIDC 驗證）每 5 分鐘來問：有沒有排隊等著做的名冊（只給工作代碼，不給名單）
// 這樣「確定製作」不需要 GitHub 金鑰（金鑰會過期，Ben 12/23）
import { verifyRunner } from "../../../lib/roster.js";
export async function onRequestGet({ request, env }) {
  if (!(await verifyRunner(env, request).catch(() => null))) return new Response("forbidden", { status: 403 });
  const j = await env.DB.prepare("SELECT id FROM line_roster_jobs WHERE status='queued' ORDER BY updated LIMIT 1").first();
  return Response.json({ id: j?.id || "" });
}
