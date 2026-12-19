type MermaidLibrary = {
  initialize(config: object): void;
  render(id: string, source: string): Promise<{ svg: string }>;
};

const MAX_DIAGRAM_SOURCE_LENGTH = 50_000;
const DECLARATION_PATTERN = /<!(?:DOCTYPE|ENTITY)/i;
const LINK_ATTRIBUTES = new Set(["href", "xlink:href", "src"]);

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
      library.initialize({ startOnLoad: false, securityLevel: "strict", theme: "default" });
      resolve(library);
    };
    scriptElement.onerror = () =>
      reject(new Error("the Mermaid library is not available, so diagrams stay as code"));
    document.head.append(scriptElement);
  });
}

function reportToParent(message: object): void {
  parent.postMessage(message, "*");
}

// The markup may come from the parent's cache, so parse it as SVG and drop anything that can run script.
function showDiagram(svgMarkup: string): void {
  if (DECLARATION_PATTERN.test(svgMarkup)) {
    throw new Error("the diagram declares entities, which are not allowed");
  }
  const svg = new DOMParser().parseFromString(svgMarkup, "image/svg+xml").documentElement;
  if (svg.localName !== "svg") {
    throw new Error("the diagram is not valid SVG");
  }
  for (const element of svg.querySelectorAll("script, foreignObject")) {
    element.remove();
  }
  for (const element of [svg, ...svg.querySelectorAll("*")]) {
    for (const { name } of Array.from(element.attributes)) {
      const isHandler = name.startsWith("on");
      const isExternalLink =
        LINK_ATTRIBUTES.has(name.toLowerCase()) && !element.getAttribute(name)?.startsWith("#");
      if (isHandler || isExternalLink) {
        element.removeAttribute(name);
      }
    }
  }
  document.body.replaceChildren(document.importNode(svg, true));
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
