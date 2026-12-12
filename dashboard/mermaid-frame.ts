// This stays a classic script: mermaid.html loads it without type="module".
type MermaidLibrary = {
  initialize(config: object): void;
  render(id: string, source: string): Promise<{ svg: string }>;
};

const MAX_DIAGRAM_SOURCE_LENGTH = 50_000;

function isMermaidLibrary(value: unknown): value is MermaidLibrary {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  if (!("initialize" in value) || !("render" in value)) {
    return false;
  }
  return typeof value.initialize === "function" && typeof value.render === "function";
}

function currentLibrary(): MermaidLibrary | undefined {
  const candidate: unknown = Reflect.get(window, "mermaid");
  return isMermaidLibrary(candidate) ? candidate : undefined;
}

function loadMermaidLibrary(): Promise<MermaidLibrary> {
  const loaded = currentLibrary();
  if (loaded) {
    return Promise.resolve(loaded);
  }
  return new Promise((resolve, reject) => {
    const scriptElement = document.createElement("script");
    scriptElement.src = "/frame/mermaid.js";
    scriptElement.onload = () => {
      const library = currentLibrary();
      if (!library) {
        reject(new Error("the library did not load"));
        return;
      }
      library.initialize({ startOnLoad: false, securityLevel: "strict", theme: "dark" });
      resolve(library);
    };
    scriptElement.onerror = () =>
      reject(new Error("ALPHONSE_MERMAID is not set, so diagrams stay as code"));
    document.head.append(scriptElement);
  });
}

function reportToParent(message: object): void {
  parent.postMessage(message, "*");
}

function showDiagram(svgMarkup: string): void {
  const parsed = new DOMParser().parseFromString(svgMarkup, "image/svg+xml");
  if (parsed.querySelector("parsererror")) {
    throw new Error("the diagram is not valid SVG");
  }
  for (const element of parsed.querySelectorAll("*")) {
    if (element.localName === "script") {
      element.remove();
      continue;
    }
    for (const attribute of [...element.attributes]) {
      if (attribute.name.toLowerCase().startsWith("on")) {
        element.removeAttribute(attribute.name);
      }
    }
  }
  document.body.replaceChildren(document.importNode(parsed.documentElement, true));
  reportToParent({ type: "drawn", svg: svgMarkup, height: document.documentElement.scrollHeight });
}

async function draw(cachedSvg: unknown, source: unknown): Promise<void> {
  try {
    if (typeof cachedSvg === "string") {
      showDiagram(cachedSvg);
      return;
    }
    if (typeof source !== "string") {
      throw new Error("no diagram source");
    }
    if (source.length > MAX_DIAGRAM_SOURCE_LENGTH) {
      throw new Error(`the diagram is longer than ${MAX_DIAGRAM_SOURCE_LENGTH} characters`);
    }
    const library = await loadMermaidLibrary();
    const { svg } = await library.render("diagram", source);
    showDiagram(svg);
  } catch (error) {
    reportToParent({
      type: "error",
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

addEventListener("message", (messageEvent: MessageEvent<unknown>) => {
  const data = messageEvent.data;
  if (messageEvent.source !== parent || typeof data !== "object" || data === null) {
    return;
  }
  if (!("type" in data) || data.type !== "draw") {
    return;
  }
  void draw("svg" in data ? data.svg : undefined, "source" in data ? data.source : undefined);
});
