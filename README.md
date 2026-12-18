# revert-proof

[![CI](https://github.com/SgtClickClack/revert-proof/actions/workflows/ci.yml/badge.svg)](https://github.com/SgtClickClack/revert-proof/actions/workflows/ci.yml)

**A test that still passes with the fix removed proves nothing.**

`revert-proof` is a zero-dependency CLI and CI gate that verifies your new or updated tests actually fail when your production code changes are reverted, using an isolated temporary `git worktree` (so your working tree is never touched).

Built for engineering teams and AI-assisted coding workflows where vacuous or over-mocked tests quietly slip past green CI builds.

## How It Works

1. Splits your diff (relative to `--base`, default `HEAD~1`) into **source files** and **test files**.
2. Runs your `--test` command on your current fixed branch and confirms it passes (`exit 0`).
3. Creates a temporary detached `git worktree` at `--base` (the unfixed code), copies only your updated test files into it, and runs `--test` again.
4. Reports:
   - **`PROVEN` (exit 0):** tests pass with the fix and fail without it.
   - **`VACUOUS` (exit 1):** tests still pass without the fix.
5. Removes the temporary worktree cleanly in `finally`.

## Quick Start

Run directly from GitHub (builds automatically via `prepare`):

```bash
# Verify your latest commit against HEAD~1
npx github:SgtClickClack/revert-proof --test "npm test"

# Verify a feature branch against main (e.g. in CI or before opening a PR)
npx github:SgtClickClack/revert-proof --base origin/main --test "pytest tests/unit/"

# Machine-readable JSON output for AI coding agents and CI gates
npx github:SgtClickClack/revert-proof --base origin/main --test "npm test" --json
```

## GitHub Actions Example

```yaml
name: Revert-Proof Gate
on: [pull_request]

jobs:
  revert-proof:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: npm ci
      - run: npx github:SgtClickClack/revert-proof --base origin/${{ github.base_ref }} --test "npm test"
```

## Options

| Flag | Description | Default |
| --- | --- | --- |
| `--test`, `-t` | Test command to execute (required) | |
| `--base`, `-b` | Base git ref representing unfixed code | `HEAD~1` |
| `--cwd` | Repository directory | Current working directory |
| `--test-pattern` | Extra regex to classify test files (repeatable) | Built-in JS/TS/Python/Go/Rust/Java patterns |
| `--json` | Output structured JSON result | `false` |
| `--keep-worktree` | Keep the temporary worktree for debugging | `false` |

## License

MIT
