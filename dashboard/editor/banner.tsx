export type BannerAction = { label: string; run: () => void };
export type BannerMessage = { text: string; actions: BannerAction[] };

export function Banner({ message, visible }: { message: BannerMessage | null; visible: boolean }) {
  return (
    <div className="edbanner" hidden={!visible}>
      {message && <span>{message.text}</span>}
      {message?.actions.map((action) => (
        <button key={action.label} type="button" onClick={action.run}>
          {action.label}
        </button>
      ))}
    </div>
  );
}
