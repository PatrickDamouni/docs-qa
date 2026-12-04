import Anthropic from "@anthropic-ai/sdk";

const client = new Anthropic();

const REWRITE_PROMPT = `Turn a home-services customer's question into search keywords for the company's own documents (price sheet, scheduling and cancellation policy, warranty policy, FAQ).

Customers use everyday words; the documents use business terms. Add the terms the documents would likely use, e.g. "my pipes froze and burst" -> "frozen pipe repair emergency leak plumbing"; "the AC is blowing warm air" -> "air conditioner repair refrigerant cooling".

Output one line of 6-15 keywords and short phrases. No sentences, no explanations. Do not answer the question.`;

export type Rewrite = { text: string; inputTokens: number; outputTokens: number };

/**
 * Expand a question into document vocabulary for keyword search. Returns empty text on any failure,
 * so search falls back to the original question instead of breaking the answer.
 */
export async function rewriteForSearch(question: string): Promise<Rewrite> {
  try {
    const response = await client.messages.create({
      model: process.env.REWRITE_MODEL || "claude-haiku-5-5",
      max_tokens: 120,
      output_config: { effort: "low" },
      system: REWRITE_PROMPT,
      messages: [{ role: "user", content: question }],
    });
    const text = response.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join(" ");
    return {
      text: text.replace(/\s+/g, " ").trim().slice(0, 300),
      inputTokens: response.usage.input_tokens,
      outputTokens: response.usage.output_tokens,
    };
  } catch (err) {
    console.error(JSON.stringify({ event: "rewrite_error", message: err instanceof Error ? err.message : String(err) }));
    return { text: "", inputTokens: 0, outputTokens: 0 };
  }
}
