# Single-Book Map and Node Detail Rail Acceptance

## Build identity

- Tested implementation commit: `8335c2436de5f5025ae8e9cae6674f948693cf8d`
- Cleanup commit: `chore(web): retire legacy book map presentation`
- Evidence is recorded in a follow-up commit whose parent is the tested implementation commit.
- The implementation was built and exercised in the Task 10 worktree on 2026-08-17.

## Automated regression

- Focused Book Map regression: PASS, 15/15 tests.
- Web typecheck: PASS.
- Web lint: PASS.
- Web production build: PASS.
- Bundle policy check: PASS, 19 chunks checked.
- Full `npm test` with the permitted environment retry: 283 test files passed, 5 failed, 1 skipped; 3,090 tests ran and 15 failed. The failures are existing/out-of-scope contract drift: generated source-resolution fixtures missing `displayIndex`/`colorToken`, a collection-delivery prototype SHA mismatch, and an older MobileKnowledgeCanvas callback assertion. The initial unprivileged attempt also hit uv-cache and local-listener EPERM errors.
- Dev E2E: 9/96 passed and 87 failed. All nine Book Map/node-detail layout journeys passed, including canonical navigation, chapter history, source/relation links, desktop rail, narrow bottom sheet, 50rem rail, 320px overflow, reduced motion, and forced colors. The remaining failures are existing collection delivery, Explore, guided-reading, gate, and shared-shell suites.

## Manual accessibility and responsive checks

- 200% text zoom: BLOCKED/未执行. The browser surface could not connect to the local Vite server; no manual PASS is claimed.
- Keyboard-only Book Map/rail/bottom-sheet: BLOCKED/未执行 manually. Automated proxy passed the Book Map keyboard/focus-related journeys, Escape handling, and focus restoration in the nine passing dev E2E scenarios.
- Screen-reader landmarks and names: BLOCKED/未执行. No screen-reader runtime was available.
- Desktop rail while interacting with theme/chapter: BLOCKED/未执行 manually. Automated proxy passed the desktop rail, chapter, and theme scenarios, including the 50rem compact-shell case.
- Narrow focus trap/restoration: BLOCKED/未执行 manually. Automated proxy passed the modal bottom-sheet Escape and trigger-focus restoration scenario.
- Long translated titles/summaries and nine-book collection navigation: BLOCKED/未执行. The requested manual data set was not available in the local browser session.
- Page horizontal overflow: BLOCKED/未执行 manually. Automated proxy passed the 320px and 50rem no-overflow checks in the Book Map E2E scenarios.

## Published artifact journey

- Published E2E did not reach the browser journey. Formal preparation stopped because the source inventory has no expanded file matching the required Book Package SHA-256 `90adb2c987d3e044486e99d0a3884aea26590c7f8c2f5947e9a38e34640d778f`.
- No published Overview → Book Map → source/relation/view/detail journey is marked PASS.

## Residual issues

- Full unit regression retains the source-resolution fixture schema drift, collection-delivery prototype hash drift, and the stale MobileKnowledgeCanvas callback expectation described above; they are outside the Task 10 allowed implementation files.
- Full dev E2E retains the 87 failures in existing non-Task-10 suites; the Task 8 Book Map/node-detail set passed 9/9.
- Published artifact verification remains blocked by the pre-existing source inventory SHA mismatch. Source inventory/data was not changed.
- The two user-owned plan files remain dirty/untracked and were not modified or staged.
