type Point = [left: number, top: number];

const DEFAULT_CORNER_RADIUS = 12;
const ELBOW_OFFSET = 28;
const MIN_ROUTE_SEGMENT_LENGTH = 1;
const PORT_RADIUS = 4.5;
const SVG_PATH_DATA = "d";
const SVG_RADIUS = "r";

interface Bounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const HALF = 0.5;

const half = (length: number): number => length * HALF;
const midpoint = (from: number, to: number): number => half(from + to);

function pointAt(points: readonly Point[], index: number): Point {
  const point = points[index];
  if (point === undefined) {
    throw new RangeError(`no point at index ${index}`);
  }
  return point;
}

function routeWithRoundedCorners(
  points: readonly [Point, ...Point[]],
  radius = DEFAULT_CORNER_RADIUS,
): string {
  const [[startX, startY]] = points;
  let pathData = `M${startX},${startY}`;
  for (let pointIndex = 1; pointIndex < points.length - 1; pointIndex++) {
    const [previousX, previousY] = pointAt(points, pointIndex - 1);
    const [cornerX, cornerY] = pointAt(points, pointIndex);
    const [nextX, nextY] = pointAt(points, pointIndex + 1);
    const incomingLength =
      Math.hypot(cornerX - previousX, cornerY - previousY) || MIN_ROUTE_SEGMENT_LENGTH;
    const outgoingLength = Math.hypot(nextX - cornerX, nextY - cornerY) || MIN_ROUTE_SEGMENT_LENGTH;
    const cornerRadius = Math.min(radius, half(incomingLength), half(outgoingLength));
    pathData += ` L${cornerX - ((cornerX - previousX) / incomingLength) * cornerRadius},${cornerY - ((cornerY - previousY) / incomingLength) * cornerRadius} Q${cornerX},${cornerY} ${cornerX + ((nextX - cornerX) / outgoingLength) * cornerRadius},${cornerY + ((nextY - cornerY) / outgoingLength) * cornerRadius}`;
  }
  const [lastX, lastY] = pointAt(points, points.length - 1);
  return `${pathData} L${lastX},${lastY}`;
}

export function drawWires(svg: HTMLElement, lanes: HTMLElement, scale: number): void {
  const base = lanes.getBoundingClientRect();
  const svgNamespace = "http://www.w3.org/2000/svg";
  const relativeBounds = (rect: DOMRect): Bounds => ({
    left: (rect.left - base.left) / scale,
    right: (rect.right - base.left) / scale,
    top: (rect.top - base.top) / scale,
    bottom: (rect.bottom - base.top) / scale,
  });
  const wireShapes: SVGElement[] = [];
  const createSvgElement = <Tag extends keyof SVGElementTagNameMap>(
    tag: Tag,
    attributes: Record<string, string>,
    className: string,
  ): SVGElementTagNameMap[Tag] => {
    const element = document.createElementNS(svgNamespace, tag);
    for (const [name, value] of Object.entries(attributes)) {
      element.setAttribute(name, value);
    }
    element.setAttribute("class", className);
    return element;
  };
  for (const stageRow of document.querySelectorAll<HTMLElement>(".nodes")) {
    const stageNodes = [...stageRow.children].filter(
      (child): child is HTMLElement => child instanceof HTMLElement,
    );
    for (let nodeIndex = 0; nodeIndex + 1 < stageNodes.length; nodeIndex++) {
      const fromNode = stageNodes[nodeIndex];
      const toNode = stageNodes[nodeIndex + 1];
      if (fromNode === undefined || toNode === undefined) {
        continue;
      }
      const fromBounds = relativeBounds(fromNode.getBoundingClientRect());
      const toBounds = relativeBounds(toNode.getBoundingClientRect());
      const isLit = fromNode.classList.contains("lit") ? " lit" : "";
      const fromCenterY = midpoint(fromBounds.top, fromBounds.bottom);
      const toCenterY = midpoint(toBounds.top, toBounds.bottom);
      const wrapsBelow = toBounds.top > fromBounds.bottom;
      const wireRoute: readonly [Point, ...Point[]] = wrapsBelow
        ? [
            [fromBounds.right, fromCenterY],
            [fromBounds.right + ELBOW_OFFSET, fromCenterY],
            [fromBounds.right + ELBOW_OFFSET, midpoint(fromBounds.bottom, toBounds.top)],
            [toBounds.left - ELBOW_OFFSET, midpoint(fromBounds.bottom, toBounds.top)],
            [toBounds.left - ELBOW_OFFSET, toCenterY],
            [toBounds.left, toCenterY],
          ]
        : [
            [fromBounds.right, fromCenterY],
            [midpoint(fromBounds.right, toBounds.left), fromCenterY],
            [midpoint(fromBounds.right, toBounds.left), toCenterY],
            [toBounds.left, toCenterY],
          ];
      wireShapes.push(
        createSvgElement(
          "path",
          { [SVG_PATH_DATA]: routeWithRoundedCorners(wireRoute) },
          `wire${isLit}`,
        ),
      );
      const [firstPoint] = wireRoute;
      for (const [endpointX, endpointY] of [firstPoint, pointAt(wireRoute, wireRoute.length - 1)]) {
        wireShapes.push(
          createSvgElement(
            "circle",
            { cx: String(endpointX), cy: String(endpointY), [SVG_RADIUS]: String(PORT_RADIUS) },
            `port${isLit}`,
          ),
        );
      }
    }
  }
  svg.setAttribute("width", String(base.width / scale));
  svg.setAttribute("height", String(base.height / scale));
  svg.replaceChildren(...wireShapes);
}
