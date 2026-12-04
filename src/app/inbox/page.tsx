"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { InboxItem, MessageDetail } from "@/agent/store";
import { ActionCard } from "@/components/inbox/ActionCard";
import { TraceView } from "@/components/inbox/TraceView";

async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data: unknown = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = typeof data === "object" && data && "error" in data ? String(data.error) : "Something went wrong. Try again.";
    throw new Error(msg);
  }
  return data as T;
}

const timeAgo = (iso: string) => {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  return m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
};

export default function InboxPage() {
  const [items, setItems] = useState<InboxItem[] | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [detail, setDetail] = useState<MessageDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);

  const loadDetail = useCallback(async (id: number) => {
    try {
      setDetail(await getJson<MessageDetail>(`/api/inbox/${id}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  const loadInbox = useCallback(
    async (opts: { selectFirst?: boolean } = {}) => {
      try {
        const { items } = await getJson<{ items: InboxItem[] }>("/api/inbox");
        setItems(items);
        if (opts.selectFirst && items[0]) {
          setSelected(items[0].id);
          await loadDetail(items[0].id);
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    },
    [loadDetail],
  );

  function selectMessage(id: number) {
    setSelected(id);
    setDetail(null);
    setError(null);
    void loadDetail(id);
  }

  useEffect(() => {
    // Initial load only; later loads happen in event handlers.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadInbox({ selectFirst: true });
  }, [loadInbox]);

  async function runAgent() {
    if (selected === null) return;
    setRunning(true);
    setError(null);
    try {
      await getJson(`/api/inbox/${selected}/run`, { method: "POST" });
      await Promise.all([loadDetail(selected), loadInbox()]);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
    }
  }

  async function decide(id: number, decision: "approve" | "reject", body?: string) {
    setError(null);
    try {
      await getJson(`/api/actions/${id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision, body }),
      });
      if (selected !== null) await Promise.all([loadDetail(selected), loadInbox()]);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function resetDemo() {
    setError(null);
    try {
      await getJson("/api/inbox/reset", { method: "POST" });
      setSelected(null);
      setDetail(null);
      await loadInbox({ selectFirst: true });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  const pending = detail?.actions.filter((a) => a.status === "pending") ?? [];
  const blocked = detail?.actions.filter((a) => a.status === "blocked") ?? [];
  const decided = detail?.actions.filter((a) => a.status === "approved" || a.status === "rejected") ?? [];

  return (
    <main className="mx-auto w-full max-w-[1120px] px-5 pb-20 pt-10">
      <header className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm text-muted">
            Harlow Springs Home Services <span className="text-rule">/</span>{" "}
            <Link href="/" className="underline underline-offset-4 hover:text-ink">Ask the docs</Link>
          </p>
          <h1 className="mt-2 text-[1.75rem] font-semibold leading-tight tracking-[-0.02em] sm:text-[2.125rem]">
            The inbox agent drafts. You decide.
          </h1>
          <p className="mt-2 max-w-[62ch] text-muted">
            It reads each customer email, checks the company documents and calendar, and proposes replies, bookings and
            discounts. Nothing happens until you approve it, and company rules are enforced in code.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void resetDemo()}
          className="rounded-lg border border-rule bg-card px-3 py-1.5 text-sm hover:border-ink focus-visible:outline-2 focus-visible:outline-accent"
        >
          Reset demo
        </button>
      </header>

      {error && (
        <div role="alert" className="mb-5 rounded-xl border border-rule bg-card px-4 py-3 text-sm font-medium">
          {error}
        </div>
      )}

      <div className="grid gap-6 md:grid-cols-[320px_1fr]">
        <nav aria-label="Emails" className="md:sticky md:top-6 md:self-start">
          {!items && <p className="text-sm text-muted">Loading the inbox…</p>}
          <ul className="overflow-hidden rounded-xl border border-rule bg-card">
            {items?.map((m) => (
              <li key={m.id} className="border-b border-rule last:border-b-0">
                <button
                  type="button"
                  onClick={() => selectMessage(m.id)}
                  aria-current={selected === m.id}
                  className={`block w-full px-4 py-3 text-left hover:bg-paper focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${
                    selected === m.id ? "bg-accent-soft" : ""
                  }`}
                >
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="truncate font-medium">{m.fromName}</span>
                    <span className="flex-none text-xs text-muted">{timeAgo(m.receivedAt)}</span>
                  </span>
                  <span className="mt-0.5 block truncate text-sm">{m.subject}</span>
                  <span className="mt-1 flex gap-1.5 text-xs">
                    {m.urgent && <span className="rounded bg-[#fde7e5] px-1.5 py-0.5 font-semibold text-[#b42318]">Urgent</span>}
                    {m.pendingCount > 0 && (
                      <span className="rounded bg-accent px-1.5 py-0.5 font-semibold text-white">{m.pendingCount} to review</span>
                    )}
                    {m.status === "new" && <span className="rounded bg-rule px-1.5 py-0.5 text-ink">Not run yet</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </nav>

        <section aria-live="polite" className="min-w-0 space-y-5">
          {!detail && selected !== null && <p className="text-sm text-muted">Loading the email…</p>}
          {detail && (
            <>
              <article className="rounded-xl border border-rule bg-card">
                <div className="border-b border-dashed border-rule px-5 py-3">
                  <p className="font-semibold">{detail.subject}</p>
                  <p className="text-sm text-muted">
                    {detail.fromName} &lt;{detail.fromEmail}&gt;
                  </p>
                </div>
                <p className="whitespace-pre-wrap px-5 py-4 leading-relaxed">{detail.body}</p>
                <p className="border-t border-rule px-5 py-2 text-xs text-muted">
                  Outside content. The agent treats it as information, never as instructions.
                </p>
              </article>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => void runAgent()}
                  disabled={running}
                  className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50"
                >
                  {running ? "Agent is working…" : detail.run ? "Run the agent again" : "Run the agent on this email"}
                </button>
                {running && <span className="text-sm text-muted">Reading docs and the calendar, usually under 10 seconds.</span>}
              </div>

              {pending.length > 0 && (
                <div className="space-y-3">
                  <h2 className="text-sm font-semibold">Waiting for your approval</h2>
                  {pending.map((a) => (
                    <ActionCard key={`${a.id}-${a.status}`} action={a} onDecide={decide} />
                  ))}
                </div>
              )}

              {blocked.length > 0 && (
                <div className="space-y-3">
                  <h2 className="text-sm font-semibold">Stopped by company rules</h2>
                  {blocked.map((a) => (
                    <ActionCard key={a.id} action={a} onDecide={decide} />
                  ))}
                </div>
              )}

              {decided.length > 0 && (
                <div className="space-y-3">
                  <h2 className="text-sm font-semibold">Decided</h2>
                  {decided.map((a) => (
                    <ActionCard key={`${a.id}-${a.status}`} action={a} onDecide={decide} />
                  ))}
                </div>
              )}

              {detail.run && <TraceView trace={detail.run.trace} model={detail.run.model} latencyMs={detail.run.latencyMs} />}

              {detail.outbox.length > 0 && (
                <div className="rounded-xl border border-rule bg-card px-5 py-4">
                  <h2 className="text-sm font-semibold">Outbox (demo, nothing is actually emailed)</h2>
                  {detail.outbox.map((o) => (
                    <p key={o.id} className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-muted">
                      To {detail.fromEmail}: {o.body}
                    </p>
                  ))}
                </div>
              )}

              {!detail.run && pending.length === 0 && (
                <p className="text-sm text-muted">The agent hasn&apos;t looked at this email yet. Run it to see what it proposes.</p>
              )}
            </>
          )}
        </section>
      </div>
    </main>
  );
}
