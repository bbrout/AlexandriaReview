import os
import selectors
import signal
import subprocess
import time

MAX_STDOUT = 1024 * 1024
MAX_STDERR = 64 * 1024
MAX_TIMEOUT = 60

VERSION = "ar-bounded-process-v1"


class ProcessFailure(RuntimeError):
    def __init__(self, code):
        self.code = code
        super().__init__(code)


def terminate(process):
    # Terminate the controller process group.
    # A separately managed systemd worker requires
    # independent lifecycle reconciliation.
    try:
        os.killpg(process.pid, signal.SIGKILL)
    except ProcessLookupError:
        pass

    try:
        process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        raise ProcessFailure(
            "process_termination_unconfirmed"
        )


def run_bounded(
    command,
    *,
    stdout_limit=MAX_STDOUT,
    stderr_limit=MAX_STDERR,
    timeout=40,
):
    if (
        not isinstance(command, (list, tuple))
        or not command
        or not all(
            isinstance(item, str)
            and item
            and chr(0) not in item
            for item in command
        )
        or not os.path.isabs(command[0])
    ):
        raise ProcessFailure("invalid_command")

    for value, maximum in [
        (stdout_limit, MAX_STDOUT),
        (stderr_limit, MAX_STDERR),
        (timeout, MAX_TIMEOUT),
    ]:
        if (
            type(value) is not int
            or not 0 < value <= maximum
        ):
            raise ProcessFailure("invalid_process_limit")

    deadline = time.monotonic() + timeout

    try:
        process = subprocess.Popen(
            command,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            start_new_session=True,
            close_fds=True,
            env={
                "PATH": "/usr/bin:/bin",
                "LANG": "C.UTF-8",
                "HOME": "/nonexistent",
            },
        )
    except OSError as error:
        raise ProcessFailure(
            "process_start_failed"
        ) from error

    buffers = {
        "stdout": bytearray(),
        "stderr": bytearray(),
    }

    limits = {
        "stdout": stdout_limit,
        "stderr": stderr_limit,
    }

    try:
        with selectors.DefaultSelector() as selector:
            for name in ("stdout", "stderr"):
                stream = getattr(process, name)

                os.set_blocking(
                    stream.fileno(), False
                )

                selector.register(
                    stream,
                    selectors.EVENT_READ,
                    name,
                )

            while selector.get_map():
                remaining = deadline - time.monotonic()

                if remaining <= 0:
                    raise ProcessFailure(
                        "process_timeout"
                    )

                events = selector.select(remaining)

                for key, _ in events:
                    name = key.data
                    buffer = buffers[name]

                    allowance = (
                        limits[name] - len(buffer)
                    )

                    try:
                        chunk = os.read(
                            key.fd,
                            min(65536, allowance + 1),
                        )
                    except BlockingIOError:
                        continue

                    if not chunk:
                        selector.unregister(
                            key.fileobj
                        )
                        continue

                    if len(chunk) > allowance:
                        raise ProcessFailure(
                            name + "_limit_exceeded"
                        )

                    buffer.extend(chunk)

            remaining = deadline - time.monotonic()

            if remaining <= 0:
                raise ProcessFailure(
                    "process_timeout"
                )

            try:
                status = process.wait(
                    timeout=remaining
                )
            except subprocess.TimeoutExpired as error:
                raise ProcessFailure(
                    "process_timeout"
                ) from error

            if status != 0:
                raise ProcessFailure(
                    "process_exit_failed"
                )

            return {
                "stdout": bytes(buffers["stdout"]),
                "stderr": bytes(buffers["stderr"]),
                "returncode": status,
            }

    except BaseException:
        terminate(process)
        raise

    finally:
        process.stdout.close()
        process.stderr.close()
