"""Cross-language per-book exclusion backed by the operating system.

Python writers acquire the POSIX ``flock`` directly. TypeScript writers hold
the same lock through the parser's ``hold-book-lock`` broker command. Kernel
ownership is the source of truth: if either process exits unexpectedly, the
lock is released automatically without stale-directory recovery.
"""

from __future__ import annotations

import fcntl
import json
import os
import socket
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator


class BookLockContentionError(RuntimeError):
    """The per-book write lock is already held."""


_THREAD_LOCKS_GUARD = threading.Lock()
_THREAD_LOCKS: dict[Path, threading.Lock] = {}


def book_write_lock_dir(workspace_root: Path, book_key: str) -> Path:
    """Return the persistent lock-file path.

    The historical function name is retained to avoid a breaking API rename.
    The returned path is now a regular file rather than a directory.
    """

    return workspace_root.resolve() / ".work" / "locks" / "books" / f"{book_key}.lock"


def _thread_lock_for(lock_path: Path) -> threading.Lock:
    # flock is cross-process. This small registry also guarantees immediate
    # contention between independently opened descriptors in the same process.
    with _THREAD_LOCKS_GUARD:
        return _THREAD_LOCKS.setdefault(lock_path, threading.Lock())


def _write_holder(lock_file, *, operation: str, language: str) -> None:
    holder = {
        "pid": os.getpid(),
        "hostname": socket.gethostname(),
        "language": language,
        "operation": operation,
        "acquiredAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
    }
    lock_file.seek(0)
    lock_file.truncate()
    lock_file.write(json.dumps(holder, ensure_ascii=True, sort_keys=True))
    lock_file.flush()
    os.fsync(lock_file.fileno())


@contextmanager
def book_write_lock(
    workspace_root: Path,
    book_key: str,
    *,
    operation: str,
    language: str = "python",
) -> Iterator[Path]:
    """Acquire the shared per-book lock without waiting.

    The lock file is intentionally persistent. Its contents are diagnostic
    only; the kernel lock on its file descriptor determines ownership.
    """

    lock_path = book_write_lock_dir(workspace_root, book_key)
    lock_path.parent.mkdir(parents=True, exist_ok=True)

    thread_lock = _thread_lock_for(lock_path)
    if not thread_lock.acquire(blocking=False):
        raise BookLockContentionError(
            f"{book_key}：写锁被占用，请稍后重试（{lock_path}）"
        )

    lock_file = None
    try:
        lock_file = lock_path.open("a+", encoding="utf-8")
        try:
            fcntl.flock(lock_file.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as error:
            raise BookLockContentionError(
                f"{book_key}：写锁被占用，请稍后重试（{lock_path}）"
            ) from error

        _write_holder(lock_file, operation=operation, language=language)
        try:
            yield lock_path
        finally:
            # Clear stale diagnostics before releasing. The file remains so
            # every process always locks the same inode.
            lock_file.seek(0)
            lock_file.truncate()
            lock_file.flush()
            os.fsync(lock_file.fileno())
            fcntl.flock(lock_file.fileno(), fcntl.LOCK_UN)
    finally:
        if lock_file is not None:
            lock_file.close()
        thread_lock.release()
