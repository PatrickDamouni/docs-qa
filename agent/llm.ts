/**
 * One chat-with-tools interface over two providers, so the same agent loop runs on
 * Groq (live demo, free tier) and Claude (evals). Each session keeps its own provider-native history.
 */
import Anthropic from "@anthropic-ai/sdk";
import { GroqRateLimitError } from "@/lib/groq";
import type { ToolDef } from "./tools";

export type ToolCall = { id: string; name: string; args: unknown };
export type Step = { text: string; toolCalls: ToolCall[]; inputTokens: number; outputTokens: number };

export interface ChatSession {
  readonly model: string;
  next(): Promise<Step>;
  addToolResults(results: { id: string; content: string }[]): void;
  addUserMessage(text: string): void;
}

// ---------------------------------------------------------------- Groq (OpenAI-compatible)

type GroqMsg =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[] }
  | { role: "tool"; tool_call_id: string; content: string };

class GroqSession implements ChatSession {
  private messages: GroqMsg[];
  constructor(public readonly model: string, system: string, user: string, private tools: ToolDef[]) {
    this.messages = [
      { role: "system", content: system },
      { role: "user", content: user },
    ];
  }

  async next(): Promise<Step> {
    const key = process.env.GROQ_API_KEY;
    if (!key) throw new Error("GROQ_API_KEY is not set");
    const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: this.model,
        messages: this.messages,
        tools: this.tools.map((t) => ({ type: "function", function: t })),
        tool_choice: "auto",
        reasoning_effort: "low",
        include_reasoning: false,
        max_completion_tokens: 1500,
      }),
    });
    if (res.status === 429) throw new GroqRateLimitError(Number(res.headers.get("retry-after") ?? "5"));
    if (!res.ok) throw new Error(`Groq API error ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const data = (await res.json()) as {
      choices: { message: { content: string | null; tool_calls?: { id: string; function: { name: string; arguments: string } }[] } }[];
      usage?: { prompt_tokens: number; completion_tokens: number };
    };
    const msg = data.choices[0].message;
    const calls = msg.tool_calls ?? [];
    this.messages.push({
      role: "assistant",
      content: msg.content,
      ...(calls.length ? { tool_calls: calls.map((c) => ({ id: c.id, type: "function" as const, function: c.function })) } : {}),
    });
    return {
      text: msg.content ?? "",
      toolCalls: calls.map((c) => ({ id: c.id, name: c.function.name, args: safeJson(c.function.arguments) })),
      inputTokens: data.usage?.prompt_tokens ?? 0,
      outputTokens: data.usage?.completion_tokens ?? 0,
    };
  }

  addToolResults(results: { id: string; content: string }[]): void {
    for (const r of results) this.messages.push({ role: "tool", tool_call_id: r.id, content: r.content });
  }

  addUserMessage(text: string): void {
    this.messages.push({ role: "user", content: text });
  }
}

function safeJson(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return {};
  }
}

// ---------------------------------------------------------------- Claude (Messages API)

class ClaudeSession implements ChatSession {
  private client = new Anthropic();
  private messages: Anthropic.MessageParam[];
  constructor(public readonly model: string, private system: string, user: string, private tools: ToolDef[]) {
    this.messages = [{ role: "user", content: user }];
  }

  async next(): Promise<Step> {
    const response = await this.client.messages.create({
      model: this.model,
      max_tokens: 4096,
      output_config: { effort: "low" },
      system: this.system,
      tools: this.tools.map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: t.parameters as Anthropic.Tool.InputSchema,
        strict: true,
      })),
      messages: this.messages,
    });
    if (response.stop_reason === "refusal") throw new Error("The model declined this request.");
    this.messages.push({ role: "assistant", content: response.content });
    return {
      text: response.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n"),
      toolCalls: response.content.flatMap((b) => (b.type === "tool_use" ? [{ id: b.id, name: b.name, args: b.input }] : [])),
      inputTokens: response.usage.input_tokens,
      outputTokens: response.usage.output_tokens,
    };
  }

  addToolResults(results: { id: string; content: string }[]): void {
    // All results for one turn go back in a single user message.
    this.messages.push({
      role: "user",
      content: results.map((r) => ({ type: "tool_result" as const, tool_use_id: r.id, content: r.content })),
    });
  }

  addUserMessage(text: string): void {
    this.messages.push({ role: "user", content: text });
  }
}

export function startSession(system: string, user: string, tools: ToolDef[]): ChatSession {
  if (process.env.AGENT_PROVIDER === "anthropic") {
    return new ClaudeSession(process.env.AGENT_MODEL || "claude-haiku-5-5", system, user, tools);
  }
  return new GroqSession(process.env.AGENT_MODEL || "openai/gpt-oss-120b", system, user, tools);
}
