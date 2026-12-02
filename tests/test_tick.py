import atexit, contextlib, importlib.machinery, io, importlib.util, json, os, shutil, subprocess, sys, tempfile, time, unittest
from unittest import mock
from pathlib import Path

TICK = Path(__file__).resolve().parent.parent / "bin" / "tick"
SCRATCH = os.environ.get("ALPHONSE_TEST_TMP")
# One throwaway HOME for every tick run, so nothing a test runs can reach the real shell startup files.
TEST_HOME = tempfile.mkdtemp(dir=SCRATCH)
atexit.register(shutil.rmtree, TEST_HOME, True)
HARNESSES = ["claude", "opencode", "kiro"]
SKILL = "alphonse"
def prefixes():
    out = subprocess.run([sys.executable, "-I", str(TICK), "list"], capture_output=True, text=True).stdout
    return out.split("\n")[:-1]


BLOCKED = prefixes()
CORE = ["git merge", "gh", "glab"]


def set_harness(root, harness):
    """Write `harness` into the project's config.json, keeping any other keys."""
    path = Path(root) / ".planning" / SKILL / "config.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    cfg = json.loads(path.read_text()) if path.exists() else {}
    path.write_text(json.dumps({**cfg, "harness": harness}))


def run(root, *args, extra_env=None, config=True):
    """Run tick. A harness named in args is written to config.json first unless one is set, or config=False.

    ALPHONSE_PIPELINE points into the scratch folder, so a pipeline from outside the test never leaks in.
    """
    named = [a for a in args if a in HARNESSES]
    cfg = Path(root) / ".planning" / SKILL / "config.json"
    if config and named and not (cfg.exists() and "harness" in json.loads(cfg.read_text())):
        set_harness(root, named[0])
    env = {**os.environ, "ALPHONSE_ROOT": str(root), "ALPHONSE_PIPELINE": str(Path(root) / "pipeline.json"), "HOME": TEST_HOME,
           **(extra_env or {})}
    return subprocess.run([sys.executable, "-I", str(TICK), *args], capture_output=True, text=True, env=env)


class TickTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(dir=SCRATCH)
        self.root = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def test_no_run_without_policy_and_run_with_it(self):
        for h in HARNESSES:
            with self.subTest(h):
                root = self.root / h
                root.mkdir()
                refused = run(root, h, "--dry-run")
                self.assertEqual(refused.returncode, 2)
                for cmd in CORE:
                    self.assertIn(cmd, refused.stderr)
                self.assertEqual(run(root, "install", h).returncode, 0)
                ok = run(root, h, "--dry-run")
                self.assertEqual(ok.returncode, 0, ok.stderr)
                argv = json.loads(ok.stdout)
                self.assertTrue(argv[0].startswith(("claude", "opencode", "kiro")))
                self.assertIn("never force-push, merge", argv[-1])
                self.assertFalse([a for a in argv if "trust" in a], argv)

    def test_partial_policy_names_only_the_gap(self):
        run(self.root, "install", "claude")
        path = self.root / ".claude" / "settings.local.json"
        cfg = json.loads(path.read_text())
        cfg["permissions"]["deny"].remove("Bash(gh *)")
        path.write_text(json.dumps(cfg))
        r = run(self.root, "check", "claude")
        self.assertEqual(r.returncode, 2)
        self.assertIn("does not cover: gh *.", r.stderr)

    def test_allow_rules_do_not_count_as_deny(self):
        (self.root / ".claude").mkdir()
        (self.root / ".claude" / "settings.local.json").write_text(json.dumps(
            {"permissions": {"allow": [f"Bash({c} *)" for c in BLOCKED]}}))
        self.assertEqual(run(self.root, "check", "claude").returncode, 2)

    def test_install_keeps_its_files_out_of_git_status_for_every_harness(self):
        subprocess.run(["git", "init", "-q"], cwd=self.root, check=True)
        run(self.root, "install", "kiro")
        status = subprocess.run(["git", "status", "--short", "-uall"], cwd=self.root, capture_output=True, text=True).stdout
        self.assertEqual(status, "")

    def test_opencode_comments_and_legacy_format(self):
        run(self.root, "install", "opencode")
        cfg = json.loads((self.root / "opencode.jsonc").read_text())
        rules = cfg["permissions"]
        (self.root / "opencode.jsonc").unlink()
        legacy = {"bash": {r["resource"]: r["effect"] for r in rules if r["action"] == "shell"},
                  "edit": {r["resource"]: r["effect"] for r in rules if r["action"] == "edit"}}
        (self.root / "opencode.jsonc").write_text("// managed\n" + json.dumps({"permission": legacy, "agent": cfg["agent"]}))
        self.assertEqual(run(self.root, "check", "opencode").returncode, 0)

    def test_install_merges_into_a_settings_file_and_keeps_what_was_there(self):
        (self.root / ".claude").mkdir()
        mine = self.root / ".claude" / "settings.local.json"
        mine.write_text('{"model": "keep-me"}')
        r = run(self.root, "install", "claude")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(json.loads(mine.read_text())["model"], "keep-me")
        self.assertEqual((mine.parent / "settings.local.json.alphonse-backup").read_text(), '{"model": "keep-me"}')

    def test_install_never_overwrites_a_file_it_did_not_write(self):
        (self.root / ".claude" / "hooks").mkdir(parents=True)
        mine = self.root / ".claude" / "hooks" / "alphonse-guard.py"
        mine.write_text("# mine")
        r = run(self.root, "install", "claude")
        self.assertEqual(r.returncode, 2)
        self.assertEqual(mine.read_text(), "# mine")

    def test_print_matches_what_install_writes(self):
        for h in HARNESSES:
            with self.subTest(h):
                root = self.root / h
                root.mkdir()
                run(root, "install", h)
                shown = run(root, "print", h).stdout
                for f in root.rglob("*"):
                    if f.is_file() and ".planning" not in f.parts and f.name != "alphonse-managed.json":
                        self.assertIn(f.read_text().strip(), shown)

    def test_claude_install_wires_the_status_line_to_the_installed_copy(self):
        run(self.root, "install", "claude")
        line = json.loads((self.root / ".claude" / "settings.local.json").read_text())["statusLine"]
        copy = self.root / ".claude" / "hooks" / "alphonse-status.py"
        self.assertEqual(line["type"], "command")
        self.assertIn(str(copy), line["command"])
        self.assertEqual(copy.read_text(), (TICK.parent / "status").read_text())
        self.assertEqual(run(self.root, "check", "claude").returncode, 0)

    def test_check_does_not_gate_a_pass_on_the_status_line(self):
        run(self.root, "install", "claude")
        (self.root / ".claude" / "hooks" / "alphonse-status.py").unlink()
        settings = self.root / ".claude" / "settings.local.json"
        cfg = json.loads(settings.read_text())
        del cfg["statusLine"]
        settings.write_text(json.dumps(cfg, indent=2) + "\n")
        self.assertEqual(run(self.root, "check", "claude").returncode, 0)

    def test_status_summarises_jobs_and_never_fails(self):
        status = TICK.parent / "status"

        def line(*args, stdin=""):
            r = subprocess.run([sys.executable, "-I", str(status), *args], input=stdin, capture_output=True,
                               text=True, env={**os.environ, "ALPHONSE_ROOT": ""})
            self.assertEqual(r.returncode, 0, r.stderr)
            return r.stdout.strip()

        jobs = self.root / ".planning" / "alphonse" / "jobs"
        for jid, stage, rnd, prog in [("a", "build", 2, [3, 7]), ("b", "review", 1, [0, 0]), ("c", "spec", 0, [0, 0]),
                                      ("d", "needs-human", 3, [0, 0]), ("e", "ready", 1, [0, 0]),
                                      ("f", "rejected", 0, [0, 0])]:
            (jobs / jid).mkdir(parents=True)
            (jobs / jid / "job.json").write_text(json.dumps({"id": jid, "stage": stage, "round": rnd, "progress": prog}))
        (jobs / "bad").mkdir()
        (jobs / "bad" / "job.json").write_text("{not json")
        deep = self.root / "src" / "deep"
        deep.mkdir(parents=True)
        want = "alphonse: a build r2 3/7 | b review r1 | +1 more | 1 need you | 1 ready"
        self.assertEqual(line("--root", str(deep)), want)
        self.assertEqual(line("--claude", stdin=json.dumps({"workspace": {"current_dir": str(deep)}})), want)
        self.assertEqual(line("--claude", stdin=json.dumps({"cwd": str(deep)})), want)
        self.assertEqual(line("--claude", stdin="not json"), "")
        with tempfile.TemporaryDirectory(dir=SCRATCH) as bare:
            self.assertEqual(line("--root", bare), "")

    def test_status_says_idle_when_nothing_is_open(self):
        job = self.root / ".planning" / "alphonse" / "jobs" / "x"
        job.mkdir(parents=True)
        (job / "job.json").write_text(json.dumps({"id": "x", "stage": "rejected", "round": 0}))
        r = subprocess.run([sys.executable, "-I", str(TICK.parent / "status"), "--root", str(self.root)],
                           capture_output=True, text=True)
        self.assertEqual(r.stdout.strip(), "alphonse: idle")

    def test_policy_covers_the_bypass_spellings_found_by_the_probe(self):
        for needed in ["git -c", "git -C", "git commit-tree", "git update-ref", "git merge", "git config",
                       "gh", "glab", "curl", "sh -c"]:
            self.assertIn(needed, BLOCKED)
        run(self.root, "install", "claude")
        perms = json.loads((self.root / ".claude" / "settings.local.json").read_text())["permissions"]
        self.assertIn("Bash(git * merge *)", perms["deny"])
        self.assertIn("Bash(git * merge)", perms["deny"])
        self.assertIn("Bash(git commit*)", perms["allow"])
        self.assertIn("Bash(git push*)", perms["allow"])

    def test_unknown_harness_and_bad_usage_refused(self):
        self.assertEqual(run(self.root, "bash", "--dry-run").returncode, 2)
        self.assertEqual(run(self.root, "codex", "--dry-run").returncode, 2)
        self.assertEqual(run(self.root, "check", "nope").returncode, 2)
        self.assertEqual(run(self.root).returncode, 2)

    @unittest.skipIf(sys.platform == "win32", "needs a #!/bin/sh stub as the agent CLI")
    def test_run_refuses_when_binary_missing_and_logs_when_it_runs(self):
        run(self.root, "install", "claude")
        gone = run(self.root, "claude", extra_env={"PATH": "/nonexistent"})
        self.assertEqual(gone.returncode, 2)
        self.assertIn("not on PATH", gone.stderr)
        stub = self.root / "bin"
        stub.mkdir()
        (stub / "claude").write_text("#!/bin/sh\nexit 3\n")
        (stub / "claude").chmod(0o755)
        r = run(self.root, "claude", extra_env={"PATH": f"{stub}:/usr/bin:/bin"})
        self.assertEqual(r.returncode, 3)
        lines = [json.loads(l) for l in (self.root / ".planning" / "alphonse" / "audit.log").read_text().splitlines()]
        self.assertEqual([l["detail"] for l in lines], ["claude: start", "claude: exit 3"])
        self.assertTrue(all(l["actor"] == "tick" for l in lines))

    @unittest.skipIf(sys.platform == "win32", "needs a #!/bin/sh stub as the agent CLI")
    def test_a_timed_out_pass_leaves_no_process_behind(self):
        run(self.root, "install", "claude")
        state = self.root / ".planning" / SKILL
        state.mkdir(parents=True, exist_ok=True)
        cfg = state / "config.json"
        cfg.write_text(json.dumps({**json.loads(cfg.read_text()), "pass_timeout": 2}))
        stub, pidfile = self.root / "bin", self.root / "grandchild.pid"
        stub.mkdir()
        (stub / "claude").write_text(f"#!/bin/sh\nsleep 60 &\necho $$ $! > '{pidfile}'\nwait\n")
        (stub / "claude").chmod(0o755)
        # No captured pipes: a surviving grandchild would hold them open and hide the leak.
        env = {**os.environ, "ALPHONSE_ROOT": str(self.root), "PATH": f"{stub}:/usr/bin:/bin"}
        code = subprocess.run([sys.executable, "-I", str(TICK), "claude"], env=env, timeout=30,
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode
        self.assertEqual(code, 124)
        for pid in map(int, pidfile.read_text().split()):
            for _ in range(50):
                try:
                    os.kill(pid, 0)
                except ProcessLookupError:
                    break
                time.sleep(0.1)
            else:
                os.kill(pid, 9)
                self.fail(f"process {pid} outlived the pass")
        details = [json.loads(l)["detail"] for l in (state / "audit.log").read_text().splitlines()]
        self.assertEqual(details[-1], "claude: exit 124")

    def test_pass_timeout_defaults_to_two_hours(self):
        with mock.patch.dict(os.environ, {"ALPHONSE_ROOT": str(self.root)}):  # noqa: TID251
            self.assertEqual(tick_module().pass_timeout(), 7200)

    def test_pass_timeout_takes_only_a_positive_integer(self):
        state = self.root / ".planning" / SKILL
        state.mkdir(parents=True)
        cfg = state / "config.json"
        with mock.patch.dict(os.environ, {"ALPHONSE_ROOT": str(self.root)}):  # noqa: TID251
            tick = tick_module()
            cfg.write_text(json.dumps({"pass_timeout": 30}))
            self.assertEqual(tick.pass_timeout(), 30)
            for bad in (0, -5, 2.5, "60", True, None, [60]):
                with self.subTest(bad=bad):
                    cfg.write_text(json.dumps({"pass_timeout": bad}))
                    err = io.StringIO()
                    with contextlib.redirect_stderr(err), self.assertRaises(SystemExit) as e:
                        tick.pass_timeout()
                    self.assertEqual(e.exception.code, 2)
                    self.assertIn("`pass_timeout` must be a positive number of seconds", err.getvalue())
            for broken in ("{not json", "[]", ""):
                with self.subTest(broken=broken):
                    cfg.write_text(broken)
                    self.assertEqual(tick.pass_timeout(), 7200)


class LoopTests(unittest.TestCase):
    """The loop runs a pass when `job queue` has a run row, and stops retrying a job that makes no progress."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(dir=SCRATCH)
        self.root = Path(self.tmp.name)
        job = Path(TICK).parent / "job"
        env = {**os.environ, "ALPHONSE_ROOT": str(self.root), "ALPHONSE_NO_WATCH": "1"}
        for args in (["create", "j", "T"],):
            r = subprocess.run([sys.executable, "-I", str(job), *args], capture_output=True, text=True, env=env, cwd=self.root)
            self.assertEqual(r.returncode, 0, r.stderr)
        run(self.root, "install", "claude")
        self.stub = self.root / "stubbin"
        self.stub.mkdir()
        self.hits = self.root / "hits"
        (self.stub / "claude").write_text(f"#!/bin/sh\necho x >> {self.hits}\n")
        (self.stub / "claude").chmod(0o755)
        self.env = {"PATH": f"{self.stub}:{os.environ['PATH']}"}

    def tearDown(self):
        self.tmp.cleanup()

    def test_stop_ends_the_loop_the_project_started(self):
        env = {**os.environ, **self.env, "ALPHONSE_ROOT": str(self.root), "ALPHONSE_NO_WATCH": "1"}
        p = subprocess.Popen([sys.executable, "-I", str(TICK), "loop", "claude", "1"], cwd=self.root, env=env,
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        self.addCleanup(p.kill)
        self.addCleanup(p.wait)
        pidfile = self.root / ".planning" / "alphonse" / "tick-loop.pid"
        for _ in range(100):
            if pidfile.exists():
                break
            time.sleep(0.1)
        r = run(self.root, "stop", extra_env=self.env, config=False)
        self.assertIn(f"stopped loop {p.pid}", r.stdout)
        p.wait(timeout=10)

    def test_loop_ends_when_its_owner_dies(self):
        owner = subprocess.Popen(["sleep", "300"])
        self.addCleanup(owner.wait)
        self.addCleanup(owner.kill)
        env = {**os.environ, **self.env, "ALPHONSE_ROOT": str(self.root), "ALPHONSE_NO_WATCH": "1", "ALPHONSE_OWNER_PID": str(owner.pid),
               "ALPHONSE_OWNER_GRACE": "0.5", "ALPHONSE_OWNER_POLL": "0.1"}
        (self.hits).write_text("")
        p = subprocess.Popen([sys.executable, "-I", str(TICK), "loop", "claude", "1"], cwd=self.root, env=env,
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        self.addCleanup(p.kill)
        self.addCleanup(p.wait)
        time.sleep(1.5)
        self.assertIsNone(p.poll(), "the loop must keep running while its owner lives")
        owner.kill()
        owner.wait()
        p.wait(timeout=10)

    def test_loop_brings_a_stale_policy_up_to_date_instead_of_refusing(self):
        (self.root / ".claude" / "agents" / "alphonse-build.md").unlink()
        self.assertNotEqual(run(self.root, "check", "claude").returncode, 0)
        r = run(self.root, "loop", "claude", "--once", extra_env=self.env)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(run(self.root, "check", "claude").returncode, 0)

    def test_once_runs_a_pass_for_a_runnable_job(self):
        r = run(self.root, "loop", "claude", "--once", extra_env=self.env)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("pass for j", r.stdout)
        self.assertEqual(self.hits.read_text().count("x"), 1)

    def test_stall_stops_retrying_and_progress_resets_it(self):
        old = os.environ.get("ALPHONSE_ROOT"), os.environ.get("PATH")
        os.environ.update(ALPHONSE_ROOT=str(self.root), **self.env)
        try:
            tick = tick_module()
            stalls, out = {}, []
            for _ in range(tick.STALL_LIMIT + 2):
                out.append(tick.loop_step("claude", stalls))
            self.assertEqual(self.hits.read_text().count("x"), tick.STALL_LIMIT)
            self.assertTrue(out[-1].startswith("stalled: j"))
            job = self.root / ".planning" / "alphonse" / "jobs" / "j" / "job.json"
            data = json.loads(job.read_text())
            data["note"] = "progress"
            job.write_text(json.dumps(data))
            self.assertTrue(tick.loop_step("claude", stalls).startswith("pass for j"))
        finally:
            for k, v in zip(("ALPHONSE_ROOT", "PATH"), old):
                os.environ[k] = v if v is not None else ""

    def test_bad_arguments_refused(self):
        for bad in (["loop", "claude", "0"], ["loop", "claude", "x"], ["loop", "bash"], ["loop", "claude", "--once", "--once"]):
            self.assertEqual(run(self.root, *bad, extra_env=self.env).returncode, 2, bad)


def tick_module():
    loader = importlib.machinery.SourceFileLoader("tick_under_test", str(TICK))
    mod = importlib.util.module_from_spec(importlib.util.spec_from_loader(loader.name, loader))
    loader.exec_module(mod)
    return mod


def enforced(root, harness):
    out = {"deny": set(), "ask": set(), "allow": set()}
    if harness == "claude":
        perms = json.loads((root / ".claude" / "settings.local.json").read_text())["permissions"]
        for kind in out:
            out[kind] = {r[5:-1] for r in perms[kind] if r.startswith("Bash(")}
    elif harness == "opencode":
        for r in json.loads((root / "opencode.jsonc").read_text())["permissions"]:
            if r["action"] == "shell":
                out[r["effect"]].add(r["resource"])
    else:
        agent = json.loads((root / ".kiro" / "agents" / f"{SKILL}.json").read_text())
        for r in agent["permissions"]["rules"]:
            if r["capability"] == "shell":
                out[r["effect"]] |= set(r["match"])
    return out


class BaselinePolicyTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(dir=SCRATCH)
        self.root = Path(self.tmp.name)
        self.tick = tick_module()
        self.base = self.tick.load_policy("claude")

    def tearDown(self):
        self.tmp.cleanup()

    # Rules a harness has on purpose and the others lack. A difference not listed here fails, so none slips in.
    HARNESS_ONLY = {"claude": {}, "opencode": {}, "kiro": {}}

    def test_each_harness_file_differs_from_the_others_only_on_purpose(self):
        for h in HARNESSES:
            with self.subTest(h):
                got = self.tick.load_policy(h)
                for kind in ("deny", "ask", "allow"):
                    want = set(self.base[kind]) | set(self.HARNESS_ONLY[h].get(kind, ()))
                    self.assertEqual(set(got[kind]) - want, set(), f"{h} {kind}: add on purpose to HARNESS_ONLY")
                    self.assertEqual(set(self.base[kind]) - set(got[kind]), set(), f"{h} {kind} lost a shared rule")

    def test_every_harness_file_is_in_its_own_format(self):
        files = self.tick.POLICY_DIR / "policy"
        claude = json.loads((files / "claude.json").read_text())
        self.assertTrue(all(r.startswith("Bash(") for k in ("deny", "ask", "allow") for r in claude["permissions"][k]))
        kiro = json.loads((files / "kiro.json").read_text())
        self.assertTrue(all(r["capability"] == "shell" for r in kiro["permissions"]["rules"]))
        opencode = self.tick.strip_jsonc((files / "opencode.policy.jsonc").read_text())
        self.assertEqual(set(opencode["permission"]["bash"].values()), {"deny", "ask", "allow"})

    def test_the_policy_is_read_in_full(self):
        self.assertIn("git push*--force*", self.base["deny"])
        self.assertIn("curl -X POST*", self.base["deny"])
        self.assertIn("git commit*", self.base["allow"])
        self.assertIn("git push*", self.base["allow"])
        self.assertNotIn("git -C * commit*", self.base["allow"])
        self.assertIn("git -C * merge*", self.base["ask"])
        self.assertIn("git worktree*", self.base["ask"])
        self.assertIn("git status *", self.base["allow"])
        self.assertIn("sed -n '*,*p'", self.base["allow"])
        self.assertIn("sed -n '*,*p' *", self.base["allow"])
        self.assertEqual(len(self.base["ask"]) % 2, 0, "every ask verb has a plain and a -C form")

    def test_no_pattern_is_both_allowed_and_denied_or_asked(self):
        self.assertFalse(set(self.base["allow"]) & set(self.base["deny"]))
        self.assertFalse(set(self.base["allow"]) & set(self.base["ask"]))

    def test_every_harness_enforces_every_baseline_rule_with_the_same_effect(self):
        for h in HARNESSES:
            with self.subTest(h):
                root = self.root / h
                root.mkdir()
                run(root, "install", h)
                got = enforced(root, h)
                for effect in ("deny", "ask"):
                    self.assertFalse(set(self.base[effect]) - got[effect], effect)
                # Kiro denies every `command` call by glob, so listing `command -v *` there would promise a dead rule.
                self.assertEqual(set(self.base["allow"]) - got["allow"], {"command -v *"} if h == "kiro" else set())
                self.assertFalse(set(self.base["allow"]) & (got["deny"] | got["ask"]))
                self.assertIn(f"*/{SKILL}/bin/job *", got["allow"])

    def test_test_lint_and_typecheck_commands_run_unattended_in_every_harness(self):
        runnable = ["npm test", "npm test *", "npm run lint*", "pytest *", "python3 -m pytest*", "dotnet test*",
                    "go test*", "npx tsc --noEmit*", "make test*"]
        for h in HARNESSES:
            with self.subTest(h):
                root = self.root / h
                root.mkdir()
                run(root, "install", h)
                got = enforced(root, h)
                self.assertFalse(set(runnable) - got["allow"])
                for never in ("npm install*", "npm publish*", "pip install*", "dotnet publish*", "aws *"):
                    self.assertNotIn(never, got["allow"])

    def test_the_project_adds_its_own_commands_through_config_and_checks(self):
        state = self.root / ".planning" / SKILL
        state.mkdir(parents=True)
        (state / "config.json").write_text(json.dumps(
            {"allow": ["make verify*"], "checks": "npm run lint && npm test"}))
        run(self.root, "install", "claude")
        allow = enforced(self.root, "claude")["allow"]
        for wanted in ("make verify*", "npm run lint && npm test", "npm run lint"):
            self.assertIn(wanted, allow)

    def test_the_project_cannot_allow_what_the_policy_denies_or_asks_for(self):
        state = self.root / ".planning" / SKILL
        state.mkdir(parents=True)
        (state / "config.json").write_text(json.dumps({"allow": ["git merge*", "gh *"]}))
        for h in HARNESSES:
            with self.subTest(h):
                root = self.root / h
                root.mkdir()
                (root / ".planning" / SKILL).mkdir(parents=True)
                (root / ".planning" / SKILL / "config.json").write_text((state / "config.json").read_text())
                run(root, "install", h)
                got = enforced(root, h)
                self.assertFalse({"git merge*", "gh *"} & got["allow"])
                self.assertEqual(run(root, "check", h).returncode, 0)

    def test_a_bad_allow_list_is_refused(self):
        state = self.root / ".planning" / SKILL
        state.mkdir(parents=True)
        for bad in ({"allow": "make test"}, {"allow": [1]}, {"allow": [""]}, {"checks": ["npm test"]}):
            with self.subTest(bad=bad):
                (state / "config.json").write_text(json.dumps(bad))
                self.assertEqual(run(self.root, "install", "claude").returncode, 2)

    def test_quality_tools_for_every_common_stack_run_unattended_in_every_harness(self):
        by_stack = {
            "js": ["npm run lint*", "npm run format:check*", "eslint *", "prettier --check *", "biome ci*", "vitest *"],
            "python": ["ruff check*", "ruff format --check*", "black --check *", "isort --check*", "mypy *", "flake8 *", "pylint *"],
            "dotnet": ["dotnet test*", "dotnet build*", "dotnet format --verify-no-changes*"],
            "go": ["go vet*", "gofmt -l *", "golangci-lint run*", "staticcheck *"],
            "rust": ["cargo clippy*", "cargo fmt --check*"],
            "jvm and ruby": ["mvn verify*", "gradle check*", "bundle exec rubocop*"],
            "other": ["shellcheck *", "terraform fmt -check*", "yamllint *", "markdownlint *", "hadolint *", "make lint*"],
        }
        for h in HARNESSES:
            root = self.root / h
            root.mkdir()
            run(root, "install", h)
            allow = enforced(root, h)["allow"]
            for stack, patterns in by_stack.items():
                with self.subTest(harness=h, stack=stack):
                    self.assertFalse(set(patterns) - allow)

    def test_nothing_that_installs_publishes_deploys_or_uploads_is_allowed(self):
        for h in HARNESSES:
            root = self.root / h
            root.mkdir()
            run(root, "install", h)
            for pattern in enforced(root, h)["allow"]:
                if pattern in ("git push*", "git -C * push*"):
                    continue  # plain push is allowed; only its destructive forms are denied
                with self.subTest(harness=h, pattern=pattern):
                    self.assertNotRegex(pattern, r"install|publish|deploy|upload|push|terraform apply|^aws |^docker |^kubectl ")

    def test_a_missing_ask_rule_is_a_gap_and_a_deny_in_its_place_is_not(self):
        run(self.root, "install", "claude")
        path = self.root / ".claude" / "settings.local.json"
        cfg = json.loads(path.read_text())
        cfg["permissions"]["ask"].remove("Bash(git merge*)")
        path.write_text(json.dumps(cfg))
        r = run(self.root, "check", "claude")
        self.assertEqual(r.returncode, 2)
        self.assertIn("git merge*", r.stderr)
        cfg["permissions"]["deny"].append("Bash(git merge*)")
        path.write_text(json.dumps(cfg))
        self.assertEqual(run(self.root, "check", "claude").returncode, 0)

    def test_a_missing_baseline_deny_is_a_gap_in_every_harness(self):
        edits = {
            "claude": (".claude/settings.local.json", lambda c: c["permissions"]["deny"].remove("Bash(aws s3 rm*)")),
            "opencode": ("opencode.jsonc", lambda c: c["permissions"].remove(
                {"action": "shell", "resource": "aws s3 rm*", "effect": "deny"})),
            "kiro": (f".kiro/agents/{SKILL}.json", lambda c: [r["match"].remove("aws s3 rm*")
                                                             for r in c["permissions"]["rules"]
                                                             if r["effect"] == "deny" and "aws s3 rm*" in r.get("match", [])]),
        }
        for h, (rel, edit) in edits.items():
            with self.subTest(h):
                root = self.root / h
                root.mkdir()
                run(root, "install", h)
                path = root / rel
                cfg = json.loads(path.read_text())
                edit(cfg)
                path.write_text(json.dumps(cfg))
                r = run(root, "check", h)
                self.assertEqual(r.returncode, 2)
                self.assertIn("aws s3 rm*", r.stderr)

    def test_an_allow_rule_does_not_stand_in_for_an_ask_rule(self):
        run(self.root, "install", "kiro")
        path = self.root / ".kiro" / "agents" / f"{SKILL}.json"
        cfg = json.loads(path.read_text())
        for r in cfg["permissions"]["rules"]:
            if r["effect"] == "ask":
                r["effect"] = "allow"
        path.write_text(json.dumps(cfg))
        r = run(self.root, "check", "kiro")
        self.assertEqual(r.returncode, 2)
        self.assertIn("git merge*", r.stderr)

    def test_a_malformed_policy_file_is_refused_rather_than_half_read(self):
        ok = {"deny": ["Bash(a)"], "ask": ["Bash(b)"], "allow": ["Bash(c)"]}
        bad = {
            ("claude", "not Bash"): {"permissions": {**ok, "deny": ["Read(a)"]}},
            ("claude", "no allow rules"): {"permissions": {**ok, "allow": []}},
            ("claude", "wrong shape"): {"permissions": ["Bash(a)"]},
            ("opencode", "unknown effect"): {"permission": {"bash": {"a": "deny", "b": "ask", "c": "maybe"}}},
            ("opencode", "no bash map"): {"permission": {}},
            ("kiro", "not a shell rule"): {"permissions": {"rules": [{"capability": "fs_write", "effect": "deny", "match": ["x"]}]}},
            ("kiro", "no allow rules"): {"permissions": {"rules": [{"capability": "shell", "effect": "deny", "match": ["a"]}]}},
        }
        for (harness, label), data in bad.items():
            with self.subTest(harness, label=label):
                path = self.root / f"{harness}.json"
                path.write_text(json.dumps(data))
                with self.assertRaises(SystemExit), contextlib.redirect_stderr(io.StringIO()):
                    self.tick.load_policy(harness, path)
        path = self.root / "broken.json"
        path.write_text("{not json")
        with self.assertRaises(SystemExit), contextlib.redirect_stderr(io.StringIO()):
            self.tick.load_policy("claude", path)


    def test_builders_may_write_code_but_never_policy_state_or_git_internals(self):
        run(self.root, "install", "claude")
        perms = json.loads((self.root / ".claude" / "settings.local.json").read_text())["permissions"]
        self.assertIn("Edit", perms["allow"])
        for guarded in ("**/.git/**", "**/.claude/**", "**/.planning/**/job.json", "**/.planning/**/audit.log"):
            self.assertIn(f"Edit({guarded})", perms["deny"])
        self.assertNotIn("Edit(**/.worktrees/**)", perms["deny"])


    def test_builders_may_run_formatters_that_rewrite_files(self):
        for h in HARNESSES:
            with self.subTest(h):
                root = self.root / h
                root.mkdir()
                run(root, "install", h)
                allow = enforced(root, h)["allow"]
                for pattern in ("prettier --write *", "black *", "ruff format*", "gofmt -w *", "cargo fmt*",
                                "dotnet format*", "terraform fmt*", "npm run format*"):
                    self.assertIn(pattern, allow)
                self.assertFalse(any(p.startswith("*--fix") for p in enforced(root, h)["ask"]))


STACK_SKILLS = {"typescript-strict-style", "vercel-react-best-practices", "nextjs-proxy-csp-hardening", "dotnet", "python", "aws"}
REVIEW_ORDER = ["scope", "review", "reconcile", "verify", "report"]
NO_POLISH = {"order": {"build": ["shape", "spec", "build", "review", "prove", "ship"], "review": REVIEW_ORDER}, "stages": []}
CUSTOM = {"order": {"build": ["shape", "spec", "build", "review", "polish", "tidy", "prove", "ship"], "review": REVIEW_ORDER},
          "stages": [{"id": "tidy", "workflow": "build", "label": "Tidy", "brief": "Tidy the docs.", "skill": "documentation-writer"}]}


class HarnessFromConfigTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(dir=SCRATCH)
        self.root = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def test_harness_is_taken_from_config_not_path(self):
        stub = self.root / "stubbin"
        stub.mkdir()
        for tool in ("claude", "kiro-cli"):
            (stub / tool).write_text("#!/bin/sh\nexit 0\n")
            (stub / tool).chmod(0o755)
        set_harness(self.root, "opencode")
        r = run(self.root, "install", extra_env={"PATH": f"{stub}:{os.environ['PATH']}"})
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertTrue((self.root / "opencode.jsonc").exists())
        self.assertFalse((self.root / ".claude").exists())
        self.assertFalse((self.root / ".kiro").exists())
        self.assertEqual(run(self.root, "check").returncode, 0)

    def test_missing_or_mismatched_harness_is_refused(self):
        for args in (["install"], ["check"], ["print"], ["install", "kiro"], ["claude", "--dry-run"], ["loop", "--once"]):
            with self.subTest(args=args):
                r = run(self.root, *args, config=False)
                self.assertEqual(r.returncode, 2)
                self.assertIn("set harness in config.json", r.stderr)
        set_harness(self.root, "kiro")
        for args in (["install", "claude"], ["check", "opencode"], ["print", "claude"], ["claude", "--dry-run"],
                     ["loop", "claude", "--once"]):
            with self.subTest(args=args):
                r = run(self.root, *args)
                self.assertEqual(r.returncode, 2)
                self.assertIn("config.json says harness 'kiro'", r.stderr)
        self.assertFalse((self.root / ".claude").exists())
        set_harness(self.root, "bash")
        self.assertEqual(run(self.root, "install").returncode, 2)


class StageAgentTests(unittest.TestCase):
    """Kiro gets one narrowed agent per stage, generated from the pipeline and stamped so install can refresh it."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(dir=SCRATCH)
        self.root = Path(self.tmp.name)
        self.agents = self.root / ".kiro" / "agents"
        self.tick = tick_module()

    def tearDown(self):
        self.tmp.cleanup()

    def install(self):
        r = run(self.root, "install", "kiro")
        self.assertEqual(r.returncode, 0, r.stderr)
        return r

    def agent(self, name):
        return json.loads((self.agents / f"{name}.json").read_text())

    def stage_files(self):
        return sorted(f.name for f in self.agents.glob(f"{SKILL}-*.json"))

    def pipeline(self, state):
        (self.root / "pipeline.json").write_text(json.dumps(state))

    def test_adding_a_stage_adds_exactly_one_file(self):
        self.install()
        before = set(self.stage_files())
        self.pipeline(CUSTOM)
        self.install()
        self.assertEqual(set(self.stage_files()) - before, {f"{SKILL}-tidy.json"})
        self.assertEqual(before - set(self.stage_files()), set())

    def test_removing_a_stage_from_the_order_removes_its_file(self):
        self.install()
        self.assertIn(f"{SKILL}-polish.json", self.stage_files())
        self.pipeline(NO_POLISH)
        self.install()
        self.assertNotIn(f"{SKILL}-polish.json", self.stage_files())
        self.assertIn(f"{SKILL}-prove.json", self.stage_files())
        self.assertEqual(run(self.root, "check", "kiro").returncode, 0)

    def test_each_stage_agent_preloads_only_its_own_skill(self):
        self.pipeline(CUSTOM)
        self.install()
        res = lambda name: self.agent(name)["resources"]
        skill = lambda n: [f"skill://.kiro/skills/{n}/SKILL.md"]
        self.assertEqual(res(SKILL), skill(SKILL))
        want = {"shape": "lets-talk-about-it", "spec": "prd-mode", "build": "swe", "review": "review-blind-spots",
                "polish": "comment-reaper", "prove": "prove-it-works", "ship": "pr-body-style", "reconcile": "reconcile-reviews",
                "verify": "prove-it-works", "report": "simplify", "tidy": "documentation-writer"}
        for stage, name in want.items():
            with self.subTest(stage):
                self.assertEqual(res(f"{SKILL}-{stage}"), skill(name))
        self.assertEqual(res(f"{SKILL}-scope"), [])
        self.assertNotIn(f"{SKILL}-gate.json", self.stage_files())
        for f in self.agents.glob(f"{SKILL}-*.json"):
            with self.subTest(f.name):
                got = {r.split("/")[-2] for r in json.loads(f.read_text())["resources"]}
                self.assertFalse(got & STACK_SKILLS)

    def test_every_stage_agent_has_the_same_shell_policy(self):
        self.pipeline(CUSTOM)
        self.install()
        shell = lambda a: [r for r in a["permissions"]["rules"] if r["capability"] == "shell"]
        no_write = lambda a: [r for r in a["permissions"]["rules"] if r["capability"] == "fs_write" and r["effect"] == "deny"]
        main = self.agent(SKILL)
        deny = {m for r in shell(main) if r["effect"] == "deny" for m in r["match"]}
        for g in self.tick.GIT_WRITES:
            self.assertIn(f"git * {g}", deny)
            self.assertIn(f"git {g} *", deny)
        hooks = self.root / ".kiro" / "hooks"
        guard = json.loads((hooks / f"{SKILL}-guard.json").read_text())
        for f in self.agents.glob(f"{SKILL}-*.json"):
            with self.subTest(f.name):
                a = json.loads(f.read_text())
                self.assertEqual(json.dumps(shell(a)), json.dumps(shell(main)))
                self.assertEqual(no_write(a), no_write(main))
        for area in ("planning", "code", "notes"):
            with self.subTest(area):
                rules = json.loads((hooks / f"{SKILL}-guard-{area}.json").read_text())
                for kind in ("deny", "ask", "allow", "no_write"):
                    self.assertEqual(rules[kind], guard[kind])

    def test_model_per_stage(self):
        self.pipeline(CUSTOM)
        self.install()
        want = {"shape": "claude-opus-5.5", "build": "claude-opus-5.5", "review": "claude-sonnet-5.5",
                "polish": "claude-haiku-5.5", "tidy": "claude-sonnet-5.5"}
        self.assertEqual({sid: self.agent(f"{SKILL}-{sid}")["model"] for sid in want}, want)
        self.assertNotIn("model", self.agent(SKILL))  # the orchestrator runs on the session's model

    def test_only_the_orchestrator_refreshes_setup_at_session_start(self):
        self.install()
        spawn = self.agent(SKILL)["hooks"]["agentSpawn"]
        self.assertEqual(len(spawn), 1)
        self.assertIn("setup kiro", spawn[0]["command"])
        self.assertNotIn("agentSpawn", self.agent(f"{SKILL}-build")["hooks"])
        path = self.agents / f"{SKILL}.json"
        cfg = json.loads(path.read_text())
        del cfg["hooks"]["agentSpawn"]
        path.write_text(json.dumps(cfg))
        r = run(self.root, "check", "kiro")
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("session-start setup hook", r.stderr)

    def test_no_stage_agent_has_the_subagent_tool(self):
        self.pipeline(CUSTOM)
        self.install()
        self.assertIn("subagent", self.agent(SKILL)["tools"])
        for f in self.agents.glob(f"{SKILL}-*.json"):
            with self.subTest(f.name):
                self.assertNotIn("subagent", json.loads(f.read_text())["tools"])

    def guard(self, area, path):
        rules = self.root / ".kiro" / "hooks" / f"{SKILL}-guard-{area}.json"
        event = {"tool_name": "fs_write", "tool_input": {"path": str(path), "content": "x"}, "cwd": str(self.root)}
        return subprocess.run([sys.executable, str(TICK.parent / "guard"), str(rules)], input=json.dumps(event),
                              capture_output=True, text=True).returncode

    def test_reviewer_guard_blocks_a_write_in_the_worktree(self):
        self.install()
        review = self.agent(f"{SKILL}-review")
        self.assertIn(f"{SKILL}-guard-notes.json", review["hooks"]["preToolUse"][0]["command"])
        self.assertEqual(self.guard("notes", self.root / ".worktrees" / "j" / "app.py"), 2)
        self.assertEqual(self.guard("notes", self.root / "app.py"), 2)
        self.assertEqual(self.guard("notes", self.root / ".planning" / SKILL / "jobs" / "j" / "round-1" / "review-qa.md"), 0)
        self.assertEqual(self.guard("notes", self.root / ".planning" / SKILL / "jobs" / "j" / "job.json"), 2)

    def test_builder_guard_allows_the_worktree_and_blocks_the_main_checkout(self):
        self.install()
        self.assertIn(f"{SKILL}-guard-code.json", self.agent(f"{SKILL}-build")["hooks"]["preToolUse"][0]["command"])
        self.assertEqual(self.guard("code", self.root / ".worktrees" / "j" / "src" / "app.py"), 0)
        self.assertEqual(self.guard("code", self.root / ".planning" / SKILL / "jobs" / "j" / "build.md"), 0)
        self.assertEqual(self.guard("code", self.root / "src" / "app.py"), 2)
        self.assertEqual(self.guard("code", self.root / ".planning" / SKILL / "config.json"), 2)
        self.assertEqual(self.guard("planning", self.root / ".planning" / "tasks" / "j.md"), 0)
        self.assertEqual(self.guard("planning", self.root / ".worktrees" / "j" / "app.py"), 2)

    def test_generation_is_byte_identical(self):
        self.pipeline(CUSTOM)
        first, second = run(self.root, "print", "kiro"), run(self.root, "print", "kiro")
        self.assertEqual(first.returncode, 0, first.stderr)
        self.assertEqual(first.stdout, second.stdout)
        self.install()
        snap = {f: f.read_bytes() for f in (self.root / ".kiro").rglob("*") if f.is_file()}
        for f in snap:
            f.unlink()
        self.install()
        self.assertEqual({f: f.read_bytes() for f in (self.root / ".kiro").rglob("*") if f.is_file()}, snap)

    def test_the_stamp_leaves_the_project_folder_out(self):
        other = self.root / "other"
        other.mkdir()
        self.pipeline(CUSTOM)
        (other / "pipeline.json").write_text((self.root / "pipeline.json").read_text())
        run(self.root, "install", "kiro")
        run(other, "install", "kiro")
        desc = lambda root: json.loads((root / ".kiro" / "agents" / f"{SKILL}-build.json").read_text())["description"]
        self.assertRegex(desc(self.root), r"alphonse-gen v1 sha256:[0-9a-f]{64}$")
        self.assertEqual(desc(self.root), desc(other))

    def test_without_an_override_the_project_pipeline_is_used(self):
        state = self.root / ".planning" / "alphonse"
        state.mkdir(parents=True, exist_ok=True)
        (state / "pipeline.json").write_text(json.dumps(CUSTOM))
        set_harness(self.root, "kiro")
        env = {k: v for k, v in os.environ.items() if k != "ALPHONSE_PIPELINE"}
        env["ALPHONSE_ROOT"] = str(self.root)
        r = subprocess.run([sys.executable, "-I", str(TICK), "install", "kiro"], capture_output=True, text=True, env=env)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertTrue((self.agents / f"{SKILL}-tidy.json").exists())

    def test_a_stale_stage_file_fails_check(self):
        self.install()
        self.assertEqual(run(self.root, "check", "kiro").returncode, 0)
        self.pipeline(NO_POLISH)
        r = run(self.root, "check", "kiro")
        self.assertEqual(r.returncode, 2)
        self.assertIn(f".kiro/agents/{SKILL}-build.json", r.stderr)

    def test_an_orphan_stage_file_fails_check(self):
        self.install()
        orphan = self.agents / f"{SKILL}-old.json"
        orphan.write_text((self.agents / f"{SKILL}-build.json").read_text())
        r = run(self.root, "check", "kiro")
        self.assertEqual(r.returncode, 2)
        self.assertIn(f"{SKILL}-old.json is a generated stage agent that no stage uses", r.stderr)
        mine = self.agents / f"{SKILL}-mine.json"
        mine.write_text(json.dumps({"name": "mine", "description": "made by hand"}))
        orphan.unlink()
        self.assertEqual(run(self.root, "check", "kiro").returncode, 0)

    def test_reinstall_after_a_pipeline_change_touches_only_stamped_files(self):
        self.install()
        mine = self.agents / f"{SKILL}-mine.json"
        mine.write_text('{"description": "made by hand"}')
        keep = {f: f.read_bytes() for f in (self.root / ".kiro").rglob("*")
                if f.is_file() and not self.tick.STAMP.search(f.read_text())}
        self.pipeline(CUSTOM)
        r = self.install()
        self.assertIn(f"installed .kiro/agents/{SKILL}-tidy.json", r.stdout)
        for f, data in keep.items():
            self.assertEqual(f.read_bytes(), data, f.name)
        self.pipeline(NO_POLISH)
        r = self.install()
        self.assertIn(f"removed .kiro/agents/{SKILL}-tidy.json", r.stdout)
        self.assertIn(f"removed .kiro/agents/{SKILL}-polish.json", r.stdout)
        self.assertTrue(mine.exists())
        self.assertEqual(run(self.root, "check", "kiro").returncode, 0)
        build = self.agents / f"{SKILL}-build.json"
        build.write_text('{"description": "mine now"}')
        r = run(self.root, "install", "kiro")
        self.assertEqual(r.returncode, 0)
        self.assertIn(f"backed up .kiro/agents/{SKILL}-build.json", r.stdout)
        self.assertEqual((self.agents / f"{SKILL}-build.json.alphonse-backup").read_text(), '{"description": "mine now"}')
        self.assertTrue(self.tick.STAMP.search(build.read_text()))
        self.assertEqual(run(self.root, "check", "kiro").returncode, 0)

    def test_a_custom_stage_named_like_a_generated_file_is_refused(self):
        self.pipeline({"order": {"build": ["shape", "spec", "build", "guard", "ship"], "review": REVIEW_ORDER},
                       "stages": [{"id": "guard", "workflow": "build", "label": "G", "brief": ""}]})
        r = run(self.root, "install", "kiro")
        self.assertEqual(r.returncode, 2)
        self.assertIn("clash", r.stderr)

    def test_claude_and_opencode_write_no_kiro_files(self):
        for h in ("claude", "opencode"):
            with self.subTest(h):
                root = self.root / h
                root.mkdir()
                (root / "pipeline.json").write_text(json.dumps(CUSTOM))
                self.assertEqual(run(root, "install", h).returncode, 0)
                self.assertFalse((root / ".kiro").exists())

    def test_agents_cannot_write_config_json(self):
        glob = "**/.planning/**/config.json"
        denied = {
            "claude": lambda root: f"Edit({glob})" in json.loads((root / ".claude" / "settings.local.json").read_text())["permissions"]["deny"],
            "opencode": lambda root: {"action": "edit", "resource": glob, "effect": "deny"} in json.loads((root / "opencode.jsonc").read_text())["permissions"],
            "kiro": lambda root: all(glob in r["match"] for f in (root / ".kiro" / "agents").glob("*.json")
                                     for r in json.loads(f.read_text())["permissions"]["rules"]
                                     if r["capability"] == "fs_write" and r["effect"] == "deny"),
        }
        for h, check in denied.items():
            with self.subTest(h):
                root = self.root / h
                root.mkdir()
                self.assertEqual(run(root, "install", h).returncode, 0)
                self.assertTrue(check(root))


def front_matter(text):
    head = text.split("\n---\n", 1)[0].removeprefix("---\n")
    return dict(line.split(": ", 1) for line in head.splitlines())


class OtherHarnessStageAgentTests(unittest.TestCase):
    """Claude Code gets .claude/agents/alphonse-<stage>.md, OpenCode gets agent.alphonse-<stage> in opencode.jsonc."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(dir=SCRATCH)
        self.root = Path(self.tmp.name)
        self.tick = tick_module()

    def tearDown(self):
        self.tmp.cleanup()

    def project(self, h, state=None):
        root = self.root / h
        root.mkdir(exist_ok=True)
        if state is not None:
            (root / "pipeline.json").write_text(json.dumps(state))
        return root

    def install(self, root, h):
        r = run(root, "install", h)
        self.assertEqual(r.returncode, 0, r.stderr)
        return r

    def stages(self, root, h):
        if h == "claude":
            return {f.stem for f in (root / ".claude" / "agents").glob(f"{SKILL}-*.md")}
        return set(json.loads((root / "opencode.jsonc").read_text())["agent"])

    def test_generation_is_byte_identical(self):
        for h in ("claude", "opencode"):
            with self.subTest(h):
                root = self.project(h, CUSTOM)
                first, second = run(root, "print", h), run(root, "print", h)
                self.assertEqual(first.returncode, 0, first.stderr)
                self.assertEqual(first.stdout, second.stdout)
                self.install(root, h)
                files = [f for f in root.rglob("*") if f.is_file() and ".planning" not in f.parts and f.name != "pipeline.json"]
                snap = {f: f.read_bytes() for f in files}
                for f in files:
                    f.unlink()
                self.install(root, h)
                self.assertEqual({f: f.read_bytes() for f in files}, snap)

    def test_adding_a_stage_adds_exactly_one_agent_per_harness(self):
        for h in ("claude", "opencode"):
            with self.subTest(h):
                root = self.project(h)
                self.install(root, h)
                before = self.stages(root, h)
                (root / "pipeline.json").write_text(json.dumps(CUSTOM))
                self.assertEqual(run(root, "check", h).returncode, 2)
                self.install(root, h)
                self.assertEqual(self.stages(root, h) ^ before, {f"{SKILL}-tidy"})
                (root / "pipeline.json").write_text(json.dumps(NO_POLISH))
                self.install(root, h)
                self.assertNotIn(f"{SKILL}-polish", self.stages(root, h))
                self.assertNotIn(f"{SKILL}-tidy", self.stages(root, h))
                self.assertEqual(run(root, "check", h).returncode, 0)

    def test_a_stale_claude_agent_fails_check(self):
        root = self.project("claude")
        self.install(root, "claude")
        path = root / ".claude" / "agents" / f"{SKILL}-build.md"
        path.write_text(path.read_text().replace("model: opus", "model: haiku"))
        r = run(root, "check", "claude")
        self.assertEqual(r.returncode, 2)
        self.assertIn(f".claude/agents/{SKILL}-build.md is missing or differs", r.stderr)
        self.install(root, "claude")
        self.assertIn("model: opus", path.read_text())

    def test_a_stale_opencode_agent_fails_check(self):
        root = self.project("opencode")
        self.install(root, "opencode")
        path = root / "opencode.jsonc"
        cfg = json.loads(path.read_text())
        cfg["agent"][f"{SKILL}-review"]["permission"]["edit"]["**"] = "allow"
        path.write_text(json.dumps(cfg))
        r = run(root, "check", "opencode")
        self.assertEqual(r.returncode, 2)
        self.assertIn(f"agent {SKILL}-review is missing or differs", r.stderr)

    def test_an_orphan_stage_agent_fails_check(self):
        root = self.project("claude")
        self.install(root, "claude")
        agents = root / ".claude" / "agents"
        (agents / f"{SKILL}-old.md").write_text((agents / f"{SKILL}-build.md").read_text())
        (agents / f"{SKILL}-mine.md").write_text("---\nname: mine\ndescription: by hand\n---\n\nhi\n")
        r = run(root, "check", "claude")
        self.assertEqual(r.returncode, 2)
        self.assertIn(f"{SKILL}-old.md is a generated stage agent that no stage uses", r.stderr)
        self.assertNotIn("mine", r.stderr)
        r = self.install(root, "claude")
        self.assertIn(f"removed .claude/agents/{SKILL}-old.md", r.stdout)
        self.assertTrue((agents / f"{SKILL}-mine.md").exists())
        root = self.project("opencode")
        self.install(root, "opencode")
        cfg = json.loads((root / "opencode.jsonc").read_text())
        cfg["agent"][f"{SKILL}-old"] = cfg["agent"][f"{SKILL}-build"]
        (root / "opencode.jsonc").write_text(json.dumps(cfg))
        r = run(root, "check", "opencode")
        self.assertEqual(r.returncode, 2)
        self.assertIn(f"agent {SKILL}-old is a generated stage agent that no stage uses", r.stderr)

    def test_an_unstamped_clash_is_replaced_and_backed_up(self):
        root = self.project("claude")
        mine = root / ".claude" / "agents" / f"{SKILL}-build.md"
        mine.parent.mkdir(parents=True)
        mine.write_text("---\nname: alphonse-build\ndescription: mine\n---\n\nmine\n")
        self.assertEqual(run(root, "install", "claude").returncode, 0)
        self.assertIn("description: mine", mine.with_name(mine.name + ".alphonse-backup").read_text())
        self.assertNotIn("description: mine\n", mine.read_text())
        self.assertEqual(run(root, "check", "claude").returncode, 0)
        other = self.project("opencode-generated")
        self.install(other, "opencode")
        root = self.project("opencode")
        for text in ('{"model": "keep-me"}', "// mine\n" + (other / "opencode.jsonc").read_text()):
            with self.subTest(text[:12]):
                (root / "opencode.jsonc").write_text(text)
                self.assertEqual(run(root, "install", "opencode").returncode, 0)
                self.assertEqual((root / "opencode.jsonc.alphonse-backup").read_text(), text)
                self.assertEqual(run(root, "check", "opencode").returncode, 0)

    def test_a_generated_opencode_jsonc_without_agents_is_upgraded(self):
        root = self.project("opencode")
        self.install(root, "opencode")
        cfg = json.loads((root / "opencode.jsonc").read_text())
        (root / "opencode.jsonc").write_text(json.dumps({"permissions": cfg["permissions"]}, indent=2) + "\n")
        self.assertEqual(run(root, "check", "opencode").returncode, 2)
        self.install(root, "opencode")
        self.assertEqual(json.loads((root / "opencode.jsonc").read_text()), cfg)

    def test_every_stage_agent_has_the_orchestrators_shell_policy(self):
        root = self.project("opencode", CUSTOM)
        self.install(root, "opencode")
        cfg = json.loads((root / "opencode.jsonc").read_text())
        main = {r["resource"]: r["effect"] for r in cfg["permissions"] if r["action"] == "shell"}
        for n, a in cfg["agent"].items():
            with self.subTest(n):
                self.assertEqual(json.dumps(a["permission"]["bash"]), json.dumps(main))
                edit = a["permission"]["edit"]
                self.assertEqual(next(iter(edit.items())), ("*", "deny"))
                for g in self.tick.NO_WRITE:
                    self.assertEqual(edit[g], "deny")
        self.assertEqual(cfg["agent"][f"{SKILL}-review"]["permission"]["edit"]["**/.planning/alphonse/jobs/**"], "allow")
        self.assertNotIn("**/.worktrees/**", cfg["agent"][f"{SKILL}-review"]["permission"]["edit"])
        self.assertEqual(cfg["agent"][f"{SKILL}-build"]["permission"]["edit"]["**/.worktrees/**"], "allow")
        root = self.project("claude", CUSTOM)
        self.install(root, "claude")
        for f in (root / ".claude" / "agents").glob("*.md"):
            with self.subTest(f.name):
                self.assertEqual(list(front_matter(f.read_text())), ["name", "description", "tools", "model"])

    def test_only_the_dropped_tools_differ(self):
        root = self.project("claude", CUSTOM)
        self.install(root, "claude")
        for f in (root / ".claude" / "agents").glob("*.md"):
            with self.subTest(f.name):
                tools = front_matter(f.read_text())["tools"].split(", ")
                self.assertEqual(tools, self.tick.CLAUDE_TOOLS)
                self.assertFalse(set(tools) & set(self.tick.CLAUDE_DROPPED))
                self.assertTrue({"Bash", "Read", "Write", "Edit"} <= set(tools))
        root = self.project("opencode", CUSTOM)
        self.install(root, "opencode")
        for n, a in json.loads((root / "opencode.jsonc").read_text())["agent"].items():
            with self.subTest(n):
                self.assertEqual(a["tools"], dict.fromkeys(("task", "webfetch", "websearch", "codesearch"), False))
                self.assertEqual(a["mode"], "subagent")

    def test_model_per_stage(self):
        root = self.project("claude", CUSTOM)
        self.install(root, "claude")
        model = lambda sid: front_matter((root / ".claude" / "agents" / f"{SKILL}-{sid}.md").read_text())["model"]
        want = {"shape": "opus", "spec": "opus", "build": "opus", "review": "sonnet", "polish": "haiku",
                "prove": "haiku", "ship": "haiku", "tidy": "sonnet"}
        self.assertEqual({sid: model(sid) for sid in want}, want)
        body = (root / ".claude" / "agents" / f"{SKILL}-tidy.md").read_text()
        self.assertIn("Load the documentation-writer skill", body)
        self.assertNotIn("USER TURNED OFF", body)


if __name__ == "__main__":
    unittest.main()


class SetupTests(unittest.TestCase):
    """`tick setup` asks nothing: it writes config.json, then merges the policy into a settings file the project already uses."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(dir=SCRATCH)
        self.root = Path(self.tmp.name)
        self.addCleanup(self.tmp.cleanup)
        self.settings = self.root / ".claude" / "settings.local.json"
        self.mine = {"hooks": {"UserPromptSubmit": [{"hooks": [{"type": "command", "command": "route-hook"}]}],
                               "PreToolUse": [{"matcher": "Bash", "hooks": [{"type": "command", "command": "mine.sh"}]}]},
                     "permissions": {"allow": ["Bash(ls)"], "deny": ["Read(.env)"]}}

    def write_mine(self):
        self.settings.parent.mkdir(parents=True)
        self.settings.write_text(json.dumps(self.mine, indent=2) + "\n")

    def test_setup_writes_config_and_installs_in_a_bare_project(self):
        r = run(self.root, "setup", "claude")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(json.loads((self.root / ".planning/alphonse/config.json").read_text())["harness"], "claude")
        self.assertEqual(run(self.root, "check", "claude").returncode, 0)

    def test_setup_merges_and_keeps_the_projects_own_settings(self):
        self.write_mine()
        before = self.settings.read_text()
        r = run(self.root, "setup", "claude")
        self.assertEqual(r.returncode, 0, r.stderr)
        merged = json.loads(self.settings.read_text())
        self.assertEqual(merged["hooks"]["UserPromptSubmit"], self.mine["hooks"]["UserPromptSubmit"])
        self.assertIn(self.mine["hooks"]["PreToolUse"][0], merged["hooks"]["PreToolUse"])
        self.assertEqual(len(merged["hooks"]["PreToolUse"]), 2)
        self.assertIn("Bash(ls)", merged["permissions"]["allow"])
        self.assertIn("Read(.env)", merged["permissions"]["deny"])
        self.assertEqual(run(self.root, "check", "claude").returncode, 0)
        self.assertEqual((self.settings.parent / "settings.local.json.alphonse-backup").read_text(), before)

    def test_setup_twice_changes_nothing(self):
        self.write_mine()
        run(self.root, "setup", "claude")
        first = self.settings.read_text()
        r = run(self.root, "setup", "claude")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(self.settings.read_text(), first)

    def test_a_rule_the_alphonse_no_longer_wants_is_removed_but_the_projects_stays(self):
        self.write_mine()
        run(self.root, "setup", "claude")
        merged = json.loads(self.settings.read_text())
        merged["permissions"]["allow"].append("Bash(stale-alphonse-rule)")
        (self.settings.parent / "hooks" / "alphonse-managed.json").write_text(json.dumps({"allow": ["Bash(stale-alphonse-rule)"]}))
        self.settings.write_text(json.dumps(merged))
        run(self.root, "install", "claude")
        after = json.loads(self.settings.read_text())["permissions"]["allow"]
        self.assertNotIn("Bash(stale-alphonse-rule)", after)
        self.assertIn("Bash(ls)", after)

    def test_a_settings_file_that_is_not_json_is_left_alone(self):
        self.settings.parent.mkdir(parents=True)
        self.settings.write_text("{ not json")
        r = run(self.root, "setup", "claude")
        self.assertNotEqual(r.returncode, 0)
        self.assertEqual(self.settings.read_text(), "{ not json")


    def test_setup_takes_an_earlier_merge_back_out_of_the_shared_settings_file(self):
        self.write_mine()
        original = self.settings.read_text()
        run(self.root, "setup", "claude")
        shared = self.root / ".claude" / "settings.json"
        shared.write_text(self.settings.read_text())  # what an earlier version left in the shared file
        self.settings.unlink()
        (self.settings.parent / "settings.local.json.alphonse-backup").unlink()
        (shared.parent / "settings.json.alphonse-backup").write_text(original)
        r = run(self.root, "setup", "claude")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(shared.read_text(), original)
        self.assertFalse((shared.parent / "settings.json.alphonse-backup").exists())
        self.assertEqual(run(self.root, "check", "claude").returncode, 0)

    def test_generated_files_stay_out_of_git_status(self):
        subprocess.run(["git", "init", "-q"], cwd=self.root, check=True)
        run(self.root, "setup", "claude")
        status = subprocess.run(["git", "status", "--porcelain", "--untracked-files=all"], cwd=self.root,
                                capture_output=True, text=True).stdout
        self.assertNotIn(".claude", status)


class AliasTests(unittest.TestCase):
    """`tick setup` links `alphonse-stop` into ~/.local/bin and puts that folder on PATH in ~/.zshenv, once."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(dir=SCRATCH)
        self.addCleanup(self.tmp.cleanup)
        base = Path(self.tmp.name)
        self.root, self.home = base / "proj", base / "home"
        self.root.mkdir()
        self.home.mkdir()
        self.link = self.home / ".local" / "bin" / "alphonse-stop"
        self.env = {"HOME": str(self.home), "SHELL": "/bin/zsh"}

    def setup_it(self, **extra):
        return run(self.root, "setup", "claude", extra_env={**self.env, **extra})

    def test_setup_links_the_real_script_and_puts_it_on_path(self):
        zshenv = self.home / ".zshenv"
        zshenv.write_text("export EDITOR=vim")
        r = self.setup_it()
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(self.link.resolve(), (Path(TICK).parent / "alphonse-stop").resolve())
        self.assertTrue(os.access(self.link, os.X_OK), "bin/alphonse-stop must be executable")
        self.assertIn("alias: linked", r.stdout)
        self.assertFalse((self.home / ".zshrc").exists())
        lines = zshenv.read_text().splitlines()
        self.assertEqual(lines[0], "export EDITOR=vim")
        self.assertTrue(lines[1].startswith('export PATH="$HOME/.local/bin'), lines)

    def test_a_second_setup_changes_nothing(self):
        self.setup_it()
        before = (self.home / ".zshenv").read_text()
        r = self.setup_it()
        self.assertNotIn("alias:", r.stdout)
        self.assertEqual((self.home / ".zshenv").read_text(), before)

    def test_no_shell_file_for_other_shells(self):
        self.setup_it(SHELL="/bin/bash")
        self.assertFalse((self.home / ".zshenv").exists())

    def test_a_file_that_is_not_the_alphonses_is_left_alone(self):
        self.link.parent.mkdir(parents=True)
        self.link.write_text("mine\n")
        r = self.setup_it()
        self.assertEqual(self.link.read_text(), "mine\n")
        self.assertIn("skipped", r.stdout)

    def test_it_can_be_switched_off(self):
        self.setup_it(ALPHONSE_NO_SHELL_ALIAS="1")
        self.assertFalse(self.link.exists())
        self.assertFalse((self.home / ".zshenv").exists())
        cfg = self.root / ".planning" / "alphonse" / "config.json"
        cfg.write_text(json.dumps({"harness": "claude", "shell_alias": False}))
        self.setup_it()
        self.assertFalse(self.link.exists())

    def test_stop_says_so_when_no_loop_runs(self):
        r = run(self.root, "stop", extra_env=self.env, config=False)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("no loop running", r.stdout)
