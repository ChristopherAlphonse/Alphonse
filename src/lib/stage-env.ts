/**
 * Names the stage an agent runs, or `probe` for the permission check. `tick` sets it on every agent
 * it starts, so a command can tell a loop pass from a person's own session. An agent can change its
 * own environment, so it may only decide what a session is shown, never what it is allowed to do.
 */
export const STAGE_VARIABLE = "ALPHONSE_STAGE";

/** The stage of the pass this process runs in, or an empty string outside one. */
export const currentStage = (): string => process.env[STAGE_VARIABLE] ?? "";
