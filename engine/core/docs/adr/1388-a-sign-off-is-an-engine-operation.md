# ADR 1388 — A sign-off is an engine operation: one rule for who approves a publication

- **Status:** Accepted 2026-12-16.
- **Scope:** `paged-preflight` (`sign_off`, `sign_off_on_host`), `paged-host-api`
  (`SignOffOptions`), `paged-script` (`paged.signOff`, `doc.signOff`), `paged-cli`
  (`paged sign-off`). Carries out decision 7 of
  [PM-0023](../../../../docs/adr/PM-0023-a-publication-is-reproducible-without-the-editor.md);
  builds on the contract profile
  ([ADR 1384](1384-a-data-runs-findings-are-preflight-findings.md)). The editor's dialog and
  release are editor
  [ADR 1246](../../../../apps/editor/docs/adr/1246-signing-off-is-one-question.md), a plug-in's
  way to it extensions
  [ADR 1114](../../../../platform/extensions/docs/adr/1114-a-plug-in-asks-for-a-sign-off.md).

## Context

A publication contract was approved by the editor writing its status into the document's label.
"Not while blocked" was the button's disabled state, the command line and a script had no way to
approve, and a contract could not ask for a second person.

## Decision

1. **One function approves.** `sign_off` refuses a document with no contract and a sign-off with no
   name, checks the document under the `contract` profile and answers `approved`,
   `awaitingSecond` or `blocked`. Every surface calls it; the approval is written to the label,
   one undo step, and a field of the label this engine does not know stays.
2. **What the contract asks for blocks.** A `contract.*` error does. Another error (a missing font
   the contract does not ask for) does not: the contract is the team's statement of what matters.
   The answer names them (`otherErrors`), and what the contract asks for and the check could not
   see (`unchecked`: complete data, unless the caller says what its data run found).
3. **A signature is of the pages.** It keeps the name, the time, the note and the digest of the
   pages (`digest_report`). A signature on pages that have changed since no longer counts.
4. **Two people are two different names.** With `approval.secondPerson` the first signature
   leaves the contract in review and a second, under another name (case and spacing aside), on the
   same pages, approves it. One person may approve where the contract does not ask for two.
5. **A name is typed, not proven.** Each signature says `verified: false`. Identity comes with
   server accounts; until then two names are the team's word that two people looked.
6. **A person signs.** A run that acts for a plug-in (`paged.runAs`, every `host.model` call) is
   refused: the plug-in asks its host.
7. **No clock inside a document.** A script with no host says when it signs (`at`).

## Consequences

- `paged sign-off DOC --by NAME -o OUT` writes nothing and exits non-zero when blocked.
- The signature is the proof: `paged data publish --approved` (`approved` in a script or a job)
  reproduces the pages the document was signed off for, or is withheld
  ([ADR 1386](1386-a-production-run-releases-what-was-approved.md), amendment).
- The digest is written as text: a 64-bit number does not survive a JavaScript reader that writes
  the label back.
