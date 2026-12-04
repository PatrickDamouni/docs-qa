import Anthropic from "@anthropic-ai/sdk";
import { groqChat } from "./groq";

const REWRITE_PROMPT = `Turn a home-services customer's question into search keywords for the company's own documents (price sheet, scheduling and cancellation policy, warranty policy, FAQ).

Customers use everyday words; the documents use business terms. Add the terms the documents would likely use, e.g. "my pipes froze and burst" -> "frozen pipe repair emergency leak plumbing"; "the AC is blowing warm air" -> "air conditioner repair refrigerant cooling".

Output one line of 6-10 specific terms the matching document section would contain. Skip generic words (price, cost, fee, service, policy, information) unless they are the point of the question. No repeats, no sentences, no explanations. Do not answer the question.`;

export type Rewrite = { text: string; inputTokens: number; outputTokens: number };

const EMPTY: Rewrite = { text: "", inputTokens: 0, outputTokens: 0 };
let anthropic: Anthropic | undefined;

async function rewriteWithGroq(question: string): Promise<Rewrite> {
  const res = await groqChat({
    model: process.env.REWRITE_MODEL || "openai/gpt-oss-20b",
    max_completion_tokens: 400,
    reasoning_effort: "low",
    include_reasoning: false,
    messages: [
      { role: "system", content: REWRITE_PROMPT },
      { role: "user", content: question },
    ],
  });
  return { text: res.text, inputTokens: res.inputTokens, outputTokens: res.outputTokens };
}

async function rewriteWithClaude(question: string): Promise<Rewrite> {
  anthropic ??= new Anthropic();
  const response = await anthropic.messages.create({
    model: process.env.REWRITE_MODEL || "claude-haiku-5-5",
    max_tokens: 120,
    output_config: { effort: "low" },
    system: REWRITE_PROMPT,
    messages: [{ role: "user", content: question }],
  });
  const text = response.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join(" ");
  return { text, inputTokens: response.usage.input_tokens, outputTokens: response.usage.output_tokens };
}

/**
 * Expand a question into document vocabulary for keyword search. Returns empty text on any failure,
 * so search falls back to the original question instead of breaking the answer.
 */
export async function rewriteForSearch(question: string): Promise<Rewrite> {
  try {
    const r = process.env.LLM_PROVIDER === "anthropic" ? await rewriteWithClaude(question) : await rewriteWithGroq(question);
    return { ...r, text: r.text.replace(/\s+/g, " ").trim().slice(0, 300) };
  } catch (err) {
    console.error(JSON.stringify({ event: "rewrite_error", message: err instanceof Error ? err.message : String(err) }));
    return EMPTY;
  }
}
