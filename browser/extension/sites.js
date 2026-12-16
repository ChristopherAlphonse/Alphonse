const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//;

const hostPart = (host) => host.replace(/^\*\./, "").replace(/^\.+/, "").replace(/\.+$/, "");

const trimSlashes = (path) => path.replace(/\/+$/, "");
const NOT_FOUND = -1;

export function splitSite(site) {
  const slash = site.indexOf("/");
  return slash === NOT_FOUND
    ? { host: site, path: "" }
    : { host: site.slice(0, slash), path: trimSlashes(site.slice(slash)) };
}

export const hasDotSegment = (path) =>
  path.split("/").some((part) => part === "." || part === "..");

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
    const { host, path } = splitSite(bare);
    return `${hostPart(host).toLowerCase()}${path}`;
  }
}

export const siteList = (value) =>
  Array.isArray(value) ? [...new Set(value.map(hostEntry).filter(Boolean))] : [];

export function folderEntry(value) {
  const text = String(value).trim().replace(/\/+$/, "");
  const plain = text.startsWith("/") && !hasDotSegment(text);
  return plain ? text : "";
}

export const folderList = (value) =>
  Array.isArray(value) ? [...new Set(value.map(folderEntry).filter(Boolean))] : [];
