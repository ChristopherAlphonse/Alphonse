import { short, type Tokens } from "@/board/sessions-data.ts";

function Stat({ label, value, title = "" }: { label: string; value: number; title?: string }) {
  return (
    <span className="ss-stat" title={title}>
      <span>{label}</span>
      <b>{short(value)}</b>
    </span>
  );
}

export function CompactTokens({ tokens }: { tokens: Tokens }) {
  return (
    <div className="ss-stats">
      <Stat label="In" value={tokens.input} />
      <Stat
        label="Cache"
        value={tokens.cacheRead + tokens.cacheWrite}
        title={`${tokens.cacheRead} read, ${tokens.cacheWrite} written`}
      />
      <Stat label="Out" value={tokens.output} />
    </div>
  );
}

export function FullTokens({ tokens, harness }: { tokens: Tokens | null; harness: string }) {
  if (!tokens) {
    return (
      <div className="ss-stats">
        <span className="ss-muted">{harness} reports no token counts</span>
      </div>
    );
  }
  return (
    <div className="ss-stats">
      <Stat label="In" value={tokens.input} />
      <Stat label="Cache read" value={tokens.cacheRead} />
      <Stat label="Cache write" value={tokens.cacheWrite} />
      <Stat label="Out" value={tokens.output} />
    </div>
  );
}
