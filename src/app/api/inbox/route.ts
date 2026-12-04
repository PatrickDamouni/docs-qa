import { NextResponse } from "next/server";
import { listInbox } from "@/agent/store";

export async function GET(): Promise<NextResponse> {
  try {
    return NextResponse.json({ items: await listInbox() });
  } catch (err) {
    console.error(JSON.stringify({ event: "inbox_error", message: err instanceof Error ? err.message : String(err) }));
    return NextResponse.json({ error: "Couldn't load the inbox. Try again." }, { status: 500 });
  }
}
