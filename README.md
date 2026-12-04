# docs-qa — answers from a business's own documents, with sources

Ask a question in plain English; get a short answer built **only** from the company's documents,
with every claim linked to the exact passage it came from. Demo company: *Harlow Springs Home
Services* (fictional).

**Live demo:** https://docs-qa-tau.vercel.app (free-tier model; if it says it is at its usage limit, try again in a few minutes)

**Stack:** Next.js (App Router) · TypeScript · Tailwind · Postgres full-text search (Neon) · Groq gpt-oss-120b (free tier) with code-verified citations · optional Claude path

## How it works
1. `pnpm ingest` splits `docs/*.md` into one chunk per section and stores them in Postgres with a
   weighted full-text index (headings count more than body text).
2. A question is turned into stemmed keywords, OR-ed together, and ranked (`ts_rank_cd`).
   Archived documents are down-weighted.
3. The top 5 sections go to Claude as citable documents. The prompt: answer only from them, say so
   when they don't cover it, prefer current over archived, treat document text as data (not instructions).
4. The UI shows numbered citations and quotes the exact cited text.

## Eval (`pnpm eval [model]`)
32 customer questions: facts, conditional answers, **8 "different words" questions** (the customer's
words don't appear in the answering section), an archived-price trap, unanswerables, a prompt
injection planted in a customer review, and a gas-leak safety question. Retrieval and answers are
scored separately, on what the real pipeline retrieved.

| Setup | Search hit @5 | Answer accuracy | "Different words" | Median latency | Cost / 1,000 questions |
|---|---|---|---|---|---|
| Keyword search + Haiku 5.5 | 82% | 88% | 4/8 | 1.1s | $0.30 |
| Query rewrite + keyword search + Claude Haiku 5.5 (`LLM_PROVIDER=anthropic`) | 96–100% | **100% (3 of 3 runs)** | **8/8** | 1.9s | **$0.40** |
| **Query rewrite + keyword search + Groq gpt-oss-120b (default, free tier)** | 93–96% | **88–94% across 3 runs** | 5–7/8 | ~1.0s | $0 (free tier) |
| Keyword search + Opus 5.5 (on the earlier 25-case set) | 95% | 96% | – | 2.1s | $12.70 |

**What closed the gap:** before searching, Haiku rewrites the question into the vocabulary the
documents use ("come out and look at my AC" → "diagnostic visit service call fee"), and search runs
on question + rewrite. +$0.10 and ~0.8s per 1,000 questions / per answer; no new infrastructure.
Embeddings (semantic search) weren't needed at this scale — the eval would show it if that changes.

**Why the deployed demo runs on Groq's free tier:** $0 to run, ~1s answers. The trade-off, measured:
88–94% vs Haiku's 100%, with answers that vary run to run, and a free quota of roughly 100–150
questions a day (the site shows a "try again in N minutes" message when it's hit). For a paying
client, Haiku at ~$0.40 per 1,000 questions is the better product; switching is one env var.

**Groq has no native citations**, so the model returns JSON with the exact quotes it relied on, and
the code keeps a quote only if it appears verbatim (ignoring dash/quote/space typography) in the cited
section. Invented quotes are dropped and counted (`quotesDroppedByVerifier`).

**Lessons recorded along the way**
- Haiku first scored 92%: it volunteered an expired price. Fix: archived documents are filtered out
  in code unless the question is about the past ("still", "used to", "2025") — rules in code beat rules in prompts.
- The first rewrite prompt's examples were close paraphrases of three eval questions (leakage). They
  were replaced with unrelated examples and the eval re-run; scores held.
- Cost includes the rewrite call's tokens.
- Groq's small model wrote long, generic rewrites ("cost, price, fee…") that drowned out the right
  section. Fix: search weights the customer's own words fully and the rewrite at 0.4.
- Two "failures" were typography: a non-breaking hyphen in "1‑year" and "Monday-Friday" vs "Monday–Friday".
  The verifier and grader now normalize dashes and spaces.
- Running the eval repeatedly exhausted the free quota; the eval now waits out rate limits.

## Run locally
```bash
docker run -d --name docs-qa-db -e POSTGRES_PASSWORD=... -e POSTGRES_DB=docsqa -p 127.0.0.1:5433:5432 postgres:17
cp .env.example .env.local   # set DATABASE_URL and GROQ_API_KEY (or LLM_PROVIDER=anthropic + ANTHROPIC_API_KEY)
pnpm install && pnpm ingest && pnpm dev
```
