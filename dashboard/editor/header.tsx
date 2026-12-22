type HeaderAction = { label: string; run: () => Promise<void> } | null;

export function Header({
  fileName,
  status,
  dirty,
  action,
  onBack,
  onSave,
  onClose,
}: {
  fileName: string;
  status: string;
  dirty: boolean;
  action: HeaderAction;
  onBack: () => void;
  onSave: (() => void) | null;
  onClose: () => void;
}) {
  return (
    <div className="edhead">
      <button type="button" onClick={onBack}>
        ← Board
      </button>
      <b className="edname">{fileName}</b>
      <span className={dirty ? "edstate dirty" : "edstate"}>{status}</span>
      <span className="grow" />
      <button
        type="button"
        className="go"
        hidden={action === null}
        onClick={action ? () => void action.run() : undefined}
      >
        {action?.label ?? ""}
      </button>
      <button type="button" className="go" hidden={onSave === null} onClick={onSave ?? undefined}>
        Save
      </button>
      <button type="button" onClick={onClose}>
        Close
      </button>
    </div>
  );
}
