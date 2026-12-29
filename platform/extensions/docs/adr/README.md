# Architecture decision records

An ADR records one load-bearing decision that has already been made: what was decided, what
in the code shows it, and what it obliges other code to do. It is a record, not a proposal.
When the code stops matching a record, the body is left as it is and a dated amendment is
added at the end.

ADR numbers are unique across the paged-media repositories, so a number names the same
record wherever it is cited. Records 300–349 fill the extensions' first range; new records
use 1100–1199 (docs/adr/PM-0016). Records 010, 012
and 017 predate that scheme and keep their numbers. Records 300–319 were written on
2026-10-02 from the code as it stood, for decisions made earlier; their status says so.
Records 324 and 329 were written on 2026-10-15 from the code, for decisions made on
2026-10-06. 329 records the object model, which the code still cites by its proposal number,
"ADR 323" (see its Numbering section). Records 314–319 describe decisions that several plugin
repositories share. They are kept here because this is the repository every plugin depends on,
and each one names the plugins that follow it and those that do not.

| ADR | Title | Status |
|---|---|---|
| [010](010-raw-mutate-gate-capability-enforcement.md) | The raw-mutate gate + in-process capability enforcement line | Accepted (amended 2026-10-02) |
| [012](012-k1-modal-session-undo-coalescing.md) | K-1 modal sessions: the §8.0 seamless-undo coalescing boundary | Accepted (amended 2026-10-02) |
| [017](017-importer-exporter-door-shape.md) | Importer / exporter door shape: resolve-by-extension, load-into-engine (K-2) | Accepted (amended 2026-10-02) |
| [300](300-type-only-contract.md) | The contract package is type-only; values reach a bundle through the host object | Accepted, recorded retroactively 2026-10-02 (amended 2026-10-19: ships as `plugin-sdk/api`) |
| [301](301-host-adapter-lives-in-plugin-sdk.md) | The host adapter lives in plugin-sdk, not in the editor | Accepted, recorded retroactively 2026-10-02 |
| [302](302-vendored-wire-types.md) | Engine wire types are vendored and re-synced on each protocol bump | Accepted, recorded retroactively 2026-10-02 |
| [303](303-manifest-schema.md) | The manifest is a closed-vocabulary schema; the CLI mirrors it without dependencies | Accepted, recorded retroactively 2026-10-02 |
| [304](304-bundle-lifecycle.md) | Bundle lifecycle: one synchronous activate, structural teardown, guarded activation | Accepted, recorded retroactively 2026-10-02 |
| [305](305-doors-always-present.md) | Every door is always present; a missing backend answers honestly and `supports()` reports it | Accepted, recorded retroactively 2026-10-02 |
| [306](306-canary-releases.md) | Releases: a canary on every push, version-gated, published without tokens | Accepted, recorded retroactively 2026-10-02; superseded by PM-0008 (2026-10-18) |
| [307](307-contract-as-peer-dependency.md) | Bundles take the contract packages as peer dependencies | Accepted, recorded retroactively 2026-10-02 (amended 2026-10-19: one peer, plugin-sdk) |
| [308](308-plugin-wasm.md) | Plugin wasm is a declared capability, loaded by the bundle, under one app-wide size budget | Accepted, recorded retroactively 2026-10-02 |
| [309](309-conformance-against-real-engine.md) | Conformance runs against the real published engine | Accepted, recorded retroactively 2026-10-02 (amended 2026-10-18) |
| [310](310-one-write-door.md) | One write door: `document.mutate`, engine-owned history, failures as outcomes | Accepted, recorded retroactively 2026-10-02 |
| [311](311-plugin-state-under-own-id.md) | Plugin state lives only under the plugin's own id | Accepted, recorded retroactively 2026-10-02 |
| [312](312-panels-as-data.md) | Panels cross the boundary as data: a schema plus bindings, no expression language | Accepted, recorded retroactively 2026-10-02 |
| [313](313-no-react-at-load.md) | plugin-sdk loads without React; the build target is the gate | Accepted, recorded retroactively 2026-10-02 |
| [314](314-plugin-shape.md) | The plugin shape: semantics in Rust behind one wasm module, a logic-free shim, one published package | Accepted, recorded retroactively 2026-10-02 |
| [315](315-isolation-contract.md) | The isolation contract: a plugin depends only on the published contract; a gap becomes a host door | Accepted, recorded retroactively 2026-10-02; retired for built-ins 2026-11-01 (PM-0017), still binds extensions |
| [316](316-native-content-and-baking.md) | Plugin content is stored as valid native document content; baking is the fallback | Accepted, recorded retroactively 2026-10-02 |
| [317](317-registry-driven-dispatch.md) | Function and kernel dispatch is generated from a registry, with a coverage gate | Accepted, recorded retroactively 2026-10-02 |
| [318](318-host-spawned-workers.md) | Workers are spawned by the host on a declared capability | Accepted, recorded retroactively 2026-10-02 |
| [319](319-trust-line.md) | The trust line: first-party bundles run in-process today; the isolate boundary is the real line | Accepted, recorded retroactively 2026-10-02 |
| [320](320-binary-lanes-for-scene-images-and-parts.md) | Scene images and container parts cross as bytes; the SDK keeps the JSON fallback | Accepted 2026-10-04 |
| [321](321-host-colour-picker-widget.md) | The host lends its colour picker as a widget; it never writes the document | Accepted 2026-10-04 |
| [322](322-plugin-hooks-save-entry-tool-settings-undo-labels.md) | Four host hooks for stateful content plugins: will-save, context entry, tool settings, undo labels | Accepted 2026-10-04 |
| [323](323-page-navigation-and-page-images.md) | Page navigation and page images: go to a page, the active page, a page as a PNG | Accepted 2026-10-06 |
| [324](324-node-cli-over-the-headless-host.md) | A Node CLI, `@paged-media/cli`, over the headless host | Accepted, recorded retroactively 2026-10-15; moved to `apps/cli` by 331; on npm as the `paged` bin of `@paged-media/paged` (2026-10-19), as its `paged-node` bin since PM-0021 (2026-11-29: npm's `paged` is the Rust CLI); amended by 1119 |
| [325](325-claude-agent-package.md) | Claude for paged is one package: prompt, tools, loop and proxy | Accepted 2026-10-11; moved to `platform/shared/ai` by 331 |
| [326](326-wasm-resolved-through-the-host.md) | A bundle resolves its wasm through the host, with integrity | Accepted 2026-10-11 |
| [327](327-every-committed-change-is-reported.md) | Every committed change to the document is reported: gestures and script runs too | Accepted 2026-10-14 |
| [328](328-a-face-for-the-document-where-it-has-none.md) | A bundle may give the document a face where it has none | Accepted 2026-10-14; amended by 330 |
| [329](329-plugins-contribute-a-typed-object-model.md) | Plugins contribute a typed object model; `host.objects` is the one registry | Accepted, recorded retroactively 2026-10-15 |
| [330](330-a-document-face-lives-as-long-as-its-document.md) | A face given to a document lives as long as that document | Accepted 2026-10-15 |
| [331](331-the-host-adapter-stays-public.md) | The host adapter stays in the public SDK; the first-party packages leave this tree | Accepted 2026-10-19 |
| [332](332-one-property-row-shape.md) | One property row shape: the engine publishes the contract's rows, the SDK adds none | Accepted 2026-10-20 |
| [333](333-a-bundles-words-follow-the-editors-language.md) | A bundle's words follow the editor's language | Accepted 2026-10-23 |
| [334](334-a-frame-surface-for-live-editing.md) | A frame surface: a bundle's live DOM editing surface over its frame | Accepted 2026-10-22 |
| [335](335-modules-contribute-template-field-kinds.md) | Modules contribute template field kinds | Accepted 2026-10-23 |
| [336](336-document-style-reads-for-bundles.md) | Document style reads for bundles | Accepted 2026-10-23 |
| [337](337-a-follow-up-write-joins-the-edits-undo-step.md) | A follow-up write joins the undo step of the edit that provoked it | Accepted 2026-10-23 |
| [338](338-items-render-to-pixels.md) | Items render to pixels: a region, the named items alone, raw RGBA, a transparent ground | Accepted 2026-10-24 |
| [339](339-handle-sets-and-the-transform-box.md) | Handle sets and a host-drawn transform box | Accepted 2026-10-24 |
| [340](340-the-workspace-and-readout-lanes.md) | The workspace and readout lanes: an edit context's rulers, guides, grid and Info rows | Accepted 2026-10-27 |
| [341](341-the-clipboard-carries-svg.md) | The clipboard carries SVG: `ClipboardPayload.svg`, `clipboard.svg@1` | Accepted 2026-10-28 |
| [342](342-a-story-the-document-does-not-hold.md) | A story the document does not hold, laid out and drawn by the engine | Accepted 2026-10-27 |
| [343](343-the-data-door.md) | The data door: one bundle serves the document's data, any bundle reads, writes and binds it | Accepted 2026-10-24 (amended 2026-12-13: a record by its key, ADR 1113) |
| [344](344-the-actions-door.md) | The actions door: named pure steps, registered by any bundle, run and cached by any | Accepted 2026-10-24 |
| [345](345-presentations-and-module-views.md) | Presentations and module views: a bundle's surface on the screen, a second window, in place of the canvas | Accepted 2026-10-25; amended 2026-10-30 (the media door, C6) |
| [346](346-page-layers.md) | A page as layers: the background and each item alone, at one scale | Accepted 2026-10-25; amended 2026-10-28 (paragraph layers) |
| [347](347-the-lowering-kit-translates-a-look.md) | The lowering kit translates a look, once: `nativeFxOps`, gradient swatches, the one label escape | Accepted 2026-10-29 |
| [348](348-editing-doors.md) | The editing doors: control-bar groups, scoped keys, status items, the text selection | Accepted 2026-10-24 (amendment 2, 2026-12-17: controls, groups that yield, tool option conditions, phase hints; amendment 4, 2026-12-18: a panel's focus on return; amendment 8, 2026-12-19: an applicability that learns its answer late) |
| [349](349-review-and-structure-doors.md) | The structure doors: headers, footers and notes edited in place (C6); amendment 1: the markup margin band (C5) and `text.contentRange` | Accepted 2026-10-28, amended 2026-10-29 |
| [1100](1100-the-ml-doors.md) | The ML doors: seven typed capabilities, two tiers, nothing off the machine | Accepted 2026-10-24 |
| [1101](1101-the-comments-door.md) | The comments door: `host.comments` over the document door, and `contribute.commentAnchor` | Accepted 2026-11-01 |
| [1102](1102-the-workbook-door.md) | The workbook door: one bundle edits the workbook another bundle keeps (`host.workbooks`, `contribute.workbookEditor`) | Accepted 2026-11-09 |
| [1103](1103-host-tools-drag-a-bundles-handles.md) | The host's Selection tools drag a bundle's handles: `onHostDrag`, `overlay.handles.hostDrag@1` | Accepted 2026-11-09 |
| [1104](1104-the-eyedropper-lane.md) | The host Eyedropper's target: the binding provider's eyedropper lane, `bindings.eyedropper@1` | Accepted 2026-11-11 |
| [1105](1105-the-decoded-pixels-door.md) | The decoded-pixels door: `host.assets.decodeImage`, `assets.decodeImage@1` | Accepted 2026-11-11 |
| [1106](1106-an-edit-context-says-how-it-is-left.md) | An edit context says how it is left (`exitPolicy`), what it is called (`label`) and whether it edits placed pictures (`editsPlacedImages`); `editContext.exitPolicy@1` | Accepted 2026-11-13 |
| [1107](1107-host-notify.md) | `host.notify`: an operation's end through the host's one feedback service (`notify@1`); `Diagnostic.loss` carries the loss entry a row words | Accepted 2026-11-13 |
| [1108](1108-an-edit-context-names-its-edit-level.md) | An edit context names what entering it does (`editLabel`): the Edit level of the Frame / Content / Edit control | Accepted 2026-11-14 |
| [1109](1109-a-gesture-handler-names-its-modifiers.md) | A gesture handler names its modifiers (`modifierHints`, `ModifierHint`): the host's hint strip says what Shift, Alt and the primary modifier do with the tool in hand | Accepted 2026-11-14 |
| [1110](1110-an-edit-context-names-its-verbs.md) | An edit context names its verbs (`verbs`, `ObjectVerb`): the module's own command for the host's universal object verbs (editor ADR 1242) | Accepted 2026-11-14 |
| [1111](1111-a-document-names-its-pages.md) | A document names its pages (`pageNoun`, `PageNoun`): while its context holds the document context, the document map, the page lenses, the captions and Go to say "Slide 3" | Accepted 2026-11-14 |
| [1112](1112-plugins-hold-pageds-object-model.md) | Plug-ins hold paged's object model (`host.model`, `model@1`), answered by the engine's own: every call is one `paged.*` script run, the types are generated from `object-model.json`; a call is a host operation, its run without a wall clock | Accepted 2026-12-06 (amended 2026-12-08) |
| [1113](1113-a-data-record-is-placed-by-its-key.md) | `data@1` names a record by its key: `DataTableInfo.key`, `placeRecord` by number or `{ key }`; a key no record or several hold is refused (PM-0023) | Accepted 2026-12-13; amended 2026-12-13 (`saveView`, `DataView`) |
| [1114](1114-a-plug-in-asks-for-a-sign-off.md) | A plug-in asks for a sign-off and a person gives it (`host.publication.signOff`, `capabilities.publication.signOff`, `publication.signOff@1`) (PM-0023) | Accepted 2026-12-16 |
| [1115](1115-a-story-range-names-its-paragraph-and-its-cell.md) | A story range names a caret's paragraph (`#<paragraph>`) and a table cell (`@<table>/<row>,<col>`); pre-71 `content` and an action script's text selection count story characters | Accepted 2026-12-18 |
| [1116](1116-an-edit-context-holds-a-draft.md) | An edit context holds a draft (`exitPolicy: "draft"`, `onApply`, `onSaveCopy`, `pendingWork`; `editContext.draft@1`), starts in inspection (`entryMode`, `enterEditContext(…, { tool })`; `editContext.entryMode@1`), and a panel names the contexts it serves and its home (`contexts`, `home`, `priority`, `minWidth`) | Accepted 2026-12-18 |
| [1117](1117-a-bundle-under-several-open-documents.md) | A bundle under several open documents: `document.activeId()` and `onDidChangeActive` (`document.active@1`), `onDidOpen` and `onWillSave` for a switch too, `host.forDocument(id)` keeps its doors on one (`document.forDocument@1`), `HeadlessHost.documents` | Accepted 2026-12-19 |
| [1118](1118-a-document-pixel-is-one-point.md) | A document pixel is one point: `parseLength` and length rows read `10px` as 10 pt, as the engine does; web content keeps the CSS pixel | Accepted 2026-12-29 |
| [1119](1119-the-native-paged-does-paged-nodes-work.md) | The native `paged` does what `paged-node` can leave to it: shared verbs start it, with plug-ins it writes the files from the document they leave, `mcp` is always its own; a verb writes only with `-o` | Accepted 2026-12-29 |

Decisions made in other repositories that this repository's code rests on are listed in
[`../README.md`](../README.md).
