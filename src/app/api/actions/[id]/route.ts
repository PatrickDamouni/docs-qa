import { NextResponse } from "next/server";
import { z } from "zod";
import { decideAction, DecisionError } from "@/agent/store";
import { clientIp, rateLimited } from "@/lib/rate-limit";

const Body = z.object({
  decision: z.enum(["approve", "reject"]),
  body: z.string().max(2500).optional(), // edited reply text (send_reply only)
});

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id < 1) return NextResponse.json({ error: "Invalid action id." }, { status: 400 });
  if (rateLimited(`decide:${clientIp(req)}`, 30)) {
    return NextResponse.json({ error: "Too many requests. Slow down a little." }, { status: 429 });
  }
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Send decision: approve or reject." }, { status: 400 });

  try {
    await decideAction(id, parsed.data.decision, parsed.data.body);
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof DecisionError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error(JSON.stringify({ event: "decide_error", id, message: err instanceof Error ? err.message : String(err) }));
    return NextResponse.json({ error: "Couldn't save that decision. Try again." }, { status: 500 });
  }
}
