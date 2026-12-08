# ADR 1346 — Find and change in paged's object model: the pattern mode, a range's scope, the changed text

- **Status:** Accepted 2026-12-07. Amends [ADR 1021](1021-find-and-replace.md).
- **Scope:** Phase 3B, core track, of
  [PM-0022](../../../../docs/adr/PM-0022-indesign-server-compatibility.md): `paged-wire`
  (`find.rs`, moved out of `lib.rs`: `FindMode::Pattern`, `FindSpec.range`), `paged-canvas`
  (`find.rs`: the pattern mode, the range, `pattern_replacement`), `paged-script` (`text_ops.rs`:
  `paged.find`'s `range`, `paged.findChange`; the object model's `find` and `change` with
  `This::Scope` and `Returns::Hits`), protocol 86.

## Context

ADR 1021 gave paged Word's find and replace: literal text, Word's wildcards and a regular
expression, each with Word's `^p` `^t` specials, over every story or one. InDesign's scripts find
and change through a GREP dialect over any text — a story, a frame's text, a range — and expect
the found text back as objects. The `regex` mode could not carry an arbitrary ECMAScript pattern:
it reads `^x` as Word's specials, so `^`, `[^…]` and `(?<![^\n])` were refused; it skipped empty
matches; and it searched a story or every story, never a range.

## Decision

1. **The `pattern` mode** (`FindMode::Pattern`): an ECMAScript regular expression (the `regress`
   engine of ADR 1021, flags `u`, and `i` unless `matchCase`) taken exactly as written, over the
   searched text with every paragraph boundary a `\n` (a page break's too), a forced line break
   U+2028, paged's markers as they are stored (ADR 1347). `^` and `$` are the searched text's start
   and end; an empty match is a hit (an insertion point). In the replacement `$&` and `$0` are the
   found text, `$1`…`$99` its groups (an absent group empty), `$$` a dollar; nothing else is
   special. It is paged's own regular-expression search, and what the InDesign adapter translates
   its GREP dialect into (ADR 1349).
2. **A range** (`FindSpec.range: [start, end]`, story characters of `storyId`): the text searched
   is the range's, so a hit never leaves it.
3. **`paged.findChange(find, replace, options)`** replaces every hit as one undo step through ADR
   1021's `findReplace` (the same lowering, the same kernels) and answers the text each
   replacement left, as story ranges in story order — `[]` when nothing matches (and nothing
   changes), `null` when refused.
4. **In the object model** the document, a story, a text frame (the text it shows) and any text
   have `find(text, options)` (the hits, as `text` objects) and `change(find, replace, options)`
   (the replaced text): the receiver is the scope (`This::Scope`: its story and range join the
   options).

## Evidence

- `crates/paged-canvas/src/find.rs`: `pattern_mode_takes_the_pattern_and_its_replacement_as_written`.
- `crates/paged-script/tests/it/object_model_text.rs`:
  `find_and_change_answer_ranges_in_their_scope` (the document, a story and a paragraph as scopes,
  `^`, `$` and empty matches, groups in the replacement, case, one undo step).
- `crates/paged-script/tests/it/host_functions/text.rs`: `find_change`.
- plugin-sdk `test/model-parity.spec.ts`: find and change through a script and `host.model`.

## Consequences

- ADR 1021's residuals stand: table cells and footnote text are not searched; "find by format"
  filters on applied styles (the adapter filters other criteria by reading the hits' rows).
- Protocol 86: a mode and a field an older worker refuses.
