import { rewriteForSearch } from "./rewrite";
import { searchChunks, type SearchHit } from "./search";

export type SearchMode = "keyword" | "rewrite";

/**
 * Find the sections to show the model.
 *  - keyword: Postgres full-text search on the question as typed.
 *  - rewrite: first expand the question into document vocabulary with a small model, then
 *             search on question + expansion (fixes "come out and look at my AC" vs "diagnostic visit").
 */
export type Retrieval = { hits: SearchHit[]; query: string; inputTokens: number; outputTokens: number };

export async function retrieve(question: string, limit: number): Promise<Retrieval> {
  const mode = (process.env.SEARCH_MODE as SearchMode | undefined) ?? "rewrite";
  if (mode === "keyword") return { hits: await searchChunks(question, limit), query: question, inputTokens: 0, outputTokens: 0 };

  const rw = await rewriteForSearch(question);
  const query = rw.text ? `${question} ${rw.text}` : question;
  return { hits: await searchChunks(query, limit), query, inputTokens: rw.inputTokens, outputTokens: rw.outputTokens };
}
