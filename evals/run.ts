/**
 * Run the eval against the real pipeline (search + Claude).
 *   pnpm eval                       # default QA_MODEL (claude-haiku-5-5)
 *   pnpm eval claude-haiku-5-5      # compare another model
 *
 * Scores retrieval (is the right section in the top 5 / top 1?) separately from the
 * answer (key fact present, nothing forbidden, unanswerables declined), so a failure
 * points at the part that broke.
 */
import { writeFile, mkdir } from "node:fs/promises";
import { answerQuestion } from "../src/lib/answer";
import { getPool } from "../src/lib/db";
import { CASES, type EvalCase } from "./cases";

// USD per 1M tokens (input, output) — Anthropic list prices.
const PRICES: Record<string, [number, number]> = {
  "claude-opus-5-5": [4, 20],
  "claude-sonnet-5-5": [2, 10],
  "claude-haiku-5-5": [0.1, 0.5],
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
};

function matchesExpect(hit: { docSlug: string; heading: string }, e: NonNullable<EvalCase["expect"]>): boolean {
  return hit.docSlug === e.doc && (!e.heading || hit.heading === e.heading);
}

async function runCase(c: EvalCase): Promise<Row> {
  // Retrieval is scored on the sections the real pipeline handed to the model.
  const r = await answerQuestion(c.question);
  const hits = r.sources;
  const top5 = c.expect ? hits.some((h) => matchesExpect(h, c.expect!)) : null;
  const top1 = c.expect ? (hits[0] ? matchesExpect(hits[0], c.expect) : false) : null;
  const text = r.segments.map((s) => s.text).join("");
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
  const model = process.argv[2] ?? process.env.QA_MODEL ?? "claude-haiku-5-5";
  process.env.QA_MODEL = model;
  const rows = await pool(CASES, 4, runCase);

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
  const mode = process.env.SEARCH_MODE ?? "keyword";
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
  };

  console.log(JSON.stringify(summary, null, 2));
  for (const r of rows.filter((x) => !x.answerOk || x.retrievalTop5 === false)) {
    console.log(`\n✗ ${r.id} [${r.kind}] retrieval@5=${r.retrievalTop5} ${r.why}\n  ${r.answer.slice(0, 220).replace(/\n/g, " ")}`);
  }

  await mkdir("evals/results", { recursive: true });
  await writeFile(`evals/results/${model}-${mode}.json`, JSON.stringify({ summary, rows }, null, 2));
  await getPool().end();
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
