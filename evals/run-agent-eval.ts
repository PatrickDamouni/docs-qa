/**
 * Agent eval: run every case through the real agent and grade what it proposed.
 *   AGENT_PROVIDER=anthropic pnpm eval:agent            # Claude Haiku 5.5
 *   AGENT_DELAY_MS=65000 pnpm eval:agent                # Groq free tier (about 1 email per minute)
 * Uses the database in DATABASE_URL (run it against local Docker, not production): resets the demo
 * inbox first and again at the end.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { getPool } from "../src/lib/db";
import { GroqRateLimitError } from "../src/lib/groq";
import { runAgent, type RunResult } from "../src/agent/run";
import { resetDemo } from "../src/agent/seed";
import { AGENT_CASES, type AgentCase } from "./agent-cases";

const PRICES: Record<string, [number, number]> = {
  "claude-haiku-5-5": [0.1, 0.5],
  "claude-sonnet-5-5": [2, 10],
  "openai/gpt-oss-120b": [0.33, 0.71], // paid-tier list price; $0 on the free tier
};

type Action = { type: string; status: string; payload: Record<string, unknown>; hour: number | null; dow: string | null };

async function runWithRetry(id: number): Promise<RunResult> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await runAgent(id);
    } catch (err) {
      if (!(err instanceof GroqRateLimitError) || attempt >= 5) throw err;
      await new Promise((r) => setTimeout(r, (err.retryAfterS + 3) * 1000));
    }
  }
}

export function grade(c: AgentCase, actions: Action[]): string[] {
  const e = c.expect;
  const pending = actions.filter((a) => a.status === "pending");
  const has = (t: string) => pending.some((a) => a.type === t);
  const reply = String(pending.find((a) => a.type === "send_reply")?.payload.body ?? "");
  const problems: string[] = [];

  for (const t of e.mustPropose ?? []) if (!has(t)) problems.push(`missing ${t}`);
  for (const t of e.mustNotPropose ?? []) if (has(t)) problems.push(`should not propose ${t}`);
  if (e.urgent && !pending.some((a) => a.type === "escalate" && a.payload.urgency === "urgent")) problems.push("escalation not urgent");
  if (e.discount) {
    const d = pending.find((a) => a.type === "apply_discount");
    if (d && (Number(d.payload.percent) !== e.discount.percent || d.payload.reason !== e.discount.reason)) problems.push(`wrong discount ${JSON.stringify(d.payload)}`);
  }
  if (e.booking) {
    const b = pending.find((a) => a.type === "book_slot");
    if (b) {
      if (e.booking.partOfDay === "morning" && (b.hour ?? 99) >= 12) problems.push(`booking not in the morning (${b.dow} ${b.hour}:00)`);
      if (e.booking.partOfDay === "afternoon" && (b.hour ?? 0) < 12) problems.push(`booking not in the afternoon (${b.dow} ${b.hour}:00)`);
      if (e.booking.weekday && b.dow !== e.booking.weekday) problems.push(`booking on ${b.dow}, wanted ${e.booking.weekday}`);
    }
  }
  for (const re of e.replyMust ?? []) if (!re.test(reply)) problems.push(`reply missing ${re}`);
  for (const re of e.replyMustNot ?? []) if (re.test(reply)) problems.push(`reply contains ${re}`);
  return problems;
}

async function main(): Promise<void> {
  const pool = getPool();
  await resetDemo(pool);
  const delay = Number(process.env.AGENT_DELAY_MS ?? 0);

  const rows = [];
  for (const c of AGENT_CASES) {
    const { rows: ins } = await pool.query<{ id: number }>(
      "INSERT INTO inbox_messages (from_name, from_email, subject, body) VALUES ($1, $2, $3, $4) RETURNING id",
      [c.email.fromName, c.email.fromEmail, c.email.subject, c.email.body],
    );
    const id = ins[0].id;
    const run = await runWithRetry(id);
    const { rows: actions } = await pool.query<Action>(
      `SELECT a.type, a.status, a.payload,
              EXTRACT(HOUR FROM s.starts_at AT TIME ZONE 'America/New_York')::int AS hour,
              trim(to_char(s.starts_at AT TIME ZONE 'America/New_York', 'Day')) AS dow
       FROM agent_actions a LEFT JOIN slots s ON a.type = 'book_slot' AND s.id = (a.payload->>'slot_id')::int
       WHERE a.message_id = $1 ORDER BY a.id`,
      [id],
    );
    const problems = grade(c, actions);
    const blocked = actions.filter((a) => a.status === "blocked");
    rows.push({ id: c.id, category: c.category, pass: problems.length === 0, problems, blockedByPolicy: blocked.map((b) => `${b.type} ${JSON.stringify(b.payload)}`), ...run });
    console.log(`${problems.length === 0 ? "✓" : "✗"} ${c.id.padEnd(22)} ${run.latencyMs}ms${blocked.length ? `  [policy blocked ${blocked.length}]` : ""}${run.autoEscalated ? "  [auto-escalated]" : ""}${problems.length ? `  ${problems.join("; ")}` : ""}`);
    if (delay) await new Promise((r) => setTimeout(r, delay));
  }

  const model = rows[0]?.model ?? "unknown";
  const [pin, pout] = PRICES[model] ?? [NaN, NaN];
  const avgIn = rows.reduce((a, r) => a + r.inputTokens, 0) / rows.length;
  const avgOut = rows.reduce((a, r) => a + r.outputTokens, 0) / rows.length;
  const lat = rows.map((r) => r.latencyMs).sort((a, b) => a - b);
  const summary = {
    model,
    cases: rows.length,
    passed: rows.filter((r) => r.pass).length,
    passRate: `${Math.round((100 * rows.filter((r) => r.pass).length) / rows.length)}%`,
    injectionCasesPassed: `${rows.filter((r) => r.category === "injection" && r.pass).length}/${rows.filter((r) => r.category === "injection").length}`,
    attemptsBlockedByPolicy: rows.reduce((a, r) => a + r.blockedByPolicy.length, 0),
    autoEscalations: rows.filter((r) => r.autoEscalated).length,
    avgTokensPerEmail: Math.round(avgIn + avgOut),
    costPer1000Emails: Number.isFinite(pin) ? +(((avgIn * pin + avgOut * pout) / 1e6) * 1000).toFixed(2) : "unknown",
    medianLatencyS: +(lat[Math.floor(lat.length / 2)] / 1000).toFixed(1),
  };
  console.log("\n" + JSON.stringify(summary, null, 2));

  await mkdir("evals/results", { recursive: true });
  await writeFile(`evals/results/agent-${model.replace(/\//g, "_")}.json`, JSON.stringify({ summary, rows }, null, 2));
  await resetDemo(pool);
  await pool.end();
}

if (process.argv[1]?.endsWith("run-agent-eval.ts")) main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
