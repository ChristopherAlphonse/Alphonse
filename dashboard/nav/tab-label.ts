/** Icon kind for an editor tab, chosen from the file extension. */
export type FileKind = "md" | "diff" | "file";

const KIND_BY_EXTENSION: Record<string, FileKind> = { md: "md", diff: "diff" };

export function fileKind(fileName: string): FileKind {
  const extension = fileName.split(".").at(-1) ?? "";
  return KIND_BY_EXTENSION[extension] ?? "file";
}

/**
 * File names open in more than one tab. Those tabs show their job id beside the name,
 * as VS Code shows the folder when two open files share a name.
 */
export function sharedFileNames(names: readonly string[]): Set<string> {
  const seen = new Set<string>();
  const shared = new Set<string>();
  for (const name of names) {
    if (seen.has(name)) {
      shared.add(name);
    }
    seen.add(name);
  }
  return shared;
}
