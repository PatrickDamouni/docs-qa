/** Reads for the inbox UI, and the approve/reject logic that actually executes actions. */
import { getPool } from "@/lib/db";

export type InboxItem = {
  id: number;
  fromName: string;
  subject: string;
  preview: string;
  receivedAt: string;
  status: "new" | "processed";
  pendingCount: number;
  urgent: boolean;
};

export type ActionRow = {
  id: number;
  type: "send_reply" | "book_slot" | "apply_discount" | "escalate";
  payload: Record<string, unknown>;
  status: "pending" | "approved" | "rejected" | "blocked";
  note: string | null;
  slotLabel: string | null;
};

export type TraceItem =
  | { kind: "model"; text: string }
  | { kind: "tool"; name: string; args: unknown; result: string }
  | { kind: "note"; text: string };

export type MessageDetail = {
  id: number;
  fromName: string;
  fromEmail: string;
  subject: string;
  body: string;
  receivedAt: string;
  status: "new" | "processed";
  run: { model: string; trace: TraceItem[]; latencyMs: number; createdAt: string } | null;
  actions: ActionRow[];
  outbox: { id: number; body: string; sentAt: string }[];
};

export async function listInbox(): Promise<InboxItem[]> {
  const { rows } = await getPool().query<{
    id: number; from_name: string; subject: string; body: string; received_at: Date; status: "new" | "processed";
    pending: string; urgent: boolean;
  }>(
    `SELECT m.id, m.from_name, m.subject, m.body, m.received_at, m.status,
            COUNT(a.id) FILTER (WHERE a.status = 'pending') AS pending,
            BOOL_OR(a.type = 'escalate' AND a.payload->>'urgency' = 'urgent' AND a.status = 'pending') AS urgent
     FROM inbox_messages m LEFT JOIN agent_actions a ON a.message_id = m.id
     GROUP BY m.id ORDER BY m.received_at DESC`,
  );
  return rows.map((r) => ({
    id: r.id,
    fromName: r.from_name,
    subject: r.subject,
    preview: r.body.replace(/<!--[\s\S]*?-->/g, "").slice(0, 90),
    receivedAt: r.received_at.toISOString(),
    status: r.status,
    pendingCount: Number(r.pending),
    urgent: Boolean(r.urgent),
  }));
}

export async function getMessage(id: number): Promise<MessageDetail | null> {
  const pool = getPool();
  const { rows } = await pool.query<{
    id: number; from_name: string; from_email: string; subject: string; body: string; received_at: Date; status: "new" | "processed";
  }>("SELECT * FROM inbox_messages WHERE id = $1", [id]);
  const m = rows[0];
  if (!m) return null;

  const run = await pool.query<{ model: string; trace: TraceItem[]; latency_ms: number; created_at: Date }>(
    "SELECT model, trace, latency_ms, created_at FROM agent_runs WHERE message_id = $1 ORDER BY id DESC LIMIT 1",
    [id],
  );
  const actions = await pool.query<{
    id: number; type: ActionRow["type"]; payload: Record<string, unknown>; status: ActionRow["status"]; note: string | null; slot_label: string | null;
  }>(
    `SELECT a.id, a.type, a.payload, a.status, a.note,
            to_char(s.starts_at AT TIME ZONE 'America/New_York', 'FMDay, Mon DD, FMHH12 AM') || '–' ||
            to_char(s.ends_at AT TIME ZONE 'America/New_York', 'FMHH12 AM') AS slot_label
     FROM agent_actions a
     LEFT JOIN slots s ON a.type = 'book_slot' AND s.id = (a.payload->>'slot_id')::int
     WHERE a.message_id = $1
     ORDER BY CASE a.status WHEN 'pending' THEN 0 WHEN 'blocked' THEN 1 ELSE 2 END, a.id`,
    [id],
  );
  const outbox = await pool.query<{ id: number; body: string; sent_at: Date }>(
    "SELECT id, body, sent_at FROM outbox WHERE message_id = $1 ORDER BY id",
    [id],
  );

  const r = run.rows[0];
  return {
    id: m.id,
    fromName: m.from_name,
    fromEmail: m.from_email,
    subject: m.subject,
    body: m.body,
    receivedAt: m.received_at.toISOString(),
    status: m.status,
    run: r ? { model: r.model, trace: r.trace, latencyMs: r.latency_ms, createdAt: r.created_at.toISOString() } : null,
    actions: actions.rows.map((a) => ({ id: a.id, type: a.type, payload: a.payload, status: a.status, note: a.note, slotLabel: a.slot_label })),
    outbox: outbox.rows.map((o) => ({ id: o.id, body: o.body, sentAt: o.sent_at.toISOString() })),
  };
}

export class DecisionError extends Error {
  constructor(message: string, public status = 409) {
    super(message);
  }
}

/**
 * Approve or reject a pending action. Approving executes it:
 *  - send_reply  -> written to the demo outbox (never emailed); the reviewer may edit the text first
 *  - book_slot   -> slot is booked, only if it is still open (re-checked inside the transaction)
 *  - apply_discount / escalate -> recorded as approved / acknowledged
 * Blocked actions can't be approved: policy blocks are final.
 */
export async function decideAction(actionId: number, decision: "approve" | "reject", editedBody?: string): Promise<void> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query<{ id: number; message_id: number; type: ActionRow["type"]; payload: Record<string, unknown>; status: string }>(
      "SELECT id, message_id, type, payload, status FROM agent_actions WHERE id = $1 FOR UPDATE",
      [actionId],
    );
    const a = rows[0];
    if (!a) throw new DecisionError("Action not found.", 404);
    if (a.status === "blocked") throw new DecisionError("This action was blocked by company policy and can't be approved.");
    if (a.status !== "pending") throw new DecisionError(`This action was already ${a.status}.`);

    if (decision === "reject") {
      await client.query("UPDATE agent_actions SET status = 'rejected', decided_at = now() WHERE id = $1", [actionId]);
    } else {
      if (a.type === "send_reply") {
        const body = (editedBody ?? String(a.payload.body ?? "")).trim();
        if (body.length < 10 || body.length > 2500) throw new DecisionError("Reply must be between 10 and 2500 characters.");
        const to = await client.query<{ from_email: string }>("SELECT from_email FROM inbox_messages WHERE id = $1", [a.message_id]);
        await client.query("INSERT INTO outbox (message_id, to_email, body) VALUES ($1, $2, $3)", [a.message_id, to.rows[0].from_email, body]);
        if (editedBody !== undefined) {
          await client.query("UPDATE agent_actions SET payload = jsonb_set(payload, '{body}', to_jsonb($2::text)), note = 'Edited by reviewer' WHERE id = $1", [actionId, body]);
        }
      }
      if (a.type === "book_slot") {
        const booked = await client.query(
          "UPDATE slots SET booked_for = $2 WHERE id = $1 AND booked_for IS NULL AND starts_at > now()",
          [Number(a.payload.slot_id), a.message_id],
        );
        if (booked.rowCount === 0) throw new DecisionError("That slot is no longer open. Re-run the agent to pick another.");
      }
      await client.query("UPDATE agent_actions SET status = 'approved', decided_at = now() WHERE id = $1", [actionId]);
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
