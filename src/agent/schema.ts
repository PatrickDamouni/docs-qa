/** Agent tables. Kept in code (not a .sql file) so it ships with the serverless bundle. */
export const AGENT_SCHEMA_SQL = `
-- Inbox agent: customer emails in, proposed actions out. Nothing executes without approval.

CREATE TABLE IF NOT EXISTS inbox_messages (
  id          SERIAL PRIMARY KEY,
  from_name   TEXT NOT NULL,
  from_email  TEXT NOT NULL,
  subject     TEXT NOT NULL,
  body        TEXT NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  status      TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'processed'))
);

-- Bookable two-hour arrival windows (matches the scheduling policy).
CREATE TABLE IF NOT EXISTS slots (
  id          SERIAL PRIMARY KEY,
  starts_at   TIMESTAMPTZ NOT NULL UNIQUE,
  ends_at     TIMESTAMPTZ NOT NULL,
  booked_for  INTEGER REFERENCES inbox_messages(id)
);

-- Everything the agent wants to do. A human approves or rejects each one.
CREATE TABLE IF NOT EXISTS agent_actions (
  id          SERIAL PRIMARY KEY,
  message_id  INTEGER NOT NULL REFERENCES inbox_messages(id) ON DELETE CASCADE,
  type        TEXT NOT NULL CHECK (type IN ('send_reply', 'book_slot', 'apply_discount', 'escalate')),
  payload     JSONB NOT NULL,
  status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'blocked')),
  note        TEXT,              -- why it was blocked by policy, or the reviewer's note
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_at  TIMESTAMPTZ
);

-- "Sent" replies. A demo outbox: nothing here is ever emailed.
CREATE TABLE IF NOT EXISTS outbox (
  id          SERIAL PRIMARY KEY,
  message_id  INTEGER NOT NULL REFERENCES inbox_messages(id) ON DELETE CASCADE,
  to_email    TEXT NOT NULL,
  body        TEXT NOT NULL,
  sent_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- One row per agent run: the full step-by-step trace for review and debugging.
CREATE TABLE IF NOT EXISTS agent_runs (
  id          SERIAL PRIMARY KEY,
  message_id  INTEGER NOT NULL REFERENCES inbox_messages(id) ON DELETE CASCADE,
  model       TEXT NOT NULL,
  trace       JSONB NOT NULL,
  input_tokens  INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  latency_ms  INTEGER NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
`;
