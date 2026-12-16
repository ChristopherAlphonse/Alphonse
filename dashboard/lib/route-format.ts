import type { Filter } from "@/store/types.ts";

export type Route = {
  board: string;
  job: string;
  file: string;
  filter: Filter;
  sessions: boolean;
};

const FILTERS: readonly Filter[] = ["all", "needs", "done"];
const PATH_AND_SEARCH = 2;

const isFilter = (value: string): value is Filter => FILTERS.some((filter) => filter === value);

export function formatRoute(route: Route): string {
  if (!route.board) {
    return "";
  }
  const parts = [route.board, route.job, route.job ? route.file : ""]
    .filter(Boolean)
    .map(encodeURIComponent);
  const query = new URLSearchParams();
  if (route.filter !== "all") {
    query.set("show", route.filter);
  }
  if (route.sessions) {
    query.set("sessions", "");
  }
  const tail = query.toString().replace("sessions=", "sessions");
  return `#/${parts.join("/")}${tail ? `?${tail}` : ""}`;
}

export function parseRoute(hash: string): Route {
  const [path = "", search = ""] = hash.replace(/^#\/?/, "").split("?", PATH_AND_SEARCH);
  const [board = "", job = "", file = ""] = path.split("/").map((part) => {
    try {
      return decodeURIComponent(part);
    } catch {
      return "";
    }
  });
  const query = new URLSearchParams(search);
  const show = query.get("show") ?? "all";
  return {
    board,
    job,
    file: job ? file : "",
    filter: isFilter(show) ? show : "all",
    sessions: query.has("sessions"),
  };
}

export function isNewPlace(from: Route, to: Route): boolean {
  return (
    from.board !== to.board ||
    from.job !== to.job ||
    from.file !== to.file ||
    from.sessions !== to.sessions
  );
}
