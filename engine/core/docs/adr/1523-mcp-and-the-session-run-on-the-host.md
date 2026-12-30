# ADR 1523 — MCP and the session run on the application host

- **Status:** Accepted 2026-12-29.
- **Scope:** `paged mcp`, `paged session`, `paged-run`, `paged-jobs` (`fetch::within`),
  `paged-host` (`data::run_with`). Applies PM-0026; extends ADR 1323 and ADR 1361.

## Context

`paged mcp` and `paged session` sent messages to an engine of their own. A script there had
`paged.*` but no host: opening, saving, exporting, rendering and packaging threw, although the
same script ran in `paged script`, `/run` and a job. The set-up of a data run was written six
times, once for scripts and once for each command.

## Decision

1. Both run on `paged_host::App`. A script has every document operation there.
2. **What a script reaches is what its surface was given:**

   | Surface | Files | Network |
   |---|---|---|
   | `paged script` | `--mount`, else the working directory | the origins the script consents to |
   | `paged session`, `paged-run` | `--mount`, else none | `--allow-origin`, else none |
   | `paged mcp` | the library (`/`) read-only, its exports (`/exports`) read-write | `--allow-origin`, else none |
   | a job | its folder and the server's mounts | the server's origins |

   Where an operator lists the origins, a run is granted those it asks for among them
   (`paged_jobs::fetch::within`). Before, a job's script could fetch nothing.
3. In `paged mcp` a document reads links below the library and the operator's `--link-folder`
   only (ADR 1366): a script can read what a document packages. The versions in the library are
   written by the store tools alone.
4. `paged mcp` offers the host's operations as tools: package, preflight, sign-off, links, fonts,
   template fill, data bindings and data apply. A tool takes the host's option type. Its schema
   lists the options used most and allows the others by name; the host refuses one it does not
   know. A test holds the listed ones to the type.
5. An agent signs off as itself. The name is not an argument.
6. After a script only the library document stays open. What it left open and changed is named in
   the answer's `diagnostics`.
7. A data run is set up in one place, `paged_host::data::run_with`. A caller brings its files (a
   sandbox or the disk) and its fetch.
8. Filling a template through the host leaves the session's role as it was.

## Consequences

- `paged session`'s protocol is unchanged: its recorded transcript has the same bytes.
- `paged data …` refuses a source id given twice.
- A picture a library document links to outside the library is missing in `paged mcp` until
  `--link-folder` names its folder.
