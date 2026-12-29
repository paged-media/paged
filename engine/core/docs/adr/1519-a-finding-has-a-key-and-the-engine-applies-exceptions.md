# ADR 1519 — A finding has a key, and the engine applies a contract's exceptions

- **Status:** Accepted 2026-12-29.
- **Scope:** `paged-preflight`; no protocol change. Extends ADR 1384.

## Context

A publication contract's exceptions lived in the editor: it matched the words of a check, in the
language they were shown in, and let the check pass. The engine did not read them. The Contract
panel said a document passed while `paged preflight` and the sign-off refused it, and an
exception stopped matching when the editor's language changed.

## Decision

1. **A finding under the `contract` profile has a `key`**: its rule and a hash of what it names
   and measured (item, story, subject, detail), in no language. The same defect has the same key
   on every surface; a defect that changes is another finding.
2. **`exceptions[].findings` lists the keys an exception lets pass.** The engine applies it: the
   finding is answered as `info`, with `exception: { by, reason }`, and blocks nothing, a
   sign-off included.
3. **An exception without `findings`** was recorded before keys existed. The engine lets nothing
   pass on its word and says so with a `contract.exceptions` finding. The editor adds the keys
   when it next writes the contract, for a check that still reads as it did.
4. A check only the editor makes keeps matching by its words.

## Consequences

- The panel, the command line, scripts, jobs and the sign-off give one verdict.
- A contract with old exceptions blocks natively until the editor has saved it once.
