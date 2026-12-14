import type { ReactNode } from "react";

export function Section({ children }: { children: ReactNode }) {
  return <div className="sec">{children}</div>;
}

export function Heading({ text, count }: { text: string; count?: number }) {
  return (
    <h3>
      {text}
      {count !== undefined && <span className="c">{String(count)}</span>}
    </h3>
  );
}

export function Stats({ pairs }: { pairs: [string | number, string][] }) {
  return (
    <div className="stats">
      {pairs.map(([value, label], index) => (
        <div key={index}>
          <b>{String(value)}</b>
          <span>{label}</span>
        </div>
      ))}
    </div>
  );
}

export function Chip({ text, className = "" }: { text: string; className?: string }) {
  return <span className={`chip ${className}`}>{text}</span>;
}

export function Button({
  label,
  ariaLabel,
  className,
  disabled,
  onClick,
}: {
  label: string;
  ariaLabel?: string;
  className: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={className}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={onClick}
    >
      {label}
    </button>
  );
}
