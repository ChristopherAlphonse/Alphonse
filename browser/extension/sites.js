const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//;

const hostPart = (host) => host.replace(/^\*\./, "").replace(/^\.+/, "").replace(/\.+$/, "");

const trimSlashes = (path) => path.replace(/\/+$/, "");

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

export function folderEntry(value) {
  const text = String(value).trim().replace(/\/+$/, "");
  const plain =
    text.startsWith("/") && !text.split("/").some((part) => part === "." || part === "..");
  return plain ? text : "";
}

export const folderList = (value) =>
  Array.isArray(value) ? [...new Set(value.map(folderEntry).filter(Boolean))] : [];
