/**
 * Create the agent tables and reset the demo inbox + calendar.
 *   pnpm seed:agent
 * Slots: the 4 daily arrival windows (8-10, 10-12, 12-2, 2-4) on the next 7 weekdays, Eastern time.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { Pool } from "pg";
import { SEED_EMAILS } from "../agent/seed-emails";

const WINDOWS = [8, 10, 12, 14];

function nextWeekdays(count: number): Date[] {
  const days: Date[] = [];
  const d = new Date();
  while (days.length < count) {
    d.setDate(d.getDate() + 1);
    if (d.getDay() !== 0 && d.getDay() !== 6) days.push(new Date(d));
  }
  return days;
}

async function main(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is not set");
  const pool = new Pool({ connectionString });
  try {
    await pool.query(await readFile(path.join("db", "agent-schema.sql"), "utf8"));
    await pool.query("TRUNCATE agent_runs, outbox, agent_actions, slots, inbox_messages RESTART IDENTITY CASCADE");

    for (const [i, e] of SEED_EMAILS.entries()) {
      await pool.query(
        "INSERT INTO inbox_messages (from_name, from_email, subject, body, received_at) VALUES ($1, $2, $3, $4, now() - ($5 || ' minutes')::interval)",
        [e.fromName, e.fromEmail, e.subject, e.body, String((SEED_EMAILS.length - i) * 7)],
      );
    }

    let slots = 0;
    for (const day of nextWeekdays(7)) {
      const ymd = day.toISOString().slice(0, 10);
      for (const h of WINDOWS) {
        // Store as Eastern wall-clock time (America/New_York).
        await pool.query(
          `INSERT INTO slots (starts_at, ends_at) VALUES (
             ($1 || ' ' || $2 || ':00')::timestamp AT TIME ZONE 'America/New_York',
             ($1 || ' ' || $3 || ':00')::timestamp AT TIME ZONE 'America/New_York')`,
          [ymd, String(h), String(h + 2)],
        );
        slots++;
      }
    }
    // A few slots are already taken, so "open slots" means something.
    await pool.query("UPDATE slots SET booked_for = 1 WHERE id IN (1, 2, 6)");
    console.log(`Seeded ${SEED_EMAILS.length} emails and ${slots} slots.`);
  } finally {
    await pool.end();
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
