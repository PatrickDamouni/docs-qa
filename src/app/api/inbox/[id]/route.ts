import { NextResponse } from "next/server";
import { getMessage } from "@/agent/store";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id < 1) return NextResponse.json({ error: "Invalid message id." }, { status: 400 });
  try {
    const message = await getMessage(id);
    if (!message) return NextResponse.json({ error: "Message not found." }, { status: 404 });
    return NextResponse.json(message);
  } catch (err) {
    console.error(JSON.stringify({ event: "message_error", id, message: err instanceof Error ? err.message : String(err) }));
    return NextResponse.json({ error: "Couldn't load that email. Try again." }, { status: 500 });
  }
}
