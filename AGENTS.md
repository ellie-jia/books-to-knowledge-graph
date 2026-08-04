# Repository Instructions

## Toolchain

- Python code uses Python 3.12.
- Manage Python versions, environments, dependencies, locking, and command execution with `uv`.
- Do not use `pip`, `python -m venv`, or activation commands in project instructions.
- The Parser project lives under `parser/`; use `uv sync --directory parser` and
  `uv run --directory parser <command>`.
- Commit `parser/.python-version`, `parser/pyproject.toml`, and `parser/uv.lock`.

## Shell Commands

- The user's interactive shell is fish.
- User-facing commands must run in fish.
- Avoid Bash-only syntax such as `VAR=value command`, `export VAR=value`, `source .venv/bin/activate`,
  `for ...; do ...; done`, and Bash heredocs.
- Use `env VAR=value command` for one-command environment variables.
- Use fish syntax for loops and conditionals, or provide shell-neutral single commands.
- Do not require virtual-environment activation; use `uv run`.

## Documentation

- Keep stable repository tooling rules in this file.
- Keep executable, phase-specific commands in `docs/plans/`.
- Keep product behavior and runtime data contracts in `docs/product/product-spec.md`; do not put local
  shell preferences there.

## Collection Build/Update Workflow

- `build`/`update` are resumable Agent workflows. The workflow-run JSON (`status`, `nextAction`,
  `runId`, `requestPath`, and related fields) is the machine contract. Agents and callers must branch
  on those structured fields only.
- Never parse the CLI's human-readable summary text to decide what to do next; that text is a
  courtesy rendering (`--json` off) and is not guaranteed to stay stable across releases.
- See `docs/product/product-spec.md` §8.1 for the full state machine.

## Commit Messages

- Use Conventional Commits: `<type>(<optional-scope>): <specific change>`.
- Allowed types: `feat`, `fix`, `docs`, `test`, `refactor`, `chore`, `build`, and `ci`.
- Describe the concrete change. Do not use phase names such as `P0-A` unless the phase itself is the
  subject of the commit.
- Keep the subject concise, imperative, and without a trailing period.

Examples:

- `docs: finalize engineering skeleton and data contract plan`
- `feat(parser): add deterministic EPUB paragraph anchors`
- `fix(compiler): preserve source locks during rebuild`
