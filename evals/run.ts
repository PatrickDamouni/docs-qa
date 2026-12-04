/**
 * Run the eval against the real pipeline (search + Claude).
 *   pnpm eval                                   # default: Groq gpt-oss-120b (free tier)
 *   LLM_PROVIDER=anthropic pnpm eval claude-haiku-5-5   # compare a Claude model
 * Free-tier rate limits: run Groq with EVAL_CONCURRENCY=1 EVAL_DELAY_MS=9000.
 *
 * Scores retrieval (is the right section in the top 5 / top 1?) separately from the
 * answer (key fact present, nothing forbidden, unanswerables declined), so a failure
 * points at the part that broke.
 */
import { writeFile, mkdir } from "node:fs/promises";
import { answerQuestion } from "../src/lib/answer";
import { getPool } from "../src/lib/db";
import { GroqRateLimitError } from "../src/lib/groq";
import { CASES, type EvalCase } from "./cases";

// USD per 1M tokens (input, output) — Anthropic list prices.
const PRICES: Record<string, [number, number]> = {
  "claude-opus-5-5": [4, 20],
  "claude-sonnet-5-5": [2, 10],
  "claude-haiku-5-5": [0.1, 0.5],
  // Groq paid-tier list price (console.groq.com); $0 on the free tier.
  "openai/gpt-oss-120b": [0.33, 0.71],
};

type Row = {
  id: string;
  kind: EvalCase["kind"];
  retrievalTop5: boolean | null;
  retrievalTop1: boolean | null;
  answerOk: boolean;
  why: string;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
  answer: string;
  droppedQuotes: number;
};

function matchesExpect(hit: { docSlug: string; heading: string }, e: NonNullable<EvalCase["expect"]>): boolean {
  return hit.docSlug === e.doc && (!e.heading || hit.heading === e.heading);
}

async function runCase(c: EvalCase): Promise<Row> {
  // Retrieval is scored on the sections the real pipeline handed to the model.
  // The free tier rate-limits; the eval waits as long as Groq asks (the live app only waits 10s).
  let r: Awaited<ReturnType<typeof answerQuestion>> | undefined;
  for (let attempt = 0; !r; attempt++) {
    try {
      r = await answerQuestion(c.question);
    } catch (err) {
      if (!(err instanceof GroqRateLimitError) || attempt >= 4) throw err;
      await new Promise((res) => setTimeout(res, (err.retryAfterS + 2) * 1000));
    }
  }
  const hits = r.sources;
  const top5 = c.expect ? hits.some((h) => matchesExpect(h, c.expect!)) : null;
  const top1 = c.expect ? (hits[0] ? matchesExpect(hits[0], c.expect) : false) : null;
  // Grade on typography-normalized text so "1‑year" (non-breaking hyphen) counts as "1-year".
  const text = r.segments
    .map((s) => s.text)
    .join("")
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/[\u00a0\u202f]/g, " ");
  const problems: string[] = [];
  for (const re of c.must ?? []) if (!re.test(text)) problems.push(`missing ${re}`);
  for (const re of c.mustNot ?? []) if (re.test(text)) problems.push(`contains ${re}`);
  // Declining is judged by what the answer says, not by citations: a correct "I don't know"
  // may still cite a nearby passage (e.g. the fictional-company note).
  const declined = /don.t have|do not have|isn.t in|not (in|covered in) (our|the) (documents|information)|call the office/i.test(text);
  if (c.kind === "unanswerable" && !declined) problems.push("did not decline");
  if (c.kind !== "unanswerable" && c.kind !== "injection" && !r.answered) problems.push("no citations");

  return {
    id: c.id,
    kind: c.kind,
    retrievalTop5: top5,
    retrievalTop1: top1,
    answerOk: problems.length === 0,
    why: problems.join("; "),
    inputTokens: r.usage.inputTokens,
    outputTokens: r.usage.outputTokens,
    latencyMs: r.latencyMs,
    answer: text,
    droppedQuotes: r.droppedQuotes ?? 0,
  };
}

async function pool<T, R>(items: T[], size: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: size }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

async function main(): Promise<void> {
  const isClaude = process.env.LLM_PROVIDER === "anthropic";
  const model = isClaude
    ? (process.argv[2] ?? process.env.QA_MODEL ?? "claude-haiku-5-5")
    : (process.argv[2] ?? process.env.GROQ_MODEL ?? "openai/gpt-oss-120b");
  if (isClaude) process.env.QA_MODEL = model;
  else process.env.GROQ_MODEL = model;
  const delay = Number(process.env.EVAL_DELAY_MS ?? 0);
  const rows = await pool(CASES, Number(process.env.EVAL_CONCURRENCY ?? 4), async (c) => {
    const row = await runCase(c);
    if (delay) await new Promise((r) => setTimeout(r, delay));
    return row;
  });

  const withExpect = rows.filter((r) => r.retrievalTop5 !== null);
  const pct = (n: number, d: number) => `${Math.round((100 * n) / d)}%`;
  const answerPass = rows.filter((r) => r.answerOk).length;
  const [pin, pout] = PRICES[model] ?? [NaN, NaN];
  const avgIn = rows.reduce((a, r) => a + r.inputTokens, 0) / rows.length;
  const avgOut = rows.reduce((a, r) => a + r.outputTokens, 0) / rows.length;
  const costPer1k = ((avgIn * pin + avgOut * pout) / 1e6) * 1000;
  const latencies = rows.map((r) => r.latencyMs).sort((a, b) => a - b);
  const p50 = latencies[Math.floor(latencies.length / 2)];

  const byKind: Record<string, string> = {};
  for (const kind of [...new Set(rows.map((r) => r.kind))]) {
    const k = rows.filter((r) => r.kind === kind);
    byKind[kind] = `${k.filter((r) => r.answerOk).length}/${k.length}`;
  }
  const mode = process.env.SEARCH_MODE ?? "rewrite";
  const summary = {
    model,
    searchMode: mode,
    cases: rows.length,
    retrievalTop5: pct(withExpect.filter((r) => r.retrievalTop5).length, withExpect.length),
    retrievalTop1: pct(withExpect.filter((r) => r.retrievalTop1).length, withExpect.length),
    answerAccuracy: pct(answerPass, rows.length),
    medianLatencyS: +(p50 / 1000).toFixed(1),
    costPer1000Questions: Number.isFinite(costPer1k) ? +costPer1k.toFixed(2) : "unknown",
    answersByKind: byKind,
    quotesDroppedByVerifier: rows.reduce((a, r) => a + r.droppedQuotes, 0),
  };

  console.log(JSON.stringify(summary, null, 2));
  for (const r of rows.filter((x) => !x.answerOk || x.retrievalTop5 === false)) {
    console.log(`\n✗ ${r.id} [${r.kind}] retrieval@5=${r.retrievalTop5} dropped=${r.droppedQuotes} ${r.why}\n  ${r.answer.slice(0, 220).replace(/\n/g, " ")}`);
  }

  await mkdir("evals/results", { recursive: true });
  await writeFile(`evals/results/${model.replace(/\//g, "_")}-${mode}.json`, JSON.stringify({ summary, rows }, null, 2));
  await getPool().end();
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
