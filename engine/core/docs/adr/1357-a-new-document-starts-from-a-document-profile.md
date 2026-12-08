# ADR 1357 — A new document starts from a document profile

- **Status:** Accepted 2026-12-08.
- **Scope:** `paged-host-api` (`NewDocument::{profile, orientation, margins, columns, gutter,
  bleed, slug}`, `NewDocument::over`, `profiles::{DOCUMENT_PROFILES, document_profile}`),
  `paged-host` (`profiles::{NamedProfile, ProfileOptions, load_profiles,
  resolve_document_with}`, `App::create_document`, `apply_layout`), `paged-cli` (`paged new`'s
  flags, the parity table). PM-0022 phase 4; with
  [ADR 1323](1323-scripts-open-save-and-export-documents-on-the-application-host.md) and
  [ADR 1328](1328-instances-run-in-supervised-processes.md).

## Context

`paged new` and `paged.create` took a page size, a page count and facing pages. A document
preset (InDesign's `documentPresets`, `documents.add({documentPreset})`) sets the orientation,
the margins, the columns and their gutter, the bleed and the slug too, and an operator keeps
presets of their own.

## Decision

1. **The settings.** `NewDocument` gains `profile`, `orientation` (`portrait`, `landscape`:
   the size turned), `margins`, `columns`, `gutter`, `bleed` and `slug`. A profile's settings
   lie under what is given; a field away from its default wins (a size in either spelling
   replaces both).
2. **paged's profiles.** Each page size is a profile (one page of it); `print-a4` and
   `print-letter` are facing pages with 36 pt margins, one column and a 12 pt gutter.
   `paged.exportProfiles("newDocument")` lists them, and the operator's.
3. **The operator's.** A configuration home's `profiles/documents/<name>.json` is a
   `NewDocument` (it may name a profile of paged's); a name of paged's is refused, as for PDF
   profiles. `NamedProfile` carries either kind.
4. **Applied once.** `App::create_document` resolves the profile, makes the blank document at
   the size, pages and facing, then writes the rest as the catalog's rows (`pageMargin*`,
   `pageColumn*` on every page, `documentBleed*`, `documentSlug*`): the same writes `paged set`
   makes, so a profile's document is one any surface could have made.

## Consequences

- The adapter maps InDesign's document presets onto these settings; `paged serve` reaches them
  through a call's script (`paged.create`).
