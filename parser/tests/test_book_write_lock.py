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
    workspace_activation_lock,
    workspace_activation_lock_path,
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


def test_workspace_activation_lock_exclusive_acquires_and_clears_diagnostics_on_release(tmp_path):
    lock_path = workspace_activation_lock_path(tmp_path)
    with workspace_activation_lock(tmp_path, mode="exclusive", operation="activate") as acquired_path:
        assert acquired_path == lock_path
        holder = json.loads(lock_path.read_text(encoding="utf-8"))
        assert holder["language"] == "python"
        assert holder["operation"] == "activate"

    assert lock_path.read_text(encoding="utf-8") == ""


def test_workspace_activation_lock_shared_never_writes_diagnostics(tmp_path):
    lock_path = workspace_activation_lock_path(tmp_path)
    with workspace_activation_lock(tmp_path, mode="shared", operation="resolve"):
        # 并发 shared holder 会互相覆盖诊断内容；V1 干脆不写，文件内容必须保持为空。
        assert lock_path.read_text(encoding="utf-8") == ""
    assert lock_path.read_text(encoding="utf-8") == ""


def test_workspace_activation_lock_allows_multiple_concurrent_shared_holders(tmp_path):
    first_acquired = threading.Event()
    second_acquired = threading.Event()
    release_all = threading.Event()
    errors: list[BaseException] = []

    def hold_shared(acquired_event: threading.Event) -> None:
        try:
            with workspace_activation_lock(tmp_path, mode="shared", operation="reader"):
                acquired_event.set()
                release_all.wait(timeout=5)
        except BaseException as error:  # noqa: BLE001
            errors.append(error)

    first = threading.Thread(target=hold_shared, args=(first_acquired,))
    second = threading.Thread(target=hold_shared, args=(second_acquired,))
    first.start()
    assert first_acquired.wait(timeout=5)
    second.start()
    assert second_acquired.wait(timeout=5)  # 两个 shared holder 必须能同时持有，不是串行

    release_all.set()
    first.join(timeout=5)
    second.join(timeout=5)
    assert errors == []


def test_workspace_activation_lock_exclusive_excludes_shared_and_vice_versa(tmp_path):
    with workspace_activation_lock(tmp_path, mode="exclusive", operation="activate"):
        with pytest.raises(BookLockContentionError):
            with workspace_activation_lock(tmp_path, mode="shared", operation="resolve"):
                pass  # pragma: no cover

    with workspace_activation_lock(tmp_path, mode="shared", operation="resolve"):
        with pytest.raises(BookLockContentionError):
            with workspace_activation_lock(tmp_path, mode="exclusive", operation="activate"):
                pass  # pragma: no cover


def test_workspace_activation_lock_exclusive_excludes_a_second_exclusive(tmp_path):
    with workspace_activation_lock(tmp_path, mode="exclusive", operation="first"):
        with pytest.raises(BookLockContentionError):
            with workspace_activation_lock(tmp_path, mode="exclusive", operation="second"):
                pass  # pragma: no cover


def test_workspace_activation_lock_and_book_lock_use_independent_lock_files(tmp_path):
    # 发布锁与逐书锁是两个完全独立的资源；持有一个不应该影响另一个。
    with workspace_activation_lock(tmp_path, mode="exclusive", operation="activate"):
        with book_write_lock(tmp_path, "book-a", operation="analyze"):
            pass
    assert workspace_activation_lock_path(tmp_path) != book_write_lock_dir(tmp_path, "book-a")


def test_workspace_activation_lock_kernel_releases_when_holder_process_is_killed(tmp_path):
    script = """
import sys
import time
from pathlib import Path
from books_to_kg.book_write_lock import workspace_activation_lock
with workspace_activation_lock(Path(sys.argv[1]), mode="exclusive", operation="crash-test"):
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

        with workspace_activation_lock(tmp_path, mode="exclusive", operation="after-crash"):
            pass
    finally:
        if child.poll() is None:
            child.kill()
            child.wait(timeout=5)
