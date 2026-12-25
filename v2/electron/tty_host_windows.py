"""Own one Hermes pseudo-console for the life of one view. The Windows twin of tty_host.py.

Only Electron supplies argv, never terminal input. stdin carries newline framed
keypress/resize messages and stdout is an unmodified stream of terminal bytes.
"""
import ctypes
import json
import os
import subprocess
import sys
import threading
from ctypes import wintypes

kernel = ctypes.WinDLL("kernel32", use_last_error=True)
HANDLE = wintypes.HANDLE
DWORD = wintypes.DWORD
EXTENDED_STARTUPINFO_PRESENT = 0x00080000
CREATE_SUSPENDED = 0x4
CREATE_UNICODE_ENVIRONMENT = 0x400
STARTF_USESTDHANDLES = 0x100
PSEUDOCONSOLE_ATTRIBUTE = 0x00020016
JOB_LIMITS = 9
KILL_ON_JOB_CLOSE = 0x2000
INFINITE = 0xFFFFFFFF


class COORD(ctypes.Structure):
    _fields_ = [("X", ctypes.c_short), ("Y", ctypes.c_short)]


class STARTUPINFO(ctypes.Structure):
    _fields_ = [
        ("cb", DWORD), ("lpReserved", wintypes.LPWSTR), ("lpDesktop", wintypes.LPWSTR), ("lpTitle", wintypes.LPWSTR),
        ("dwX", DWORD), ("dwY", DWORD), ("dwXSize", DWORD), ("dwYSize", DWORD), ("dwXCountChars", DWORD),
        ("dwYCountChars", DWORD), ("dwFillAttribute", DWORD), ("dwFlags", DWORD), ("wShowWindow", wintypes.WORD),
        ("cbReserved2", wintypes.WORD), ("lpReserved2", ctypes.c_void_p), ("hStdInput", HANDLE),
        ("hStdOutput", HANDLE), ("hStdError", HANDLE),
    ]


class STARTUPINFOEX(ctypes.Structure):
    _fields_ = [("StartupInfo", STARTUPINFO), ("lpAttributeList", ctypes.c_void_p)]


class PROCESS_INFORMATION(ctypes.Structure):
    _fields_ = [("hProcess", HANDLE), ("hThread", HANDLE), ("dwProcessId", DWORD), ("dwThreadId", DWORD)]


class BASIC_LIMITS(ctypes.Structure):
    _fields_ = [
        ("PerProcessUserTimeLimit", ctypes.c_int64), ("PerJobUserTimeLimit", ctypes.c_int64), ("LimitFlags", DWORD),
        ("MinimumWorkingSetSize", ctypes.c_size_t), ("MaximumWorkingSetSize", ctypes.c_size_t),
        ("ActiveProcessLimit", DWORD), ("Affinity", ctypes.c_size_t), ("PriorityClass", DWORD),
        ("SchedulingClass", DWORD),
    ]


class EXTENDED_LIMITS(ctypes.Structure):
    _fields_ = [
        ("BasicLimitInformation", BASIC_LIMITS), ("IoInfo", ctypes.c_uint64 * 6),
        ("ProcessMemoryLimit", ctypes.c_size_t), ("JobMemoryLimit", ctypes.c_size_t),
        ("PeakProcessMemoryUsed", ctypes.c_size_t), ("PeakJobMemoryUsed", ctypes.c_size_t),
    ]


def declare(name, result, *args):
    call = getattr(kernel, name)
    call.restype = result
    call.argtypes = args
    return call


P = ctypes.POINTER
CreatePipe = declare("CreatePipe", wintypes.BOOL, P(HANDLE), P(HANDLE), ctypes.c_void_p, DWORD)
CloseHandle = declare("CloseHandle", wintypes.BOOL, HANDLE)
ReadFile = declare("ReadFile", wintypes.BOOL, HANDLE, ctypes.c_void_p, DWORD, P(DWORD), ctypes.c_void_p)
WriteFile = declare("WriteFile", wintypes.BOOL, HANDLE, ctypes.c_char_p, DWORD, P(DWORD), ctypes.c_void_p)
CreatePseudoConsole = declare("CreatePseudoConsole", ctypes.c_long, COORD, HANDLE, HANDLE, DWORD, P(HANDLE))
ResizePseudoConsole = declare("ResizePseudoConsole", ctypes.c_long, HANDLE, COORD)
ClosePseudoConsole = declare("ClosePseudoConsole", None, HANDLE)
InitializeProcThreadAttributeList = declare(
    "InitializeProcThreadAttributeList", wintypes.BOOL, ctypes.c_void_p, DWORD, DWORD, P(ctypes.c_size_t))
UpdateProcThreadAttribute = declare(
    "UpdateProcThreadAttribute", wintypes.BOOL, ctypes.c_void_p, DWORD, ctypes.c_size_t, HANDLE, ctypes.c_size_t,
    ctypes.c_void_p, ctypes.c_void_p)
CreateProcess = declare(
    "CreateProcessW", wintypes.BOOL, wintypes.LPCWSTR, wintypes.LPWSTR, ctypes.c_void_p, ctypes.c_void_p,
    wintypes.BOOL, DWORD, ctypes.c_void_p, wintypes.LPCWSTR, P(STARTUPINFOEX), P(PROCESS_INFORMATION))
CreateJobObject = declare("CreateJobObjectW", HANDLE, ctypes.c_void_p, wintypes.LPCWSTR)
SetInformationJobObject = declare(
    "SetInformationJobObject", wintypes.BOOL, HANDLE, ctypes.c_int, ctypes.c_void_p, DWORD)
AssignProcessToJobObject = declare("AssignProcessToJobObject", wintypes.BOOL, HANDLE, HANDLE)
ResumeThread = declare("ResumeThread", DWORD, HANDLE)
TerminateProcess = declare("TerminateProcess", wintypes.BOOL, HANDLE, wintypes.UINT)
WaitForSingleObject = declare("WaitForSingleObject", DWORD, HANDLE, DWORD)
GetExitCodeProcess = declare("GetExitCodeProcess", wintypes.BOOL, HANDLE, P(DWORD))


def need(ok):
    if not ok:
        raise ctypes.WinError(ctypes.get_last_error())


def pipe():
    read, write = HANDLE(), HANDLE()
    need(CreatePipe(ctypes.byref(read), ctypes.byref(write), None, 0))
    return read, write


def job():
    """Everything the command starts ends with this host, however the host ends."""
    handle = CreateJobObject(None, None)
    need(handle)
    limits = EXTENDED_LIMITS()
    limits.BasicLimitInformation.LimitFlags = KILL_ON_JOB_CLOSE
    need(SetInformationJobObject(handle, JOB_LIMITS, ctypes.byref(limits), ctypes.sizeof(limits)))
    return handle


def launch(console, argv):
    size = ctypes.c_size_t()
    InitializeProcThreadAttributeList(None, 1, 0, ctypes.byref(size))
    attributes = ctypes.create_string_buffer(size.value)
    need(InitializeProcThreadAttributeList(attributes, 1, 0, ctypes.byref(size)))
    need(UpdateProcThreadAttribute(
        attributes, 0, PSEUDOCONSOLE_ATTRIBUTE, console, ctypes.sizeof(HANDLE), None, None))
    startup = STARTUPINFOEX()
    startup.StartupInfo.cb = ctypes.sizeof(startup)
    # Without this the command would write to this host's own pipes instead of the pseudo-console.
    startup.StartupInfo.dwFlags = STARTF_USESTDHANDLES
    startup.lpAttributeList = ctypes.cast(attributes, ctypes.c_void_p)
    process = PROCESS_INFORMATION()
    line = ctypes.create_unicode_buffer(subprocess.list2cmdline(argv))
    need(CreateProcess(
        None, line, None, None, False,
        EXTENDED_STARTUPINFO_PRESENT | CREATE_UNICODE_ENVIRONMENT | CREATE_SUSPENDED,
        None, None, ctypes.byref(startup), ctypes.byref(process)))
    return process


def run():
    rows, cols = map(int, sys.argv[1:3])
    argv = sys.argv[3:]
    their_input, our_input = pipe()
    our_output, their_output = pipe()
    console = HANDLE()
    if CreatePseudoConsole(COORD(cols, rows), their_input, their_output, 0, ctypes.byref(console)) != 0:
        raise OSError("This version of Windows has no pseudo-console.")
    CloseHandle(their_input)
    CloseHandle(their_output)
    try:
        process = launch(console, argv)
    except OSError:
        return 127
    group = job()
    if not AssignProcessToJobObject(group, process.hProcess):
        TerminateProcess(process.hProcess, 1)
        return 1
    ResumeThread(process.hThread)
    CloseHandle(process.hThread)
    # One close at a time: the view can close just as the command ends.
    guard = threading.Lock()
    open_console = [True]

    def close_console():
        with guard:
            if open_console[0]:
                open_console[0] = False
                ClosePseudoConsole(console)

    def drain():
        block = ctypes.create_string_buffer(32768)
        count = DWORD()
        while ReadFile(our_output, block, len(block), ctypes.byref(count), None) and count.value:
            data = block.raw[:count.value]
            try:
                while data:
                    data = data[os.write(1, data):]
            except OSError:
                # The view is gone. Keep reading so that closing the console cannot stall.
                pass

    def receive():
        pending = b""
        while True:
            try:
                chunk = os.read(0, 16384)
            except OSError:
                chunk = b""
            if not chunk or len(pending) > 1024 * 1024:
                break
            pending += chunk
            while b"\n" in pending:
                line, pending = pending.split(b"\n", 1)
                packet = json.loads(line)
                if "data" in packet:
                    data = packet["data"].encode("utf-8", "replace")
                    sent = DWORD()
                    while data and WriteFile(our_input, data, len(data), ctypes.byref(sent), None):
                        data = data[sent.value:]
                else:
                    with guard:
                        if open_console[0]:
                            ResizePseudoConsole(console, COORD(packet["cols"], packet["rows"]))
        # The view closed. Windows tells the command its console is going, as closing a window does.
        threading.Thread(target=close_console, daemon=True).start()
        if WaitForSingleObject(process.hProcess, 1000) != 0:
            TerminateProcess(process.hProcess, 1)

    reader = threading.Thread(target=drain, daemon=True)
    reader.start()
    threading.Thread(target=receive, daemon=True).start()
    WaitForSingleObject(process.hProcess, INFINITE)
    status = DWORD()
    GetExitCodeProcess(process.hProcess, ctypes.byref(status))
    # Closing sends what is still on its way to the screen, then ends the stream.
    closer = threading.Thread(target=close_console, daemon=True)
    closer.start()
    closer.join(5)
    reader.join(5)
    return status.value


if __name__ == "__main__":
    code = run()
    # The input thread may still be waiting for the view, and must not hold the process open.
    os._exit(code if 0 <= code <= 0x7FFFFFFF else 1)
