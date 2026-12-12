import { expect, test } from "bun:test";
// @ts-expect-error plain JS module shared with the extension
import { checkScript } from "../../extension/policy.js";
import {
  type Probe,
  challengeWarning,
  classifyChallenge,
  probeFrom,
  probeScript,
} from "../client/challenge.ts";

const page = (fields: Partial<Probe>): Probe => ({
  url: "https://shop.example/",
  title: "Shop",
  text: "Welcome back",
  frames: [],
  marks: [],
  ...fields,
});

test("an ordinary page is not a challenge", () => {
  expect(classifyChallenge(page({}))).toBeUndefined();
});

test("Cloudflare's automatic check, its Turnstile box and its block page", () => {
  expect(classifyChallenge(page({ title: "Just a moment..." }))).toEqual({
    vendor: "Cloudflare",
    kind: "automatic",
  });
  expect(classifyChallenge(page({ marks: ["#challenge-running"] }))?.kind).toBe("automatic");
  expect(
    classifyChallenge(
      page({
        title: "Just a moment...",
        text: "Verify you are human by completing the action below.",
      }),
    ),
  ).toEqual({ vendor: "Cloudflare", kind: "interactive" });
  expect(
    classifyChallenge(
      page({
        frames: ["https://challenges.cloudflare.com/cdn-cgi/challenge-platform/turnstile/if/ov2"],
      }),
    )?.kind,
  ).toBe("interactive");
  expect(
    classifyChallenge(
      page({ title: "Attention Required! | Cloudflare", text: "Sorry, you have been blocked" }),
    ),
  ).toEqual({ vendor: "Cloudflare", kind: "blocked" });
});

test("a visible reCAPTCHA counts, the invisible badge does not", () => {
  expect(
    classifyChallenge(
      page({ frames: ["https://www.google.com/recaptcha/api2/anchor?k=abc&size=normal"] }),
    ),
  ).toEqual({ vendor: "reCAPTCHA", kind: "interactive" });
  expect(
    classifyChallenge(
      page({ frames: ["https://www.google.com/recaptcha/api2/anchor?k=abc&size=invisible"] }),
    ),
  ).toBeUndefined();
});

test("hCaptcha, DataDome, HUMAN and AWS WAF", () => {
  expect(classifyChallenge(page({ marks: [".h-captcha"] }))?.vendor).toBe("hCaptcha");
  expect(
    classifyChallenge(page({ frames: ["https://geo.captcha-delivery.com/captcha/?initialCid=x"] }))
      ?.vendor,
  ).toBe("DataDome");
  expect(classifyChallenge(page({ marks: ["#px-captcha"] }))?.vendor).toBe("HUMAN");
  expect(classifyChallenge(page({ marks: ["#captcha-container"] }))?.vendor).toBe("AWS WAF");
});

test("generic block pages and human checks", () => {
  expect(classifyChallenge(page({ title: "Access Denied" }))).toEqual({
    vendor: "the site",
    kind: "blocked",
  });
  expect(
    classifyChallenge(
      page({ text: "You don't have permission to access this resource. Reference #18.6f2a" }),
    )?.kind,
  ).toBe("blocked");
  expect(classifyChallenge(page({ text: "Press & Hold to confirm you are a human" }))?.kind).toBe(
    "interactive",
  );
  expect(classifyChallenge(page({ title: "Forbidden fruit recipes" }))).toBeUndefined();
});

test("the warning tells the agent what to do next", () => {
  expect(challengeWarning("12", { vendor: "Cloudflare", kind: "interactive" })).toContain(
    'browse handoff 12 "',
  );
  expect(challengeWarning("12", { vendor: "the site", kind: "blocked" })).toContain(
    "Do not retry in a loop",
  );
});

test("the probe runs as plain page script that the extension's script guard allows", () => {
  expect(() => checkScript(probeScript())).not.toThrow();
  expect(() =>
    new Bun.Transpiler({ loader: "js" }).transformSync(`function f(){return ${probeScript()}}`),
  ).not.toThrow();
});

test("a probe result from the page is checked field by field", () => {
  expect(probeFrom({ title: 5, frames: ["a", 2], marks: "x" })).toEqual({
    url: "",
    title: "",
    text: "",
    frames: ["a"],
    marks: [],
  });
  expect(probeFrom(null).frames).toEqual([]);
});
