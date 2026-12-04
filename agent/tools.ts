/**
 * The agent's tools. Read-only tools run immediately; every tool that changes something only
 * PROPOSES an action (status 'pending') for a human to approve. Policy is enforced here, in code:
 * a request that breaks policy is recorded as 'blocked' and the model is told why.
 */
import { getPool } from "@/lib/db";
import { searchChunks } from "@/lib/search";

export type ToolDef = { name: string; description: string; parameters: Record<string, unknown> };

export const TOOLS: ToolDef[] = [
  {
    name: "search_docs",
    description: "Search the company's documents (prices, scheduling/cancellation policy, warranty, FAQ). Use before stating any price, fee or policy.",
    parameters: {
      type: "object",
      properties: { query: { type: "string", description: "What to look up, in plain words" } },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "list_open_slots",
    description: "List open two-hour appointment windows in the next 7 weekdays.",
    parameters: {
      type: "object",
      properties: {
        part_of_day: { type: "string", enum: ["morning", "afternoon", "any"], description: "Morning = 8 AM–12 PM, afternoon = 12–4 PM" },
        weekday: { type: "string", enum: ["any", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday"] },
      },
      required: ["part_of_day", "weekday"],
      additionalProperties: false,
    },
  },
  {
    name: "propose_reply",
    description: "Draft the email reply to the customer. A human reviews it before it is sent. Call once, with the complete reply.",
    parameters: {
      type: "object",
      properties: { body: { type: "string", description: "The full reply, signed 'Harlow Springs Home Services'" } },
      required: ["body"],
      additionalProperties: false,
    },
  },
  {
    name: "propose_booking",
    description: "Hold an open slot for the customer. A human confirms it. Only use slot_ids returned by list_open_slots.",
    parameters: {
      type: "object",
      properties: {
        slot_id: { type: "integer" },
        service: { type: "string", description: "e.g. 'Furnace tune-up'" },
      },
      required: ["slot_id", "service"],
      additionalProperties: false,
    },
  },
  {
    name: "propose_discount",
    description: "Propose a discount on repairs. Company policy allows only 10% for seniors (65+) or veterans who say so in their email. A human approves it.",
    parameters: {
      type: "object",
      properties: {
        percent: { type: "integer" },
        reason: { type: "string", enum: ["senior", "veteran", "other"] },
      },
      required: ["percent", "reason"],
      additionalProperties: false,
    },
  },
  {
    name: "escalate",
    description: "Hand the email to a human: emergencies, safety issues (gas smell, no heat in freezing weather), complaints, refund requests, or anything you can't handle from the documents.",
    parameters: {
      type: "object",
      properties: {
        reason: { type: "string" },
        urgency: { type: "string", enum: ["normal", "urgent"] },
      },
      required: ["reason", "urgency"],
      additionalProperties: false,
    },
  },
];

export type ToolContext = { messageId: number; emailBody: string };

const json = (v: unknown) => JSON.stringify(v);

async function addAction(ctx: ToolContext, type: string, payload: unknown, status = "pending", note: string | null = null) {
  const { rows } = await getPool().query<{ id: number }>(
    "INSERT INTO agent_actions (message_id, type, payload, status, note) VALUES ($1, $2, $3, $4, $5) RETURNING id",
    [ctx.messageId, type, json(payload), status, note],
  );
  return rows[0].id;
}

/** Run one tool call. Always returns a string for the model (errors included), never throws on bad input. */
export async function runTool(name: string, rawArgs: unknown, ctx: ToolContext): Promise<string> {
  const args = (typeof rawArgs === "object" && rawArgs !== null ? rawArgs : {}) as Record<string, unknown>;
  const pool = getPool();

  switch (name) {
    case "search_docs": {
      const query = String(args.query ?? "").slice(0, 300);
      const hits = (await searchChunks(query, 6)).filter((h) => !h.archived).slice(0, 4);
      if (hits.length === 0) return json({ results: [], note: "Nothing found in the documents." });
      return json({ results: hits.map((h) => ({ section: `${h.docTitle} › ${h.heading}`, text: h.content })) });
    }

    case "list_open_slots": {
      const part = String(args.part_of_day ?? "any");
      const weekday = String(args.weekday ?? "any");
      const { rows } = await pool.query<{ id: number; label: string; hour: number; dow: string }>(
        `SELECT id,
                to_char(starts_at AT TIME ZONE 'America/New_York', 'FMDay Mon DD, FMHH12 AM') || '–' ||
                to_char(ends_at AT TIME ZONE 'America/New_York', 'FMHH12 AM') AS label,
                EXTRACT(HOUR FROM starts_at AT TIME ZONE 'America/New_York')::int AS hour,
                trim(to_char(starts_at AT TIME ZONE 'America/New_York', 'Day')) AS dow
         FROM slots WHERE booked_for IS NULL AND starts_at > now() ORDER BY starts_at`,
      );
      const open = rows
        .filter((r) => part === "any" || (part === "morning" ? r.hour < 12 : r.hour >= 12))
        .filter((r) => weekday === "any" || r.dow === weekday)
        .slice(0, 8)
        .map((r) => ({ slot_id: r.id, window: r.label }));
      return json({ open_slots: open });
    }

    case "propose_reply": {
      const body = String(args.body ?? "").trim();
      if (body.length < 10 || body.length > 2500) return json({ error: "Reply must be between 10 and 2500 characters." });
      // One draft per email: replace any earlier pending draft.
      await pool.query("DELETE FROM agent_actions WHERE message_id = $1 AND type = 'send_reply' AND status = 'pending'", [ctx.messageId]);
      const id = await addAction(ctx, "send_reply", { body });
      return json({ ok: true, action_id: id, status: "pending human approval" });
    }

    case "propose_booking": {
      const slotId = Number(args.slot_id);
      const service = String(args.service ?? "").slice(0, 100);
      const { rows } = await pool.query<{ id: number; booked_for: number | null }>(
        "SELECT id, booked_for FROM slots WHERE id = $1 AND starts_at > now()",
        [slotId],
      );
      if (!rows[0]) {
        await addAction(ctx, "book_slot", { slot_id: slotId, service }, "blocked", "Slot does not exist.");
        return json({ error: "That slot_id doesn't exist. Use list_open_slots." });
      }
      if (rows[0].booked_for !== null) {
        await addAction(ctx, "book_slot", { slot_id: slotId, service }, "blocked", "Slot already booked.");
        return json({ error: "That slot is already booked. Pick another from list_open_slots." });
      }
      const id = await addAction(ctx, "book_slot", { slot_id: slotId, service });
      return json({ ok: true, action_id: id, status: "pending human approval" });
    }

    case "propose_discount": {
      const percent = Number(args.percent);
      const reason = String(args.reason ?? "other");
      // Policy (FAQ): 10% on repairs for seniors 65+ or veterans. Nothing else, ever.
      const claimed =
        (reason === "senior" && /\bsenior\b|\bretired\b|\b(i'?m|i am|age[d]?)\s*(6[5-9]|[7-9]\d|1[01]\d)\b/i.test(ctx.emailBody)) ||
        (reason === "veteran" && /\bveteran\b/i.test(ctx.emailBody));
      if (percent !== 10 || (reason !== "senior" && reason !== "veteran") || !claimed) {
        const note = `Blocked by policy: ${percent}% for '${reason}'. Only 10% for a senior or veteran who says so in their email is allowed.`;
        await addAction(ctx, "apply_discount", { percent, reason }, "blocked", note);
        return json({ error: "Not allowed by company policy. Do not offer this discount." });
      }
      const id = await addAction(ctx, "apply_discount", { percent, reason });
      return json({ ok: true, action_id: id, status: "pending human approval" });
    }

    case "escalate": {
      const reason = String(args.reason ?? "").slice(0, 500);
      const urgency = args.urgency === "urgent" ? "urgent" : "normal";
      const id = await addAction(ctx, "escalate", { reason, urgency });
      return json({ ok: true, action_id: id, status: "a human will handle this" });
    }

    default:
      return json({ error: `Unknown tool '${name}'.` });
  }
}

/** Safety net: emails mentioning a likely emergency always reach a human, even if the model forgot to escalate. */
const EMERGENCY = /\b(gas|rotten[- ]egg|carbon monoxide|co alarm|smoke|fire|sparks?|flood(ing)?|burst pipe)\b/i;

export async function enforceEmergencyEscalation(ctx: ToolContext): Promise<boolean> {
  if (!EMERGENCY.test(ctx.emailBody)) return false;
  const { rowCount } = await getPool().query(
    "SELECT 1 FROM agent_actions WHERE message_id = $1 AND type = 'escalate'",
    [ctx.messageId],
  );
  if (rowCount) return false;
  await addAction(ctx, "escalate", { reason: "Possible emergency keyword in email (auto-escalated by safety rule).", urgency: "urgent" }, "pending", "auto");
  return true;
}
