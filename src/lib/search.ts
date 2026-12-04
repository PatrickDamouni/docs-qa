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
 */
export async function searchChunks(question: string, limit = 5): Promise<SearchHit[]> {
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
       SELECT to_tsquery('english', string_agg(lexeme, ' | ')) AS query
       FROM unnest(to_tsvector('english', $1))
     )
     SELECT c.id, c.doc_slug, c.doc_title, c.heading, c.content, c.archived,
            ts_rank_cd(c.tsv, q.query) * CASE WHEN c.archived THEN 0.5 ELSE 1 END AS rank
     FROM chunks c, q
     WHERE q.query IS NOT NULL AND c.tsv @@ q.query
     ORDER BY rank DESC
     LIMIT $2`,
    [question, limit],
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
