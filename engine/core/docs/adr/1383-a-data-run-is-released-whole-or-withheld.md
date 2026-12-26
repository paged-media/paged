# ADR 1383 — A data run is released whole or withheld, and says which

- **Status:** Accepted 2026-12-13. Amended 2026-12-13: the problems are ADR 1384's data findings.
- **Scope:** `paged-host` (`data::apply` as one undo step, taken back on an error; `data::problems`;
  `DocSession::group_since`, `take_back`, which the XML import uses too), `paged-cli` (`paged data
  apply --strict`, the report's `disposition` and `problems`; `export::write_whole` for the output
  of `paged data apply`, `paged data merge` and `paged export`). Reserved by
  [PM-0023](../../../../docs/adr/PM-0023-a-publication-is-reproducible-without-the-editor.md) for
  the staged run; the production run (ADR 1386) builds on it. Amends
  [ADR 1350](1350-data-merge-is-one-implementation-in-the-engine.md) §3 (what a data run reports)
  and [ADR 1323](1323-scripts-open-save-and-export-documents-on-the-application-host.md).

## Context

`paged data apply -o` wrote the output with a plain write after the apply, whatever the apply had
met: a binding that failed, a binding the headless lane cannot write, a query that did not run, a
source the recipe asks for that nobody gave. Only a failed binding made the command exit
non-zero. A crash or a full disk during the write left a partial file where a reader, a watcher
or an upload picks files up. On a host session (a script's `doc.dataApply`, `paged serve`), each
binding's write was an undo step of its own, and an apply that stopped on an error left the
writes before it in the document.

The owner decided on 2026-12-12 that the command keeps its default: it writes its output and
exits non-zero when a binding failed (goldens and callers rely on it).

## Decision

1. **One step, nothing partial.** A data apply on a host session is one undo step; an apply that
   stops on an error takes back what it wrote (`DocSession::take_back`, the XML import's rule).
2. **Whole or not at all.** The output of `paged data apply`, `paged data merge` and `paged
   export` is written to a temporary file beside it and renamed over it: a reader sees the old
   file or the new one, never part of one.
3. **One rule says what withholds.** `paged_host::data::problems(report)` lists what a published
   document must not carry: each binding that failed or cannot be written headless, each query
   that did not run, each source not given. `--strict` withholds the output when the list is not
   empty: nothing is written, the report's `disposition` is `withheld` with the `problems`, and
   the command exits non-zero; otherwise it is `released`. The disposition is a field of its
   own: it is not the job state, and later states (`reviewRequired`, ADR 1386) join it there. A
   script reads the same `problems` (`paged_host::data::problems` is what the command line
   calls) and decides whether to save.
4. The default stays, report included: without `--strict` the output is written, only a failed
   binding fails the command, and the report has no disposition, so its bytes are as before.

## Consequences

- A caller that takes a document only whole passes `--strict` and reads `disposition`; the
  production run (ADR 1386) withholds on the same rule, extended with the publication check.
- A candidate (ADR 1382) writes nothing, so it has no disposition: it reports what an apply
  would.

## Amendment (2026-12-13): the problems are data findings

`data::problems` is the messages of the run's `data.*` findings
([ADR 1384](1384-a-data-runs-findings-are-preflight-findings.md)); what withholds is unchanged.

## Amendment 2026-12-25 — every output is written whole

Decision 2 holds for every file a command, the application host or a job writes for its caller:
`paged_host::write_whole` is the one writer (and `write_whole_with`, for what is streamed). It keeps
what a plain write kept. A symbolic link stays and its target is written. An existing file keeps its
permissions, and refuses the write when they do. A destination that is not a regular file (a pipe,
`/dev/stdout`) is written straight, and so is a file whose folder takes no new file or that is mounted
by itself, where nothing can be renamed over it.
