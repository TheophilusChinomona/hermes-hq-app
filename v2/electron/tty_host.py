"""Own the master of one Hermes pseudo-terminal for the life of one view.

Only Electron supplies argv, never terminal input. stdin carries newline framed
keypress/resize messages and stdout is an unmodified stream of terminal bytes.
"""
import errno
import fcntl
import json
import os
import pty
import select
import signal
import struct
import sys
import termios
import time


def resize(fd, rows, cols):
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))


def write_all(fd, data):
    while data:
        data = data[os.write(fd, data):]


def run():
    rows, cols = map(int, sys.argv[1:3])
    argv = sys.argv[3:]
    pid, fd = pty.fork()
    if not pid:
        try:
            resize(0, rows, cols)
            os.execv(argv[0], argv)
        except Exception:
            os._exit(127)
    closed = False

    def end(*_):
        nonlocal closed
        closed = True

    signal.signal(signal.SIGTERM, end)
    signal.signal(signal.SIGHUP, end)
    pending = b""
    # A wizard can emit more than a PTY buffer of output before consuming
    # pasted input. Keep draining that output while the write is pending.
    os.set_blocking(fd, False)
    outgoing = bytearray()
    try:
        while not closed:
            readers = [fd, 0] if len(outgoing) < 512 * 1024 else [fd]
            ready, writable, _ = select.select(readers, [fd] if outgoing else [], [], 0.25)
            if fd in ready:
                try:
                    block = os.read(fd, 32768)
                except BlockingIOError:
                    continue
                except OSError as exc:
                    if exc.errno != errno.EIO:
                        raise
                    block = b""
                if not block:
                    # The normal PTY hangup follows the foreground process exiting.
                    break
                write_all(1, block)
            if fd in writable:
                try:
                    sent = os.write(fd, outgoing[:32768])
                    del outgoing[:sent]
                except BlockingIOError:
                    pass
                except OSError as exc:
                    if exc.errno != errno.EIO:
                        raise
                    break
            if 0 in ready:
                chunk = os.read(0, 16384)
                if not chunk:
                    closed = True
                    break
                pending += chunk
                while b"\n" in pending:
                    line, pending = pending.split(b"\n", 1)
                    packet = json.loads(line)
                    if "data" in packet:
                        outgoing.extend(packet["data"].encode("utf-8", "replace"))
                    else:
                        resize(fd, packet["rows"], packet["cols"])
                if len(pending) > 1024 * 1024:
                    break
    finally:
        os.close(fd)
        for sig, delay in ((signal.SIGHUP if closed else None, .5), (signal.SIGTERM, .75), (signal.SIGKILL, .5)):
            if sig is not None:
                try:
                    os.killpg(pid, sig)
                except ProcessLookupError:
                    pass
            until = time.monotonic() + delay
            while time.monotonic() < until:
                found, status = os.waitpid(pid, os.WNOHANG)
                if found:
                    return max(0, os.waitstatus_to_exitcode(status)) if os.WIFEXITED(status) else 128 + os.WTERMSIG(status)
                time.sleep(.025)
    return 1


if __name__ == "__main__":
    sys.exit(run())
