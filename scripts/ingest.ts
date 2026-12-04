/**
 * Load every markdown file in docs/ into Postgres (replacing what was there).
 *   pnpm ingest
 */
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { Pool } from "pg";
import { chunkMarkdown } from "../src/lib/chunk";

async function main(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is not set");
  const pool = new Pool({ connectionString });

  try {
    const schema = await readFile(path.join("db", "schema.sql"), "utf8");
    await pool.query(schema);

    const files = (await readdir("docs")).filter((f) => f.endsWith(".md")).sort();
    const chunks = (
      await Promise.all(
        files.map(async (f) => chunkMarkdown(f.replace(/\.md$/, ""), await readFile(path.join("docs", f), "utf8"))),
      )
    ).flat();

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("TRUNCATE chunks RESTART IDENTITY");
      for (const c of chunks) {
        await client.query(
          "INSERT INTO chunks (doc_slug, doc_title, heading, content, archived) VALUES ($1, $2, $3, $4, $5)",
          [c.docSlug, c.docTitle, c.heading, c.content, c.archived],
        );
      }
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
    console.log(`Ingested ${chunks.length} chunks from ${files.length} documents.`);
  } finally {
    await pool.end();
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
