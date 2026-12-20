/**
 * Calls `tick` every `ms` while the page is visible, and once as soon as a hidden tab is shown
 * again, so a background tab makes no requests but is current the moment you return to it.
 * Returns the cleanup, ready to hand back from a React effect.
 *
 * @example
 * useEffect(() => everyVisible(() => void refresh(), REFRESH_MS), [refresh]);
 */
export function everyVisible(tick: () => void, ms: number): () => void {
  const tickIfVisible = () => {
    if (!document.hidden) {
      tick();
    }
  };
  const timer = window.setInterval(tickIfVisible, ms);
  document.addEventListener("visibilitychange", tickIfVisible);
  return () => {
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", tickIfVisible);
  };
}
