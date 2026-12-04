/** Create the agent tables (if needed) and reset the demo inbox + calendar. */
import type { Pool } from "pg";
import { AGENT_SCHEMA_SQL } from "./schema";
import { SEED_EMAILS } from "./seed-emails";

const WINDOWS = [8, 10, 12, 14]; // arrival windows start at 8, 10, 12, 2

function nextWeekdays(count: number): string[] {
  const days: string[] = [];
  const d = new Date();
  while (days.length < count) {
    d.setDate(d.getDate() + 1);
    if (d.getDay() !== 0 && d.getDay() !== 6) days.push(d.toISOString().slice(0, 10));
  }
  return days;
}

export async function resetDemo(pool: Pool): Promise<{ emails: number; slots: number }> {
  await pool.query(AGENT_SCHEMA_SQL);
  await pool.query("TRUNCATE agent_runs, outbox, agent_actions, slots, inbox_messages RESTART IDENTITY CASCADE");

  for (const [i, e] of SEED_EMAILS.entries()) {
    await pool.query(
      "INSERT INTO inbox_messages (from_name, from_email, subject, body, received_at) VALUES ($1, $2, $3, $4, now() - ($5 || ' minutes')::interval)",
      [e.fromName, e.fromEmail, e.subject, e.body, String((SEED_EMAILS.length - i) * 7)],
    );
  }

  let slots = 0;
  for (const ymd of nextWeekdays(7)) {
    for (const h of WINDOWS) {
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
  return { emails: SEED_EMAILS.length, slots };
}
