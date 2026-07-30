import json
import os
import subprocess
import sys
import threading
import time

import pytest

from books_to_kg.book_write_lock import (
    BookLockContentionError,
    book_write_lock,
    book_write_lock_dir,
)


def test_acquires_persistent_lock_file_and_clears_diagnostics_on_release(tmp_path):
    lock_path = book_write_lock_dir(tmp_path, "book-a")
    with book_write_lock(tmp_path, "book-a", operation="test") as acquired_path:
        assert acquired_path == lock_path
        holder = json.loads(lock_path.read_text(encoding="utf-8"))
        assert holder["language"] == "python"
        assert holder["pid"] == os.getpid()
        assert holder["operation"] == "test"

    assert lock_path.exists()
    assert lock_path.read_text(encoding="utf-8") == ""


def test_releases_even_when_the_body_raises(tmp_path):
    with pytest.raises(RuntimeError, match="boom"):
        with book_write_lock(tmp_path, "book-a", operation="test"):
            raise RuntimeError("boom")

    with book_write_lock(tmp_path, "book-a", operation="after-failure"):
        pass


def test_fails_immediately_when_the_lock_is_already_held(tmp_path):
    with book_write_lock(tmp_path, "book-a", operation="first"):
        started = time.monotonic()
        with pytest.raises(BookLockContentionError):
            with book_write_lock(tmp_path, "book-a", operation="second"):
                pass  # pragma: no cover
        assert time.monotonic() - started < 0.5


def test_succeeds_again_once_the_holder_releases(tmp_path):
    with book_write_lock(tmp_path, "book-a", operation="first"):
        with pytest.raises(BookLockContentionError):
            with book_write_lock(tmp_path, "book-a", operation="second"):
                pass  # pragma: no cover

    with book_write_lock(tmp_path, "book-a", operation="second"):
        pass


def test_rejects_a_second_thread_immediately(tmp_path):
    order: list[str] = []
    first_acquired = threading.Event()
    release_first = threading.Event()

    def hold_first() -> None:
        with book_write_lock(tmp_path, "book-a", operation="first"):
            order.append("first-start")
            first_acquired.set()
            release_first.wait(timeout=5)
            order.append("first-end")

    thread = threading.Thread(target=hold_first)
    thread.start()
    assert first_acquired.wait(timeout=5)

    with pytest.raises(BookLockContentionError):
        with book_write_lock(tmp_path, "book-a", operation="second"):
            pass  # pragma: no cover

    release_first.set()
    thread.join(timeout=5)
    assert order == ["first-start", "first-end"]


def test_stale_diagnostic_bytes_do_not_block_recovery(tmp_path):
    lock_path = book_write_lock_dir(tmp_path, "book-a")
    lock_path.parent.mkdir(parents=True)
    lock_path.write_text(
        '{"pid":2147483647,"language":"typescript","operation":"crashed"}',
        encoding="utf-8",
    )

    with book_write_lock(tmp_path, "book-a", operation="recovering") as acquired_path:
        holder = json.loads(acquired_path.read_text(encoding="utf-8"))
        assert holder["operation"] == "recovering"


def test_kernel_releases_lock_when_holder_process_is_killed(tmp_path):
    script = """
import sys
import time
from pathlib import Path
from books_to_kg.book_write_lock import book_write_lock
with book_write_lock(Path(sys.argv[1]), "book-a", operation="crash-test"):
    print("LOCKED", flush=True)
    time.sleep(60)
"""
    child = subprocess.Popen(
        [sys.executable, "-c", script, str(tmp_path)],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    try:
        assert child.stdout is not None
        assert child.stdout.readline().strip() == "LOCKED"
        child.kill()
        child.wait(timeout=5)

        # No timeout, stale threshold, or cleanup command is required.
        with book_write_lock(tmp_path, "book-a", operation="after-crash"):
            pass
    finally:
        if child.poll() is None:
            child.kill()
            child.wait(timeout=5)


def test_concurrent_racers_never_overlap(tmp_path):
    currently_held = 0
    max_concurrent_holders = 0
    unexpected_errors: list[BaseException] = []
    guard = threading.Lock()

    def racer(index: int) -> None:
        nonlocal currently_held, max_concurrent_holders
        try:
            with book_write_lock(tmp_path, "book-a", operation=f"racer-{index}"):
                with guard:
                    currently_held += 1
                    max_concurrent_holders = max(max_concurrent_holders, currently_held)
                time.sleep(0.02)
                with guard:
                    currently_held -= 1
        except BookLockContentionError:
            pass
        except BaseException as error:  # noqa: BLE001
            with guard:
                unexpected_errors.append(error)

    threads = [threading.Thread(target=racer, args=(index,)) for index in range(12)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=5)

    assert unexpected_errors == []
    assert max_concurrent_holders == 1
