# ADR 1352 — A document is preflighted against paged's own profile, one report on every surface

- **Status:** Accepted 2026-12-07. Amended 2026-12-13 (data findings, ADR 1384).
- **Scope:** new crate `paged-preflight` (`preflight`, `on_host`, `Reports`, `PreflightReport`,
  the profile `basic`); `paged-host-api` (`PreflightOptions`; `reports`: a document's link and
  font reports read off its model); `paged-script` (`paged.preflight`, the document's
  `preflight`; `paged.documentLinks` and `paged.documentFonts` inside one document read
  `reports`); `paged-cli` (`paged preflight`; `paged serve`'s `preflight`). Phase 5 of
  [PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md).

## Context

Production servers preflight a document before it goes out: InDesign's preflight processes
check it against a profile (`[Basic]` by default: missing and modified links, missing fonts,
overset text, unresolved caption variables) and answer the problems found. paged knew each of
these things — the host's link report and missing-font report (ADRs 1330, 1331), the build's
render diagnostics, a template's findings, the findings its PDF export reports — but had no
preflight a script or a server could ask for.

## Decision

1. **paged's profile, `basic`.** `preflight(model, options, reports)` checks a document against
   a profile of rules and answers one report: `{profile, ok, errors, warnings, findings,
   rules}`. `basic` holds InDesign's [Basic] checks — `links.missing`, `links.modified`,
   `fonts.missing`, `text.overset` (one finding per story, its frame and page),
   `variables.unresolved` — and what paged's PDF preflight already promotes from the build:
   `images.undecodable`, `images.unrenderable`, `images.preview`, `footnotes.overflow`, and a
   template's findings (`template`). Each finding names its rule, severity, item, story, page
   and subject (a URI, a font family); errors first.
2. **Links and fonts are the host's reports.** Preflight resolves no link and looks up no font
   itself: the link rules read the link report (`DocumentHost::links`, ADR 1330) — a `missing`
   link is `links.missing`, an `outOfDate` one `links.modified` — and the font rule reads the
   missing-font report (`DocumentHost::document_fonts`, ADR 1331): a font `substituted` (another
   face sets its text) or `missing` (none does) is `fonts.missing`, as InDesign counts a font it
   draws with a substitute. `on_host(host, doc, options)` is what every surface with a host
   runs; `paged preflight` reads the same reports `paged links list` and `paged fonts` print. A
   host that reports neither answers the model's own (`Reports::of_model`, the reports
   `doc.links` and `doc.fonts` give inside one document).
3. **What cannot be checked says so.** A rule this document cannot be checked by is listed in
   `rules` as `unavailable`, with why, never passed silently: `links.modified` inside one
   document (only a host that reads links from disk knows a modified file) and
   `variables.unresolved` (paged sets no caption or metadata variables).
4. **Every surface.** `paged preflight DOC [--profile P] [--json]`, `paged.preflight(options)`
   (on the host's reports; inside one document on the model's), a document's `preflight`,
   `paged serve`'s `preflight`; an unknown profile is refused. `PreflightOptions` is the one
   option type.

## Evidence

- `crates/paged-preflight/src/lib.rs`: the default profile, an unknown one refused, a document
  with no registered font has its families missing, and the rules over a host's reports (a
  modified and a missing link, a substituted and a missing font; `links.modified` checked).
- `crates/paged-cli/tests/it/script_conformance.rs`: `preflight` — a merged document with an
  overset record, through both doors, its `text.overset` finding on page 2; goldens of `paged
  preflight`.
- ADR 1354's `preflight` conformance case against InDesign's [Basic].

## Amendment (2026-12-13): data findings

A finding may carry `context` (binding, query, record, key), and a data run's report becomes
`data.*` findings ([ADR 1384](1384-a-data-runs-findings-are-preflight-findings.md)), which a
candidate adds to its copy's preflight.
