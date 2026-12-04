import Anthropic from "@anthropic-ai/sdk";
import { NextResponse } from "next/server";
import { runAgent } from "@/agent/run";
import { GroqRateLimitError } from "@/lib/groq";
import { clientIp, rateLimited } from "@/lib/rate-limit";

export const maxDuration = 60; // agent runs take several model calls

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id < 1) return NextResponse.json({ error: "Invalid message id." }, { status: 400 });
  // Agent runs are expensive on the free tier: 3 per minute per visitor.
  if (rateLimited(`run:${clientIp(req)}`, 3)) {
    return NextResponse.json({ error: "Too many agent runs. Try again in a minute." }, { status: 429 });
  }

  try {
    const result = await runAgent(id);
    console.log(JSON.stringify({ event: "agent_run", id, ...result }));
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof GroqRateLimitError) {
      const minutes = Math.max(1, Math.ceil(err.retryAfterS / 60));
      return NextResponse.json(
        { error: `The free AI model is at its usage limit. Try again in about ${minutes} minute${minutes === 1 ? "" : "s"}.` },
        { status: 503, headers: { "Retry-After": String(err.retryAfterS) } },
      );
    }
    if (err instanceof Anthropic.RateLimitError) {
      return NextResponse.json({ error: "The AI service is busy. Try again shortly." }, { status: 503 });
    }
    console.error(JSON.stringify({ event: "agent_run_error", id, message: err instanceof Error ? err.message : String(err) }));
    return NextResponse.json({ error: "The agent couldn't finish this email. Try again." }, { status: 500 });
  }
}
