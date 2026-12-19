# Glossary

This page defines the terms used across the Alphonse guide, from job and stage to seal and handoff.

| Term          | Meaning                                                                                                                                                                   |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Job           | One unit of work (a feature, a review or a prove run) with its own folder, worktree and stage.                                                                            |
| Stage / node  | One step of a workflow, run by one fresh agent, defined in `nodes/*.json`.                                                                                                |
| Gate          | The engine step that runs the project’s checks and records `GATE`, `TREE` and `REASON`.                                                                                   |
| Harness       | The agent CLI that runs stages: Claude Code, OpenCode or Kiro.                                                                                                            |
| Orchestrator  | The user’s interactive agent session that creates jobs and starts the loop; it does no stage work.                                                                        |
| Tick / loop   | The unattended driver that runs stage passes. One tick is one round: read the queue, run what can run, advance, sleep. See [The tick loop](tick-loop.md).                 |
| flock         | The POSIX file lock Alphonse uses so only one process changes a piece of state at a time. The OS releases it when the holder exits. See [Locking with flock](locking.md). |
| Board         | The local web UI where humans see jobs and make decisions.                                                                                                                |
| Parked        | A job moved to `needs-human` because of a failure, a block or an integrity mismatch.                                                                                      |
| Round         | One build-and-gate cycle; `max_rounds` limits them.                                                                                                                       |
| Oracle        | The existing tests, treated as the judge that an agent must not weaken.                                                                                                   |
| Fingerprint   | The git tree id of the worktree at gate time.                                                                                                                             |
| Seal          | The recorded device, inode and size of `audit.log`, used to detect replacement or truncation.                                                                             |
| Standing rule | A user rule added to every stage prompt in a project.                                                                                                                     |
| Brief         | A user note for one stage of one job.                                                                                                                                     |
| Handoff       | In the browser skill, giving a tab back to the human for sign-in or payment until they finish.                                                                            |
