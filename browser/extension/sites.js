const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//;

const hostPart = (host) => host.replace(/^\*\./, "").replace(/^\.+/, "").replace(/\.+$/, "");

const trimSlashes = (path) => path.replace(/\/+$/, "");

/**
 * One site entry as a person writes it: `host`, `*.host`, `host/path`, or a pasted URL. A port, credentials, query
 * and fragment are dropped. Text that cannot be parsed is kept verbatim, so a typo in an allow list cannot quietly
 * empty it and turn "only these sites" into "every site".
 */
export function hostEntry(value) {
  const text = String(value).trim();
  if (!text) {
    return "";
  }
  const bare = text.replace(/^\*\./, "").replace(/^\.+/, "");
  try {
    const url = new URL(SCHEME.test(bare) ? bare : `https://${bare}`);
    return `${hostPart(url.hostname).toLowerCase()}${trimSlashes(url.pathname)}`;
  } catch {
    const slash = bare.indexOf("/");
    const host = slash === -1 ? bare : bare.slice(0, slash);
    const path = slash === -1 ? "" : trimSlashes(bare.slice(slash));
    return `${hostPart(host).toLowerCase()}${path}`;
  }
}

export const siteList = (value) =>
  Array.isArray(value) ? [...new Set(value.map(hostEntry).filter(Boolean))] : [];
