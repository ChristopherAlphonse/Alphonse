import { useRef, type ReactNode } from "react";
import { menuLabel, type MenuName, type MenuOption } from "@/ask/options.ts";

const CHEVRON = (
  <svg
    className="chev"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M6 9l6 6 6-6" />
  </svg>
);

export function SelectMenu({
  name,
  title,
  listLabel,
  icon,
  options,
  value,
  placeholder,
  defaultLabel,
  open,
  hidden = false,
  onToggle,
  onPick,
}: {
  name: MenuName;
  title: string;
  listLabel: string;
  icon: ReactNode;
  options: MenuOption[];
  value: string;
  placeholder: string;
  defaultLabel: string;
  open: boolean;
  hidden?: boolean;
  onToggle: () => void;
  onPick: (value: string) => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <div className="menu" id={`${name}-wrap`} hidden={hidden}>
      <button
        ref={trigger}
        className="pill flat"
        id={`${name}-btn`}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        title={title}
        onClick={onToggle}
      >
        {icon}
        <span id={`${name}-label`}>{menuLabel(options, value, placeholder)}</span>
        {CHEVRON}
      </button>
      <div className="pop" id={`${name}-pop`} role="listbox" aria-label={listLabel} hidden={!open}>
        {[{ value: "", label: defaultLabel }, ...options].map((option) => {
          const selected = option.value === value;
          return (
            <button
              key={option.value}
              className={selected ? "popitem on" : "popitem"}
              type="button"
              role="option"
              aria-selected={selected}
              onClick={() => {
                onPick(option.value);
                // The picked item hides with its list; without this, focus drops to the page.
                trigger.current?.focus();
              }}
            >
              <span>{option.label}</span>
              <span className="tick">{selected ? "✓" : ""}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
