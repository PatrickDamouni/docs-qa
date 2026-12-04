import { getPool } from "./db";

export type SearchHit = {
  id: number;
  docSlug: string;
  docTitle: string;
  heading: string;
  content: string;
  archived: boolean;
  rank: number;
};

/**
 * Keyword search over chunks.
 * The question's words are stemmed by Postgres and OR-ed together (a natural question
 * rarely has every word in one section), then ranked with ts_rank_cd. Archived documents
 * are down-weighted so current policies win ties.
 *
 * `expansion` (optional) is extra vocabulary from the query rewriter. It can widen the match but is
 * weighted at 0.4, so generic expansion words can't outrank sections that match the customer's own words.
 */
export async function searchChunks(question: string, limit = 5, expansion = ""): Promise<SearchHit[]> {
  const { rows } = await getPool().query<{
    id: number;
    doc_slug: string;
    doc_title: string;
    heading: string;
    content: string;
    archived: boolean;
    rank: number;
  }>(
    `WITH q AS (
       SELECT
         (SELECT to_tsquery('english', string_agg(lexeme, ' | ')) FROM unnest(to_tsvector('english', $1))) AS original,
         (SELECT to_tsquery('english', string_agg(lexeme, ' | ')) FROM unnest(to_tsvector('english', $3))) AS extra
     )
     SELECT c.id, c.doc_slug, c.doc_title, c.heading, c.content, c.archived,
            (COALESCE(ts_rank_cd(c.tsv, q.original), 0) + 0.4 * COALESCE(ts_rank_cd(c.tsv, q.extra), 0))
              * CASE WHEN c.archived THEN 0.5 ELSE 1 END AS rank
     FROM chunks c, q
     WHERE (q.original IS NOT NULL AND c.tsv @@ q.original)
        OR (q.extra IS NOT NULL AND c.tsv @@ q.extra)
     ORDER BY rank DESC
     LIMIT $2`,
    [question, limit, expansion],
  );

  return rows.map((r) => ({
    id: r.id,
    docSlug: r.doc_slug,
    docTitle: r.doc_title,
    heading: r.heading,
    content: r.content,
    archived: r.archived,
    rank: Number(r.rank),
  }));
}
