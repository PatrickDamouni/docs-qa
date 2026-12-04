import type { TraceItem } from "@/agent/store";

const TOOL_LABEL: Record<string, string> = {
  search_docs: "Searched the documents",
  list_open_slots: "Checked open appointment slots",
  propose_reply: "Drafted a reply",
  propose_booking: "Proposed a booking",
  propose_discount: "Proposed a discount",
  escalate: "Asked for a person",
};

function describeArgs(name: string, args: unknown): string {
  const a = (args ?? {}) as Record<string, unknown>;
  if (name === "search_docs") return `“${String(a.query ?? "")}”`;
  if (name === "list_open_slots") return `${String(a.part_of_day ?? "any")}, ${String(a.weekday ?? "any day")}`;
  if (name === "propose_booking") return `slot ${String(a.slot_id)} for ${String(a.service ?? "")}`;
  if (name === "propose_discount") return `${String(a.percent)}% (${String(a.reason)})`;
  if (name === "escalate") return String(a.urgency ?? "");
  return "";
}

function describeResult(name: string, result: string): string {
  try {
    const r = JSON.parse(result) as Record<string, unknown>;
    if (typeof r.error === "string") return `Refused: ${r.error}`;
    if (name === "search_docs") {
      const results = (r.results as { section: string }[] | undefined) ?? [];
      return results.length ? `Found: ${results.map((x) => x.section.split(" › ")[1] ?? x.section).join(", ")}` : "Nothing found";
    }
    if (name === "list_open_slots") return `${((r.open_slots as unknown[] | undefined) ?? []).length} open slots`;
    return "Waiting for your approval";
  } catch {
    return "";
  }
}

export function TraceView({ trace, model, latencyMs }: { trace: TraceItem[]; model: string; latencyMs: number }) {
  return (
    <details className="group rounded-xl border border-rule bg-card">
      <summary className="cursor-pointer list-none px-4 py-3 text-sm font-semibold marker:hidden focus-visible:outline-2 focus-visible:outline-accent">
        <span className="mr-1 inline-block transition-transform group-open:rotate-90" aria-hidden>›</span>
        How the agent handled this ({trace.filter((t) => t.kind === "tool").length} steps, {(latencyMs / 1000).toFixed(1)}s, {model})
      </summary>
      <ol className="space-y-2 border-t border-rule px-4 py-3">
        {trace.map((t, i) => (
          <li key={i} className="text-sm leading-relaxed">
            {t.kind === "tool" && (
              <>
                <span className="font-medium">{TOOL_LABEL[t.name] ?? t.name}</span>{" "}
                <span className="text-muted">{describeArgs(t.name, t.args)}</span>
                <span className="block text-muted">{describeResult(t.name, t.result)}</span>
              </>
            )}
            {t.kind === "model" && <span className="italic text-muted">{t.text.slice(0, 300)}</span>}
            {t.kind === "note" && <span className="font-medium text-ink">{t.text}</span>}
          </li>
        ))}
      </ol>
    </details>
  );
}
