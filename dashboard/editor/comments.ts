import { createThreadCard } from "@/editor/dom.ts";
import { isDirty, saveFile } from "@/editor/file.ts";
import { buildCommentText, quoteForLines, squashQuote } from "@/editor/lines.ts";
import { renderLineNumbers, selectLineRange } from "@/editor/selection.ts";
import type { CommentThread, EditorContext } from "@/editor/types.ts";

export function renderThreads(ctx: EditorContext): void {
  ctx.els.threadList.replaceChildren(
    ...ctx.threads.map((thread) =>
      createThreadCard(thread, ctx.deps.fileName, (firstLine, lastLine) => {
        selectLineRange(ctx, firstLine, lastLine, true);
      }),
    ),
  );
  renderLineNumbers(ctx);
}

export async function sendCommentToAgent(ctx: EditorContext): Promise<void> {
  const { commentInput, textArea } = ctx.els;
  const note = commentInput.value.trim();
  if (!note) {
    return;
  }
  if (isDirty(ctx)) {
    await saveFile(ctx);
  }
  if (isDirty(ctx)) {
    return;
  }
  const [firstLine, lastLine] = ctx.selectedLines;
  const quote = squashQuote(quoteForLines(textArea.value, firstLine, lastLine));
  const thread: CommentThread = { firstLine, lastLine, quote, note, answer: "" };
  ctx.threads.unshift(thread);
  commentInput.value = "";
  ctx.deps.persist();
  renderThreads(ctx);
  const commentText = buildCommentText(
    ctx.deps.jobId,
    ctx.deps.fileName,
    [firstLine, lastLine],
    quote,
    note,
  );
  try {
    thread.answer = await ctx.deps.comment(commentText);
  } catch {
    thread.answer = "The agent did not answer.";
  }
  renderThreads(ctx);
}
