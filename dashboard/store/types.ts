export type GateVerdict = "PASS" | "FAIL";
export type ReviewVerdict = "PASS" | "CHANGES";
export type ReportField = "FINDINGS" | "BLOCKERS" | "STATUS" | "POTENTIAL" | "ASSESSMENT";

export interface Needs {
  action: string;
  fileSummary: string;
  why: string;
  todo: string;
}

export interface ReviewRange {
  baseRef: string;
  headRef: string;
  base: string;
  head: string;
}

export interface Activity {
  ts: string;
  text: string;
}

interface JobFields {
  id: string;
  title: string;
  // Stage ids include custom stages from pipeline.json, so this stays a string.
  stage: string;
  round?: number | undefined;
  roundLimit?: number | undefined;
  reviewers: string[];
  stack: string[];
  briefs?: Record<string, string> | undefined;
  stageSkill: string;
  branch: string | null;
  worktree: string | null;
  repo?: string | null;
  commit?: string | null;
  tip?: string | null;
  note: string;
  review?: ReviewRange | undefined;
  activity?: Activity[];
  parkedFrom?: string | undefined;
  progress?: [completedCount: number, totalCount: number] | undefined;
  report: Partial<Record<ReportField, string>>;
  gate?: GateVerdict | undefined;
  reviews: Record<string, ReviewVerdict | null>;
  files: string[];
  canApprove?: boolean | undefined;
  canCommit?: boolean | undefined;
  canRestoreAudit?: boolean | undefined;
  canRetry?: boolean | undefined;
  canUnblock?: boolean | undefined;
  canReview?: boolean | undefined;
  canPost?: boolean | undefined;
  canOpenPr?: boolean | undefined;
  openPrPending?: boolean | undefined;
  prUrl?: string | undefined;
  prState?: string | undefined;
  postState?: string | undefined;
  reviewJob?: string | undefined;
  spent?: string | undefined;
}

export interface WaitingJob extends JobFields {
  needs: Needs;
  needsHuman: true;
}

interface RunningJob extends JobFields {
  needs: null;
  needsHuman: false;
}

export type Job = WaitingJob | RunningJob;

export interface Stage {
  id: string;
  label: string;
  blurb: string;
}

export interface Proposal {
  operations: string[];
  stageOrderByBoard: Record<string, string[]>;
  changedStageIds: string[];
  isStale: boolean;
}

export interface StagesPayload {
  stageOrder: string[];
  customStages: Record<string, { label: string; blurb: string }>;
  proposal: Proposal | null;
}

export type Filter = "all" | "needs" | "done";

export interface BoardDefinition {
  id: string;
  label: string;
  blurb: string;
  icon: string;
  stages: Stage[];
  lane: string;
  columns: number;
  homeStage: string;
  doneLabel: string;
  intro: string;
  kind: string;
  stats: (job: Job) => [string | number, string][];
  place: (job: Job) => string | null;
  humanActionPath: (job: Job) => string;
  statusBits: (job: Job) => { text: string; cls?: string }[][];
}

export interface BoardView {
  definition: BoardDefinition;
  jobs: Job[];
  openId: string | null;
  filter: Filter;
  zoomOverride: number | null;
  payloadSignature: string;
  session: string;
  builtInStages: Stage[];
  proposal: Proposal | null;
}
