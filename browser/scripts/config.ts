import { homedir } from "node:os";

const BRIDGE_CALL_MARGIN_MS = 5000;

const DEFAULT_BRIDGE_PORT = 9223;
const PORT_MAX = 65_535;

function portFrom(raw: string | undefined): number {
  const port = raw === undefined ? DEFAULT_BRIDGE_PORT : Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > PORT_MAX) {
    throw new Error(
      `BROWSE_BRIDGE_PORT must be a whole number from 1 to ${PORT_MAX}, got "${raw}"`,
    );
  }
  return port;
}

/** Raised whenever the CLI and the bridge stop understanding each other, so an old bridge is replaced, not reused. */
export const PROTOCOL_VERSION = 3;
export const BRIDGE_HOST = "127.0.0.1";
export const BRIDGE_PORT = portFrom(process.env["BROWSE_BRIDGE_PORT"]);
export const STATE_DIR = process.env["BROWSE_STATE"] ?? `${homedir()}/.cache/browse`;
export const BRIDGE_PIDFILE = `${STATE_DIR}/bridge.pid`;
export const TOKEN_FILE = `${STATE_DIR}/bridge.token`;
export const TOKEN_FILE_MODE = 0o600;
export const PAIRING_KEY_FILE = `${STATE_DIR}/browser.key`;
// Fixed by the `key` in extension/manifest.json. Chrome sets this Origin itself, so another extension cannot claim it.
export const EXTENSION_ORIGIN = "chrome-extension://okfklkfhpilkjdlpplcanbgaldedckac";
export const PAIRING_CODE_TTL_MS = 600_000;
export const PAIRING_FAILURES_MAX = 5;
export const PAIRING_WAIT_POLL_MS = 1000;

export const HTTP_BAD_REQUEST = 400;
export const HTTP_UNAUTHORIZED = 401;
export const HTTP_FORBIDDEN = 403;

export const EXTENSION_REPLY_TIMEOUT_MS = 30_000;
export const BRIDGE_CALL_TIMEOUT_MS = EXTENSION_REPLY_TIMEOUT_MS + BRIDGE_CALL_MARGIN_MS;
export const BRIDGE_START_POLL_MS = 100;
export const BRIDGE_START_POLLS = 40;
export const EXTENSION_CONNECT_POLL_MS = 250;
export const EXTENSION_CONNECT_POLLS = 40;
export const NAVIGATION_SETTLE_MS = 300;
export const CHALLENGE_POLL_MS = 1000;
// An automatic check (Cloudflare's "Just a moment") usually clears within a few seconds.
export const CHALLENGE_POLLS = 10;
export const HANDOFF_POLL_MS = 1000;
export const HANDOFF_TIMEOUT_S = 600;
export const PAGE_LOAD_POLL_MS = 500;
export const PAGE_LOAD_POLLS = 60;
export const ELEMENT_WAIT_POLL_MS = 500;
export const ELEMENT_WAIT_POLLS = 30;
export const CURSOR_GLIDE_MS = 450;
export const CURSOR_SETTLE_MS = 500;

export const OVERLAY_FADE_DELAY_MS = 4000;
export const EVENT_LINES_PER_QUERY = 100;
export const EVENTS_KEPT = 2000;
export const REQUESTS_TRACKED_MAX = 1000;
export const SCROLL_PAGE_FRACTION = 0.8;
