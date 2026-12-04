-- Document chunks with a generated full-text search column.
-- Headings are weighted above body text so "warranty transfer" finds the Transfer section first.
CREATE TABLE IF NOT EXISTS chunks (
  id         SERIAL PRIMARY KEY,
  doc_slug   TEXT    NOT NULL,
  doc_title  TEXT    NOT NULL,
  heading    TEXT    NOT NULL,
  content    TEXT    NOT NULL,
  archived   BOOLEAN NOT NULL DEFAULT FALSE,
  tsv        TSVECTOR GENERATED ALWAYS AS (
               setweight(to_tsvector('english', heading), 'A') ||
               setweight(to_tsvector('english', content), 'B')
             ) STORED
);

CREATE INDEX IF NOT EXISTS chunks_tsv_idx ON chunks USING GIN (tsv);
