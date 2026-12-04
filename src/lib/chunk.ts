export type Chunk = {
  docSlug: string;
  docTitle: string;
  heading: string;
  content: string;
  archived: boolean;
};

/**
 * Split a markdown document into one chunk per `##` section.
 * Text before the first `##` becomes an "Overview" chunk. Each chunk keeps the doc
 * title so it can be cited on its own. Docs titled "ARCHIVED ..." are flagged.
 */
export function chunkMarkdown(docSlug: string, markdown: string): Chunk[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const titleLine = lines.find((l) => l.startsWith("# "));
  const docTitle = titleLine ? titleLine.slice(2).trim() : docSlug;
  const archived = /^archived\b/i.test(docTitle);

  const chunks: Chunk[] = [];
  let heading = "Overview";
  let buffer: string[] = [];

  const flush = () => {
    const content = toPlainText(buffer.join("\n"));
    if (content) chunks.push({ docSlug, docTitle, heading, content, archived });
    buffer = [];
  };

  for (const line of lines) {
    if (line.startsWith("# ")) continue;
    if (line.startsWith("## ")) {
      flush();
      heading = line.slice(3).trim();
    } else {
      buffer.push(line);
    }
  }
  flush();
  return chunks;
}

/** Strip markdown formatting so citations quote clean text. Keeps list items as "- " lines. */
function toPlainText(md: string): string {
  return md
    .replace(/\*\*(.+?)\*\*/g, "$1") // bold
    .replace(/(^|[^*])\*(?!\s)(.+?)\*(?!\*)/g, "$1$2") // italics
    .replace(/^>\s?/gm, "") // blockquotes
    .replace(/^(\s*)\d+\.\s+/gm, "$1- ") // numbered lists -> dashes
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
