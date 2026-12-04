/**
 * Minimal client for Groq's OpenAI-compatible chat completions API.
 * Docs: console.groq.com/docs (reasoning, structured-outputs, rate-limits).
 */
const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";

export type GroqMessage = { role: "system" | "user"; content: string };

export type GroqRequest = {
  model: string;
  messages: GroqMessage[];
  max_completion_tokens: number;
  reasoning_effort?: "low" | "medium" | "high"; // gpt-oss only
  include_reasoning?: boolean; // false = don't return the model's reasoning text
  response_format?:
    | { type: "json_schema"; json_schema: { name: string; strict: boolean; schema: Record<string, unknown> } }
    | { type: "text" };
};

type GroqResponse = {
  model: string;
  choices: { message: { content: string | null } }[];
  usage?: { prompt_tokens: number; completion_tokens: number };
};

export class GroqRateLimitError extends Error {
  constructor(public retryAfterS: number) {
    super(`Groq rate limit hit; retry after ${retryAfterS}s`);
  }
}

export async function groqChat(req: GroqRequest): Promise<{ text: string; model: string; inputTokens: number; outputTokens: number }> {
  const key = process.env.GROQ_API_KEY;
  if (!key) throw new Error("GROQ_API_KEY is not set");

  const res = await fetch(GROQ_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify(req),
  });

  if (res.status === 429) throw new GroqRateLimitError(Number(res.headers.get("retry-after") ?? "5"));
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Groq API error ${res.status}: ${body.slice(0, 300)}`);
  }

  const data = (await res.json()) as GroqResponse;
  return {
    text: data.choices[0]?.message.content ?? "",
    model: data.model,
    inputTokens: data.usage?.prompt_tokens ?? 0,
    outputTokens: data.usage?.completion_tokens ?? 0,
  };
}
