import { describe, expect, test } from "bun:test";
import {
  DEFAULT_SETTINGS,
  MAXIMUM_SECURITY,
  guard,
  resolveSettings,
  // @ts-expect-error plain JS module shared with the extension
} from ".././policy.js";
// @ts-expect-error plain JS module shared with the extension
import { folderEntry } from ".././sites.js";

const PAGE = "https://example.com/wiki";
const FOLDER = "/Users/me/uploads";
const on = (changes: object = {}) =>
  resolveSettings({ blockUploads: false, uploadFolders: [FOLDER], ...changes }, {});
const upload = (files: unknown, settings = on(), extra: object = {}) =>
  guard("DOM.setFileInputFiles", { objectId: "1.2", files, ...extra }, settings, PAGE);

describe("uploads", () => {
  test("are off by default and in maximum security, with no folder allowed", () => {
    expect(DEFAULT_SETTINGS.blockUploads).toBe(true);
    expect(MAXIMUM_SECURITY.blockUploads).toBe(true);
    expect(DEFAULT_SETTINGS.uploadFolders).toEqual([]);
    expect(() => upload([`${FOLDER}/a.png`], resolveSettings())).toThrow(/uploads are off/);
  });
  test("with the switch off but no folder, nothing can be uploaded", () => {
    expect(() => upload([`${FOLDER}/a.png`], on({ uploadFolders: [] }))).toThrow(/upload folder/);
  });
  test("allow files inside an upload folder, subfolders included", () => {
    expect(() => upload([`${FOLDER}/a.png`, `${FOLDER}/deep/b.png`])).not.toThrow();
  });
  test("refuse files outside the folders, or that only share a name prefix", () => {
    for (const file of ["/Users/me/.ssh/id_rsa", `${FOLDER}-private/a.png`, FOLDER, "a.png"]) {
      expect(() => upload([file])).toThrow(/not inside an upload folder/);
    }
  });
  test("refuse a path that climbs out of the folder", () => {
    expect(() => upload([`${FOLDER}/../.ssh/id_rsa`])).toThrow(/upload folder/);
    expect(() => upload([`${FOLDER}/./a.png`])).toThrow(/upload folder/);
  });
  test("one bad file refuses the whole upload", () => {
    expect(() => upload([`${FOLDER}/a.png`, "/etc/passwd"])).toThrow(/\/etc\/passwd/);
  });
  test("take only an objectId and files, as strings", () => {
    expect(() => upload([`${FOLDER}/a.png`], on(), { backendNodeId: 3 })).toThrow(/backendNodeId/);
    expect(() => upload("a.png")).toThrow(/needs/);
    expect(() => upload([1])).toThrow(/needs/);
    expect(() => guard("DOM.setFileInputFiles", { files: [] }, on(), PAGE)).toThrow(/needs/);
  });
  test("still obey the site rules", () => {
    const strict = on({ allowedSites: ["other.test"] });
    expect(() => upload([`${FOLDER}/a.png`], strict)).toThrow(/allowed sites/);
  });
  test("an administrator's switch beats the panel", () => {
    const locked = resolveSettings({ blockUploads: false }, { blockUploads: true });
    expect(locked.blockUploads).toBe(true);
  });
});

describe("upload folders", () => {
  test("keep absolute folders and drop anything that could widen the reach", () => {
    expect(folderEntry(" /Users/me/uploads/ ")).toBe("/Users/me/uploads");
    for (const bad of ["", "/", "~/uploads", "uploads", "/a/../b", "/a/./b"]) {
      expect(folderEntry(bad)).toBe("");
    }
    expect(resolveSettings({ uploadFolders: ["/a", "/a/", "x", 5] }, {}).uploadFolders).toEqual([
      "/a",
    ]);
  });
});
