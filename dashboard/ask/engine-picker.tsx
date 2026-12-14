import { ENGINE_ICONS, ENGINE_LABELS } from "@/ask/markup.ts";

export function EnginePicker({
  engines,
  selected,
  onPick,
}: {
  engines: string[];
  selected: string;
  onPick: (engine: string) => void;
}) {
  return (
    <div id="engines" role="radiogroup" aria-label="CLI that answers">
      {engines.map((engine) => {
        const isSelected = engine === selected;
        const label = ENGINE_LABELS[engine] ?? engine;
        return (
          <button
            key={engine}
            className={isSelected ? "eng on" : "eng"}
            type="button"
            title={label}
            role="radio"
            aria-checked={isSelected}
            onClick={() => onPick(engine)}
          >
            {/* A fixed drawn mark from markup.ts, never user text. */}
            <span dangerouslySetInnerHTML={{ __html: ENGINE_ICONS[engine] ?? "" }} />
            {isSelected && <span>{label}</span>}
          </button>
        );
      })}
    </div>
  );
}
