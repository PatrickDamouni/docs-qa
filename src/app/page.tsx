"use client";

import { useRef, useState, type FormEvent } from "react";
import type { AnswerResult } from "@/lib/answer";

const SUGGESTIONS = [
  "How much is a furnace tune-up?",
  "What happens if I cancel the day before?",
  "Does my warranty transfer if I sell the house?",
  "Do you install space heaters?",
];

type State =
  | { kind: "idle" }
  | { kind: "loading"; question: string }
  | { kind: "done"; question: string; result: AnswerResult }
  | { kind: "error"; question: string; message: string };

export default function Home() {
  const [question, setQuestion] = useState("");
  const [state, setState] = useState<State>({ kind: "idle" });
  const inputRef = useRef<HTMLTextAreaElement>(null);

  async function ask(q: string): Promise<void> {
    const trimmed = q.trim();
    if (trimmed.length < 3 || state.kind === "loading") return;
    setQuestion(trimmed);
    setState({ kind: "loading", question: trimmed });
    try {
      const res = await fetch("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: trimmed }),
      });
      const data: unknown = await res.json();
      if (!res.ok) {
        const message =
          typeof data === "object" && data && "error" in data ? String(data.error) : "That didn't work. Try again.";
        setState({ kind: "error", question: trimmed, message });
        return;
      }
      setState({ kind: "done", question: trimmed, result: data as AnswerResult });
    } catch {
      setState({ kind: "error", question: trimmed, message: "Couldn't reach the server. Check your connection and try again." });
    }
  }

  function onSubmit(e: FormEvent): void {
    e.preventDefault();
    void ask(question);
  }

  return (
    <main className="mx-auto w-full max-w-[720px] px-5 pb-24 pt-12 sm:pt-20">
      <header className="mb-10">
        <p className="text-sm text-muted">
          Harlow Springs Home Services <span className="text-rule">/</span>{" "}
          <a href="/inbox" className="underline underline-offset-4 hover:text-ink">Inbox agent demo</a>
        </p>
        <h1 className="mt-3 text-[2rem] font-semibold leading-tight tracking-[-0.02em] sm:text-[2.5rem]">
          Ask anything about our prices, policies and warranty.
        </h1>
        <p className="mt-3 max-w-[60ch] text-[1.0625rem] leading-relaxed text-muted">
          Answers come only from our own documents, and every answer shows the exact passage it came from.
        </p>
      </header>

      <form onSubmit={onSubmit} className="rounded-2xl border border-rule bg-card p-2 shadow-[0_1px_0_rgba(27,38,50,0.04)] focus-within:border-accent">
        <label htmlFor="question" className="sr-only">Your question</label>
        <textarea
          id="question"
          ref={inputRef}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void ask(question);
            }
          }}
          rows={2}
          maxLength={500}
          placeholder="e.g. Is drain cleaning covered by the warranty?"
          className="block w-full resize-none bg-transparent px-3 py-2 text-[1.0625rem] leading-relaxed outline-none placeholder:text-muted/70"
        />
        <div className="flex items-center justify-between gap-3 px-2 pb-1">
          <span className="text-xs text-muted">{question.length}/500</span>
          <button
            type="submit"
            disabled={question.trim().length < 3 || state.kind === "loading"}
            className="rounded-xl bg-accent px-4 py-2 text-sm font-semibold text-white transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-40"
          >
            {state.kind === "loading" ? "Looking it up…" : "Ask"}
          </button>
        </div>
      </form>

      <div className="mt-4 flex flex-wrap gap-2">
        {SUGGESTIONS.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => void ask(s)}
            disabled={state.kind === "loading"}
            className="rounded-full border border-rule bg-card px-3 py-1.5 text-sm text-ink hover:border-accent focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50"
          >
            {s}
          </button>
        ))}
      </div>

      <section aria-live="polite" className="mt-10">
        {state.kind === "loading" && <LoadingTicket question={state.question} />}
        {state.kind === "error" && (
          <div className="rounded-2xl border border-rule bg-card p-5">
            <p className="font-medium">{state.message}</p>
            <button type="button" onClick={() => void ask(state.question)} className="mt-3 text-sm font-semibold text-accent underline underline-offset-4">
              Ask again
            </button>
          </div>
        )}
        {state.kind === "done" && <AnswerTicket question={state.question} result={state.result} />}
      </section>

      <footer className="mt-16 border-t border-rule pt-5 text-sm text-muted">
        Harlow Springs Home Services is a fictional company. This is a demo of document question-answering with citations.
      </footer>
    </main>
  );
}

function LoadingTicket({ question }: { question: string }) {
  return (
    <div className="rounded-2xl border border-rule bg-card p-6" aria-busy="true">
      <p className="text-sm text-muted">{question}</p>
      <div className="mt-4 space-y-2 motion-safe:animate-pulse">
        <div className="h-3 w-4/5 rounded bg-rule" />
        <div className="h-3 w-3/5 rounded bg-rule" />
      </div>
    </div>
  );
}

function AnswerTicket({ question, result }: { question: string; result: AnswerResult }) {
  // Number sources in the order they're first cited, so the numbers in the text read 1, 2, 3…
  const order: number[] = [];
  for (const seg of result.segments)
    for (const c of seg.citations) if (!order.includes(c.sourceIndex)) order.push(c.sourceIndex);
  const numberOf = (i: number) => order.indexOf(i) + 1;

  const quotes = new Map<number, string[]>();
  for (const seg of result.segments)
    for (const c of seg.citations) {
      const list = quotes.get(c.sourceIndex) ?? [];
      const clean = c.citedText.trim().replace(/^-\s*/, ""); // drop list-item dashes from quotes
      if (!list.includes(clean)) list.push(clean);
      quotes.set(c.sourceIndex, list);
    }

  return (
    <article className="ticket-in overflow-hidden rounded-2xl border border-rule bg-card">
      <div className="border-b border-dashed border-rule px-6 py-4">
        <p className="text-sm text-muted">You asked</p>
        <p className="mt-0.5 font-medium">{question}</p>
      </div>

      <div className="px-6 py-5 text-[1.0625rem] leading-[1.7]">
        {result.segments.map((seg, i) => (
          <span key={i} className="whitespace-pre-wrap">
            {seg.text}
            {[...new Set(seg.citations.map((c) => c.sourceIndex))].map((s) => (
              <a
                key={s}
                href={`#source-${numberOf(s)}`}
                className="ml-0.5 inline-flex h-[1.15rem] min-w-[1.15rem] -translate-y-[0.35em] items-center justify-center rounded-full bg-accent-soft px-1 align-baseline text-[0.7rem] font-semibold text-accent no-underline hover:bg-accent hover:text-white"
                aria-label={`Source ${numberOf(s)}`}
              >
                {numberOf(s)}
              </a>
            ))}
          </span>
        ))}
      </div>

      {order.length > 0 ? (
        <div className="border-t border-dashed border-rule bg-paper/60 px-6 py-5">
          <p className="text-sm font-semibold">From our documents</p>
          <ol className="mt-3 space-y-3">
            {order.map((srcIdx) => {
              const src = result.sources[srcIdx];
              if (!src) return null;
              return (
                <li key={srcIdx} id={`source-${numberOf(srcIdx)}`} className="flex gap-3 scroll-mt-6">
                  <span className="mt-0.5 flex h-6 w-6 flex-none items-center justify-center rounded-full bg-accent text-xs font-semibold text-white">
                    {numberOf(srcIdx)}
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm text-muted">
                      {src.docTitle.replace(/^ARCHIVED\s*[—-]\s*/i, "")}, {src.heading}
                      {src.archived && <span className="ml-1.5 rounded bg-rule px-1.5 py-0.5 text-xs text-ink">Out of date</span>}
                    </p>
                    {(quotes.get(srcIdx) ?? []).map((q, k) => (
                      <blockquote key={k} className="mt-1 border-l-2 border-accent pl-3 text-[0.95rem] leading-relaxed">
                        {q}
                      </blockquote>
                    ))}
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      ) : (
        <div className="border-t border-dashed border-rule px-6 py-4 text-sm text-muted">
          No document covers this, so there&apos;s nothing to quote. Call the office to ask.
        </div>
      )}
    </article>
  );
}
