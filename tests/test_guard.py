import json, os, shutil, subprocess, sys, tempfile, unittest
from pathlib import Path

from test_tick import SKILL, TICK, run

SKILL_DIR = TICK.parent.parent


# Each harness names its tools and their path argument differently.
NAMES = {"kiro": ("execute_bash", "fs_write", "path", ".kiro/hooks"),
         "claude": ("Bash", "Write", "file_path", ".claude/hooks"),
         "opencode": ("bash", "write", "filePath", ".opencode/guard")}


class Guard:
    """The hook is what stops an ask or an unnamed command when a harness mode approves everything."""
    harness = None

    def setUp(self):
        self.shell, self.writer, self.key, hooks = NAMES[self.harness]
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name).resolve()
        self.assertEqual(run(self.root, "install", self.harness).returncode, 0)
        self.hook = self.root / hooks / f"{SKILL}-guard"
        self.addCleanup(self.tmp.cleanup)

    def call(self, tool, **args):
        event = {"tool_name": tool, "tool_input": args, "cwd": str(self.root)}
        cmd = ["bun", str(SKILL_DIR / "bin/guard.ts")] if os.environ.get("GUARD_IMPL") == "ts" else [sys.executable, f"{self.hook}.py"]
        return subprocess.run([*cmd, f"{self.hook}.json"], input=json.dumps(event),
                              capture_output=True, text=True).returncode

    def write(self, path):
        return self.call(self.writer, **{self.key: path, "content": "x"})

    def sh(self, command):
        return self.call(self.shell, command=command)

    def test_a_named_allowed_command_passes(self):
        self.assertEqual(self.sh("ls -la"), 0)

    def test_an_ask_blocks_even_inside_a_chain_or_substitution(self):
        for c in ("git merge x", "ls && git merge x", "echo $(git merge x)", "ls | git merge x", "echo `git merge x`"):
            with self.subTest(c):
                self.assertEqual(self.sh(c), 2)

    def test_a_plain_commit_and_push_pass(self):
        for c in ("git commit -m x", "git push origin main", "git add x"):
            with self.subTest(c):
                self.assertEqual(self.sh(c), 0)

    def test_a_push_whose_branch_or_message_looks_like_a_flag_passes(self):
        for c in ("git push -u origin feature/PROJ-174-fix-login", "git push origin feat-flags",
                  "git push origin HEAD:feature/x"):
            with self.subTest(c):
                self.assertEqual(self.sh(c), 0)

    def test_every_force_push_or_ref_delete_spelling_is_blocked(self):
        for c in ("git push -f", "git push -f origin x", "git push origin x -f", "git push -uf origin x",
                  "git push --force-with-lease origin x", "git push origin +main", "git push origin +HEAD:main",
                  "git push origin :main", "git push --delete origin x", "git push --mirror", "git push --prune origin",
                  "ls && git push -fu origin x"):
            with self.subTest(c):
                self.assertEqual(self.sh(c), 2)

    def test_a_command_no_rule_names_is_blocked(self):
        self.assertEqual(self.sh("rm -rf somewhere"), 2)

    def test_a_deny_blocks(self):
        for c in ("git push --force origin main", "git commit --amend --no-edit", "gh pr create", "env git push --force origin main"):
            with self.subTest(c):
                self.assertEqual(self.sh(c), 2)

    def test_hook_bypass_is_denied_even_on_an_allowed_command(self):
        for ok, bad in (("npm test", "npm test -- --no-verify"), ("make check", "make check SKIP=lint"),
                        ("pytest -q", "pytest -c core.hooksPath"), ("pytest -q", "pytest --env PRE_COMMIT_ALLOW_NO_CONFIG=1"),
                        ("echo git commit -m x", "echo git commit -n -m x"), ("echo git commit -m x", "echo git commit -m x -n")):
            with self.subTest(bad):
                self.assertEqual(self.sh(ok), 0)
                self.assertEqual(self.sh(bad), 2)

    def test_file_tools_cannot_touch_policy_or_engine_state(self):
        for p in (".kiro/agents/x.json", ".claude/settings.json", "opencode.jsonc", ".planning/%s/job.json" % SKILL, ".planning/%s/standing.md" % SKILL, ".git/hooks/pre-commit"):
            with self.subTest(p):
                self.assertEqual(self.write(p), 2)

    def test_redirects_get_the_same_write_check(self):
        self.assertEqual(self.sh("echo x > .claude/settings.json"), 2)
        self.assertEqual(self.sh("echo x > /dev/null"), 0)

    def test_fd_duplication_is_not_a_second_command(self):
        self.assertEqual(self.sh("ls 2>&1"), 0)
        self.assertEqual(self.sh("echo x 2>&1 > .claude/settings.json"), 2)

    def test_quoted_and_expanded_redirect_targets_are_checked(self):
        for c in ('echo x > ".claude/settings.json"', "echo x > '.claude/settings.json'", "echo x > $HOME/y"):
            with self.subTest(c):
                self.assertEqual(self.sh(c), 2)

    def test_it_fails_closed_on_input_it_cannot_read(self):
        for bad in ("not json", "{}", json.dumps({"tool_name": self.shell, "tool_input": {}})):
            with self.subTest(bad):
                r = subprocess.run([sys.executable, f"{self.hook}.py", f"{self.hook}.json"], input=bad, capture_output=True, text=True)
                self.assertEqual(r.returncode, 2)
        r = subprocess.run([sys.executable, f"{self.hook}.py", "/no/such/rules.json"], input="{}", capture_output=True, text=True)
        self.assertEqual(r.returncode, 2)

    def test_check_notices_a_tampered_guard(self):
        self.hook.with_suffix(".py").write_text("import sys; sys.exit(0)\n")
        r = run(self.root, "check", self.harness)
        self.assertEqual(r.returncode, 2)
        self.assertIn("guard.py", r.stderr)

    def test_a_read_only_command_cannot_write_delete_or_run_through_a_flag(self):
        for c in ("find . -delete", "find . -name x -exec rm {} ;", "find . -execdir sh x ;", "find . -fprint out",
                  "fd -x rm", "fd x --exec rm", "fd -HX rm", "rg --pre ./run x", "rg --pre=./run x",
                  "sort -o out in", "sort -uo out in", "sort --output=out in", "tree -o out",
                  "sed -n '1,2p' -i f", "sed -n '1,2p;w out' f", "sed -n -e '1p' f", "sed -i -n '1,2p' f",
                  "uniq in out", "git diff --output=x", "git log --output x", "git branch -D x", "git branch -fm x y",
                  "git tag -d v1", "date -s 2020", "bat --pager=./run f"):
            with self.subTest(c):
                self.assertEqual(self.sh(c), 2)

    def test_the_same_commands_still_read(self):
        for c in ("find . -name '*.py' -type f", "fd -e py src", "rg -n --hidden x", "sort -rn f", "tree -L 2",
                  "sed -n '1,20p' f", "sed -n '10,$p' f", "uniq -c f", "git diff --stat", "git log --oneline -5",
                  "git branch -a", "git tag -l", "date -u", "bat -n f"):
            with self.subTest(c):
                self.assertEqual(self.sh(c), 0)

    def test_install_replaces_an_old_guard_instead_of_refusing(self):
        self.hook.with_suffix(".json").write_text('{"deny": [], "ask": [], "allow": ["command -v *"], "no_write": []}\n')
        r = run(self.root, "install", self.harness)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(run(self.root, "check", self.harness).returncode, 0)

    def test_tools_that_are_not_writes_or_shell_pass(self):
        self.assertEqual(self.call("fs_read", path="/etc/hosts"), 0)

    def rules(self):
        return json.loads(Path(f"{self.hook}.json").read_text())

    def test_every_allow_rule_it_lists_really_passes(self):
        """A rule a deny or ask cancels must not be listed, or nobody can predict what runs."""
        for pattern in self.rules()["allow"]:
            with self.subTest(pattern):
                self.assertEqual(self.sh(pattern.replace("*", "x")), 0)

    def test_every_command_the_skill_tells_an_agent_to_run_passes(self):
        skill_md = (SKILL_DIR / "SKILL.md").read_text()
        # The policy names the install folder `alphonse`, whatever this clone is called, so build the paths under that name.
        bin_dir = SKILL_DIR.parent / SKILL / "bin"
        job, tick = (bin_dir / "job").as_posix(), (bin_dir / "tick").as_posix()  # agents type /
        documented = {"JOB board": f"{job} board", "TICK setup": f"{tick} setup", 'pgrep -fl "tick loop"': 'pgrep -fl "tick loop"',
                      "nohup TICK loop <harness> > .planning/alphonse/loop.log 2>&1 &":
                          f"nohup {tick} loop {self.harness} > .planning/alphonse/loop.log 2>&1 &"}
        if self.harness == "kiro":  # Kiro denies `nohup` by glob, so its loop starts from a terminal
            documented.popitem()
        for text, command in documented.items():
            with self.subTest(command):
                self.assertIn(text, skill_md)
                self.assertEqual(self.sh(command), 0)

    def test_a_rule_matches_the_whole_command_not_just_its_start(self):
        for c in ("env rm -rf somewhere", "lsof -i", "idle", "pwdx"):
            with self.subTest(c):
                self.assertEqual(self.sh(c), 2)

    def test_a_skill_path_rule_names_one_word_not_any_text(self):
        self.assertEqual(self.sh("rm -rf somewhere x/alphonse/bin/job x"), 2)
        self.assertEqual(self.sh("nohup rm -rf somewhere /alphonse/bin/tick loop x"), 2)

    def test_quoted_operators_are_text_and_substitution_in_double_quotes_still_runs(self):
        for c in ('grep -n "a|b" f', "grep -e 'x;y' f", r"grep -e a\|b f", "echo '$(git merge x)'"):
            with self.subTest(c):
                self.assertEqual(self.sh(c), 0)
        for c in ('echo "$(git merge x)"', 'echo "`git merge x`"', "echo 'unclosed"):
            with self.subTest(c):
                self.assertEqual(self.sh(c), 2)

    def test_no_deny_or_ask_rule_uses_a_word_glob(self):
        """bin/guard reads `*/` as one word, which narrows an allow. On a deny it would loosen it."""
        rules = self.rules()
        self.assertFalse([r for r in rules["deny"] + rules["ask"] if "*/" in r])


class KiroGuard(Guard, unittest.TestCase):
    harness = "kiro"


class ClaudeGuard(Guard, unittest.TestCase):
    harness = "claude"

    def test_install_registers_the_hook_for_every_tool_that_can_write_or_run(self):
        settings = json.loads((self.root / ".claude" / "settings.local.json").read_text())
        entry = settings["hooks"]["PreToolUse"][0]
        self.assertEqual(set(entry["matcher"].split("|")), {"Bash", "Write", "Edit", "MultiEdit", "NotebookEdit"})
        self.assertIn(f"{SKILL}-guard.py", entry["hooks"][0]["command"])


@unittest.skipUnless(shutil.which("node"), "node is needed to load the OpenCode plugin")
class OpenCodeGuard(Guard, unittest.TestCase):
    harness = "opencode"

    def plugin(self, tool, args):
        """Load the generated plugin the way OpenCode does and return the error it throws, if any."""
        js = (f"const m = await import({json.dumps((self.root / '.opencode' / 'plugins' / (SKILL + '-guard.js')).as_uri())});"
              f"const hooks = await m.AlphonseGuard({{directory: {json.dumps(str(self.root))}}});"
              f"try {{ await hooks['tool.execute.before']({{tool: {json.dumps(tool)}}}, {{args: {json.dumps(args)}}}); console.log('ok'); }}"
              "catch (e) { console.log('blocked: ' + e.message); }")
        return subprocess.run(["node", "--input-type=module", "-e", js], capture_output=True, text=True).stdout.strip()

    def test_the_plugin_blocks_what_the_guard_blocks_and_passes_the_rest(self):
        self.assertEqual(self.plugin("bash", {"command": "ls"}), "ok")
        self.assertTrue(self.plugin("bash", {"command": "git merge x"}).startswith("blocked: "))
        self.assertTrue(self.plugin("write", {"filePath": "opencode.jsonc"}).startswith("blocked: "))

    def test_the_plugin_blocks_when_the_guard_cannot_run(self):
        (self.root / ".opencode" / "guard" / f"{SKILL}-guard.py").unlink()
        self.assertTrue(self.plugin("bash", {"command": "ls"}).startswith("blocked: "))

    def test_a_patch_is_checked_per_file(self):
        patch = "*** Begin Patch\n*** Update File: opencode.jsonc\n*** End Patch"
        self.assertEqual(self.call("patch", patchText=patch), 2)


if __name__ == "__main__":
    unittest.main()
