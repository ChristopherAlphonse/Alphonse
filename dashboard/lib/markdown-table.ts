type Alignment = "" | "center" | "right";

type MarkdownTable = {
  header: string[];
  alignments: Alignment[];
  rows: string[][];
  /** Index of the first line after the table. */
  end: number;
};

const HEADER_AND_SEPARATOR_LINES = 2;
const CELL_TOKEN = /`[^`]*`|\\\||[^`|\\]+|./g;
const SEPARATOR_CELL = /^:?-+:?$/;
const CELL_JOIN = " | ";

/**
 * Splits one table line into trimmed cells. A pipe inside inline code or written as `\|` is text.
 * GitHub splits at an unescaped pipe in code, but agents write unions such as `a | b` that way.
 */
export function splitTableCells(line: string): string[] {
  const source = line.trim();
  const cells = [""];
  let endsWithPipe = false;
  for (const [token] of source.matchAll(CELL_TOKEN)) {
    endsWithPipe = token === "|";
    if (endsWithPipe) {
      cells.push("");
    } else {
      cells.push((cells.pop() ?? "") + token.replaceAll("\\|", "|"));
    }
  }
  if (endsWithPipe) {
    cells.pop();
  }
  return cells.slice(source.startsWith("|") ? 1 : 0).map((cell) => cell.trim());
}

/** True when `lines[index]` is a table header, which means a separator row follows it. */
export function isTableStart(lines: readonly string[], index: number): boolean {
  const separator = lines[index + 1] ?? "";
  const hasPipes = Boolean(lines[index]?.includes("|")) && separator.includes("|");
  return hasPipes && splitTableCells(separator).every((cell) => SEPARATOR_CELL.test(cell));
}

function alignmentOf(separatorCell: string): Alignment {
  if (!separatorCell.endsWith(":")) {
    return "";
  }
  return separatorCell.startsWith(":") ? "center" : "right";
}

function fitToColumns(cells: string[], columns: number): string[] {
  const last = columns - 1;
  return Array.from({ length: columns }, (_, column) =>
    column === last ? cells.slice(last).join(CELL_JOIN) : (cells[column] ?? ""),
  );
}

/**
 * Reads the table whose header is `lines[start]`; check {@link isTableStart} first. Every row gets
 * one cell per header column: a short row is padded, and extra cells join the last one so no text
 * is hidden from someone approving the file.
 */
export function parseTable(lines: readonly string[], start: number): MarkdownTable {
  const header = splitTableCells(lines[start] ?? "");
  const separators = splitTableCells(lines[start + 1] ?? "");
  const rows: string[][] = [];
  let end = start + HEADER_AND_SEPARATOR_LINES;
  while (lines[end]?.includes("|")) {
    rows.push(fitToColumns(splitTableCells(lines[end] ?? ""), header.length));
    end++;
  }
  return {
    header,
    alignments: header.map((_, column) => alignmentOf(separators[column] ?? "")),
    rows,
    end,
  };
}
