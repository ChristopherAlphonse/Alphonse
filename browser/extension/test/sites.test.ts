import { describe, expect, test } from "bun:test";
// @ts-expect-error plain JS module shared with the extension
import { hostEntry, siteList } from ".././sites.js";

describe("site entries", () => {
  test("keep a host, a path prefix and cut a pasted URL down to them", () => {
    expect(hostEntry("Example.COM")).toBe("example.com");
    expect(hostEntry("https://Example.com/app/?x=1#top")).toBe("example.com/app");
    expect(hostEntry("https://Example.com/App/?x=1")).toBe("example.com/App");
    expect(hostEntry("http://user:pass@example.com:8443/x")).toBe("example.com/x");
    expect(hostEntry("example.com:8443/app/")).toBe("example.com/app");
    expect(hostEntry("*.Example.com")).toBe("example.com");
    expect(hostEntry(".example.com.")).toBe("example.com");
    expect(hostEntry("http://[::1]:8080")).toBe("[::1]");
  });
  test("drop blanks and duplicates without dropping a typo", () => {
    expect(siteList(["Example.com", "https://example.com/a", "*.example.com", " "])).toEqual([
      "example.com",
      "example.com/a",
    ]);
    expect(siteList(["not a host"])).toEqual(["not a host"]);
    expect(siteList("example.com")).toEqual([]);
  });
});
