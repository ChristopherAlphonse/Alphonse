"""Shared bits for the developer commands. Not a command itself."""

import importlib.util
import shutil
import subprocess
import sys
from pathlib import Path

ALPHONSE = Path(__file__).resolve().parent.parent


def ruff(*args):
    """Run ruff from the alphonse directory, using whatever is installed."""
    if importlib.util.find_spec("ruff") is not None:
        command = [sys.executable, "-m", "ruff"]
    elif shutil.which("ruff"):
        command = ["ruff"]
    elif shutil.which("uvx"):
        command = ["uvx", "ruff"]
    else:
        print("ruff not found: install it with `uv tool install ruff` or `python -m pip install ruff`", file=sys.stderr)
        return 2
    return subprocess.run([*command, *args], cwd=ALPHONSE).returncode


def oxlint():
    """Lint the TypeScript and JavaScript with oxlint (a dev dependency: run npm ci)."""
    npx = shutil.which("npx")
    if not npx:
        print("npx not found: skipping oxlint", file=sys.stderr)
        return 0
    return subprocess.run([npx, "--no-install", "oxlint"], cwd=ALPHONSE).returncode


def dashboard_checks():
    """The generated page must match its source, and the source must typecheck."""
    node = shutil.which("node")
    if not node:
        print("node not found: skipping the dashboard build check", file=sys.stderr)
        return 0
    build = subprocess.run([node, str(ALPHONSE / "dashboard" / "build.mjs"), "--check"], cwd=ALPHONSE).returncode
    tsc = shutil.which("tsc")
    if not tsc:
        print("tsc not found: skipping the TypeScript check", file=sys.stderr)
        return build
    types = subprocess.run([tsc, "-p", str(ALPHONSE / "dashboard" / "tsconfig.json")], cwd=ALPHONSE).returncode
    return build or types
