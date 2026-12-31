# ADR 559 — Bindings in the `.paged` file stay InDesign-compatible: native forms first, labels for the rest, parts are a cache

- **Status:** Accepted. Recorded retroactively on 2026-12-12 from the code at `b19c00717`.
  Decided on 2026-10-06 and shipped in 0.1.0-canary.11 (2026-10-11).
- **Scope:** `packages/data-bundle/src/labels.ts`, `doc-label.ts`, `property-session.ts`
  (`syncLabels`, `restoreLabels`), `session.ts` (the open and the save), and since ADR 573
  `paged-data-session/src/{labels,datamerge}.rs`;
  `packages/data-host-model/src/property.ts` (the label key, the oid selector, `mergeLabel`) and
  `text-variables.ts`; `engine/core/crates/paged-data-session/src/labels.rs` (the engine's
  reader); `conformance/labels/` and `conformance/indesign-binding/`. The binding these labels
  carry: [ADR 558](558-universal-property-binding.md).

## Context

A `.paged` file is a ZIP that stays a valid IDML package (engine
[ADR 118](../../../../engine/core/docs/adr/118-paged-file-is-a-valid-idml-package.md)). The data
session lived only in a container part, `paged/media.paged.data/session.json`, with large
imported files in `data/<hash>.<ext>` ([ADR 552](552-binding-is-a-recipe.md)).

A survey of InDesign 2025 on 2026-10-06 recorded what an open and a save in InDesign keep:

- Every part InDesign does not know is dropped: the root `manifest.json`, everything under
  `paged/`, `data/`.
- `Properties/Label/KeyValuePair` survives on page items and on the designmap `<Document>`. A
  character outside the label's code page comes back as an `<?AID xxxx?>` escape.
- Every `Self` is renumbered, and so are the spread and story part names. An item's `Name`
  survives.
- Custom text variables keep their contents. Data Merge settings in `Resources/Preferences.xml`
  and Data Merge placeholders survive.
- InDesign does not open a file named `.paged`; the same bytes named `.idml` open.

A bound `.paged` saved by InDesign therefore looked right and had lost every binding.

## Decision

**1. The values are baked.** The last applied value of every binding is ordinary document
content (ADR 552): text, a text variable's contents, property values, placed images, applied
styles, an item's visibility (IDML `Visible="false"`). An InDesign user opens a correct, editable
document.

**2. Native forms where InDesign has one that holds a baked value.**

- A variable binding `k` is the custom text variable `paged:k` (engine protocol 71 and later),
  whose contents is the last value. A refresh, a preview step or a data set switches it with one
  `Set` on `textVariableContents`, which re-bakes every instance in one undo step. The IDML holds
  InDesign's own `<TextVariable>` and `<TextVariableInstance>`. InDesign re-spells the
  variable's `Self` on save (`dTextVariablenpaged-v_name`), so a variable is found by its name.
  On an older engine a variable stays a placeholder field, and a document whose variables are
  placeholder fields keeps being refreshed through them; nothing is converted.
- A rule's result is the applied style itself.
- A visibility binding's result is the item's `Visible` attribute.
- Data Merge placeholders show `<<field>>`, not a value, so a save never writes them. **"Export as
  InDesign Data Merge template"** writes them on request, as a copy:
  - each merge field (a placed field, every instance of a variable's text variable, or a literal
    `<<field>>`) becomes a `<HyperlinkTextSource>` linked to a hidden `HyperlinkURLDestination`
    named `DBF_<field>`;
  - each image field becomes a `<DataMergeImagePlaceholder>`;
  - `Resources/Preferences.xml` gains `<DataMerge DataSourceFile=…>` before `<DataMergeOption>`;
  - the data source is CSV in UTF-16 LE with a BOM, image columns named `@field`;
  - the container's own parts are left out.

**3. Each page item's label carries the recipe of the bindings it hosts.** A binding whose target
is one page item is written into that item's label under the plugin's one key,
`x-paged:media.paged.data`:

```text
{"v":1,"data":{
  "oid":     "pd-3f9c1a2b",        the item's object id
  "bind":    [ <BindingDef>, … ],  targets relative: "host" / "$host"
  "queries": [ <Query>, … ],       the queries those bindings read
  "sources": [ <DataSource>, … ],  descriptors only: never data, never secrets
  "extra":   { "<binding>": {…} }  what only the host knows
}}
```

- `oid` is minted once, as `pd-` and eight hex digits. When the editor has already given the item
  an `x-paged:oid` label, that id is used.
- In `bind` the target is made relative: a property binding on this item has `target: "host"`
  (`TargetRef::Host`), a visibility or barcode binding `"$host"`, a table `region: "$host"`.
- `queries` are the queries those bindings read, and `sources` the source descriptors those
  queries name (ADR 556: no credentials).
- `extra` holds, per binding, a visibility binding's element kind, an image's fit, a rule's query
  and target.
- A property binding names its item by the selector of its oid,
  `frame[label.x-paged:media.paged.data*="\"oid\":\"pd-…\""]`, never by `Self`.
- The model has no story labels. Variables and rules are carried by the first text frame of
  their story. A table rule names its table by its place in the story (`story:<id> > table`),
  because InDesign renumbers the table's `Self`.
- The five persistence keys are replaced as a whole. Keys a lowering wrote into the same label
  (`kind`, `binding`, …) are kept.
- Values are ASCII JSON (`\uXXXX`), so InDesign returns them unchanged. `<?AID xxxx?>` escapes are
  decoded on read anyway.

**4. The document label carries the whole recipe.** The designmap `<Document>` label, under the
same key and written with `setDocumentMetadata` (engine protocol 69), holds
`{"v":1,"data":{"session":<hash>,"recipe":<payload>}}`. `session` names the session version that
is live, a content-addressed part `sessions/<hash>.json`, so the session follows undo. `recipe`
is the engine payload: sources, queries, templates, bindings, variables and data sets, locales. A
binding no single page item hosts (a selector over several objects, another module's object)
lives here only.

**5. Labels stay under the engine's cap of 64 KiB per value.**

- An element label is kept under 60 KiB. Over it, its queries and sources are left to the
  document label. Still over, its bindings are carried by the document label only.
- The document recipe is kept under 56 KiB. The applied-values snapshot never rides in it. Over
  the budget, the captured data sets are dropped from it. Still over, the label names the session
  version without a recipe; the part has it.

**6. Container parts are a cache.** `session.json`, the session versions, the imported data and
the asset parts make a reopen complete and fast; none is the only copy of a binding.

- On open, the session reads the part, or the version the document label names. When there is
  none, it rebuilds the recipe from the labels: the document label's recipe first, then every
  element label. An element's copy of a binding wins, because its target is the element as it is
  today.
- Only the data is gone. Each file source is listed for re-linking by its file name, and a remote
  source has to be loaded again. The rebuild does not touch the baked values.
- A document that carries data content and no recipe opens with its content and an info
  diagnostic: no live bindings.
- The next save writes the part again.

**7. One reader and one planner.** `data_session::labels` reads and plans the labels for the bundle (through
`data-js`), `paged data bindings` and `paged data apply` (engine
[ADR 1014](../../../../engine/core/docs/adr/1014-bindings-live-in-labels-and-the-engine-applies-them.md)); it replays
`conformance/labels/cases.json`. Until [ADR 573](573-the-documents-data-has-one-implementation.md) the bundle had its
own reader, held to the same cases.

**8. Labels move with undo.** A property binding defined, any binding redefined or removed, and a
binding written through `host.objects` (create, set, delete) write their element labels in one
batch with the document label that names the new session version, so one undo takes the labels
and the session back together. Every save brings the labels in step with the recipe, which
covers every other change; a session part written before labels existed gets them on its first
save. The label of a variable names the frame it is shown in, so a save reads that frame's story
to see that it still is, and the whole document only for a variable that is not there
(amended 2026-12-31: a document of a thousand stories waited seconds for every save).

**9. The file name.** The InDesign lane hands InDesign its fixtures named `.idml`. paged opens
InDesign's `.idml` re-save and runs the rebuild of point 6.

## Evidence

- `packages/data-bundle/src/labels.ts:1-34` — the label format;
  `engine/core/crates/paged-data-session/src/labels/plan.rs` — `plan_labels`, relative targets, the 60 KiB
  budget; `src/labels.rs` — `restore_from_labels`, `sources_to_relink`
- `packages/data-host-model/src/property.ts:65-77` — the key and the oid selector; `:228-249` —
  `PERSIST_KEYS`, `mergeLabel`
- `packages/data-bundle/src/doc-label.ts:40-47` — the document label; `:50-73` — the recipe budget
- `packages/data-bundle/src/property-session.ts:150-167` — an `x-paged:oid` reused; `:548-580` —
  the oid selector at definition; `:326-351` — `syncLabels` and `definitionChanged`; `:355-497` —
  `restoreLabels`; `:377-386` — no recipe
- `packages/data-bundle/src/session.ts:2428-2444` — no part: the labels; `:2664-2672` — the save
  syncs the labels; `:3541` — a `host.objects` binding write carries its labels and the
  document label
- `packages/data-host-model/src/text-variables.ts:1-34` — `paged:<key>`, the `Self` InDesign
  re-spells
- `engine/core/crates/paged-data-session/src/datamerge.rs` — the Data Merge template
- `engine/core/crates/paged-data-session/src/labels.rs:19-47`, `:57`, `:105`, `:244-367`, `:379` —
  the engine's reader
- `engine/core/crates/paged-host/src/data/mod.rs:118-140` — `paged data` reads with it
- `engine/core/crates/paged-mutate/src/apply/metadata_gate.rs:26`, `:69-115` — the 64 KiB cap,
  one key per calling plugin, the envelope
- `engine/core/crates/paged-model/src/lib.rs:10275-10282`, `:10700-10708` — item labels keyed by
  `Self`, the document's labels; no story labels
- `engine/core/crates/idml-export/src/document_labels.rs:18-28` — the document label in
  `designmap.xml`; `idml-export/tests/it/document_label_roundtrip.rs:103` — one `<Label>`
- `engine/core/crates/paged-data-session/tests/labels.rs` — the reader against
  `conformance/labels/cases.json`
- `packages/data-bundle/test/property-real-core.spec.ts:260` — `Visible="false"`; `:276` — parts
  stripped: the bindings come back, the baked values are untouched, the source asks to be
  re-linked, one `KeyValuePair` per item; `:363` — an undone edit, then stripped; `:413` —
  `<?AID?>` escapes; `:437` — a canary.10 part gets its labels on the first save
- `packages/data-bundle/test/protocol71-real-core.spec.ts:140` — a variable is a text variable,
  one `Set`, one undo; `:174` — exported as `<TextVariable>`, a stripped file restores from
  `designmap.xml`; `:213` — a document with placeholder fields keeps them
- `packages/data-bundle/test/indesign-binding.spec.ts:175`, `:212`, `:278`, `:307` — the replay of
  `conformance/indesign-binding/` (`record.sh` and `record.jsx` run InDesign 2025 locally;
  `recorded/` holds what it kept and its re-saves): every binding rebuilt from InDesign's re-save,
  the data re-linked, four writes in one undo step; InDesign merged both templates
- `packages/data-bundle/test/datamerge-template.spec.ts:96-142` — the template writer against
  InDesign's own form

## Alternatives considered

The proposal of 2026-10-06 went further. Not done, at `b19c00717`:

- **A key per concern** (`x-paged:bind` for recipes, `x-paged:oid` for ids). The engine lets a
  plugin write only `x-paged:<its id>`, so both live inside the one label as `bind` and `oid`.
- **Visibility of text as a native Condition** `paged:<binding>`. A visibility binding targets a
  page item only.
- **An image binding with a `DataMergeImagePlaceholder` on every save.** The placeholder is written
  by the template export only; an image binding is carried by its frame's label.
- **A hyperlink's URL as a native hyperlink.** No binding kind writes a hyperlink.
- **Story labels in the model.** Not modelled; variables and rules use their story's first frame.
- **Text-range targets never anchored on offsets.** A variable is anchored by its text variable
  (or placeholder field), but a rule over a story range keeps its `start` and `end` offsets in
  the story, and a rule over paragraphs its first paragraph's index.
- **A binding on another module's object stored on its host element** (`hostOf`). Extensions ADR
  329's object kinds answer `hostOf`, and the registry uses it to scope selectors, but
  `host.objects` gives a caller no `hostOf`. Such a binding is carried by the document label
  only, by its selector.
- **A recipe over the cap moved to the document label behind a pointer.** The document label
  carries every binding anyway; nothing points to it.
- **Re-linking that first tries the recorded path.** A file source records its file name, not a
  path; the rebuild asks.
- **The Data Merge layout in the document label.** A merge's layout is an option of each run
  ([ADR 567](567-the-merge-is-the-engines.md)), not stored.
- **A replay that compares lowered triples.** The replay compares the restored binding
  definitions with those recorded when the fixture was written, then applies them.

## Consequences

- A bound document keeps its bindings through an InDesign open and save; only the data asks to
  be re-linked.
- Sync decisions (pinned, overridden; [ADR 553](553-non-destructive-refresh.md)), the imported
  data and the chosen preview record live in the part only. After an InDesign save every
  restored binding starts `Linked`.
- Transforms ([ADR 562](562-transforms-are-javascript-over-tables.md)) came after this decision.
  They ride in the document recipe, but neither reader copies `transforms` back, so a document
  rebuilt from its labels has none, and a query that reads a transform's table fails until it is
  defined again.
- A rule whose story or table cannot be found again after a rebuild is reported, with the advice
  to pick its target in the Bindings panel.
- Engines before protocol 71 write the document label into the container's model part only, not
  into `designmap.xml`, and write no `Visible="false"`. With those, only the element labels
  survive InDesign.
- The two readers are held together by the shared cases until the bundle calls the engine's
  reader (engine ADR 1014).

## Related

- [ADR 558](558-universal-property-binding.md) — the binding a label carries; `TargetRef::Host`
- [ADR 552](552-binding-is-a-recipe.md) — recipe and committed content; its amendment of
  2026-10-06 takes effect with this record
- [ADR 556](556-secrets-never-enter-the-plugin.md) — no credentials in a source descriptor
- [ADR 564](564-data-issues.md) — where a text variable is placed
- [ADR 567](567-the-merge-is-the-engines.md) — the merge
- Engine [ADR 118](../../../../engine/core/docs/adr/118-paged-file-is-a-valid-idml-package.md) —
  a `.paged` file is a valid IDML package
- Engine [ADR 1014](../../../../engine/core/docs/adr/1014-bindings-live-in-labels-and-the-engine-applies-them.md)
  — the engine reads and applies these labels
- Extensions [ADR 343](../../../../platform/extensions/docs/adr/343-the-data-door.md) — the data
  door
- [PM-0015](../../../../docs/adr/PM-0015-data-and-actions-are-platform-layers.md) — bindings as part
  of the document model
