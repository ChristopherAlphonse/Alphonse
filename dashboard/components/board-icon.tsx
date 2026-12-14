import { BOARD_DEFINITIONS } from "@/board/boards.ts";

// The icons are fixed SVG strings from boards.ts, never text from the server or a user.
export function BoardIcon({ boardId }: { boardId: string }) {
  return (
    <span
      className="bico"
      dangerouslySetInnerHTML={{ __html: BOARD_DEFINITIONS[boardId]?.icon ?? "" }}
    />
  );
}
