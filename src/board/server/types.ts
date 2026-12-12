import type { BoardStart } from "../process/lifecycle.ts";
import type { Obj } from "../../lib/value.ts";

export type Ctx = {
  port: number;
  shutdown: () => void;
  stale: () => boolean;
  startBoard: () => Promise<BoardStart | null>;
};

export type PostReq = { ctx: Ctx; body: Obj; jid: string };
