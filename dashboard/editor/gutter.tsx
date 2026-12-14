import type { Ref } from "react";
import { LOCKED_LINE_TITLE } from "@/editor/markup.ts";
import type { LineRange } from "@/editor/types.ts";

export function Gutter({
  lineTotal,
  lockedLines,
  selected: [firstLine, lastLine],
  commented,
  onLine,
  ref,
}: {
  lineTotal: number;
  lockedLines: Set<number>;
  selected: LineRange;
  commented: (lineNumber: number) => boolean;
  onLine: (lineNumber: number, extend: boolean) => void;
  ref: Ref<HTMLDivElement>;
}) {
  return (
    <div className="gutter" ref={ref}>
      {Array.from({ length: lineTotal }, (_, index) => {
        const lineNumber = index + 1;
        const locked = lockedLines.has(lineNumber);
        const classes = [
          "ln",
          locked && "lock",
          lineNumber >= firstLine && lineNumber <= lastLine && "on",
          commented(lineNumber) && "cmt",
        ];
        return (
          <button
            key={lineNumber}
            type="button"
            className={classes.filter(Boolean).join(" ")}
            data-n={lineNumber}
            title={locked ? LOCKED_LINE_TITLE : undefined}
            onClick={(event) => onLine(lineNumber, event.shiftKey)}
          >
            {lineNumber}
          </button>
        );
      })}
    </div>
  );
}
