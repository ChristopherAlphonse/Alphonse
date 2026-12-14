import { useEffect } from "react";
import { ChatSheet } from "@/ask/chat-sheet.tsx";
import { useComposer } from "@/ask/composer.tsx";
import { EnginePicker } from "@/ask/engine-picker.tsx";
import {
  compactText,
  contextText,
  EFFORTS,
  effortBarCount,
  menuDefaults,
  modelOptions,
} from "@/ask/options.ts";
import { SelectMenu } from "@/ask/select-menu.tsx";
import { ask } from "@/ask/store.ts";
import { toggleCompact } from "@/ask/transport.ts";
import { useAsk } from "@/ask/use-ask.ts";

const EFFORT_BARS = [
  { left: "3", top: "15", height: "6" },
  { left: "8.5", top: "11", height: "10" },
  { left: "14", top: "7", height: "14" },
  { left: "19.5", top: "3", height: "18" },
];

const MODEL_ICON = (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" />
    <path d="M19 16v4M17 18h4" />
  </svg>
);

function EffortIcon({ bars }: { bars: number }) {
  return (
    <svg id="effort-icon" viewBox="0 0 24 24" aria-hidden="true">
      {EFFORT_BARS.map((bar, index) => (
        <rect
          key={bar.left}
          className={index < bars ? "b on" : "b"}
          x={bar.left}
          y={bar.top}
          width="3.5"
          height={bar.height}
          rx="1"
        />
      ))}
    </svg>
  );
}

/** Esc and a press outside a menu close the open menu; Esc with no menu open hides the log. */
function useDismissal(): void {
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest(".menu")) {
        ask.closeMenus();
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") {
        return;
      }
      if (ask.hasOpenMenu()) {
        ask.closeMenus();
      } else {
        ask.closeSheet();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);
}

/** The auto-compact switch sits in the top bar, outside this root. */
function useCompactButton(
  button: HTMLButtonElement,
  autoCompact: boolean,
  compactAt: number,
): void {
  useEffect(() => {
    const { label, title } = compactText(autoCompact, compactAt);
    button.textContent = label;
    button.title = title;
    button.setAttribute("aria-checked", String(autoCompact));
    button.onclick = () => void toggleCompact();
  }, [button, autoCompact, compactAt]);
}

export function AskBar({ compactButton }: { compactButton: HTMLButtonElement }) {
  const chat = useAsk();
  const { form, submit, textarea } = useComposer();
  useDismissal();
  useCompactButton(compactButton, chat.autoCompact, chat.compactAt);

  const models = chat.modelsByEngine[chat.engine] ?? [];
  const modelDefaults = menuDefaults("model", chat.engine);
  const effortDefaults = menuDefaults("effort", chat.engine);
  return (
    <>
      <ChatSheet
        open={chat.sheetOpen}
        question={chat.question}
        bubbles={chat.bubbles}
        onClose={ask.closeSheet}
      />
      <form id="ask-form" autoComplete="off" ref={form} onSubmit={submit}>
        {textarea}
        <div id="ask-opts">
          <EnginePicker engines={chat.engines} selected={chat.engine} onPick={ask.pickEngine} />
          <span className="grow" />
          <span id="ctx-pct" title="How full this chat's context is">
            {contextText(chat.contextPct)}
          </span>
          <button
            className="pill flat"
            id="ask-history"
            type="button"
            title="Show or hide the chat log"
            onClick={ask.toggleSheet}
          >
            Log
          </button>
          <SelectMenu
            name="model"
            title="Model for this CLI"
            listLabel="Model"
            icon={MODEL_ICON}
            options={modelOptions(models)}
            value={chat.model}
            {...modelDefaults}
            open={chat.openMenu === "model"}
            hidden={!models.length}
            onToggle={() => ask.toggleMenu("model")}
            onPick={(value) => ask.pick("model", value)}
          />
          <SelectMenu
            name="effort"
            title="Effort"
            listLabel="Effort"
            icon={
              <EffortIcon bars={effortBarCount(chat.effort, chat.engine, EFFORT_BARS.length)} />
            }
            options={EFFORTS}
            value={chat.effort}
            {...effortDefaults}
            open={chat.openMenu === "effort"}
            onToggle={() => ask.toggleMenu("effort")}
            onPick={(value) => ask.pick("effort", value)}
          />
          <button id="ask-send" type="submit" aria-label="Send">
            ↑
          </button>
        </div>
      </form>
    </>
  );
}
