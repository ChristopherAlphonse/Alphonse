"""job cleanup stops only the agent group a dead tick recorded, and only while its start time still matches."""
import json, os, subprocess, sys, time, unittest
from pathlib import Path

from test_job import Alphonse


def start_of(pid):
    """The start time bin/job records: clock ticks from /proc where it exists, else the `ps` start time."""
    try:
        return int(Path(f"/proc/{pid}/stat").read_text().rsplit(")", 1)[1].split()[19])
    except (OSError, ValueError, IndexError):
        return subprocess.run(["ps", "-o", "lstart=", "-p", str(pid)], capture_output=True, text=True).stdout.strip()


class TestCleanup(Alphonse):
    def record(self, name, pgid, start):
        d = self.state / "run"
        d.mkdir(parents=True, exist_ok=True)
        (d / f"{name}.json").write_text(json.dumps({"tick": 2**22 + 1, "tick_start": "never", "pgid": pgid, "start": start, "harness": "claude"}))
        return d / f"{name}.json"

    def sleeper(self):
        p = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"], start_new_session=True)
        self.addCleanup(lambda: (p.kill(), p.wait()))
        return p

    def test_stops_an_orphan_group(self):
        p = self.sleeper()
        rec = self.record("a", p.pid, start_of(p.pid))
        self.ok("cleanup")
        self.assertIsNotNone(p.wait(timeout=10))
        self.assertFalse(rec.exists())

    def test_leaves_a_process_whose_start_time_differs(self):
        p = self.sleeper()
        rec = self.record("b", p.pid, "Thu Jan  1 00:00:00 1970")
        self.ok("cleanup")
        time.sleep(0.3)
        self.assertIsNone(p.poll())
        self.assertFalse(rec.exists())

    def test_leaves_a_group_whose_tick_is_alive(self):
        p = self.sleeper()
        rec = self.record("c", p.pid, start_of(p.pid))
        rec.write_text(json.dumps({"tick": os.getpid(), "tick_start": start_of(os.getpid()), "pgid": p.pid, "start": start_of(p.pid), "harness": "claude"}))
        self.ok("cleanup")
        self.assertIsNone(p.poll())
        self.assertTrue(rec.exists())

    def test_procs_lists_a_recorded_group_and_signals_nothing(self):
        p = self.sleeper()
        self.record("d", p.pid, start_of(p.pid))
        self.assertIn(f"managed    pgid {p.pid}", self.ok("procs").stdout)
        self.assertIsNone(p.poll())

    def stray(self):
        """An agent-named process nobody here started: detached, parent launchd."""
        link = self.fakebin / "claude"
        link.symlink_to("/bin/sleep")
        pid = int(subprocess.run(["sh", "-c", f"{link} 60 >/dev/null 2>&1 & echo $!"], capture_output=True, text=True).stdout)
        self.addCleanup(lambda: subprocess.run(["kill", str(pid)], capture_output=True))
        return pid

    def test_stop_proc_is_refused_unless_the_project_allows_it(self):
        pid = self.stray()
        self.assertIn(f"UNMANAGED  pid {pid}", self.ok("procs").stdout)
        self.no("stop-proc", str(pid))
        os.kill(pid, 0)

    def test_stop_proc_stops_only_a_listed_unmanaged_process(self):
        pid = self.stray()
        (self.state / "config.json").write_text(json.dumps({"unmanaged": "stop"}))
        self.no("stop-proc", str(os.getpid()))
        self.ok("stop-proc", str(pid))
        with self.assertRaises(ProcessLookupError):
            os.kill(pid, 0)


if __name__ == "__main__":
    unittest.main()
