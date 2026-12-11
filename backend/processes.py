"""Own process trees: POSIX sessions or Windows Job Objects."""

import os
import signal
import subprocess


def spawn(arguments, **kwargs):
    if os.name == "nt" and os.environ.get("CLM_DESKTOP") == "1":
        kwargs.setdefault("creationflags", subprocess.CREATE_NO_WINDOW)
    process = subprocess.Popen(arguments, start_new_session=os.name != "nt", **kwargs)
    if os.name == "nt":
        try:
            process._studio_job = WindowsJob(process)
        except BaseException:
            process.kill()
            process.wait()
            raise
    return process


def terminate(process):
    if os.name == "nt" and hasattr(process, "_studio_job"):
        process._studio_job.close()
    elif process.poll() is None:
        if os.name == "nt":
            process.kill()
        else:
            os.killpg(process.pid, signal.SIGTERM)
            try:
                process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                os.killpg(process.pid, signal.SIGKILL)
    process.wait(timeout=10)


class WindowsJob:
    """Closing our handle kills only this child and its descendants."""

    def __init__(self, process):
        import ctypes as c
        from ctypes import wintypes as w

        class Basic(c.Structure):
            _fields_ = [
                ("process_time", c.c_longlong),
                ("job_time", c.c_longlong),
                ("flags", w.DWORD),
                ("min_working_set", c.c_size_t),
                ("max_working_set", c.c_size_t),
                ("active", w.DWORD),
                ("affinity", c.c_size_t),
                ("priority", w.DWORD),
                ("scheduling", w.DWORD),
            ]

        class Counters(c.Structure):
            _fields_ = [
                (name, c.c_ulonglong)
                for name in ("read_ops", "write_ops", "other_ops", "read_bytes", "write_bytes", "other_bytes")
            ]

        class Extended(c.Structure):
            _fields_ = [
                ("basic", Basic),
                ("io", Counters),
                ("process_memory", c.c_size_t),
                ("job_memory", c.c_size_t),
                ("peak_process", c.c_size_t),
                ("peak_job", c.c_size_t),
            ]

        api = c.WinDLL("kernel32", use_last_error=True)
        api.CreateJobObjectW.argtypes = [c.c_void_p, w.LPCWSTR]
        api.CreateJobObjectW.restype = w.HANDLE
        api.SetInformationJobObject.argtypes = [w.HANDLE, c.c_int, c.c_void_p, w.DWORD]
        api.SetInformationJobObject.restype = w.BOOL
        api.AssignProcessToJobObject.argtypes = [w.HANDLE, w.HANDLE]
        api.AssignProcessToJobObject.restype = w.BOOL
        api.CloseHandle.argtypes = [w.HANDLE]
        api.CloseHandle.restype = w.BOOL
        self.api = api
        self.handle = api.CreateJobObjectW(None, None)
        if not self.handle:
            raise c.WinError(c.get_last_error())
        limits = Extended()
        limits.basic.flags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        if not api.SetInformationJobObject(
            self.handle, 9, c.byref(limits), c.sizeof(limits)
        ) or not api.AssignProcessToJobObject(self.handle, w.HANDLE(int(process._handle))):
            error = c.WinError(c.get_last_error())
            self.close()
            raise error

    def close(self):
        if self.handle:
            self.api.CloseHandle(self.handle)
            self.handle = None
