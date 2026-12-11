---
description: Code in this repo carries no comments. Every comment in a code file you edit is removed, none are added.
paths:
  - "**/*.ts"
  - "**/*.js"
  - "**/*.mjs"
  - "**/*.cjs"
  - "**/*.css"
  - "**/*.html"
  - "**/*.sh"
  - "**/*.yml"
  - "**/*.yaml"
  - "tsconfig*.json"
  - "Makefile"
  - "**/Dockerfile*"
---

# Rule: no comments in code

## No comments, ever

- Write no comments in code: no line, block, doc, JSDoc or HTML comments, no `TODO`, no ticket
  references (`t-xxxx`), no commented-out code.
- Every code file you edit leaves with zero comments: remove every comment in that file, not only
  the ones near your change. Files you do not edit stay as they are.
- This overrides the global comments rule (which keeps "why" comments) for this repo.

## Only exception

A comment that changes behaviour stays: a shebang (`#!/bin/sh`), a compiler or linter directive
(`@ts-ignore`, `@ts-expect-error`, `/// <reference>`, `eslint-*`).

Markdown is not code: HTML comments in `.md` files (`loopboard:sync:` and `loopboard:custom`
markers, the `TODO.md` template) are data that Sync and the parser depend on and are never touched.

## Where the "why" goes

Name, type or split the code so it explains itself. A decision a removed comment carried that is not
recorded yet becomes a one-liner in the matching `decisions/<category>.md`; task context lives in
`.loopboard/tasks/<id>.md` and git history.

## Tests

Several tests read source text (`media/board.js` and others). If removing a comment breaks one,
the test pins comment text: never weaken it (`tests.md`). Stop and raise it as a question instead.
`make check` must pass as always.
