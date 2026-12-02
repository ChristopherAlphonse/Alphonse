"""The board chat starts a new conversation after 20 turns on one session, so a resumed chat never grows without end."""
import fcntl, json, unittest

from test_job import Alphonse

NEW_CHAT = "Started a new chat to keep it fast. Earlier messages are not carried over."


class TestChatTurnCap(Alphonse):
    def setUp(self):
        super().setUp()
        self.calls = self.base / "calls.jsonl"
        stub = self.fakebin / "claude"
        stub.write_text(
            "#!/usr/bin/env python3\nimport json, sys\n"
            f"open({str(self.calls)!r}, 'a').write(json.dumps(sys.argv[1:]) + '\\n')\n"
            "sys.stdin.read()\n"
            "a = sys.argv[1:]\n"
            "sid = a[a.index('--resume') + 1] if '--resume' in a else 'fresh'\n"
            "print(json.dumps({'result': 'ok', 'session_id': sid}))\n")
        stub.chmod(0o755)

    def ask(self, session):
        st, body = self.http("POST", "/api/ask", body={"id": "", "board": "build", "question": "hi", "session": session, "engine": "claude"})
        self.assertEqual(st, 200)
        return json.loads(body)

    def test_the_bot_may_create_a_job_but_never_press_a_board_button(self):
        self.board()
        self.ask("")
        allowed = [a for a in json.loads(self.calls.read_text().splitlines()[0]) if a.startswith("Bash(")]
        self.assertTrue(any(a.endswith(" create:*)") for a in allowed), allowed)
        for button in ("approve", "commit", "unblock"):
            self.assertFalse(any(f" {button}:*)" in a for a in allowed), allowed)
        self.assertTrue(any(a == "Bash(git commit*)" for a in allowed), allowed)
        self.assertTrue(any(a == "Bash(git push*)" for a in allowed), allowed)

    def resumed(self):
        return ["--resume" in json.loads(l) for l in self.calls.read_text().splitlines()]

    def test_turn_21_on_one_session_starts_a_new_chat(self):
        self.board()
        for _ in range(20):
            out = self.ask("s1")
            self.assertEqual((out["answer"], out["session"]), ("ok", "s1"))
        out = self.ask("s1")
        self.assertTrue(out["answer"].startswith(NEW_CHAT + "\n\n"), out)
        self.assertEqual(out["session"], "fresh")
        self.assertEqual(self.resumed(), [True] * 20 + [False])
        self.assertEqual(self.ask("fresh")["answer"], "ok")
        self.assertTrue(self.resumed()[-1])

    def test_kiro_turns_share_one_session_across_boards(self):
        stub = self.fakebin / "kiro-cli"
        stub.write_text(
            "#!/usr/bin/env python3\nimport json, sys\n"
            f"open({str(self.calls)!r}, 'a').write(json.dumps(sys.argv[1:]) + '\\n')\n"
            "a = sys.argv[1:]\n"
            "sid = a[a.index('--resume-id') + 1] if '--resume-id' in a else 'sess_first'\n"
            "print(json.dumps({'type': 'runFinished', 'data': {'sessionId': sid, 'status': 'success', 'finalText': 'ok'}}))\n")
        stub.chmod(0o755)
        self.board()
        (self.state / "config.json").write_text(json.dumps({"engines": ["kiro"]}))
        for board in ("build", "review"):
            st, body = self.http("POST", "/api/ask", body={"id": "", "board": board, "question": "hi", "session": "", "engine": "kiro"})
            self.assertEqual((st, json.loads(body)["answer"]), (200, "ok"))
        calls = [json.loads(line) for line in self.calls.read_text().splitlines()]
        self.assertNotIn("--resume-id", calls[0])
        self.assertEqual(calls[1][calls[1].index("--resume-id") + 1], "sess_first")

    def test_loading_the_dashboard_starts_no_agent(self):
        marker = self.base / "started"
        for name in ("opencode", "kiro-cli"):
            stub = self.fakebin / name
            stub.write_text(f"#!/bin/sh\ntouch {marker}\n")
            stub.chmod(0o755)
        self.board()
        st, body = self.http("GET", "/api/engines")
        self.assertEqual((st, sorted(json.loads(body))), (200, ["claude"]), "only claude is on unless the project enables more")
        (self.state / "config.json").write_text(json.dumps({"harness": "kiro"}))
        st, body = self.http("GET", "/api/engines")
        self.assertEqual(sorted(json.loads(body)), ["kiro"], "the project's harness is the default engine")
        (self.state / "config.json").write_text(json.dumps({"engines": ["claude", "opencode", "kiro"]}))
        st, body = self.http("GET", "/api/engines")
        self.assertEqual(sorted(json.loads(body)), ["claude", "kiro", "opencode"])
        self.assertFalse(marker.exists(), "GET /api/engines started a CLI")

    def test_a_disabled_engine_is_refused(self):
        self.board()
        st, body = self.http("POST", "/api/ask", body={"id": "", "board": "build", "question": "hi", "session": "", "engine": "opencode"})
        self.assertIn("not enabled", json.loads(body)["error"])
        self.assertFalse(self.calls.exists())

    def test_a_refused_login_stops_every_later_start(self):
        self.board()
        (self.fakebin / "claude").write_text(
            "#!/usr/bin/env python3\nimport json, sys\n"
            f"open({str(self.calls)!r}, 'a').write('x\\n')\n"
            "print(json.dumps({'is_error': True, 'result': 'Invalid API key. Please run /login'}))\nsys.exit(1)\n")
        self.assertIn("Invalid API key", self.ask("")["error"])
        again = self.ask("")["error"]
        self.assertIn("sign in again", again)
        self.assertIn("/run/auth-claude.block", again)
        self.assertEqual(self.calls.read_text().count("x"), 1, "a second CLI started after the login was refused")

    def test_a_second_agent_is_refused_while_one_runs(self):
        self.board()
        (self.state / "run").mkdir(parents=True, exist_ok=True)
        with open(self.state / "run" / "agent.lock", "w") as slot:
            fcntl.flock(slot, fcntl.LOCK_EX)
            self.assertIn("one at a time", self.ask("")["error"])
        self.assertEqual(self.ask("")["answer"], "ok")
        self.assertEqual(list((self.state / "run").glob("*.json")), [], "the run record outlived its agent")


if __name__ == "__main__":
    unittest.main()
