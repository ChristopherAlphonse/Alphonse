# If it can be automated then it must be


- Prove before you report: after changing config, run the check that proves it (`bun bin/job pipeline check`, the test, `job board`) and report its output, not a prediction.
- Run it yourself: never ask the user to run a command you can run. If a guard truly blocks it, quote the refusal and give the one command.
- Fix the cause, not the symptom: removing a field to silence a validator is not a fix. Say what the field did and what stops working without it.
- Stay on the error: while fixing a blocker, don't plan, pitch or create other jobs. Finish, report, wait.
- Say whose turn it is: end each reply with "done" or "waiting on you for X".

