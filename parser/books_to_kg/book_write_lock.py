"""Cross-language exclusion backed by the operating system.

Two resources share the same flock mechanics:

- per-book write lock (``book_write_lock``): always exclusive, one persistent file per book.
- workspace activation lock (``workspace_activation_lock``): shared *or* exclusive, one persistent file
  for the whole workspace. Shared holders (Compiler staging, the Resolver, a local service) may
  coexist; the activator holds it exclusively for a complete activate transaction, and a per-book
  writer also holds it exclusively for the duration of its own write.

Python callers acquire the POSIX ``flock`` directly. TypeScript callers hold the same lock
through the parser's ``hold-book-lock`` / ``hold-activation-lock`` broker commands. Kernel
ownership is the source of truth: if a process exits unexpectedly, its locks are released
automatically without stale-file recovery logic.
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
from typing import Iterator, Literal, TextIO

LockMode = Literal["shared", "exclusive"]


class BookLockContentionError(RuntimeError):
    """A requested book or workspace-activation lock is already held in a conflicting mode."""


_THREAD_LOCKS_GUARD = threading.Lock()
_THREAD_LOCKS: dict[Path, threading.Lock] = {}


def book_write_lock_dir(workspace_root: Path, book_key: str) -> Path:
    """Return the persistent lock-file path.

    The historical function name is retained to avoid a breaking API rename. The returned path
    is now a regular file rather than a directory.
    """

    return workspace_root.resolve() / ".work" / "locks" / "books" / f"{book_key}.lock"


def workspace_activation_lock_path(workspace_root: Path) -> Path:
    """Return the single, persistent workspace activation lock file."""

    return workspace_root.resolve() / ".work" / "locks" / "activation.lock"


def _thread_lock_for(lock_path: Path) -> threading.Lock:
    # flock is cross-process. This small registry also guarantees immediate
    # contention between independently opened descriptors in the same process.
    with _THREAD_LOCKS_GUARD:
        return _THREAD_LOCKS.setdefault(lock_path, threading.Lock())


def _write_holder(lock_file: TextIO, *, operation: str, language: str) -> None:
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
def _flock(lock_path: Path, *, mode: LockMode, resource_label: str) -> Iterator[TextIO]:
    """Low-level cross-process exclusion for one lock file.

    Exclusive acquisition also takes an in-process ``threading.Lock`` so two same-process
    exclusive attempts reject immediately without depending on `flock`'s same-process semantics.
    Shared acquisition takes no such guard: independently opened shared file descriptors — from
    one process or many — are compatible with each other at the kernel level by design, which is
    exactly the "multiple shared readers coexist" behavior this resource needs.
    """

    lock_path.parent.mkdir(parents=True, exist_ok=True)

    thread_lock = _thread_lock_for(lock_path) if mode == "exclusive" else None
    if thread_lock is not None and not thread_lock.acquire(blocking=False):
        raise BookLockContentionError(f"{resource_label}：锁被占用，请稍后重试（{lock_path}）")

    lock_file: TextIO | None = None
    try:
        lock_file = lock_path.open("a+", encoding="utf-8")
        flock_flag = fcntl.LOCK_EX if mode == "exclusive" else fcntl.LOCK_SH
        try:
            fcntl.flock(lock_file.fileno(), flock_flag | fcntl.LOCK_NB)
        except BlockingIOError as error:
            raise BookLockContentionError(f"{resource_label}：锁被占用，请稍后重试（{lock_path}）") from error
        yield lock_file
    finally:
        if lock_file is not None:
            try:
                fcntl.flock(lock_file.fileno(), fcntl.LOCK_UN)
            finally:
                lock_file.close()
        if thread_lock is not None:
            thread_lock.release()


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
    with _flock(lock_path, mode="exclusive", resource_label=book_key) as lock_file:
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


@contextmanager
def workspace_activation_lock(
    workspace_root: Path,
    *,
    mode: LockMode,
    operation: str,
    language: str = "python",
) -> Iterator[Path]:
    """Acquire the workspace-wide activation lock without waiting.

    `shared` readers (Compiler staging, the Resolver, a local service) may hold it concurrently
    with each other; the activator and a per-book writer each hold it `exclusive`. V1 shared
    holders never write diagnostics — concurrent ``LOCK_SH`` holders would only overwrite each
    other's JSON, and it is kernel ownership, not the file's bytes, that determines correctness.
    Only `exclusive` holders write and clear diagnostics, mirroring `book_write_lock`.
    """

    lock_path = workspace_activation_lock_path(workspace_root)
    with _flock(lock_path, mode=mode, resource_label="activation") as lock_file:
        if mode != "exclusive":
            yield lock_path
            return

        _write_holder(lock_file, operation=operation, language=language)
        try:
            yield lock_path
        finally:
            lock_file.seek(0)
            lock_file.truncate()
            lock_file.flush()
            os.fsync(lock_file.fileno())
