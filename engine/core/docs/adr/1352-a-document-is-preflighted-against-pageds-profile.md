# ADR 1352 — A document is preflighted against paged's own profile, one report on every surface

- **Status:** Accepted 2026-12-07.
- **Scope:** new crate `paged-preflight` (`preflight`, `PreflightOptions`, `PreflightReport`,
  the profile `basic`); `paged-host-api` (`PreflightOptions`); `paged-script` (`paged.preflight`,
  the document's `preflight`); `paged-cli` (`paged preflight`; `paged serve`'s `preflight`).
  Phase 5 of [PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md).

## Context

Production servers preflight a document before it goes out: InDesign's preflight processes
check it against a profile (`[Basic]` by default: missing and modified links, missing fonts,
overset text, unresolved caption variables) and answer the problems found. paged knew each of
these things — the links and fonts collections, the build's render diagnostics, a template's
findings, the findings its PDF export reports — but had no preflight a script or a server could
ask for.

## Decision

1. **paged's profile, `basic`.** `preflight(model, options)` checks a document against a profile
   of rules and answers one report: `{profile, ok, errors, warnings, findings, rules}`. `basic`
   holds InDesign's [Basic] checks — `links.missing`, `links.modified`, `fonts.missing`,
   `text.overset` (one finding per story, its frame and page), `variables.unresolved` — and what
   paged's PDF preflight already promotes from the build: `images.undecodable`,
   `images.unrenderable`, `images.preview`, `footnotes.overflow`, and a template's findings
   (`template`). Each finding names its rule, severity, item, story, page and subject (a URI, a
   font); errors first.
2. **What cannot be checked says so.** A rule this document cannot be checked by is listed in
   `rules` as `unavailable`, with why, never passed silently: `links.modified` (a link's file is
   compared with what the document recorded by the host that reads links from disk; until it
   does, links are checked for presence) and `variables.unresolved` (paged sets no caption or
   metadata variables).
3. **Every surface.** `paged preflight DOC [--profile P] [--json]`, `paged.preflight(options)` on
   any document (it reads the model), a document's `preflight`, `paged serve`'s `preflight`; an
   unknown profile is refused. `PreflightOptions` is the one option type.

## Evidence

- `crates/paged-preflight/src/lib.rs`: the default profile, an unknown one refused, a document
  with no registered font has its families missing.
- `crates/paged-cli/tests/it/script_conformance.rs`: `preflight` — a merged document with an
  overset record, through both doors, its `text.overset` finding on page 2; goldens of `paged
  preflight`.
- ADR 1354's `preflight` conformance case against InDesign's [Basic].

## Consequences

- When the host reads links from disk and records their state (PM-0022 Phase 3A),
  `links.modified` is checked from it.
