let observer: ResizeObserver | undefined;

function markFit(entries: readonly ResizeObserverEntry[], source: ResizeObserver): void {
  for (const { target } of entries) {
    target.classList.toggle("fits", target.scrollWidth <= target.clientWidth);
    if (!target.isConnected) {
      source.unobserve(target);
    }
  }
}

/**
 * Keeps the `fits` class on each Markdown table in `root` that needs no sideways scrolling. A table
 * box that scrolls also captures its sticky header, so only a fitting one can pin it to the page.
 * Call it after `root` is in the document; a table is dropped once it leaves the page.
 */
export function watchTableFit(root: ParentNode): void {
  observer ??= new ResizeObserver(markFit);
  for (const table of root.querySelectorAll(".tw")) {
    observer.observe(table);
  }
}
