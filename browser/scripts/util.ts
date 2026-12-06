export const sleep = (ms: number): Promise<void> => Bun.sleep(ms);

/** For cosmetic or best-effort work (the overlay, answering a dialog on a page that just closed): its failure must never fail a command. */
export const ignoreFailure = (): null => null;
