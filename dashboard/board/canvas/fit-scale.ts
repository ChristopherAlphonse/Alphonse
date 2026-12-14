import { MIN_ZOOM } from "@/store/state.ts";

const CANVAS_HORIZONTAL_PADDING = 56;

const CANVAS_VERTICAL_PADDING = 200;

interface Size {
  width: number;
  height: number;
}

export function fitScale(canvas: Size, content: Size): number {
  if (content.width <= 0 || content.height <= 0) {
    return 1;
  }
  const fit = Math.min(
    1,
    (canvas.width - CANVAS_HORIZONTAL_PADDING) / content.width,
    (canvas.height - CANVAS_VERTICAL_PADDING) / content.height,
  );
  return Math.max(MIN_ZOOM, fit);
}
