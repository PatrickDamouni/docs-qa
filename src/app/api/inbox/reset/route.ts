import { NextResponse } from "next/server";
import { resetDemo } from "@/agent/seed";
import { getPool } from "@/lib/db";
import { clientIp, rateLimited } from "@/lib/rate-limit";

/**
 * Reset the shared demo inbox to its starting state (fresh emails, open calendar, no decisions).
 * Agent proposals are not regenerated here; visitors re-run the agent per email.
 */
export async function POST(req: Request): Promise<NextResponse> {
  if (rateLimited(`reset:${clientIp(req)}`, 2)) {
    return NextResponse.json({ error: "The demo was just reset. Try again in a minute." }, { status: 429 });
  }
  try {
    await resetDemo(getPool());
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error(JSON.stringify({ event: "reset_error", message: err instanceof Error ? err.message : String(err) }));
    return NextResponse.json({ error: "Couldn't reset the demo. Try again." }, { status: 500 });
  }
}
