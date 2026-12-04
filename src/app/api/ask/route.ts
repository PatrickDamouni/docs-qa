import Anthropic from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";
import { z } from "zod";
import { answerQuestion } from "@/lib/answer";
import { GroqRateLimitError } from "@/lib/groq";

const Body = z.object({ question: z.string().trim().min(3).max(500) });

// Simple per-IP limit so a public demo can't run up the API bill (resets on cold start).
const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 10;
const hits = new Map<string, number[]>();

function rateLimited(ip: string): boolean {
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  recent.push(now);
  hits.set(ip, recent);
  return recent.length > MAX_PER_WINDOW;
}

export async function POST(req: Request): Promise<NextResponse> {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  if (rateLimited(ip)) {
    return NextResponse.json({ error: "Too many questions. Try again in a minute." }, { status: 429 });
  }

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Ask a question between 3 and 500 characters." }, { status: 400 });
  }

  try {
    const result = await answerQuestion(parsed.data.question);
    // One structured log line per request: what was asked, what was retrieved, cost inputs, speed.
    console.log(
      JSON.stringify({
        event: "ask",
        question: parsed.data.question,
        sources: result.sources.map((s) => `${s.docSlug}#${s.heading}`),
        answered: result.answered,
        model: result.model,
        ...result.usage,
        latencyMs: result.latencyMs,
      }),
    );
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof GroqRateLimitError) {
      // Free-tier quota: tell the visitor when to come back instead of a generic error.
      const minutes = Math.max(1, Math.ceil(err.retryAfterS / 60));
      return NextResponse.json(
        { error: `This free demo is at its usage limit. Try again in about ${minutes} minute${minutes === 1 ? "" : "s"}.` },
        { status: 503, headers: { "Retry-After": String(err.retryAfterS) } },
      );
    }
    if (err instanceof Anthropic.RateLimitError) {
      return NextResponse.json({ error: "The AI service is busy. Try again shortly." }, { status: 503 });
    }
    console.error(JSON.stringify({ event: "ask_error", message: err instanceof Error ? err.message : String(err) }));
    return NextResponse.json({ error: "Something went wrong answering that. Please try again." }, { status: 500 });
  }
}
