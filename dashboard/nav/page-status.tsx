import { useLayoutEffect } from "react";
import { requireElement } from "@/lib/dom.ts";
import { PAGE_CHANGED_TEXT, STALE_BOARD_TEXT } from "@/render/actions.ts";
import { currentView, needsHumanCount, useBoardState } from "@/store/state.ts";

const projectNameFromServerBrand = document.querySelector(".brand b")?.textContent || "Alphonse";

function useOverwriteOnEveryRenderOnceBoardsLoad(boardsLoaded: boolean, apply: () => void) {
  useLayoutEffect(() => {
    if (boardsLoaded) {
      apply();
    }
  });
}

export function PageStatus() {
  const app = useBoardState();
  const waitingJobCount = [...app.viewsByBoardId.values()].reduce(
    (total, boardView) => total + needsHumanCount(boardView),
    0,
  );
  let metaText = "";
  if (app.pageChanged) {
    metaText = PAGE_CHANGED_TEXT;
  } else if (app.boardIsStale) {
    metaText = STALE_BOARD_TEXT;
  } else if (app.actionRefusal) {
    metaText = app.actionRefusal;
  }
  const faviconHref = `/favicon-${app.activeBoardId || "alphonse"}.svg?dot=${waitingJobCount ? 1 : 0}`;
  const title = `${waitingJobCount ? `(${waitingJobCount}) ` : ""}${projectNameFromServerBrand}${app.activeBoardId ? ` · ${currentView().definition.label}` : ""}`;
  useOverwriteOnEveryRenderOnceBoardsLoad(app.viewsByBoardId.size > 0, () => {
    requireElement("meta").textContent = metaText;
    const faviconLink = document.getElementById("favicon");
    if (faviconLink && faviconLink.getAttribute("href") !== faviconHref) {
      faviconLink.setAttribute("href", faviconHref);
    }
    document.title = title;
  });
  return null;
}
