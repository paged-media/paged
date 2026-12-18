# ADR 303 — Find & Replace

- **Status:** Accepted 2026-10-25.
- **Scope:** `apps/canvas/src/find/{find-model,find-state,find-ui,find-commands}.ts(x)`,
  `apps/canvas/src/panels/built-in-panels.tsx` (`paged.find-results`),
  `apps/canvas/src/app/mount.tsx`, `apps/canvas/tests/headless/harness.ts`,
  `packages/client/src/protocol.ts` (`FindHit`, `FindMode`, `FindSpec`). Engine: ADR 1021
  (`RequestFindText` → `FoundText`, `findReplace`). Contract: extensions ADR 348 amendment 1
  (`host.text.find` / `replace`). First keys from a content type: paged.doc (doc ADR 608
  amendment 1).

## Context

A Word user expects Find & Replace (match case, whole word, wildcards, find by style, `^p` `^t`
`^l` `^m`, Replace All as one undo step) and the Navigation pane's Results list. An InDesign user
expects the same from Find/Change. The engine now answers a find with hits in caret and character
offsets and replaces in one batch (engine ADR 1021); what was missing was the UI.

## Decision

- **A host feature, not a plugin's.** Find & Replace works on any text document, so the dialog,
  the results panel and the commands live in the host. A content type's scoped keys only name
  the host's command ids (paged.doc binds Cmd+H / Cmd+G inside a Word document; Cmd+F is already the host's).
- **Commands** (Edit menu, palette): `paged.edit.find` (opens the results panel and focuses its
  search field), `paged.edit.replace` (the dialog), `paged.edit.findNext`,
  `paged.edit.findPrevious`, `paged.edit.goTo` (the Go To dialog: a page number). Host keys:
  Cmd+F / Ctrl+F find, Cmd+Alt+F (InDesign's Find/Change) and Ctrl+H replace, Cmd+J go to page
  (InDesign's). Cmd+H and Cmd+G are left to content types (Cmd+G is the host's Group).
- **One store per editor** (`find-state.ts`, scoped): the options, the last hits, the hit gone
  to, the status line. The dialog and the results panel are two views of it.
- **The dialog** is modeless (the document stays editable behind it): Find / Replace with fields,
  Match case, Whole words only, Current story only, Search mode (text, Word wildcards, regular
  expression), a Special menu inserting `^p` `^t` `^l` `^m` `^?` `^#` `^$` (find) or `^p` `^t`
  `^l` `^&` (replace), Find style (paragraph / character style filter) and Replace with style;
  Find previous / Find next / Replace / Replace all, and a status line (`2 of 7`, `Not found`,
  `3 replacements`).
- **Find next** goes from the selection: the next hit in the caret's story, else the first of
  the stories after it (hits come in document story order), wrapping. The hit is revealed and
  selected through the page doors' `revealText` (the camera onto it, then the text selection).
- **Replace** replaces the hit the selection stands on, not the document's first: one batch of
  `deleteRange` + `insertText` (+ `applyStyle` for a replace style), one undo step, with the
  replacement's specials and groups expanded as the engine does (`replacementFor`); then it goes
  to the next hit. Standing on no hit, the first press finds, as in Word.
- **Replace All** is the engine's one `findReplace` (`replaceAll: true`): one undo step however
  many hits.
- **The results panel** (`paged.find-results`, left dock with the Pages panel: the Navigation
  pane's Results tab) has a search field (Enter searches, again goes to the next hit), Match case
  and Whole word, the count, and every hit with its context, the match marked; a click goes to
  the hit. After an edit the search runs again (debounced).

## Consequences

- Every text document gets Find & Replace; paged.doc gets Word's keys onto it without a dialog of
  its own.
- Residuals inherited from engine ADR 1021: table cells and notes are not searched; "find by
  format" filters on applied styles only; `^m` cannot be put in by a replace.
- The panel and dialog are covered by `test/find/find-replace.dom.test.tsx` over the real engine
  and by the `doc-word-editing` journey (Cmd+H → Replace All → one undo).

## Amendment (2026-12-17): Go to page reads the printed label, by section

Amended 2026-12-17 by Direct Layout track DG (13.06), see
[ADR 1248](1248-direct-layout-decisions.md). The Go to page dialog's field is the **page label**:
it reads the printed label (folio) first and a position second. "+N" is always the page at
position N; a number no page is labelled with is a position too. A label more than one section
prints (two sections that both number from 1) lists every page that carries it, each with its
section ("Section 2", its prefix when it has one) and its position ("Page 3 of 4"); Go stays off
until one is chosen, and it reads "Go to {label}". The jump goes through the page doors' go-to, so
it is one Back step; nothing moves while the label is ambiguous. Pages before the first section
the document names count as the document's first section. Tests:
`apps/canvas/test/panels/go-to-page.dom.test.tsx` (DL-13.06) and
`apps/canvas/test/unit/find/find-model.test.ts`.

## Amendment (2026-12-18): a visible scope, and what the results cannot say yet

Amended 2026-12-18: Find gets a visible scope, see [ADR 1248](1248-direct-layout-decisions.md)
(study 17.06). The results panel and the dialog share one **Scope** selector: This story (the
caret's story, the old "Current story only"), Selection (the text range selected when Selection
was chosen, sent as `FindSpec.storyId` and `range`; going to a hit moves the selection, the scope
stays) and Publication. A scope with nothing to search (no caret for This story, no kept range for
Selection) says so (`FindStatus` `noScope`) and never silently searches the publication; Replace
all does nothing then. `FindOptions.storyOnly` is gone, replaced by `scope` and `scopeRange`.

Not built, waiting for the engine (protocol 92): a hit carries no page or frame, so the results are
in story order, not grouped by page, and Replace all cannot tell locked, hidden and overset
matches apart or count the eligible ones before the batch runs; the panel says so under its list.
Tests: `apps/canvas/test/panels/find-replace.dom.test.tsx` and
`apps/canvas/test/unit/find/find-model.test.ts`.

## Amendment (2026-12-18): Replace All is reviewed before it runs

Amended 2026-12-18 by Direct Layout track DG-2 (13.08), see
[ADR 1248](1248-direct-layout-decisions.md). Replace All no longer writes at once: it opens a
review in the dialog's place (`find/replace-all-review.tsx`). The review counts the matches the
engine finds, shows the first one before and after (the replacement as it resolves: the specials,
the found text, a group), lists the matches by page and paragraph style, and says what the search
includes (the story or every story; table cells and notes are outside it, as above). Back to Find
has the focus, and Escape is Back. A document edit while the review is open makes the count stale:
Replace waits until the review has counted again and names the new count ("Replace 4"). Replace is
still the engine's one `findReplace`, one undo step; the dialog then shows its status. Tests:
`apps/canvas/test/panels/find-replace.dom.test.tsx` (DL-13.08) and the `doc-word-editing` journey.

## Amendment (2026-12-18): results by page, and what a change passes by

Amended 2026-12-18 by Direct Layout track PN-2h (17.06), see
[ADR 1248](1248-direct-layout-decisions.md). Protocol 92 gives every hit its page, its frame and,
when a change would pass it by, why (engine ADR 1390's `skip`). The Find Results panel
(`find/find-results.tsx`, loaded lazily) groups the matches under their pages, each with its
excerpt, and names a match a change passes by (on a master page, in overset text, locked or
hidden) instead of hiding it. Replace All replaces only the eligible matches, in one batch and one
undo step; the panel's summary counts what is editable and what is passed by ("5 editable here.
Review 1 locked, 1 hidden and 1 overset matches."), and a passed-by match says why when it is the
current one. Tests: `apps/canvas/test/panels/find-results.dom.test.tsx`
(DL-17.06) and `apps/canvas/test/unit/find/find-model.test.ts`.
