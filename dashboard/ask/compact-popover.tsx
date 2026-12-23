import { useEffect } from "react";
import { createPortal } from "react-dom";
import { COMPACT_OFF, compactChoices, compactText } from "@/ask/options.ts";
import { useAskState } from "@/ask/store.ts";
import { saveCompact } from "@/ask/transport.ts";
import { Icon } from "@/components/icon.tsx";
import { popovers, showPopover, usePopover } from "@/lib/popovers.ts";

const COMPRESS_ICON = ["M4 14h6v6", "M20 10h-6V4", "M14 10l7-7", "M3 21l7-7"];

function pick(value: string): void {
  void saveCompact(value === COMPACT_OFF ? { on: false } : { on: true, at: Number(value) });
}

export function CompactPopover({
  button,
  popover,
}: {
  button: HTMLButtonElement;
  popover: HTMLElement;
}) {
  const open = usePopover("compact");
  const chat = useAskState();
  const { label, title } = compactText(chat);

  useEffect(() => {
    button.onclick = popovers.toggleCompact;
    return () => {
      button.onclick = null;
    };
  }, [button]);

  useEffect(() => {
    showPopover(popover, button, open);
    button.classList.toggle("on", open);
    button.setAttribute("aria-expanded", String(open));
  }, [open, button, popover]);

  useEffect(() => {
    button.title = title;
    button.classList.toggle("off", !chat.autoCompact);
  }, [button, title, chat.autoCompact]);

  return (
    <>
      {createPortal(
        <>
          <Icon paths={COMPRESS_ICON} />
          <span className="compact-label">{label}</span>
        </>,
        button,
      )}
      <fieldset className="settings-group">
        <legend>Compact the context at</legend>
        {compactChoices(chat).map(({ value, label: choice, on }) => (
          <label key={value} className={on ? "on" : ""}>
            <input
              type="radio"
              name="compact"
              value={value}
              checked={on}
              onChange={() => pick(value)}
            />
            {choice}
          </label>
        ))}
      </fieldset>
      <p className="compact-note">For the chat bar and every stage run on this board.</p>
    </>
  );
}
