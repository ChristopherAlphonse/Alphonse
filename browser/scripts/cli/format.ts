import type { StopBridgeResult } from "../client/startup.ts";
import { field } from "../shared/util.ts";

export type Tab = { id: string; title: string; url: string };
export type Frame = { id: string; url: string; depth: number };

export function formatRules(rules: Record<string, unknown>): string {
  const shown = (value: unknown) => {
    if (Array.isArray(value)) {
      return value.join(", ") || "(none)";
    }
    return value ? "on" : "off";
  };
  return Object.entries(rules)
    .map(([key, value]) => `${key}: ${shown(value)}`)
    .join("\n");
}

export const formatTabs = (tabs: Tab[]): string =>
  tabs.map((tab) => `${tab.id}\t${tab.title}\t${tab.url}`).join("\n");

export const formatFrames = (frames: Frame[]): string =>
  frames.map((frame) => `${"  ".repeat(frame.depth)}${frame.id}\t${frame.url}`).join("\n");

export function formatStop(result: StopBridgeResult, pidFile: string): string {
  switch (result.status) {
    case "already-stopped": {
      return "no bridge running";
    }
    case "not-responding": {
      return `no bridge answering on this port; left process ${result.pid} from ${pidFile} running`;
    }
    case "stopped": {
      return `bridge stopped (pid ${result.pid}); the extension now shows it as disconnected`;
    }
    default: {
      return result satisfies never;
    }
  }
}

export function formatBody(answer: Record<string, unknown>): string {
  const asText = (value: unknown) => (typeof value === "string" ? value : "");
  const url = asText(field(answer, "url"));
  const body = asText(field(answer, "body"));
  if (field(answer, "base64Encoded") === true) {
    return `${url}\n(binary response, ${body.length} base64 characters, not shown)`;
  }
  const cut = field(answer, "truncated") === true ? "\n(cut: the body is longer than shown)" : "";
  return `${url}\n${body}${cut}`;
}
