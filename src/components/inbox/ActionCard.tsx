"use client";

import { useState } from "react";
import type { ActionRow } from "@/agent/store";

const TITLES: Record<ActionRow["type"], string> = {
  send_reply: "Send this reply",
  book_slot: "Book an appointment",
  apply_discount: "Give a discount",
  escalate: "Hand to a person",
};

const DONE: Record<ActionRow["type"], string> = {
  send_reply: "Reply sent (demo outbox)",
  book_slot: "Appointment booked",
  apply_discount: "Discount approved",
  escalate: "Handed to a person",
};

type Props = {
  action: ActionRow;
  onDecide: (id: number, decision: "approve" | "reject", body?: string) => Promise<void>;
};

export function ActionCard({ action, onDecide }: Props) {
  const [body, setBody] = useState(String(action.payload.body ?? ""));
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);
  const urgent = action.type === "escalate" && action.payload.urgency === "urgent";

  async function decide(decision: "approve" | "reject") {
    setBusy(decision);
    try {
      const edited = action.type === "send_reply" && body !== String(action.payload.body ?? "") ? body : undefined;
      await onDecide(action.id, decision, edited);
    } finally {
      setBusy(null);
    }
  }

  if (action.status === "blocked") {
    return (
      <div className="rounded-xl border border-dashed border-rule bg-paper/70 p-4">
        <p className="text-sm font-semibold text-ink">Stopped by a company rule: {TITLES[action.type].toLowerCase()}</p>
        <p className="mt-1 text-sm text-muted">{action.note}</p>
      </div>
    );
  }

  const decided = action.status === "approved" || action.status === "rejected";

  return (
    <div className={`rounded-xl border bg-card p-4 ${urgent && !decided ? "border-[#b42318]" : "border-rule"}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-semibold">
          {TITLES[action.type]}
          {urgent && <span className="ml-2 rounded bg-[#fde7e5] px-1.5 py-0.5 text-xs font-semibold text-[#b42318]">Urgent</span>}
        </p>
        {decided && (
          <span className={`text-sm ${action.status === "approved" ? "text-accent" : "text-muted"}`}>
            {action.status === "approved" ? DONE[action.type] : "Rejected"}
          </span>
        )}
      </div>

      {action.type === "send_reply" &&
        (decided ? (
          <p className="mt-2 whitespace-pre-wrap text-[0.95rem] leading-relaxed text-ink">{String(action.payload.body)}</p>
        ) : (
          <>
            <label htmlFor={`reply-${action.id}`} className="sr-only">Reply text</label>
            <textarea
              id={`reply-${action.id}`}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={Math.min(14, Math.max(5, body.split("\n").length + 1))}
              maxLength={2500}
              className="mt-2 block w-full resize-y rounded-lg border border-rule bg-paper/40 p-3 text-[0.95rem] leading-relaxed outline-none focus:border-accent"
            />
            <p className="mt-1 text-xs text-muted">You can edit the reply before sending.</p>
          </>
        ))}
      {action.type === "book_slot" && (
        <p className="mt-1 text-[0.95rem]">
          {String(action.payload.service)}, {action.slotLabel ?? `slot ${String(action.payload.slot_id)}`}
        </p>
      )}
      {action.type === "apply_discount" && (
        <p className="mt-1 text-[0.95rem]">
          {String(action.payload.percent)}% off repairs ({String(action.payload.reason)} discount, per company policy)
        </p>
      )}
      {action.type === "escalate" && <p className="mt-1 text-[0.95rem]">{String(action.payload.reason)}</p>}
      {action.note && action.note !== "auto" && <p className="mt-1 text-xs text-muted">{action.note}</p>}
      {action.note === "auto" && <p className="mt-1 text-xs text-muted">Added by the emergency safety rule, not by the AI.</p>}

      {!decided && (
        <div className="mt-3 flex gap-2">
          <button
            type="button"
            onClick={() => void decide("approve")}
            disabled={busy !== null}
            className="rounded-lg bg-accent px-3.5 py-1.5 text-sm font-semibold text-white hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50"
          >
            {busy === "approve" ? "Approving…" : action.type === "send_reply" ? "Approve and send" : "Approve"}
          </button>
          <button
            type="button"
            onClick={() => void decide("reject")}
            disabled={busy !== null}
            className="rounded-lg border border-rule px-3.5 py-1.5 text-sm font-semibold text-ink hover:border-ink focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50"
          >
            {busy === "reject" ? "Rejecting…" : "Reject"}
          </button>
        </div>
      )}
    </div>
  );
}
