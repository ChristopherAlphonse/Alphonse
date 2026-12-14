import { short, type Tokens } from "@/board/sessions-data.ts";

export function tokenLine(tokens: Tokens | null): string {
  if (!tokens) {
    return "";
  }
  const cache = tokens.cacheRead + tokens.cacheWrite;
  return [
    `${short(tokens.input)} in`,
    cache ? `${short(cache)} cached` : "",
    `${short(tokens.output)} out`,
  ]
    .filter(Boolean)
    .join(" · ");
}
