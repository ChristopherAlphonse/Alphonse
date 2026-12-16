// eslint-disable-next-line no-control-regex -- matching escape codes is the point
const ANSI = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])/g;

function clean(line: string): string {
  const noAnsi = line.replace(ANSI, "");
  return noAnsi.slice(noAnsi.lastIndexOf("\r") + "\r".length).replace(/[ \t]+$/, "");
}

export function rtk(text: string): string {
  const kept: { line: string; count: number }[] = [];
  const seen = new Set<string>();
  let previous: string | null = null;
  for (const line of text.replaceAll("\r\n", "\n").split("\n").map(clean)) {
    const last = kept.at(-1);
    if (line === "") {
      if (last && last.line !== "") {
        kept.push({ line, count: 1 });
      }
    } else if (line === previous && last?.line === line) {
      last.count += 1;
    } else if (!seen.has(line)) {
      seen.add(line);
      kept.push({ line, count: 1 });
    }
    previous = line;
  }
  if (kept.at(-1)?.line === "") {
    kept.pop();
  }
  const result = kept
    .map((entry) => (entry.count > 1 ? `${entry.line} [x${entry.count}]` : entry.line))
    .join("\n");
  return result.length < text.length ? result : text;
}

if (import.meta.main) {
  const out = rtk(await Bun.stdin.text());
  if (out) {
    process.stdout.write(`${out}\n`);
  }
  process.exit(0);
}
