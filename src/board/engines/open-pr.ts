import { openPrRecorded } from "../../job/repo/open-pr.ts";

const opening = new Set<string>();

export async function openPrByBoard(jid: string): Promise<void> {
  if (opening.has(jid)) {
    return;
  }
  opening.add(jid);
  try {
    await openPrRecorded(jid);
  } finally {
    opening.delete(jid);
  }
}
