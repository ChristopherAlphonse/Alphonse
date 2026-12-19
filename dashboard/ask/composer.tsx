import { useRef, useState, type FormEvent } from "react";
import { requestAnswer } from "@/ask/transport.ts";
import { useDocs } from "@/docs/store.ts";

function fitHeight(field: HTMLTextAreaElement): void {
  field.style.height = "auto";
  field.style.height = `${field.scrollHeight}px`;
}

export function useComposer() {
  const [text, setText] = useState("");
  const form = useRef<HTMLFormElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const { open: readingDocs } = useDocs();

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const question = text.trim();
    if (!question) {
      return;
    }
    setText("");
    if (field.current) {
      field.current.style.height = "auto";
    }
    void requestAnswer(question);
  };

  const textarea = (
    <textarea
      ref={field}
      id="ask-input"
      rows={1}
      aria-label="Ask the agent anything"
      placeholder={
        readingDocs
          ? "Ask Alphonse Bot about this page"
          : "Tell Alphonse Bot what to change on the board"
      }
      spellCheck={false}
      autoComplete="off"
      autoCorrect="off"
      autoCapitalize="off"
      data-1p-ignore=""
      data-lpignore="true"
      data-form-type="other"
      value={text}
      onChange={(event) => {
        setText(event.target.value);
        fitHeight(event.target);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
          event.preventDefault();
          form.current?.requestSubmit();
        }
      }}
    />
  );
  return { form, submit, textarea };
}
