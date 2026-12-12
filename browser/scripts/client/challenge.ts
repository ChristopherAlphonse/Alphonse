import { quote } from "./page.ts";

export type ChallengeKind = "automatic" | "interactive" | "blocked";
export type Challenge = { vendor: string; kind: ChallengeKind };
export type Probe = {
  url: string;
  title: string;
  text: string;
  frames: string[];
  marks: string[];
};

const TEXT_CHARS = 800;
const FRAMES_MAX = 20;

// Elements whose visible presence marks a challenge. Hidden ones (an invisible reCAPTCHA badge) do not count.
export const MARKS = [
  "#challenge-form",
  "#challenge-running",
  "#challenge-stage",
  ".cf-turnstile",
  ".g-recaptcha",
  ".h-captcha",
  "#px-captcha",
  "#captcha-container",
] as const;

export const probeScript = (): string => `(() => {
  const visible = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  return {
    url: location.href,
    title: document.title,
    text: (document.body ? document.body.innerText : "").slice(0, ${TEXT_CHARS}),
    frames: [...document.querySelectorAll("iframe")].filter(visible).map((f) => f.src).filter(Boolean).slice(0, ${FRAMES_MAX}),
    marks: ${quote(MARKS)}.filter((s) => [...document.querySelectorAll(s)].some(visible)),
  };
})()`;

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
const textOf = (value: unknown): string => (typeof value === "string" ? value : "");

/** The probe's result comes from the page, so every field is checked rather than trusted. */
export function probeFrom(value: unknown): Probe {
  const fields: Record<string, unknown> =
    typeof value === "object" && value !== null ? { ...value } : {};
  return {
    url: textOf(fields["url"]),
    title: textOf(fields["title"]),
    text: textOf(fields["text"]),
    frames: strings(fields["frames"]),
    marks: strings(fields["marks"]),
  };
}

const any = (values: string[], pattern: RegExp) => values.some((value) => pattern.test(value));

type Rule = { vendor: string; kind: ChallengeKind; test: (probe: Probe) => boolean };

// First match wins, so a vendor's block page is named before its generic challenge.
const RULES: Rule[] = [
  {
    vendor: "Cloudflare",
    kind: "blocked",
    test: (probe) =>
      /attention required!? \| cloudflare/i.test(probe.title) ||
      /sorry, you have been blocked/i.test(probe.text),
  },
  {
    vendor: "Cloudflare",
    kind: "interactive",
    test: (probe) =>
      probe.marks.includes(".cf-turnstile") ||
      any(probe.frames, /challenges\.cloudflare\.com\/.*turnstile/i) ||
      (/just a moment/i.test(probe.title) && /verify you are human/i.test(probe.text)),
  },
  {
    vendor: "Cloudflare",
    kind: "automatic",
    test: (probe) =>
      /^just a moment/i.test(probe.title) ||
      probe.marks.some((mark) => mark.startsWith("#challenge-")) ||
      any(probe.frames, /challenges\.cloudflare\.com/i),
  },
  {
    vendor: "reCAPTCHA",
    kind: "interactive",
    test: (probe) =>
      probe.marks.includes(".g-recaptcha") ||
      probe.frames.some(
        (src) =>
          /(google\.com|recaptcha\.net)\/recaptcha\/(api2|enterprise)\/(anchor|bframe)/i.test(
            src,
          ) && !/size=invisible/i.test(src),
      ),
  },
  {
    vendor: "hCaptcha",
    kind: "interactive",
    test: (probe) =>
      probe.marks.includes(".h-captcha") ||
      probe.frames.some((src) => /hcaptcha\.com/i.test(src) && !/size=invisible/i.test(src)),
  },
  {
    vendor: "DataDome",
    kind: "interactive",
    test: (probe) => any(probe.frames, /captcha-delivery\.com/i),
  },
  { vendor: "HUMAN", kind: "interactive", test: (probe) => probe.marks.includes("#px-captcha") },
  {
    vendor: "AWS WAF",
    kind: "interactive",
    test: (probe) => probe.marks.includes("#captcha-container"),
  },
  {
    vendor: "the site",
    kind: "blocked",
    test: (probe) =>
      /^(access denied|403 forbidden|forbidden|request blocked)$/i.test(probe.title.trim()) ||
      /you don'?t have permission to access|reference #\d+\.\w+/i.test(probe.text),
  },
  {
    vendor: "the site",
    kind: "interactive",
    test: (probe) =>
      /verify (that )?you are (a )?human|are you a robot|press (&|and) hold|complete the security check/i.test(
        probe.text,
      ),
  },
];

export function classifyChallenge(probe: Probe): Challenge | undefined {
  const rule = RULES.find((candidate) => candidate.test(probe));
  return rule && { vendor: rule.vendor, kind: rule.kind };
}

export function challengeWarning(tab: string, challenge: Challenge): string {
  if (challenge.kind === "blocked") {
    return `warning: ${challenge.vendor} blocked this page in tab ${tab}. Do not retry in a loop; tell the user.`;
  }
  const what =
    challenge.kind === "automatic"
      ? `${challenge.vendor} is still checking the browser`
      : `${challenge.vendor} wants a human check`;
  return `warning: ${what} in tab ${tab}. Hand it to the user: browse handoff ${tab} "Please complete the check on this page"`;
}
