import { BOARD_DEFINITIONS } from "@/board/boards.ts";

export function BoardIcon({ boardId }: Readonly<{ boardId: string }>) {
  return (
    <span
      className="bico"
      dangerouslySetInnerHTML={{ __html: BOARD_DEFINITIONS[boardId]?.icon ?? "" }}
    />
  );
}
