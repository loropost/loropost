"""Exercise the actual CLI on a pseudo-terminal using isolated, in-memory test credentials."""

import errno
import json
import os
import pty
import select
import subprocess
import sys
import termios
import time

answers = json.load(sys.stdin)
master, slave = pty.openpty()
deadline = time.monotonic() + 22
transcript = bytearray()


def read_output():
    if time.monotonic() >= deadline:
        raise TimeoutError("No response from the password prompt")
    if not select.select([master], [], [], 0.1)[0]:
        return True
    try:
        data = os.read(master, 4096)
    except OSError as error:
        if error.errno == errno.EIO:
            return False
        raise
    transcript.extend(data)
    return bool(data)


try:
    with subprocess.Popen(sys.argv[1:], stdin=slave, stdout=slave, stderr=slave) as process:
        os.close(slave)
        try:
            for marker, answer in zip([b"New password (hidden", b"Confirm password (hidden"], answers):
                while marker not in transcript:
                    if not read_output():
                        raise RuntimeError("Prompt unavailable")
                if termios.tcgetattr(master)[3] & termios.ECHO:
                    raise RuntimeError("Terminal echo is still enabled")
                os.write(master, answer.encode() + b"\r" if answer is not None else b"\x03")
            while read_output():
                pass
            process.wait(timeout=3)
        finally:
            if process.poll() is None:
                process.kill()
finally:
    os.close(master)
if any(answer and answer.encode() in transcript for answer in answers):
    raise RuntimeError("Password appeared in terminal output")
# Never print the transcript, even if a test fails.
outcomes = ["Owner password reset.", "No installation owner.", "Invalid password.",
            "Passwords do not match.", "Choose a different password.", "Cancelled.",
            "Reset failed.", "Owner membership missing."]
print(next((label for label in outcomes if label.encode() in transcript), "Unexpected output"))
sys.exit(process.returncode)
