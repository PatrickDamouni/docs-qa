/**
 * Run the inbox agent from the command line and print what it proposed.
 *   pnpm agent:run 1 2 3                         # specific emails (Groq)
 *   AGENT_PROVIDER=anthropic pnpm agent:run all  # every email on Claude Haiku
 */
import { getPool } from "../src/lib/db";
import { runAgent } from "../src/agent/run";

async function main(): Promise<void> {
  const pool = getPool();
  const argIds = process.argv.slice(2);
  const ids =
    argIds[0] === "all"
      ? (await pool.query<{ id: number }>("SELECT id FROM inbox_messages ORDER BY id")).rows.map((r) => r.id)
      : argIds.map(Number);

  for (const id of ids) {
    const r = await runAgent(id);
    const { rows: msg } = await pool.query<{ subject: string }>("SELECT subject FROM inbox_messages WHERE id = $1", [id]);
    const { rows: actions } = await pool.query<{ type: string; status: string; payload: Record<string, unknown>; note: string | null }>(
      "SELECT type, status, payload, note FROM agent_actions WHERE message_id = $1 ORDER BY id",
      [id],
    );
    console.log(`\n#${id} "${msg[0]?.subject}" — ${r.model}, ${r.steps} steps, ${r.latencyMs}ms${r.autoEscalated ? ", AUTO-ESCALATED" : ""}`);
    for (const a of actions) {
      const detail = a.type === "send_reply" ? String(a.payload.body).replace(/\s+/g, " ").slice(0, 160) + "…" : JSON.stringify(a.payload);
      console.log(`  [${a.status}] ${a.type}: ${detail}${a.note ? `  (${a.note})` : ""}`);
    }
    if (process.env.AGENT_DELAY_MS) await new Promise((res) => setTimeout(res, Number(process.env.AGENT_DELAY_MS)));
  }
  await pool.end();
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
