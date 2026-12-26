# Rule: branch

Git branch rules for LoopBoard.

## Naming

Branches MUST be created with the name `task/**`:

```yaml
branches:
  - 'task/**'
```

Examples: `task/t-33cb-drop-owner-field`, `task/t-9e27-attachment-chips`.

Never branch directly off a bare task id (`t-33cb-…`) — the `task/` prefix is mandatory.

## Why

`.github/workflows/build.yml` triggers on `push` with `branches: ['task/**']`. Any other branch
name silently skips the per-branch build + test + `.vsix` artifact, so no reviewer can install the
build under review. The trigger also carries `paths-ignore: ['**/*.md']` — doc-only pushes
intentionally produce no build.

`.github/workflows/release.yml` triggers on push to `main`; releases stay entirely on `main`.

## Before pushing a branch

- `make check` (build + test) MUST pass before any commit. Any `src/**` change additionally
  requires `make test` green before it counts as done.
- Never add Claude as a co-author; no `Co-Authored-By` trailer referencing Claude or Anthropic.
- Commit or push only when explicitly asked. If on `main`, create a `task/**` branch first.

## Commit and PR titles

- Every commit subject AND every PR title MUST be a Conventional Commit: `type(scope): summary (t-id)`,
  e.g. `feat(board): phases as columns (t-bad9)`. Check the PR title before opening the PR and again
  whenever its scope changes.
- The PR title carries the highest type among its commits: any `feat` → `feat`, else any `fix` or
  `perf` → that type, else `docs`/`chore`/`ci`/`build`/`test`/`style`/`refactor`. A breaking change
  also needs a `BREAKING CHANGE:` footer in a commit body.
- `feat` releases a minor, `fix`/`perf` a patch, a breaking change a major; the other types release
  nothing (`.releaserc.json`).

Why: PRs are squash-merged, so the PR title (for a single-commit PR, the commit subject) becomes the
subject on `main`, and semantic-release reads the type from that line only, never from the
`* feat(...)` lines in the body. #204 to #207 had plain titles: every release run was green and no
version was released after v4.3.0.
