from pathlib import Path
import hashlib, http.client, importlib.machinery, importlib.util, json, os, re, shutil, signal, subprocess, sys, threading, time, unittest

from test_dashboard_build import NODE_24
from test_job import JOB, Alphonse
import unittest.mock


class Watch(Alphonse):
    def start_watch(self, job=JOB, env=None):
        p = subprocess.Popen([sys.executable, "-I", str(job), "watch", "0"], cwd=str(self.base), env=env or self.env,
                             stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        self.addCleanup(p.stderr.close)
        self.addCleanup(p.stdout.close)
        self.addCleanup(p.wait)
        self.addCleanup(p.kill)
        line = p.stdout.readline()
        m = re.match(r"watch: 127\.0\.0\.1:(\d+)/\?c=(\S+)", line)
        self.assertIsNotNone(m, f"bad first line {line!r}")
        self.port, self.code = int(m.group(1)), m.group(2)
        status, _, headers = self.http_full("GET", f"/?c={self.code}", cookie=False)
        self.assertEqual(status, 303)
        self.cookie = headers["Set-Cookie"].split(";")[0].split("=", 1)[1]
        return p

    def spec_ready_job(self, jid="s"):
        self.new_spec(jid)


class TestWatch(Watch):
    def test_it_starts_without_a_terminal(self):
        self.start_watch()
        self.assertEqual(self.http("GET", "/api/build/jobs")[0], 200)

    def test_static_assets_need_a_session_and_are_whitelisted(self):
        self.start_watch()
        self.assertEqual(self.http_full("GET", "/static/app.js", cookie=False)[0], 403)
        self.assertEqual(self.http_full("GET", "/static/../bin/job")[0], 403)
        self.assertEqual(self.http_full("GET", "/static/nope.js")[0], 403)
        status, _, headers = self.http_full("GET", "/static/app.js", xalphonse=False)
        self.assertEqual(status, 200)
        self.assertEqual(headers["Content-Type"], "text/javascript")

    def test_any_script_in_dist_is_served_and_nothing_outside_it(self):
        self.start_watch()
        dist = Path(JOB).resolve().parents[1] / "dashboard" / "dist"
        extra = dist / "zz-new-module.js"
        extra.write_text("export {};\n")
        self.addCleanup(extra.unlink)
        self.assertEqual(self.http_full("GET", "/static/zz-new-module.js")[0], 200)
        for name in ("..%2Fbin%2Fjob", "app.ts", "zz-new-module.js%00.css", "ZZ.js"):
            self.assertEqual(self.http_full("GET", f"/static/{name}")[0], 403, name)

    def test_a_board_whose_code_changed_says_to_restart(self):
        copy = self.base / "alphonse-copy"
        shutil.copytree(Path(JOB).resolve().parents[1], copy, ignore=shutil.ignore_patterns("tests", "__pycache__"))
        self.start_watch(job=copy / "bin" / "job")
        self.assertIn(b"connecting", self.http("GET", "/")[1])
        os.utime(copy / "bin" / "board", (1, 1))
        page = self.http("GET", "/")[1]
        self.assertIn(b"restart the board", page)
        self.assertNotIn(b"connecting", page)

    def test_the_jobs_response_flags_a_board_whose_code_changed(self):
        copy = self.base / "alphonse-copy"
        shutil.copytree(Path(JOB).resolve().parents[1], copy, ignore=shutil.ignore_patterns("tests", "__pycache__"))
        self.start_watch(job=copy / "bin" / "job")
        self.assertNotIn("X-Board-Stale", self.http_full("GET", "/api/build/jobs")[2])
        os.utime(copy / "bin" / "board", (1, 1))
        status, _, headers = self.http_full("GET", "/api/build/jobs")
        self.assertEqual(status, 200)
        self.assertEqual(headers.get("X-Board-Stale"), "1")

    def copy_of_alphonse(self):
        copy = self.base / "alphonse-copy"
        shutil.copytree(Path(JOB).resolve().parents[1], copy, ignore=shutil.ignore_patterns("tests", "__pycache__"))
        return copy

    def test_the_jobs_response_carries_a_stamp_that_changes_when_the_page_does(self):
        copy = self.copy_of_alphonse()
        self.start_watch(job=copy / "bin" / "job")
        first = self.http_full("GET", "/api/build/jobs")[2]["X-Dist"]
        self.assertEqual(self.http_full("GET", "/api/build/jobs")[2]["X-Dist"], first)
        (copy / "dashboard" / "dist" / "zz-new-module.js").write_text("export {};\n")
        self.assertNotEqual(self.http_full("GET", "/api/build/jobs")[2]["X-Dist"], first)

    def test_dev_mode_restarts_the_board_when_its_code_changes(self):
        copy = self.copy_of_alphonse()
        p = subprocess.Popen([sys.executable, "-I", str(copy / "bin" / "job"), "watch", "0"], cwd=str(self.base),
                             env={**self.env, "ALPHONSE_DEV": "1"}, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                             stderr=subprocess.DEVNULL, text=True)
        self.addCleanup(p.stdout.close)
        self.addCleanup(p.wait)
        self.addCleanup(p.send_signal, signal.SIGINT)
        guard = threading.Timer(60, p.kill)
        guard.daemon = True
        guard.start()
        self.addCleanup(guard.cancel)
        first = p.stdout.readline()
        self.assertRegex(first, r"^watch: 127\.0\.0\.1:\d+/\?c=\S+")
        os.utime(copy / "bin" / "board", (time.time() + 5, time.time() + 5))
        second = p.stdout.readline()
        self.assertRegex(second, r"^watch: 127\.0\.0\.1:\d+/\?c=\S+")
        self.assertNotEqual(first, second)

    def test_login_rules(self):
        self.start_watch()
        self.assertEqual(self.http_full("GET", "/", cookie=False)[0], 403)
        self.assertEqual(self.http_full("GET", "/?c=wrong", cookie=False)[0], 403)
        self.assertEqual(self.http_full("GET", f"/?c={self.code}", cookie=False, host="evil.example")[0], 403)
        self.assertEqual(self.http_full("GET", f"/?c={self.code}", cookie=False)[0], 303)
        self.assertEqual(self.http("GET", "/api/build/jobs", cookie=False)[0], 403)
        self.assertEqual(self.http("GET", "/api/build/jobs", xalphonse=False)[0], 403)
        self.assertEqual(self.http("GET", "/api/build/jobs")[0], 200)

    def test_a_link_code_always_lands_on_a_clean_root(self):
        self.start_watch()
        status, _, headers = self.http_full("GET", f"/?c={self.code}")
        self.assertEqual((status, headers["Location"]), (303, "/"))
        self.assertIn("Set-Cookie", headers)
        status, _, headers = self.http_full("GET", "/?c=wrong")
        self.assertEqual((status, headers["Location"]), (303, "/"))
        self.assertNotIn("Set-Cookie", headers)

    def test_a_fresh_redeem_loads_the_page_and_its_scripts(self):
        self.start_watch()
        status, _, headers = self.http_full("GET", f"/?c={self.code}", cookie=False)
        self.assertEqual(status, 303)
        cookie = headers["Set-Cookie"].split(";")[0].split("=", 1)[1]
        self.assertEqual(self.http_full("GET", "/", cookie=cookie, xalphonse=False)[0], 200)
        app = (Path(JOB).resolve().parents[1] / "dashboard" / "dist" / "app.js").read_text()
        imported = set(re.findall(r'from "/static/([\w-]+\.js)"', app))
        self.assertIn("ask.js", imported)
        for name in sorted(imported | {"app.js"}):
            self.assertEqual(self.http_full("GET", f"/static/{name}", cookie=cookie, xalphonse=False)[0], 200, name)

    def test_it_serves_the_board(self):
        self.spec_ready_job()
        self.start_watch()
        status, page = self.http("GET", "/")
        self.assertEqual(status, 200)
        self.assertIn(b"<title>Alphonse</title>", page)
        self.assertIn(b'id="boardtabs"', page)
        jobs = json.loads(self.http("GET", "/api/build/jobs")[1])
        self.assertEqual([j["id"] for j in jobs], ["s"])
        self.assertEqual(self.http("GET", "/api/build/file?job=s&name=spec.md")[0], 200)

    def test_the_buttons_work_from_the_board_an_agent_started(self):
        self.spec_ready_job()
        self.start_watch()
        job = json.loads(self.http("GET", "/api/build/jobs")[1])[0]
        self.assertTrue(job["can_approve"])
        self.assertEqual(self.http("POST", "/api/build/approve", body={"id": "s"})[0], 200)
        self.assertTrue(self.js("s")["approvals"].get("spec"))
        self.assertTrue(any(e["actor"] == "human" and e["action"] == "approve" for e in self.audit_lines()))

    def test_the_board_sets_stage_notes_and_shows_the_fixed_stage_skill(self):
        self.spec_ready_job()
        self.start_watch()
        self.assertEqual(self.http("POST", "/api/build/skill", body={"id": "s", "name": "qa-review", "off": True})[0], 404)
        self.assertEqual(self.http("POST", "/api/build/brief", body={"id": "s", "stage": "spec", "text": "keep it small"})[0], 200)
        self.assertEqual(self.js("s")["briefs"], {"spec": "keep it small"})
        self.assertIn("USER NOTE for this stage, follow it: keep it small", self.ok("queue").stdout)
        self.assertEqual(json.loads(self.http("GET", "/api/build/jobs")[1])[0]["stage_skill"], "prd-mode")

    def test_act_mode_from_chat_shows_runs_out_and_the_board_can_end_it(self):
        self.spec_ready_job()
        self.start_watch()
        self.no("act", "on")
        (self.state / "chat.sha256").write_text(hashlib.sha256(b"k").hexdigest() + "\n")
        self.ok("act", "on", extra_env={"ALPHONSE_CHAT_KEY": "k"})
        until = (self.state / "act-until").read_text().strip()
        self.assertGreater(until, time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()))
        self.assertEqual(self.http("POST", "/api/build/actoff", body={"id": ""})[0], 200)
        self.assertFalse((self.state / "act-until").exists())
        (self.state / "act-until").write_text("2000-01-01T00:00:00Z\n")
        loader = importlib.machinery.SourceFileLoader("job_act", str(JOB))
        mod = importlib.util.module_from_spec(importlib.util.spec_from_loader("job_act", loader))
        with unittest.mock.patch.dict(os.environ, {"ALPHONSE_ROOT": str(self.root)}):  # noqa: TID251
            loader.exec_module(mod)
        self.assertEqual(mod.act_until(), "")
        self.assertEqual([e["action"] for e in self.audit_lines() if e["action"].startswith("act-")], ["act-on", "act-off"])

    def test_the_cli_human_commands_stay_refused_next_to_a_watcher(self):
        self.spec_ready_job()
        self.start_watch()
        for cmd in ("approve", "commit", "unblock"):
            out = self.no(cmd, "s", *(["spec"] if cmd == "approve" else []))
            self.assertIn("board", out.stderr)

    def test_a_second_browser_can_use_the_same_link(self):
        self.start_watch()
        self.assertEqual(self.http_full("GET", f"/?c={self.code}", cookie=False)[0], 303)

    def test_the_start_is_audited_as_an_agent_action(self):
        self.start_watch()
        lines = [e for e in self.audit_lines() if e["action"] == "watch"]
        self.assertEqual(len(lines), 1)
        self.assertEqual(lines[0]["actor"], "agent")

    def test_two_boards_on_one_host_stay_logged_in(self):
        jar, ports = {}, []
        for _ in range(2):
            self.start_watch()
            headers = self.http_full("GET", f"/?c={self.code}", cookie=False)[2]
            name, value = headers["Set-Cookie"].split(";")[0].split("=", 1)
            jar[name] = value  # one jar for both: browsers scope cookies by host, not port
            ports.append(self.port)
        cookies = "; ".join(f"{k}={v}" for k, v in jar.items())
        for port in ports:
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=15)
            self.addCleanup(conn.close)
            conn.request("GET", "/api/build/jobs", headers={"Host": f"127.0.0.1:{port}", "Cookie": cookies, "X-Alphonse": "1"})
            self.assertEqual(conn.getresponse().status, 200, f"board on port {port}")


class TestWatchRebuild(Watch):
    """Each test runs a copy of bin/job, bin/board and dashboard/ so the real repo is never written."""

    def setUp(self):
        super().setUp()
        self.copy = self.base / "x"
        (self.copy / "bin").mkdir(parents=True)
        shutil.copy2(JOB, self.copy / "bin" / "job")
        shutil.copy2(JOB.parent / "board", self.copy / "bin" / "board")
        shutil.copy2(JOB.parent / "_compat.py", self.copy / "bin" / "_compat.py")
        shutil.copytree(JOB.parent.parent / "dashboard", self.copy / "dashboard")
        shutil.copytree(JOB.parent.parent / "nodes", self.copy / "nodes")
        self.dist = self.copy / "dashboard" / "dist"
        for src in (self.copy / "dashboard").glob("*.ts"):  # fixed clock
            os.utime(src, (1_000_000, 1_000_000))
            os.utime(self.dist / f"{src.stem}.js", (1_000_010, 1_000_010))

    def start_copy(self, env=None):
        return self.start_watch(self.copy / "bin" / "job", env)

    def stale_source_with_failing_build(self, env):
        os.utime(self.copy / "dashboard" / "app.ts", (1_000_100, 1_000_100))
        old = (self.dist / "app.js").read_bytes()
        p = self.start_copy(env)
        status, body = self.http("GET", "/static/app.js")
        self.assertEqual((status, body), (200, old))
        p.kill()
        p.wait()
        warnings = [l for l in p.stderr.read().splitlines() if l.startswith("dashboard:")]
        self.assertEqual(len(warnings), 1, warnings)

    def assert_node_never_runs(self):
        marker = self.base / "node-ran"
        (self.fakebin / "node").write_text(f"#!/bin/sh\necho ran >> {marker}\nexit 1\n")
        (self.fakebin / "node").chmod(0o755)
        p = self.start_copy()
        p.kill()
        p.wait()
        self.assertEqual([l for l in p.stderr.read().splitlines() if l.startswith("dashboard:")], [])
        self.assertEqual([e for e in self.audit_lines() if e["action"] == "dashboard-build"], [])
        self.assertFalse(marker.exists())

    def test_a_dist_newer_than_its_sources_is_not_rebuilt(self):
        self.assert_node_never_runs()

    def test_a_dist_with_the_same_mtime_as_its_sources_is_not_rebuilt(self):
        for built in self.dist.glob("*.js"):
            os.utime(built, (1_000_000, 1_000_000))
        self.assert_node_never_runs()

    @unittest.skipUnless(NODE_24, "needs node 24 or later")
    def test_a_stale_source_rebuilds_dist_without_a_warning(self):
        built = (self.dist / "app.js").read_bytes()
        (self.dist / "app.js").write_bytes(built + b"// edited by hand\n")
        os.utime(self.dist / "app.js", (1_000_010, 1_000_010))  # the write reset the mtime
        os.utime(self.copy / "dashboard" / "app.ts", (1_000_100, 1_000_100))
        p = self.start_copy()
        self.assertEqual(self.http("GET", "/static/app.js"), (200, built))
        p.kill()
        p.wait()
        self.assertEqual((self.dist / "app.js").read_bytes(), built)
        self.assertEqual([l for l in p.stderr.read().splitlines() if l.startswith("dashboard:")], [])

    @unittest.skipUnless(NODE_24, "needs node 24 or later")
    def test_a_missing_dist_file_is_rebuilt_before_the_first_request(self):
        old = (self.dist / "app.js").read_bytes()
        (self.dist / "app.js").unlink()
        self.start_copy()
        self.assertEqual(self.http("GET", "/static/app.js"), (200, old))
        self.assertEqual((self.dist / "app.js").read_bytes(), old)

    def test_a_failed_rebuild_still_serves_the_committed_dist(self):
        (self.fakebin / "node").write_text("#!/bin/sh\necho boom >&2\nexit 1\n")
        (self.fakebin / "node").chmod(0o755)
        self.stale_source_with_failing_build(self.env)

    def test_a_missing_node_still_serves_the_committed_dist(self):
        self.stale_source_with_failing_build({**self.env, "PATH": str(self.fakebin)})


if __name__ == "__main__":
    unittest.main()
