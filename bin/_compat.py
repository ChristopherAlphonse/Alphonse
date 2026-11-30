"""The few OS calls the alphonse makes that differ between POSIX and Windows. Nothing else lives here."""
import json, os, subprocess, sys, time

WIN = sys.platform == "win32"

if WIN:
    import ctypes, msvcrt
    from ctypes import wintypes

    _k32 = ctypes.WinDLL("kernel32", use_last_error=True)
    _k32.OpenProcess.restype = wintypes.HANDLE
    _k32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    _k32.CloseHandle.argtypes = [wintypes.HANDLE]
    _k32.GetExitCodeProcess.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)]
    _k32.GetProcessTimes.argtypes = [wintypes.HANDLE] + [ctypes.POINTER(wintypes.FILETIME)] * 4
    _STILL_ACTIVE, _QUERY_LIMITED = 259, 0x1000

    def _open(pid):
        return _k32.OpenProcess(_QUERY_LIMITED, False, int(pid)) or None

    # A new process group and no console of its own: the child outlives us and is not hit by our Ctrl-C.
    NEW_GROUP = {"creationflags": subprocess.CREATE_NEW_PROCESS_GROUP}
    DETACHED = {"creationflags": subprocess.CREATE_NEW_PROCESS_GROUP | 0x00000008 | 0x08000000}  # DETACHED_PROCESS | CREATE_NO_WINDOW
else:
    import fcntl, signal

    NEW_GROUP = DETACHED = {"start_new_session": True}


def flock(f, nonblock=False):
    """Exclusive lock held until `f` closes. Raises OSError when nonblock and someone else holds it."""
    if not WIN:
        return fcntl.flock(f, fcntl.LOCK_EX | (fcntl.LOCK_NB if nonblock else 0))
    f.seek(0)
    while True:
        try:
            return msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError:
            if nonblock:
                raise
            time.sleep(0.05)


def pid_alive(pid):
    """True when the pid exists. Never signals it: os.kill(pid, 0) on Windows would terminate the process."""
    if not WIN:
        try:
            os.kill(int(pid), 0)
            return True
        except PermissionError:
            return True
        except (OSError, ValueError, TypeError):
            return False
    h = _open(pid)
    if not h:
        return False
    try:
        code = wintypes.DWORD()
        return bool(_k32.GetExitCodeProcess(h, ctypes.byref(code))) and code.value == _STILL_ACTIVE
    finally:
        _k32.CloseHandle(h)


def win_start(pid):
    """Process creation time as an int, or None if gone."""
    h = _open(pid)
    if not h:
        return None
    try:
        c, e, k, u = (wintypes.FILETIME() for _ in range(4))
        if not _k32.GetProcessTimes(h, *map(ctypes.byref, (c, e, k, u))):
            return None
        return (c.dwHighDateTime << 32) | c.dwLowDateTime
    finally:
        _k32.CloseHandle(h)


def table():
    """{pid: (ppid, pgid, command)} for every process. Windows has no process groups, so pgid is the pid."""
    if not WIN:
        out = subprocess.run(["ps", "-axo", "pid=,ppid=,pgid=,command="], capture_output=True, text=True).stdout
        rows = {}
        for line in out.splitlines():
            pid, ppid, pgid, command = ([*line.split(None, 3), ""])[:4]
            rows[int(pid)] = (int(ppid), int(pgid), command)
        return rows
    ps = "Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,CommandLine | ConvertTo-Json -Compress"
    out = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", ps], capture_output=True, text=True).stdout
    try:
        data = json.loads(out)
    except ValueError:
        return {}
    data = [data] if isinstance(data, dict) else data
    return {int(r["ProcessId"]): (int(r["ParentProcessId"]), int(r["ProcessId"]), r.get("CommandLine") or "") for r in data}


def command_of(pid):
    """The command line of one process, or ''."""
    if not WIN:
        return subprocess.run(["ps", "-o", "command=", "-p", str(pid)], capture_output=True, text=True).stdout
    ps = f"(Get-CimInstance Win32_Process -Filter 'ProcessId={int(pid)}').CommandLine"
    return subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", ps], capture_output=True, text=True).stdout.strip()


def terminate(pid):
    """Ask one process to stop. Raises ProcessLookupError when it is gone."""
    if not WIN:
        return os.kill(int(pid), signal.SIGTERM)
    if not pid_alive(pid):
        raise ProcessLookupError(pid)
    subprocess.run(["taskkill", "/PID", str(int(pid)), "/T"], capture_output=True)


def kill_group(pid, hard=False):
    """Stop a process and its children (the group on POSIX, the tree on Windows). Raises ProcessLookupError when gone."""
    if not WIN:
        return os.killpg(int(pid), signal.SIGKILL if hard else signal.SIGTERM)
    if not pid_alive(pid):
        raise ProcessLookupError(pid)
    subprocess.run(["taskkill", "/PID", str(int(pid)), "/T"] + (["/F"] if hard else []), capture_output=True)
