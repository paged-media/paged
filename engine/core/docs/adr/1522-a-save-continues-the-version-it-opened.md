# ADR 1522 — A save continues the version it opened

- **Status:** Accepted 2026-12-29.
- **Scope:** `paged-repo` (`save_edit`), `paged mcp`, `apps/server` (its ADR 953).

## Context

`save_document` committed the working copy on the branch's current head. A version another client
had written since the document was opened was undone without a conflict. The server's tool
committed to one branch per run, whatever had been opened.

## Decision

1. `Repo::save_edit` takes the version the document was opened at and commits over that one. The
   branch moves by compare-and-set.
2. A document opened from an `agent/…` branch is saved to it. If the branch has moved, the save is
   refused and names the version that moved it.
3. One opened from any other reference is saved to a new branch, `agent/<run>/edit-<version>`:
   an agent does not write to a person's branch.
4. `paged mcp` and the server call the same function.
