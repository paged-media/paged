# ADR 558 — One universal binding: `Binding::Property` over any addressable property

- **Status:** Accepted. Recorded retroactively on 2026-12-12 from the code at `b19c00717`.
  Decided on 2026-10-06 and shipped in 0.1.0-canary.11 (2026-10-11).
- **Scope:** `Binding::Property` and its types in `engine/core/crates/paged-data-core`
  (`src/binding.rs`, `src/property.rs`, `functions/units.yaml`, `functions/color.yaml`); the
  coercion in `paged-data-bind/src/property.rs`; the unit and colour functions in
  `paged-data-expr/src/families/`; `DataSession::resolve_properties_at` in `paged-data-session`;
  `paged-data-lower` (`lower_property`, `visibility_as_property`, `barcode_paint`); the property
  value of a data set in `paged-data-dataset`; `packages/data-host-model/src/property.ts`;
  `packages/data-bundle/src/property-session.ts` and `property-lane.ts`. Where the binding is
  stored: [ADR 559](559-bindings-stay-indesign-compatible.md).

## Context

Each binding kind lowered through host code of its own that wrote fixed paths: a visibility
binding `elementVisible`, a rule an applied style, a barcode a constant fill and stroke, a
variable a placeholder field, an image a placed file. No binding could set any other property: a
frame's fill, a stroke weight, an opacity, a property of another module's object.

The expression language had no notion of what a target accepts. Its values are null, bool,
number, text, date, date-time, bytes and error
(`engine/core/crates/paged-data-core/src/value.rs:35`), read through `as_number`, `as_bool` and
`as_display`. It had no units and no colour.

The object model had meanwhile given every core object and every module's objects an address
(engine [ADR 131](../../../../engine/core/docs/adr/131-one-address-grammar-and-selectors.md)), a
typed schema row per property and one `Set` (engine
[ADR 132](../../../../engine/core/docs/adr/132-typed-property-schemas-and-virtual-paths.md)), and
one registry, `host.objects`, whose batch of writes is one undo step (extensions
[ADR 329](../../../../platform/extensions/docs/adr/329-plugins-contribute-a-typed-object-model.md),
which the code cites by its proposal number, "ADR 323").

## Decision

**One binding kind writes any property `host.objects` describes.**

```rust
Binding::Property {
    target: TargetRef,             // Host | Selector(String)
    path: String,                  // an engine ADR 132 path: "frameFillColor"
    query: QueryId,
    expr: String,                  // the expression as source (ADR 550)
    schema: Option<TargetSchema>,  // the target's schema row, captured when defined
    coerce: CoercePolicy,          // Strict (default) | Lenient
    missing: PropertyMissing,      // KeepLast (default) | Clear | Default | Error
}
```

- **The target is durable.** `TargetRef::Selector` holds a selector or an address, resolved at
  apply time to every object it names. `TargetRef::Host` means the page item whose label carries
  the binding, and appears only inside a label (ADR 559). A raw `Self` is never stored: a binding
  defined on one page item named by its id targets that item's object id instead (ADR 559).
- **The schema row is captured.** When a binding is defined the bundle reads the target's row
  through `host.objects.schema`, or takes the row it is given. A `readOnly` or `derived` row is
  refused. Its type, `nullable`, `range` and `default` are stored in the recipe, so a resolve
  without a host (batch, command line, preview) coerces the same way. `schema: None` is untyped:
  the value is written as the expression produced it, and the host's schema gate decides.
- **The value is coerced in Rust.** The host writes only what comes out.

  | Target type | Accepted |
  |---|---|
  | `bool` | anything `as_bool` reads (true/false/yes/no/1/0) |
  | `number` | a number or numeric text; `50%` for a percent unit; integer and range checked |
  | `length` | a number (points) or a text with a unit: `pt`, `mm`, `cm`, `in` or `"`, `pc` or `p`, `px` (96 dpi); range checked |
  | `color` | `#rgb`, `#rrggbb`, `rgb(…)`, `cmyk(…)`, `swatch:Name`; any other text is a swatch name |
  | `enum` | a text that is one of the members |
  | `text` | any value's display text; `maxLength` checked |
  | `ref` | a non-empty name or id |
  | `asset` | a non-empty URL, path or asset id |
  | `bounds`, `point`, `transform` | 4, 2 or 6 comma-separated numbers (units allowed) |

  A kind a binding cannot produce (`list`, `map`, `struct`, `bytes`) reads as `unsupported`, and
  the binding fails.
- **The policies.** A null value or an absent record runs `missing`: `KeepLast` writes nothing
  (the default: it cannot damage the artwork), `Clear` writes null (a `nullable` row only),
  `Default` writes the row's default, `Error` fails. A value that does not fit fails the binding
  under `Strict` and runs `missing` under `Lenient`. A variable's text-oriented `MissingPolicy`
  is not reused.
- **A colour becomes a swatch.** A colour outcome carries a `ColorIntent`: the swatch to find (by
  `Self`, by name, then as `Color/<name>`) and, for a literal colour, its process values. When
  the document has no such swatch the host creates one under the name InDesign gives an unnamed
  colour (`R=255 G=0 B=0`, `C=0 M=100 Y=100 K=0`).
- **Lengths and colours stay inside `Value`.** A length is a number in points. A colour is a
  canonical colour text (`rgb(255,0,0)`, `cmyk(0,100,100,0)`, `swatch:Red`). Every existing
  function composes with them. The language gains two families of functions:
  - units: `MM`, `CM`, `IN`, `PT` (which also converts a text with its own unit), `PX(n, dpi?)`,
    and `AS(value, type)`, the explicit form of the coercion, for `number`, `length`, `bool`,
    `text` and `color`;
  - colour: `RGB`, `CMYK`, `HEX`, `SWATCH`, and `ENUM(text, member, …)`, which is `#VALUE`
    unless the text is a member.
- **One apply is one batch.** `DataSession::resolve_properties_at(record, with_visibility, ids)`
  resolves every property binding at one record, and every visibility binding when asked. A
  `Pinned` or `Overridden` binding answers `keep` without being resolved
  ([ADR 553](553-non-destructive-refresh.md)). The bundle queries each distinct selector once,
  reads the swatches once when a value is a colour, and commits everything as one
  `host.objects.batch`: one undo step. From engine protocol 71 a swatch that has to be created is
  a `create` op in that batch. On an older engine it is a `createSwatch` before the apply, a
  second undo step on first use.
- **The older kinds stay and are read as properties where they write one.** `Variable`, `Image`,
  `Table`, `RecordFlow`, `Rule`, `Barcode` and `Visibility` keep their variants and their payload
  shape. A payload written before `Property` existed loads and writes back byte-identical.
  - `Binding::property_view()` is `elementVisible: bool` for a visibility binding and
    `path: <schema type>` for a property binding. `resolve_properties_at` turns a visibility
    binding into that triple (`visibility_as_property`), so it is written through the same lane.
  - `StyleAction::property()` is a rule's applied-style path: `appliedParagraphStyle`,
    `appliedCharacterStyle` or `appliedCellStyle`. From protocol 71 a table rule writes
    `appliedCellStyle` on `cell:` addresses through `host.objects`, the cell style created in the
    same batch.
  - `barcode_paint()` is the paint of a barcode's modules as two triples:
    `frameFillColor = Color/Black`, `frameStrokeColor = Swatch/None`.
  - Variables, images, tables, record flows and barcodes are still lowered by their own writers
    ([ADR 551](551-compiled-to-native-content.md)).
- **Data sets range over properties.** A data set captures and applies a property binding's
  coerced value (`DataSetValue::Property`, with its colour intent) under the variable trait
  `property` ([ADR 557](557-variables-and-data-sets.md)). The Illustrator variable library has no
  such trait: it is not written there, and a library that names it is refused.
- **Sync state and the change report** work per property binding as for the other kinds
  ([ADR 553](553-non-destructive-refresh.md)). The change report fingerprints the path and the
  outcome: write, keep or fail, with the coerced value.

## Evidence

- `engine/core/crates/paged-data-core/src/binding.rs:129-156` — `Binding::Property`
- `engine/core/crates/paged-data-core/src/binding.rs:232`, `:533` — `property_view`,
  `StyleAction::property`
- `engine/core/crates/paged-data-core/src/property.rs:35-78` — `TargetRef`, `CoercePolicy`,
  `PropertyMissing`; `:80-168` — `TargetType`, `TargetSchema`; `:199-266` — the colour intent and
  InDesign's names; `:278-363` — the length and colour-literal parsers
- `engine/core/crates/paged-data-core/functions/units.yaml`, `functions/color.yaml` — the eleven
  functions; `engine/core/crates/paged-data-expr/src/families/units.rs:79-105` — `AS`
- `engine/core/crates/paged-data-bind/src/property.rs:25-37` — the coercion table;
  `:111-210` — `coerce`; `:212-253` — the two policies
- `engine/core/crates/paged-data-session/src/core.rs:1704` — `resolve_properties_at`
- `engine/core/crates/paged-data-lower/src/lib.rs:122`, `:134`, `:169` — `lower_property`,
  `visibility_as_property`, `barcode_paint`
- `engine/core/crates/paged-data-dataset/src/lib.rs:85-89`, `:154-159`, `:215` — the `property`
  trait, its value, the refusal in library XML
- `engine/core/crates/paged-data-bind/src/diff.rs:225-231` — the change-report fingerprint
- `packages/data-bundle/src/property-session.ts:504-600` — definition: the schema row, the
  refusal of a read-only row (`:546`), the durable target (`:548-580`)
- `packages/data-bundle/src/property-lane.ts:1-13`, `:123` — one `host.objects.batch`, the
  swatch created in it
- `packages/data-host-model/src/property.ts:125` — `planProperties`: a `set` per object, the
  swatch found or created
- `data-conformance/tests/it/property.rs` — units (`:48`), `AS` (`:68`), colour functions (`:82`),
  `ENUM` (`:104`), coercion per type (`:125`), the policies (`:209`), resolve per record (`:377`),
  a pinned binding kept (`:423`), the change report (`:439`), data sets (`:457`), a canary.10
  payload loads and writes back byte-identical (`:501`), the old kinds as triples equal to their
  old writes (`:529`), a `host` target through the payload (`:616`)
- `packages/data-bundle/test/property-real-core.spec.ts:107` — one apply, one undo step; `:193` —
  swatches created under InDesign's names, enum and strict failures reported; `:239` — visibility
  through the same lane; `:584` — 50 bindings on 50 frames: one batch, 51 host calls
- `packages/data-bundle/test/protocol71-real-core.spec.ts:261` — swatch and apply in one undo
  step; `:302` — a table rule on `cell:` addresses, one undo step

## Alternatives considered

The proposal of 2026-10-06 went further. Not done, at `b19c00717`:

- **Folding the old kinds into `Property`**: visibility as `Property` on `elementVisible`, a rule
  as `Property` with a `when`, a variable as `Property` on a field's `value`, an image as
  `Property` on `imageUri`, each old payload re-expressed at load. The kinds stay;
  `property_view`, `StyleAction::property` and `barcode_paint` are read-only projections, and no
  payload is rewritten.
- **Typed `Length` and `Color` values** in the language. They are a number and a text, so that no
  existing function needs a new case.
- **`AS` over any type name.** It takes the five listed.
- **A content hash read back from the document** (`host.objects.get` after the write). The change
  report fingerprints the resolved outcome; nothing is read back.
- **Other modules taking records through bindings.** The web bundle and the sheet bundle still
  read `host.dataProviders` themselves (`modules/web/packages/web-bundle/src/bindings.ts:64-168`,
  `modules/sheet/packages/sheet-bundle/src/session.ts`).
- **A check that every bindable schema row can be bound.** No test enumerates the schema rows of
  a real host. The equality of old and new writes is checked for visibility, rules and barcode
  paint (`old_kinds_re_express_as_property_triples_equal_to_their_old_writes`), not for every
  kind.

## Consequences

- The binding engine decides values and never writes. The bundle writes through
  `host.objects`, the command line through `Mutation::Set`, and both resolve property and
  visibility bindings through `resolve_properties_at` (engine
  [ADR 1014](../../../../engine/core/docs/adr/1014-bindings-live-in-labels-and-the-engine-applies-them.md)).
- Every property field of the editor offers "Bind to data…" (editor
  [ADR 292](../../../../apps/editor/docs/adr/292-the-bind-popover.md)), and the data door's `bind`
  makes a property binding on any address or selector (extensions
  [ADR 343](../../../../platform/extensions/docs/adr/343-the-data-door.md)).
- Type rules live in Rust only. A new value type in engine ADR 132 is `unsupported` for a binding
  until `TargetType` and `coerce` learn it.
- A binding over a selector that names several objects writes all of them; one that names none
  writes nothing and says so. The selector is queried at every apply, so the count of host calls
  grows with the number of distinct selectors, not with the number of bindings on one.
- A binding on another module's object binds through that object's selector, and is carried by
  the document label only (ADR 559).

## Related

- [ADR 559](559-bindings-stay-indesign-compatible.md) — where a property binding is stored, and
  what `TargetRef::Host` means
- [ADR 550](550-own-binding-language.md) — the expression is source text in the recipe
- [ADR 551](551-compiled-to-native-content.md) — the other kinds' writers
- [ADR 553](553-non-destructive-refresh.md) — pinned and overridden bindings are kept
- [ADR 557](557-variables-and-data-sets.md) — data sets; its amendment of 2026-10-06 takes effect
  with this record
- Engine [ADR 131](../../../../engine/core/docs/adr/131-one-address-grammar-and-selectors.md) and
  [ADR 132](../../../../engine/core/docs/adr/132-typed-property-schemas-and-virtual-paths.md) —
  addresses, selectors, schema rows
- Extensions [ADR 329](../../../../platform/extensions/docs/adr/329-plugins-contribute-a-typed-object-model.md)
  — `host.objects`
- [PM-0015](../../../../docs/adr/PM-0015-data-and-actions-are-platform-layers.md) — data as a
  platform layer
