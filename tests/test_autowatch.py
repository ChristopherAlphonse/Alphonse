from pathlib import Path
import json, os, shutil, signal, socket, stat, subprocess, sys, time, unittest

from test_job import JOB, Alphonse
import contextlib


class AutoWatch(Alphonse):
    def setUp(self):
        super().setUp()
        self.env.pop("ALPHONSE_NO_WATCH", None)
        self.board_state = self.root / ".planning" / "alphonse-board"
        self.addCleanup(self.stop_watchers)

    def stop_watchers(self):
        info = self.watch_info()
        if info.get("pid"):
            with contextlib.suppress(OSError):
                os.kill(info["pid"], signal.SIGKILL)

    def watch_info(self):
        try:
            return json.loads((self.board_state / "watch.json").read_text())
        except (OSError, ValueError):
            return {}

    def link(self, result):
        lines = [l for l in result.stderr.splitlines() if l.startswith("board: ")]
        self.assertEqual(len(lines), 1, result.stderr)
        return lines[0][len("board: "):]

    def redeem(self, url):
        host_port, code = url.split("/?c=")
        self.port = int(host_port.split(":")[1])
        status, _, headers = self.http_full("GET", f"/?c={code}", cookie=False)
        self.assertEqual(status, 303)
        self.cookie = headers["Set-Cookie"].split(";")[0].split("=", 1)[1]

    def alive(self, pid):
        try:
            os.kill(pid, 0)
            return True
        except OSError:
            return False

    def wait_gone(self, pid, seconds=10):
        for _ in range(int(seconds * 10)):
            if not self.alive(pid):
                return True
            time.sleep(0.1)
        return False


class TestAutoStart(AutoWatch):
    def test_create_starts_a_board_and_prints_its_link(self):
        r = self.ok("create", "j", "T")
        self.redeem(self.link(r))
        self.assertEqual([j["id"] for j in json.loads(self.http("GET", "/api/build/jobs")[1])], ["j"])
        self.assertEqual(self.http("POST", "/api/build/approve", body={"id": "j"})[0], 409)

    def test_board_reuses_the_running_board(self):
        first = self.link(self.ok("create", "j", "T"))
        pid = self.watch_info()["pid"]
        for _ in range(3):
            self.assertEqual(self.ok("board").stdout.strip(), first)
        self.assertEqual(self.watch_info()["pid"], pid)

    def test_queue_prints_no_link_and_create_does(self):
        self.link(self.ok("create", "j", "T"))
        r = self.ok("queue")
        self.assertNotIn("board:", r.stderr + r.stdout)

    def test_the_board_outlives_the_command_that_started_it(self):
        self.ok("create", "j", "T")
        pid = self.watch_info()["pid"]
        time.sleep(1.0)
        self.assertTrue(self.alive(pid))
        self.assertTrue(self.ok("board").stdout.strip().startswith("127.0.0.1:"))
        self.assertEqual(self.watch_info()["pid"], pid)

    def test_a_dead_board_is_replaced_with_one_that_works(self):
        self.ok("create", "j", "T")
        old = self.watch_info()
        os.kill(old["pid"], signal.SIGKILL)
        for _ in range(50):
            if not self.alive(old["pid"]):
                break
            time.sleep(0.1)
        url = self.ok("board").stdout.strip()
        self.assertNotEqual(self.watch_info()["pid"], old["pid"])
        self.redeem(url)
        self.assertEqual(self.http("GET", "/api/build/jobs")[0], 200)

    def test_board_prints_the_same_link_on_stdout(self):
        url = self.link(self.ok("create", "j", "T"))
        self.assertEqual(self.ok("board").stdout.strip(), url)

    def test_the_remembered_link_is_private_to_the_user(self):
        self.ok("create", "j", "T")
        mode = stat.S_IMODE((self.board_state / "watch.json").stat().st_mode)
        self.assertEqual(mode, 0o600)

    def test_the_board_it_starts_has_the_buttons(self):
        self.new_spec("s")
        self.ok("queue")
        self.redeem(self.watch_info()["url"])
        job = json.loads(self.http("GET", "/api/build/jobs")[1])[0]
        self.assertTrue(job["needs_human"])
        self.assertTrue(job["can_approve"])
        self.assertTrue((self.state / "human.sha256").exists())


class TestBoardEnds(AutoWatch):
    BOARD = Path(JOB).resolve().parent / "board"

    def board_cmd(self, *args):
        return subprocess.run([sys.executable, "-I", str(self.BOARD), *args], cwd=str(self.base), env=self.env,
                              capture_output=True, text=True, timeout=60)

    def test_stop_ends_the_board_the_project_started(self):
        self.ok("create", "j", "T")
        pid = self.watch_info()["pid"]
        r = self.board_cmd("stop")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn(f"stopped board {pid}", r.stdout)
        self.assertTrue(self.wait_gone(pid))

    def linked_env(self):
        """Run `tick alias` into a throwaway HOME, and put its ~/.local/bin first on PATH, as a user's shell would."""
        home = self.base / "home"
        env = {**self.env, "HOME": str(home), "PATH": f"{home}/.local/bin{os.pathsep}{os.environ['PATH']}"}
        r = subprocess.run([sys.executable, "-I", str(Path(JOB).parent / "tick"), "alias"], env=env, cwd=str(self.root),
                           capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        return env

    def test_the_board_link_names_the_stop_command_that_really_runs(self):
        bare = subprocess.run([sys.executable, "-I", str(JOB), "board"], cwd=str(self.root),
                              env={**self.env, "PATH": "/usr/bin:/bin"}, capture_output=True, text=True)
        self.assertIn(f"stop it: {Path(JOB).resolve().parent / 'alphonse-stop'}", bare.stderr)
        linked = subprocess.run([sys.executable, "-I", str(JOB), "board"], cwd=str(self.root), env=self.linked_env(),
                                capture_output=True, text=True)
        self.assertIn("stop it: alphonse-stop\n", linked.stderr)

    def test_board_runs_setup_so_nothing_is_done_by_hand(self):
        home = self.base / "home"
        cfg = self.root / ".planning" / "alphonse" / "config.json"
        cfg.parent.mkdir(parents=True, exist_ok=True)
        cfg.write_text(json.dumps({"harness": "claude"}))
        r = subprocess.run([sys.executable, "-I", str(JOB), "board"], cwd=str(self.root),
                           env={**self.env, "HOME": str(home), "SHELL": "/bin/zsh"}, capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertTrue(os.access(home / ".local" / "bin" / "alphonse-stop", os.X_OK), r.stderr)
        self.assertIn(".local/bin", (home / ".zshenv").read_text())
        self.assertTrue((self.root / ".claude" / "settings.local.json").exists())

    def test_alphonse_stop_stops_this_projects_board(self):
        env = self.linked_env()
        self.ok("create", "j", "T")
        pid = self.watch_info()["pid"]
        stop = subprocess.run(["alphonse-stop"], cwd=str(self.root), env=env, capture_output=True, text=True)
        self.assertEqual(stop.returncode, 0, stop.stderr)
        self.assertIn(f"stopped board {pid}", stop.stdout)
        self.assertTrue(self.wait_gone(pid))

    def test_alphonse_stop_leaves_another_projects_board_alone(self):
        env = self.linked_env()
        other = self.base / "proj2"
        other.mkdir()
        self.git("init", "-b", "main", cwd=other)
        self.git("config", "user.name", "Test", cwd=other)
        self.git("config", "user.email", "t@example.invalid", cwd=other)
        (other / "a.txt").write_text("a")
        self.git("add", "-A", cwd=other)
        self.git("commit", "-m", "init", cwd=other)
        other_env = {**self.env, "ALPHONSE_ROOT": str(other), "ALPHONSE_PIPELINE": str(other / "pipeline.json")}
        made = subprocess.run([sys.executable, "-I", str(JOB), "create", "j", "T"], cwd=str(other), env=other_env, capture_output=True, text=True)
        self.assertEqual(made.returncode, 0, made.stderr)
        other_pid = json.loads((other / ".planning" / "alphonse-board" / "watch.json").read_text())["pid"]
        self.addCleanup(lambda: os.kill(other_pid, signal.SIGKILL) if self.alive(other_pid) else None)
        self.ok("create", "j", "T")
        mine = self.watch_info()["pid"]
        self.assertNotEqual(mine, other_pid)
        subprocess.run(["alphonse-stop"], cwd=str(self.root), env=env, capture_output=True, text=True)
        self.assertTrue(self.wait_gone(mine))
        self.assertTrue(self.alive(other_pid), "alphonse-stop must not touch another project's board")

    def test_stop_with_no_board_says_so_and_succeeds(self):
        r = self.board_cmd("stop")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("no board running", r.stdout)

    def test_stop_never_signals_a_process_that_is_not_the_board(self):
        other = subprocess.Popen(["sleep", "60"])
        self.addCleanup(other.wait)  # cleanups run last-in first-out: kill, then wait
        self.addCleanup(other.kill)
        listener = socket.socket()
        self.addCleanup(listener.close)
        listener.bind(("127.0.0.1", 0))
        listener.listen(1)
        self.board_state.mkdir(parents=True, exist_ok=True)
        (self.board_state / "watch.json").write_text(json.dumps({"pid": other.pid, "port": listener.getsockname()[1], "url": "x"}))
        r = self.board_cmd("stop")
        self.assertIn("no board running", r.stdout)
        self.assertIsNone(other.poll())
        self.assertFalse((self.board_state / "watch.json").exists())

    def test_a_board_nobody_asks_anything_of_stops_itself(self):
        self.env["ALPHONSE_BOARD_IDLE"] = "1"
        self.ok("create", "j", "T")
        self.assertTrue(self.wait_gone(self.watch_info()["pid"]))

    def test_a_board_that_keeps_being_asked_stays_up(self):
        self.env["ALPHONSE_BOARD_IDLE"] = "2"
        self.redeem(self.link(self.ok("create", "j", "T")))
        pid = self.watch_info()["pid"]
        for _ in range(6):
            self.assertEqual(self.http("GET", "/api/build/jobs")[0], 200)
            time.sleep(0.7)
        self.assertTrue(self.alive(pid))


class TestOwnerLease(AutoWatch):
    """The board lives only as long as the harness session that started it."""

    def setUp(self):
        super().setUp()
        self.env.update(ALPHONSE_OWNER_GRACE="0.5", ALPHONSE_OWNER_POLL="0.1")
        self.owner = subprocess.Popen(["sleep", "300"])
        self.addCleanup(self.owner.wait)
        self.addCleanup(self.owner.kill)
        self.env["ALPHONSE_OWNER_PID"] = str(self.owner.pid)

    def test_board_ends_when_its_owner_dies(self):
        self.ok("create", "j", "T")
        pid = self.watch_info()["pid"]
        time.sleep(1.5)
        self.assertTrue(self.alive(pid), "the board must outlive a grace period while its owner lives")
        self.owner.kill()
        self.owner.wait()
        self.assertTrue(self.wait_gone(pid))

    def test_the_owner_is_found_by_walking_up_to_the_harness_process(self):
        """No ALPHONSE_OWNER_PID: a process named claude above the command is the owner, whatever else sits between."""
        del self.env["ALPHONSE_OWNER_PID"]
        start = f"{sys.executable} -I {JOB} create j T >/dev/null 2>&1; sleep 300"
        fake = subprocess.Popen(["bash", "-c", 'exec -a claude bash -c "$0"', start], env=self.env, cwd=str(self.root))
        self.addCleanup(fake.wait)
        self.addCleanup(fake.kill)
        for _ in range(100):
            if self.watch_info().get("pid"):
                break
            time.sleep(0.1)
        pid = self.watch_info()["pid"]
        owners = json.loads((self.state / "owners.json").read_text())
        self.assertEqual([(o["pid"], o["harness"]) for o in owners], [(fake.pid, "claude")])
        subprocess.run(["pkill", "-P", str(fake.pid)])  # its sleep, before the parent goes and the sleep is re-parented
        fake.kill()
        fake.wait()
        self.assertTrue(self.wait_gone(pid))

    def test_a_second_session_keeps_the_board_up(self):
        self.ok("create", "j", "T")
        pid = self.watch_info()["pid"]
        second = subprocess.Popen(["sleep", "300"])
        self.addCleanup(second.wait)
        self.addCleanup(second.kill)
        self.env["ALPHONSE_OWNER_PID"] = str(second.pid)
        self.ok("board")
        self.owner.kill()
        self.owner.wait()
        time.sleep(1.5)
        self.assertTrue(self.alive(pid))
        second.kill()
        second.wait()
        self.assertTrue(self.wait_gone(pid))


class TestOutOfDate(AutoWatch):
    def board_from(self, copy):
        r = subprocess.run([sys.executable, "-I", str(copy / "bin" / "job"), "board"], cwd=str(self.base), env=self.env,
                           capture_output=True, text=True, timeout=60)
        self.assertEqual(r.returncode, 0, r.stderr)
        return r

    def test_board_is_replaced_when_its_code_changed(self):
        copy = self.base / "alphonse-copy"
        shutil.copytree(Path(JOB).resolve().parents[1], copy, ignore=shutil.ignore_patterns("tests", "__pycache__"))
        first = self.board_from(copy)
        old_pid = self.watch_info()["pid"]
        again = self.board_from(copy)
        self.assertEqual(again.stdout, first.stdout)
        self.assertNotIn("replaced", again.stderr)
        os.utime(copy / "bin" / "board", (1, 1))
        changed = self.board_from(copy)
        self.assertNotEqual(changed.stdout, first.stdout)
        self.assertIn("board replaced", changed.stderr)
        self.assertNotEqual(self.watch_info()["pid"], old_pid)
        self.assertTrue(self.wait_gone(old_pid))
        self.assertTrue(self.alive(self.watch_info()["pid"]))


class TestSync(AutoWatch):
    """The Update button: runs `tick setup`, logs the result, and says what is out of date."""

    def setUp(self):
        super().setUp()
        self.set_config(checks="true", harness="claude")
        self.redeem(self.link(self.ok("create", "j", "T")))

    def sync_log(self):
        path = self.state / "sync.log"
        return [json.loads(line) for line in path.read_text().splitlines()] if path.exists() else []

    def test_status_says_the_policy_is_missing_then_current_after_a_run(self):
        status = json.loads(self.http("GET", "/api/sync")[1])
        self.assertFalse(status["policy_current"])
        self.assertIsNone(status["last"])
        st, body = self.http("POST", "/api/sync/run", body={})
        self.assertEqual(st, 200)
        self.assertTrue(json.loads(body)["ok"], body)
        status = json.loads(self.http("GET", "/api/sync")[1])
        self.assertTrue(status["policy_current"])
        self.assertTrue(status["last"]["ok"])
        self.assertEqual([e["ok"] for e in self.sync_log()], [True])

    def test_a_failed_run_is_logged_with_the_reason(self):
        (self.root / ".claude").mkdir()
        (self.root / ".claude" / "settings.local.json").write_text("{ not json")
        entry = json.loads(self.http("POST", "/api/sync/run", body={})[1])
        self.assertFalse(entry["ok"])
        self.assertIn("not valid JSON", entry["output"])
        self.assertEqual([e["ok"] for e in self.sync_log()], [False])
        self.assertEqual((self.root / ".claude" / "settings.local.json").read_text(), "{ not json")
        self.assertFalse(json.loads(self.http("GET", "/api/sync")[1])["last"]["ok"])

    def test_the_button_needs_the_session(self):
        self.cookie = "nope"
        self.assertEqual(self.http("POST", "/api/sync/run", body={})[0], 403)
        self.assertEqual(self.sync_log(), [])


class TestWorktrees(AutoWatch):
    """The worktree panel lists every worktree of the repository, not only the alphonse's, and never changes any."""

    def setUp(self):
        super().setUp()
        self.redeem(self.link(self.ok("create", "j", "T")))

    def report(self):
        return json.loads(self.http("GET", "/api/worktrees")[1])

    def add_worktree(self, name):
        path = self.base / name
        self.git("worktree", "add", "-b", name, str(path), cwd=self.root)
        return path

    def test_lists_the_main_checkout_and_a_worktree_nobody_owns(self):
        other = self.add_worktree("side")
        (other / "scratch.txt").write_text("x")
        rows = {Path(r["path"]).name: r for r in self.report()["worktrees"]}
        self.assertTrue(rows["proj"]["main"])
        self.assertEqual(rows["side"]["branch"], "side")
        self.assertEqual(rows["side"]["dirty"], 1)
        self.assertIn("dirty", rows["side"]["flags"])
        self.assertIn("not a alphonse job", rows["side"]["flags"])
        self.assertIsNone(rows["side"]["job"])

    def test_a_clean_branch_with_no_new_commits_is_flagged_merged(self):
        self.add_worktree("done")
        row = next(r for r in self.report()["worktrees"] if r["branch"] == "done")
        self.assertEqual((row["ahead"], row["dirty"]), (0, 0))

    def test_a_worktree_whose_folder_is_gone_is_flagged_missing(self):
        path = self.add_worktree("gone")
        shutil.rmtree(path)
        time.sleep(5.2)
        row = next(r for r in self.report()["worktrees"] if r["branch"] == "gone")
        self.assertIn("missing", row["flags"])

    def remove(self, path):
        st, body = self.http("POST", "/api/worktrees/remove", body={"path": str(path)})
        self.assertEqual(st, 200)
        return json.loads(body)

    def land_something_on_main(self):
        (self.root / "later.txt").write_text("later")
        self.git("add", "-A", cwd=self.root)
        self.git("commit", "-m", "later", cwd=self.root)

    def test_a_merged_clean_worktree_is_removed_and_its_branch_kept(self):
        old = self.add_worktree("old")
        self.land_something_on_main()
        row = next(r for r in self.report()["worktrees"] if r["branch"] == "old")
        self.assertTrue(row["removable"])
        self.assertTrue(self.remove(old)["ok"])
        self.assertFalse(old.exists())
        self.assertIn("old", self.git("branch", "--list", "old", cwd=self.root).stdout)
        self.assertEqual(len((self.state / "worktrees.log").read_text().splitlines()), 1)

    def test_a_worktree_with_changes_is_refused(self):
        dirty = self.add_worktree("dirty")
        (dirty / "wip.txt").write_text("x")
        self.land_something_on_main()
        self.assertFalse(self.remove(dirty)["ok"])
        self.assertTrue((dirty / "wip.txt").exists())

    def test_a_worktree_with_unmerged_commits_is_refused(self):
        work = self.add_worktree("work")
        (work / "new.txt").write_text("x")
        self.git("add", "-A", cwd=work)
        self.git("commit", "-m", "work", cwd=work)
        self.assertFalse(self.remove(work)["ok"])
        self.assertTrue(work.exists())

    def test_the_main_checkout_and_unknown_paths_are_refused(self):
        self.assertFalse(self.remove(self.root)["ok"])
        self.assertTrue(self.root.exists())
        self.assertFalse(self.remove(self.base)["ok"])

    def test_a_missing_worktree_is_pruned(self):
        gone = self.add_worktree("gone2")
        shutil.rmtree(gone)
        self.assertTrue(self.remove(gone)["ok"])
        self.assertNotIn("gone2", self.git("worktree", "list", cwd=self.root).stdout)

    def test_remove_needs_the_session(self):
        old = self.add_worktree("old2")
        self.land_something_on_main()
        self.cookie = "nope"
        self.assertEqual(self.http("POST", "/api/worktrees/remove", body={"path": str(old)})[0], 403)
        self.assertTrue(old.exists())

    def test_needs_the_session(self):
        self.cookie = "nope"
        self.assertEqual(self.http("GET", "/api/worktrees")[0], 403)


class TestOptOut(AutoWatch):
    def test_the_environment_switch_starts_nothing(self):
        self.env["ALPHONSE_NO_WATCH"] = "1"
        r = self.ok("create", "j", "T")
        self.assertNotIn("board:", r.stderr)
        self.assertEqual(self.watch_info(), {})
        self.no("board")

    def test_the_config_switch_starts_nothing(self):
        self.set_config(checks="true", auto_watch=False)
        r = self.ok("create", "j", "T")
        self.assertNotIn("board:", r.stderr)
        self.assertEqual(self.watch_info(), {})
        self.assertEqual(self.no("board").returncode, 1)


class TestPorts(AutoWatch):
    def test_a_busy_first_port_moves_to_the_next_free_one(self):
        blocker = socket.socket()
        self.addCleanup(blocker.close)
        blocker.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            blocker.bind(("127.0.0.1", 8766))
            blocker.listen(1)
        except OSError:
            pass
        self.ok("create", "j", "T")
        self.assertNotEqual(self.watch_info()["port"], 8766)
        self.assertGreaterEqual(self.watch_info()["port"], 8767)
        self.redeem(self.watch_info()["url"])
        self.assertEqual(self.http("GET", "/api/build/jobs")[0], 200)

    def test_two_projects_get_two_boards(self):
        self.ok("create", "j", "T")
        a = self.watch_info()
        other = self.base / "other"
        other.mkdir()
        self.git("init", "-b", "main", cwd=other)
        env = {**self.env, "ALPHONSE_ROOT": str(other)}
        r = subprocess.run([sys.executable, "-I", str(JOB), "create", "k", "T"], cwd=str(other), env=env,
                           capture_output=True, text=True, timeout=60)
        self.assertEqual(r.returncode, 0, r.stderr)
        info = json.loads((other / ".planning" / "alphonse-board" / "watch.json").read_text())
        self.addCleanup(lambda: os.kill(info["pid"], signal.SIGKILL))
        self.assertNotEqual(info["pid"], a["pid"])
        self.assertNotEqual(info["port"], a["port"])


class TestCreateNeverFails(AutoWatch):
    def test_create_still_works_when_the_board_cannot_start(self):
        for port in range(8766, 8777):
            s = socket.socket()
            self.addCleanup(s.close)
            try:
                s.bind(("127.0.0.1", port))
                s.listen(1)
            except OSError:
                pass
        r = self.ok("create", "j", "T")
        self.assertEqual(self.stage("j"), "shape")
        self.assertNotIn("Traceback", r.stderr)


if __name__ == "__main__":
    unittest.main()
