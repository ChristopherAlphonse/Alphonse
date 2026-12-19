import { describe, expect, test } from "bun:test";
// @ts-expect-error plain JS module shared with the extension
import { checkScript } from "../../extension/policy.js";
import { takeFlag } from "../cli/args.ts";
import {
  diffPages,
  fingerprintScript,
  formatChange,
  markFor,
  pagePrintFrom,
  shownValue,
  type ElementPrint,
  type PagePrint,
} from "../client/changes.ts";
import { CLEAR_MARKS, marksFrom, marksScript } from "../client/marks.ts";
import { FIND_TARGET_FUNCTION, targetSpec } from "../client/page.ts";
import {
  END_TOUR,
  TOUR_STATE,
  presenceScript,
  stepAfterNavigation,
  tourScript,
  tourStateFrom,
  tourStepsFrom,
  tourWaitScript,
} from "../client/tour.ts";

const STYLE_SLOTS = 17;
const TOUR_WAIT_TEST_MS = 5000;
const COLOR = 0;
const BACKGROUND = 1;
const BORDER_WIDTH = 10;
const BORDER_COLOR = 12;
const TOO_MANY = 41;
const TOO_MANY_STEPS = 31;
const MAIN_INDEX = 1;
const BUTTON_INDEX = 2;
const NAV_INDEX = 2;

const plainStyle = (): string[] => {
  const style: string[] = Array.from({ length: STYLE_SLOTS }, () => "");
  style[COLOR] = "rgb(0, 0, 0)";
  style[BACKGROUND] = "rgba(0, 0, 0, 0)";
  style[BORDER_WIDTH] = "0px";
  style[BORDER_COLOR] = "rgb(0, 0, 0)";
  return style;
};

const element = (overrides: Partial<ElementPrint>): ElementPrint => ({
  key: "div",
  path: "body",
  parent: -1,
  said: "div",
  text: "",
  box: [100, 20],
  style: plainStyle(),
  ...overrides,
});

const pageOf = (elements: ElementPrint[]): PagePrint => ({
  url: "https://example.com/",
  width: 1280,
  truncated: false,
  elements,
});

const basePage = (): ElementPrint[] => [
  element({ key: "body", path: "body", said: "body", box: [1280, 400] }),
  element({ key: "main#app", path: "body>main1", parent: 0, said: "main#app", box: [1280, 300] }),
  element({
    key: 'button "Save"',
    path: "body>main1>button1",
    parent: MAIN_INDEX,
    said: 'button "Save"',
    text: "Save",
    box: [96, 32],
  }),
];

const transpiles = (code: string) =>
  new Bun.Transpiler({ loader: "js" }).transformSync(`function f(){return ${code}}`);

describe("page scripts", () => {
  const scripts = {
    marks: marksScript([
      { target: "@3", note: 'Was "Send"', kind: "changed" },
      { target: "text:Pricing", note: "New link", kind: "added" },
      { target: "-", note: "Export button", kind: "removed" },
    ]),
    clearMarks: CLEAR_MARKS,
    tour: tourScript({
      id: "t1",
      title: "Create a project",
      steps: [
        { target: "#new", note: "Click New" },
        { target: "-", note: "That is all" },
      ],
      start: 0,
    }),
    tourState: TOUR_STATE,
    tourWait: tourWaitScript(TOUR_WAIT_TEST_MS),
    endTour: END_TOUR,
    presence: presenceScript(["#a", "-", "text:Save"]),
    fingerprint: fingerprintScript(),
  };

  for (const [name, code] of Object.entries(scripts)) {
    test(`the ${name} script passes the script guard, transpiles and avoids innerHTML`, () => {
      expect(() => checkScript(code)).not.toThrow();
      expect(() => transpiles(code)).not.toThrow();
      expect(code).not.toContain("innerHTML");
    });
  }

  test("drawn overlays live in a closed shadow root and use no style element, so page CSS and CSP leave them alone", () => {
    for (const code of [scripts.marks, scripts.tour]) {
      expect(code).toContain('attachShadow({ mode: "closed" })');
      expect(code).not.toContain('createElement("style")');
    }
  });

  test("the fingerprint and target finder never read what is typed into a field", () => {
    for (const code of [scripts.fingerprint, FIND_TARGET_FUNCTION]) {
      expect(code).not.toMatch(/\.value\b(?!\))/);
    }
    expect(scripts.fingerprint).toContain('HOLDS_TYPING.has(tag) ? ""');
  });

  test("text in a note cannot break out of its string", () => {
    const code = marksScript([
      { target: "#a", note: '"); alert(1); ("</script>', kind: "changed" },
    ]);
    expect(() => transpiles(code)).not.toThrow();
    expect(code).not.toContain("</script>");
  });
});

describe("targets", () => {
  test("a target is a selector, an @N ref, visible text, or nothing", () => {
    expect(targetSpec("@3")).toEqual({ css: '[data-browse-ref="3"]' });
    expect(targetSpec("#save")).toEqual({ css: "#save" });
    expect(targetSpec("text:Sign in")).toEqual({ text: "Sign in" });
    expect(targetSpec("-")).toEqual({});
  });
});

describe("mark arguments", () => {
  test("notes pair with targets, and an added: or removed: prefix sets the kind", () => {
    expect(marksFrom(["@1", "Bigger", "#b", "added: New link", "-", "Removed: Export"])).toEqual([
      { target: "@1", note: "Bigger", kind: "changed" },
      { target: "#b", note: "New link", kind: "added" },
      { target: "-", note: "Export", kind: "removed" },
    ]);
  });

  test("odd words or too many marks are refused", () => {
    expect(() => marksFrom(["@1"])).toThrow("pairs of target and note");
    expect(() => marksFrom(Array.from({ length: TOO_MANY * 2 }, () => "x"))).toThrow("at most 40");
  });
});

describe("tour", () => {
  test("steps pair targets with notes and are capped", () => {
    expect(tourStepsFrom(["#a", "One", "-", "Two"])).toEqual([
      { target: "#a", note: "One" },
      { target: "-", note: "Two" },
    ]);
    expect(() => tourStepsFrom(["#a"])).toThrow("pairs of target and note");
    expect(() => tourStepsFrom(Array.from({ length: TOO_MANY_STEPS * 2 }, () => "x"))).toThrow(
      "at most 30 steps",
    );
  });

  test("after a page load the tour moves on only when the step was done", () => {
    const here = { current: true, next: false };
    const movedOn = { current: false, next: true };
    expect(stepAfterNavigation({ step: 1, clicked: true }, here)).toBe(2);
    expect(stepAfterNavigation({ step: 1, clicked: false }, movedOn)).toBe(2);
    expect(stepAfterNavigation({ step: 1, clicked: false }, here)).toBe(1);
    expect(stepAfterNavigation({ step: 1, clicked: false }, { current: false, next: false })).toBe(
      1,
    );
  });

  test("the page's tour state is read strictly", () => {
    expect(tourStateFrom({ id: "t", step: 2, status: "open", clicked: true })).toEqual({
      id: "t",
      step: 2,
      status: "open",
      clicked: true,
    });
    expect(tourStateFrom(null)).toBeNull();
    expect(tourStateFrom({ id: "t", step: "2", status: "open" })).toBeNull();
    expect(tourStateFrom({ id: "t", step: 2, status: "hacked" })).toBeNull();
  });
});

describe("flags", () => {
  test("a flag and its value come out wherever they stand", () => {
    expect(takeFlag(["@3", "Click", "--title", "Setup", "#b", "Type"], "--title")).toEqual({
      value: "Setup",
      rest: ["@3", "Click", "#b", "Type"],
    });
    expect(takeFlag(["@3", "Click"], "--title")).toEqual({ rest: ["@3", "Click"] });
    expect(() => takeFlag(["@3", "--title"], "--title")).toThrow("missing --title");
  });
});

describe("changes", () => {
  test("colors read as hex, transparent as transparent", () => {
    expect(shownValue("rgb(26, 115, 232)")).toBe("#1a73e8");
    expect(shownValue("rgba(0, 0, 0, 0)")).toBe("transparent");
    expect(shownValue("rgba(0, 0, 0, 0.5)")).toBe("rgba(0, 0, 0, 0.5)");
    expect(shownValue("rgb(0, 0, 0) 0px 2px 4px 0px")).toBe("#000000 0px 2px 4px 0px");
  });

  test("an identical page has no changes", () => {
    expect(diffPages(pageOf(basePage()), pageOf(basePage()))).toEqual([]);
  });

  test("a restyled and bigger button is one change, and its parent growing because of it is not reported", () => {
    const after = basePage();
    const button = after[BUTTON_INDEX];
    const main = after[MAIN_INDEX];
    if (!button || !main) {
      throw new Error("fixture");
    }
    button.style[BACKGROUND] = "rgb(26, 115, 232)";
    button.box = [120, 40];
    main.box = [1280, 308];
    const changes = diffPages(pageOf(basePage()), pageOf(after));
    expect(changes).toEqual([
      {
        kind: "changed",
        said: 'button "Save"',
        ref: BUTTON_INDEX,
        details: ["background transparent → #1a73e8", "size 96×32 → 120×40"],
      },
    ]);
    const [change] = changes;
    if (!change) {
      throw new Error("expected a change");
    }
    expect(formatChange(change, 0)).toBe(
      '1 changed button "Save": background transparent → #1a73e8; size 96×32 → 120×40',
    );
    expect(markFor(change)).toEqual({
      target: '[data-browse-fp="2"]',
      note: "background transparent → #1a73e8; size 96×32 → 120×40",
      kind: "changed",
      subject: 'button "Save"',
    });
  });

  test("new text on a button in the same place reads as a text change, not a removal and an addition", () => {
    const after = basePage();
    after[BUTTON_INDEX] = element({
      key: 'button "Save changes"',
      path: "body>main1>button1",
      parent: MAIN_INDEX,
      said: 'button "Save changes"',
      text: "Save changes",
      box: [96, 32],
    });
    expect(diffPages(pageOf(basePage()), pageOf(after))).toEqual([
      {
        kind: "changed",
        said: 'button "Save changes"',
        ref: BUTTON_INDEX,
        details: ['text "Save" → "Save changes"'],
      },
    ]);
  });

  test("only the outermost added or removed element is listed, and a removed one has no outline", () => {
    const after = [
      ...basePage().slice(0, BUTTON_INDEX),
      element({ key: "nav.tabs", path: "body>main1>nav1", parent: MAIN_INDEX, said: "nav.tabs" }),
      element({
        key: 'a "Billing"',
        path: "body>main1>nav1>a1",
        parent: NAV_INDEX,
        said: 'a "Billing"',
      }),
    ];
    const changes = diffPages(pageOf(basePage()), pageOf(after));
    expect(changes.map(({ kind, said }) => `${kind} ${said}`)).toEqual([
      'removed button "Save"',
      "added nav.tabs",
    ]);
    const removed = changes.find((change) => change.kind === "removed");
    expect(removed && markFor(removed).target).toBe("-");
  });

  test("a color a child only inherits from a changed parent is reported once, on the parent", () => {
    const after = basePage();
    for (const index of [MAIN_INDEX, BUTTON_INDEX]) {
      const changed = after[index];
      if (changed) {
        changed.style[COLOR] = "rgb(255, 0, 0)";
      }
    }
    expect(diffPages(pageOf(basePage()), pageOf(after))).toEqual([
      {
        kind: "changed",
        said: "main#app",
        ref: MAIN_INDEX,
        details: ["text color #000000 → #ff0000"],
      },
    ]);
  });

  test("a border color that follows the text color is ignored while there is no border", () => {
    const after = basePage();
    const button = after[BUTTON_INDEX];
    if (!button) {
      throw new Error("fixture");
    }
    button.style[BORDER_COLOR] = "rgb(255, 0, 0)";
    expect(diffPages(pageOf(basePage()), pageOf(after))).toEqual([]);
    button.style[BORDER_WIDTH] = "1px";
    expect(diffPages(pageOf(basePage()), pageOf(after))[0]?.details).toEqual([
      "border width 0px → 1px",
      "border color #000000 → #ff0000",
    ]);
  });

  test("a fingerprint is read strictly, so a damaged baseline file is refused", () => {
    expect(pagePrintFrom(pageOf(basePage())).elements).toHaveLength(basePage().length);
    expect(() => pagePrintFrom({ url: "x" })).toThrow("not a page fingerprint");
    expect(() => pagePrintFrom({ ...pageOf([]), elements: [{ key: 1 }] })).toThrow("cannot read");
  });
});
