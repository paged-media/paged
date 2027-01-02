/*
 * This file is part of paged (https://paged.media).
 *
 * paged is free software: you may redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License, version 3, as published by
 * the Free Software Foundation, OR under the Paged Media Enterprise License
 * (PMEL), a commercial license available from And The Next GmbH. Full
 * copyright and license information is available in LICENSE.md, distributed
 * with this source code.
 *
 * paged is distributed in the hope that it will be useful, but WITHOUT ANY
 * WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS
 * FOR A PARTICULAR PURPOSE. See the licenses for details.
 *
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

//! Machine-readable description of the `paged.*` scripting surface — and the **single source** for
//! the JS-name → `PropertyPath` mapping.
//!
//! [`PROPERTY_PATHS`] is the one table that both [`lookup_path`] (which backs `paged-script`'s
//! `parse_property_path`, across the crate boundary) and [`api_catalog`] read from. There is no
//! second hand-list to drift: the parser and the catalog cannot disagree about which paths are
//! settable, by construction. Lives here (the neutral, published introspection crate) rather than
//! in `paged-script` so every surface — the Boa bridge, the published `introspect-wasm`
//! `describeCatalog`, the plugin SDK, `state` — projects the one contract. This realizes ADR 005's
//! "one descriptor source feeds introspect + script" for the property surface (ADR 019).
//!
//! This is the API *vocabulary* (layer 1). The conceptual mental model + DTP recipes (layers 2/3)
//! live in the consumer's authoring guide, which refers back to this catalog for exact names.

use crate::schema::*;
use paged_mutate::PropertyPath as P;
use serde::Serialize;

/// One `paged.*` / `console.*` host function.
#[derive(Debug, Clone, Serialize)]
pub struct HostFn {
    pub name: &'static str,
    /// Parameter list, e.g. `"(storyId, offset, text)"`.
    pub params: &'static str,
    pub returns: &'static str,
    /// `"read" | "write" | "author" | "history" | "document" | "console"`.
    pub kind: &'static str,
    pub summary: &'static str,
}

/// One accepted element-id address form.
#[derive(Debug, Clone, Serialize)]
pub struct IdForm {
    pub form: &'static str,
    pub example: &'static str,
    pub note: &'static str,
}

/// One attribute of an IDML element. `settable_path`, when `Some`, is the
/// `paged.set` JS path that writes it (and MUST exist in [`PROPERTY_PATHS`] — a
/// test enforces this), so the docs can cross-link an IDML attribute to the
/// scripting surface that mutates it. `None` = read-only/structural.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ElementAttr {
    pub name: &'static str,
    /// Human type hint, e.g. `"swatch ref"`, `"[t,l,b,r] points"`, `"boolean"`.
    pub type_hint: &'static str,
    pub settable_path: Option<&'static str>,
    pub summary: &'static str,
}

/// One IDML element the parser recognises, with its notable attributes. The
/// `chapter` is the docs IDML-reference section slug (e.g. `"frames-paths"`) so
/// the generated attribute table can sit under, and link back to, its chapter.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ElementType {
    pub name: &'static str,
    pub chapter: &'static str,
    pub summary: &'static str,
    pub attributes: Vec<ElementAttr>,
}

/// The full capability catalog.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiCatalog {
    pub host_functions: Vec<HostFn>,
    pub id_grammar: Vec<IdForm>,
    /// Property names accepted by `paged.set(id, path, value)` / readable via
    /// `paged.get(id, path)` — derived from [`PROPERTY_PATHS`], so always in
    /// sync with the parser.
    pub settable_paths: Vec<&'static str>,
    pub constraints: Vec<&'static str>,
    /// The wire op vocabulary — every `Mutation` tag a surface can send,
    /// spelled the way it travels (`"insertText"`, not `"InsertText"`).
    ///
    /// This is the population the whole system measures parity in — the
    /// editor's probed capability table, `state`'s op map, the plugin
    /// host — and the catalog could not carry it, because the ops lived
    /// inside the canvas model and this crate is the light, published
    /// one. They live in `paged-wire` now, so the catalog finally
    /// describes both halves of the vocabulary instead of only the
    /// properties.
    pub operations: Vec<String>,
    /// IDML elements + their attributes (with the scripting path that mutates
    /// each, where settable). Drives the docs' generated attribute tables.
    pub elements: Vec<ElementType>,
    /// The eight settable paths whose RAW WIRE spelling differs from the
    /// advertised one, so a consumer can see both instead of meeting the
    /// second by being rejected. See [`wire_alias`]. Empty when the two
    /// vocabularies agree everywhere, which is the state to aim for.
    pub path_aliases: Vec<PathAlias>,
    /// ADR 132 — the typed schema of every settable or readable property,
    /// one row per (address kind, path): the element paths of
    /// `settablePaths`, the paths that live on a layer / page / the
    /// document / a text variable / a style definition, and the
    /// op-backed virtual paths `Mutation::Set` resolves. `settablePaths`
    /// stays the name projection of the element rows.
    pub property_schemas: Vec<crate::virtual_paths::SchemaRow>,
    /// Extensions ADR 332 — the same rows in the plugin contract's
    /// `PropertySchema` shape, keyed by OBJECT kind (`frame`, `story`,
    /// `style:paragraph`, …): what `host.objects.schema(kind)` and
    /// `paged.schema(kind)` answer, verbatim. Operation rows are absent.
    pub object_schemas:
        std::collections::BTreeMap<String, Vec<crate::object_schema::ObjectSchemaRow>>,
    /// Editor ADR 309 / plan C16 — the effect kinds of the ordered stack
    /// (engine ADR 1008): menu group, targets and parameter form of each,
    /// which the Effects and Appearance panels and the Effect menu list.
    pub effect_kinds: Vec<crate::effect_kinds::EffectKindRow>,
    /// The Effect menu's groups, in menu order.
    pub effect_categories: &'static [&'static str],
    /// Engine ADR 1034 — the 27 blend modes, in Photoshop's menu order,
    /// with every spelling a surface needs: the one list the editor's
    /// menus and the modules' schemas read instead of keeping their own.
    pub blend_modes: Vec<BlendModeRow>,
    /// Engine ADR 1537 — the formats a page takes as a picture, the ones a
    /// designer meets most first: the one list the editor's pickers and
    /// drop zones and the modules read instead of keeping their own.
    pub picture_formats: Vec<PictureFormatRow>,
}

/// One picture format as the catalog publishes it
/// (`paged_sniff::picture::PictureFormat`).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PictureFormatRow {
    /// The format's id: its usual extension.
    pub name: &'static str,
    /// Its name in a sentence.
    pub label: &'static str,
    /// Its extensions, the usual one first, without the dot.
    pub extensions: &'static [&'static str],
    /// Its media types, the usual one first.
    pub media_types: &'static [&'static str],
    /// A graphic frame can hold it.
    pub in_a_frame: bool,
    /// It can become page items: paths, groups and text.
    pub as_items: bool,
}

fn picture_formats() -> Vec<PictureFormatRow> {
    paged_sniff::picture::PICTURE_FORMATS
        .iter()
        .map(|f| PictureFormatRow {
            name: f.name,
            label: f.label,
            extensions: f.extensions,
            media_types: f.media_types,
            in_a_frame: f.placed.in_a_frame(),
            as_items: f.placed.as_items(),
        })
        .collect()
}

/// One blend mode as the catalog publishes it (`paged_blend::BlendMode`).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BlendModeRow {
    /// The model spelling — the value of `frameBlendMode` and its kin.
    pub name: &'static str,
    /// The canonical snake_case id (paged.image's `compose.<id>`).
    pub id: &'static str,
    /// English display name (Photoshop's).
    pub label: &'static str,
    /// Photoshop's menu group, 0–5.
    pub group: usize,
    /// One of the sixteen PDF / InDesign modes.
    pub native: bool,
    /// What an IDML export writes for it (itself, or the nearest).
    pub idml: &'static str,
    /// The PDF `/BM` name, when PDF has one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pdf: Option<&'static str>,
    /// The CSS `mix-blend-mode` keyword, when CSS has one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub css: Option<&'static str>,
    /// The PSD layer-record key.
    pub psd: &'static str,
    pub separable: bool,
}

fn blend_modes() -> Vec<BlendModeRow> {
    paged_blend::BlendMode::MENU
        .into_iter()
        .map(|m| BlendModeRow {
            name: m.name(),
            id: m.id(),
            label: m.display_name(),
            group: m.menu_group(),
            native: m.is_native(),
            idml: m.idml_name(),
            pdf: m.pdf_name(),
            css: m.css_name(),
            psd: std::str::from_utf8(m.psd_key()).unwrap_or("norm"),
            separable: !m.is_non_separable(),
        })
        .collect()
}

/// One settable path that answers to two names.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PathAlias {
    /// The advertised name — what `settablePaths` lists and the docs print.
    pub name: &'static str,
    /// The raw-wire spelling: serde's camelCase of the variant, which is
    /// what `Mutation::SetElementProperty` carries and what
    /// `paged.inspect`'s descriptor emits.
    pub wire: String,
}

/// Assemble the catalog. Cheap; called per `describe`.
#[must_use]
pub fn api_catalog() -> ApiCatalog {
    ApiCatalog {
        host_functions: host_functions(),
        id_grammar: id_grammar(),
        settable_paths: settable_path_names(),
        constraints: constraints(),
        operations: operations(),
        elements: elements(),
        path_aliases: path_aliases(),
        property_schemas: crate::virtual_paths::property_schemas(),
        object_schemas: crate::object_schema::object_schemas(),
        blend_modes: blend_modes(),
        picture_formats: picture_formats(),
        effect_kinds: crate::effect_kinds::effect_kinds(),
        effect_categories: crate::effect_kinds::EFFECT_CATEGORIES,
    }
}

/// The advertised paths that answer to a second, raw-wire name.
fn path_aliases() -> Vec<PathAlias> {
    PROPERTY_PATHS
        .iter()
        .filter_map(|(name, path)| wire_alias(*path).map(|wire| PathAlias { name, wire }))
        .collect()
}

/// Resolve a JS property-path name to its `PropertyPath`. The single lookup
/// behind `parse_property_path`; the linear scan is fine for a 179-entry table
/// called at human cadence (one per `paged.set`/`get`).
pub fn lookup_path(name: &str) -> Option<P> {
    if let Some(path) = PROPERTY_PATHS
        .iter()
        .find(|(candidate, _)| *candidate == name)
        .map(|(_, path)| *path)
    {
        return Some(path);
    }
    // …and the RAW WIRE spelling, for the eight paths where the two
    // differ. See [`wire_alias`]: a caller who read a name off
    // `paged.inspect` or wrote one into `paged.batch` was holding a
    // string `paged.set` rejected, which is one capability with two
    // names and no door that takes both.
    PROPERTY_PATHS
        .iter()
        .find(|(_, path)| wire_alias(*path).is_some_and(|alias| alias == name))
        .map(|(_, path)| *path)
}

/// The RAW WIRE spelling of a path when it differs from the advertised
/// one, else `None`.
///
/// `PropertyPath` derives `Serialize` with `rename_all = "camelCase"`,
/// so the string `Mutation::SetElementProperty` carries — and the one
/// `paged.inspect`'s descriptor emits — is the camelCase of the VARIANT.
/// The catalog's name is chosen by hand. For 209 of the 217 they are the
/// same string and nobody notices; for eight they are not:
/// `TextWrapInvert` travels as `textWrapInvert` and is advertised as
/// `frameTextWrapInvert`, and the seven effect toggles travel as
/// `frameInnerShadowEnabled` and friends while being advertised without
/// the `Enabled`.
///
/// Both now resolve, and this publishes the second spelling rather than
/// leaving a consumer to discover it by being rejected.
pub fn wire_alias(path: P) -> Option<String> {
    let variant = variant_name(path);
    let mut chars = variant.chars();
    let serde_name = match chars.next() {
        Some(first) => first.to_lowercase().collect::<String>() + chars.as_str(),
        None => String::new(),
    };
    (serde_name != wire_name(path)).then_some(serde_name)
}

/// Every wire op tag, from the one roster `Mutation::discriminant` is
/// generated with.
fn operations() -> Vec<String> {
    paged_wire::MUTATION_NAMES
        .iter()
        .map(|n| paged_wire::wire_tag_of(n))
        .collect()
}

/// The settable path names (catalog projection of [`PROPERTY_PATHS`]).
fn settable_path_names() -> Vec<&'static str> {
    PROPERTY_PATHS.iter().map(|(name, _)| *name).collect()
}

fn host_functions() -> Vec<HostFn> {
    macro_rules! f {
        ($name:literal, $params:literal, $returns:literal, $kind:literal, $summary:literal) => {
            HostFn {
                name: $name,
                params: $params,
                returns: $returns,
                kind: $kind,
                summary: $summary,
            }
        };
    }
    vec![
        // --- writes (property mutation) ---
        f!("paged.set", "(address, path, value)", "bool", "write",
           "Set one property of any object (Mutation::Set). address is an idGrammar address — an element (rectangle:u12, storyRange:Story/u1@0..6), doc, page:#2, layer:<id>, swatch:Color/Red, style:object/<id>, cell:<table>/0,1, textVariable:<id>, … — and path any row propertySchemas lists for that kind (settablePaths on elements). The value is coerced by the path's schema (enum members, ranges, \"3mm\" on a length). null clears. A selector is not a target: paged.query it first. The protocol-70 target object ({kind:\"layer\",layerId}) is still accepted, deprecated. A plugin:<pluginId>/<kind>/<id> address goes to the host's object registry (ADR 323): it returns a Promise<true>, consecutive plugin sets fold into ONE batched host round trip, a refusal rejects with an Error whose .code is the registry's code (an unawaited refusal fails the script), and core + plugin writes of one script undo as one step. With no host registry it throws code noHost."),
        f!("paged.get", "(address, path)", "value JSON | null", "read",
           "Read one property of any addressed object, as its wire value JSON (the read twin of paged.set; RequestGet on the wire). Text is read with path \"text\" (read-only): a story answers its paragraphs joined by \\n, a text frame its story's (the whole thread), a storyRange its characters. A plugin: address asks the host's object registry: a Promise of the value's JSON (null when absent or mixed); a refusal rejects with .code."),
        // --- authoring (Stage 1/2) ---
        f!("paged.insertText", "(storyId, offset, text)", "bool", "author",
           "Insert plain text at a story body offset; \\n splits paragraphs."),
        f!("paged.deleteRange", "(storyId, start, end)", "bool", "author",
           "Delete the [start, end) character range of a story."),
        f!("paged.insertTextFrame", "(pageId, [t,l,b,r])", "string (created id) | null", "author",
           "Create an empty text-pourable frame at page-local point bounds (mints a story) and select it. Returns the new textFrame:<id> address, or null on failure."),
        f!("paged.insertFrame", "(pageId, [t,l,b,r])", "string (created id) | null", "author",
           "Create an empty graphic (non-text) frame and select it; the usual placeImage target. Returns the new frame's kind:id address, or null."),
        f!("paged.insertPage", "(afterPageId?)", "string (page selfId) | null", "author",
           "Append a page after afterPageId (or at the end), inheriting the default master. Returns the new page's selfId (reusable as the next afterPageId), or null."),
        f!("paged.placeImage", "(frameId, uri, fit?)", "bool", "author",
           "Place an image into a frame; fit is an optional fitting mode."),
        f!("paged.applyStyle", "(storyId, start, end, styleRef)", "bool", "author",
           "Apply a paragraph/character style to a story range. Scope inferred from the ref prefix (CharacterStyle/… else Paragraph)."),
        f!("paged.createGroup", "([id, ...])", "bool", "author",
           "Group two-or-more elements; <2 valid members returns false."),
        f!("paged.duplicateElements", "([id, ...], dx, dy)", "string[] (created ids) JSON | null", "author",
           "Duplicate page items: a whole clone of each (properties, plugin metadata, group members, pasted-in children, a text frame's story), offset by (dx, dy) pt and inserted directly above its source, in one undo step. Selects the clones and returns their kind:id addresses in source order; null when the engine refuses (threaded text frame, anchored object, opacity mask, an element named together with its group)."),
        f!("paged.copyElements", "([id, ...])", "string (snippet JSON) | null", "read",
           "Copy page items whole (properties, group members, pasted-in children, a copy of each story, and the swatches and styles they name): the snippet paged.pasteElements takes, in this document or another. null when the engine refuses (threaded text frame, items on two spreads)."),
        f!("paged.pasteElements", "(snippet, pageId, cx?, cy?)", "string[] (created ids) JSON | null", "author",
           "Paste a paged.copyElements snippet on the page's spread, on top, in one undo step: centred on (cx, cy) in page space, or in place without a centre. Selects the copies and returns their kind:id addresses; null when the engine refuses."),
        // --- history ---
        f!("paged.undo", "()", "bool", "history", "Undo the last mutation."),
        f!("paged.redo", "()", "bool", "history", "Redo the last undone mutation."),
        // --- reads / introspection (return JSON strings unless noted) ---
        f!("paged.inspect", "(id)", "ElementProperties JSON", "read",
           "Full property snapshot for one element (or storyRange), or for a story (story:<id>: its text, then its story rows); null when the address names nothing."),
        f!("paged.tree", "()", "SceneTreeNode[] JSON", "read",
           "Document hierarchy: spreads → pages → frames."),
        f!("paged.barcode", "(symbology, data, quietZone?)", "{geometry} | {error} JSON", "read",
           "Encode data as a barcode (ean13, upca, code128 or qr) to its dark modules as rectangles in a unit box: {geometry: {symbology, rects: [{x, y, w, h}], modulesX, modulesY, text}}, or {error} when the symbology is unknown or the data does not fit it. quietZone widens the default quiet zone by that many modules per side. Pure: it reads nothing from the document, so a host can draw the rects itself."),
        f!("paged.pages", "()", "PageSummary[] JSON", "read",
           "Pages with selfId + 1-based index + sizePt. selfId is the page id for insertFrame/insertTextFrame/insertPage (and the afterPageId of insertPage) — the only way a script can obtain a usable page id."),
        f!("paged.stories", "()", "StorySummary[] JSON", "read",
           "Loaded stories with selfId + characterCount + paragraphCount. The source of valid story ids."),
        f!("paged.layers", "()", "LayerSummary[] JSON", "read", "Document layers."),
        f!("paged.query", "(selector)", "string[] JSON", "read",
           "Canonical addresses of every object a selector matches, document order (ADR 131): `page:#3 > frame`, `frame[name=\"price\"]`, `[label.x-paged:oid=a1b2]`, `textFrame[style=Price]` (a style matches a page item's object style and, on a text frame or story, the paragraph and character styles its story applies), unions with `,`. Throws SyntaxError (with the offset) on a malformed selector. A selector naming plugin: kinds or objects is evaluated by the host's object registry and returns a Promise of the same JSON."),
        f!("paged.schema", "(addressOrKind)", "PropertySchema[] JSON", "read",
           "The typed property schema rows (ADR 132) of an address's object kind (frame:u1, swatch:Color/Red, style:paragraph/<id>) or a kind name (frame, story, style:paragraph), in the plugin contract's PropertySchema shape: the catalog's objectSchemas rows, the same ones host.objects.schema answers (extensions ADR 332). A plugin: address or kind asks the host's object registry: a Promise of its PropertySchema[] JSON."),
        f!("paged.invoke", "(id, args?)", "Promise<command result JSON>", "write",
           "Run a typed command — core.<op> (every catalog operation, args as the op's typed struct; id positions take addresses) or a plugin's — through the host's object registry (RequestHostObjects invoke): a Promise of its result JSON ({ created, undoSteps } for a core command). Commands live in the host's registry only: with no host it throws code noHost; a refusal rejects with .code. Inside paged.batch use { op: \"invoke\", id, args, handle? }."),
        f!("paged.commands", "(owner?)", "Promise<CommandInfo[] JSON>", "read",
           "The typed commands the host's object registry offers (core's first), optionally of one owner (\"core\" or a plugin id): a Promise of the CommandInfo[] JSON. With no host it throws code noHost."),
        f!("paged.address", "(id)", "string|null", "read",
           "Canonical address of an object, from any accepted spelling (`frame:u1`, `page:#2`, a style by name) or a {kind,id} element; null when nothing answers to it."),
        f!("paged.swatches", "()", "SwatchSummary[] JSON", "read", "Colour palette (selfId/name/kind)."),
        f!("paged.paragraphStyles", "()", "ParagraphStyleSummary[] JSON", "read",
           "Paragraph styles — the source of valid styleRefs for applyStyle."),
        f!("paged.characterStyles", "()", "CharacterStyleSummary[] JSON", "read", "Character styles."),
        f!("paged.objectStyles", "()", "ObjectStyleSummary[] JSON", "read", "Object styles."),
        f!("paged.gradients", "()", "GradientSummary[] JSON", "read", "Gradients."),
        f!("paged.colorGroups", "()", "ColorGroupSummary[] JSON", "read", "Colour groups."),
        f!("paged.links", "()", "LinkSummary[] JSON", "read", "Placed-asset links."),
        f!("paged.conditions", "()", "ConditionSummary[] JSON", "read", "Conditional-text conditions."),
        f!("paged.conditionSets", "()", "ConditionSetSummary[] JSON", "read", "Condition sets."),
        f!("paged.collection", "(name)", "Summary[] JSON", "read",
           "Generic typed-collection read by name; unknown name → \"[]\" + warning."),
        f!("paged.documentMeta", "()", "DocumentMeta JSON", "read", "Document metadata (name/creator/modified/page count)."),
        f!("paged.selection", "()", "ElementId[] JSON", "read", "Current element selection."),
        f!("paged.contentSelection", "()", "ContentSelection JSON | null", "read", "Current text caret / range."),
        // --- complete mutation surface: pages & masters ---
        f!("paged.deletePage", "(pageId)", "bool", "author", "Delete a page."),
        f!("paged.duplicatePage", "(pageId)", "string | null", "author",
           "Duplicate a single-page spread after the source — its items, a copy of each frame's story, its margins; returns the new page selfId."),
        f!("paged.resizePage", "(pageId, [t,l,b,r])", "bool", "write", "Set a page's GeometricBounds in page-inner points."),
        f!("paged.applyMasterToPage", "(pageId, masterId?)", "bool", "write", "Apply a master to a page (omit/null detaches)."),
        f!("paged.movePage", "(pageId, afterPageId?)", "bool", "write", "Move a page to follow another (omit/null: to the front)."),
        f!("paged.placePage", "(pageId, [x, y]?)", "bool", "write", "Put a page (an artboard) at [x, y] pt on the canvas (omit/null: its default slot)."),
        // --- symbols (engine ADR 1039) ---
        f!("paged.symbols", "()", "SymbolSummary[] JSON", "read", "The document's symbols: id, name, revision, bounds, 9-slice guides, instances."),
        f!("paged.createSymbol", "(name, elementIds, { symbolId?, replace?, nineSlice? }?)", "string | null", "write", "Make a symbol from page items; with replace (default) they become an instance, which is selected. Returns the symbol id."),
        f!("paged.redefineSymbol", "(symbolId, { elementIds?, name?, nineSlice?, replace? })", "bool", "write", "New artwork, name or 9-slice guides ([] removes) for a symbol; every instance follows."),
        f!("paged.placeSymbolInstance", "(symbolId, pageId, [x, y]?, [a, b, c, d]?)", "string | null", "write", "Place an instance, its registration point at [x, y] page pt (omit: the page centre); returns its instance:<id> address."),
        f!("paged.breakSymbolLink", "(elementId)", "string | null", "write", "Break Link to Symbol: the instance becomes ordinary items; returns the new root's address."),
        f!("paged.deleteSymbol", "(symbolId)", "bool", "write", "Delete a symbol; its instances become ordinary items first."),
        f!("paged.expandAppearance", "(elementId)", "bool", "write", "Expand Appearance: the item becomes what its live vector effects draw (engine ADR 1042)."),
        f!("paged.createMaster", "(masterId, { name?, widthPt?, heightPt?, duplicateOf? })", "bool", "author", "Create a master spread: one page of the given size, or a copy of another master."),
        f!("paged.deleteMaster", "(masterId)", "bool", "author", "Delete a master no page applies."),
        f!("paged.renameMaster", "(masterId, name?)", "bool", "write", "Set (omit/null: clear) a master's name."),
        f!("paged.setPageOverrides", "(pageId, itemIds)", "bool", "write", "Set a page's (or master page's) override list: the master items it hides."),
        f!("paged.overrideMasterItems", "(pageId, itemIds, emptyText?)", "bool", "write", "Copy master items onto a page where the master draws them and hide the master's."),
        f!("paged.insertItemHyperlink", "(itemId, url, pageId?)", "bool", "write", "Make a page item a hyperlink's source, to a URL or a page."),
        f!("paged.onMaster", "(masterId, mutation)", "bool", "write", "Apply a mutation ({ op, args }) to a master spread's items."),
        f!("paged.setPageMetadata", "(pageId, key, value?)", "bool", "write", "Set or delete one plugin-metadata entry on a page (value: the JSON envelope)."),
        // --- frames & groups ---
        f!("paged.deleteElement", "(id)", "bool", "author", "Delete a page item (kind:id address or bare self id)."),
        f!("paged.dissolveGroup", "(groupId)", "bool", "author", "Ungroup; members return to the group's paint slot."),
        f!("paged.moveFrame", "(frameId, [a,b,c,d,tx,ty])", "bool", "write", "Set a frame's affine placement transform."),
        f!("paged.resizeFrame", "(frameId, [t,l,b,r])", "bool", "write", "Set a frame's content-box bounds (re-paginating resize)."),
        // Engine ADR 1341 — transform and fit page items.
        f!("paged.transformItem", "(itemId, change, about?)", "bool", "write",
           "Move, rotate, scale, shear or reflect a page item in its spread's coordinates: change = {matrix?, scale?: [sx, sy], shear?: deg, rotate?: deg, reflect?: horizontal|vertical|both, translate?: [dx, dy], moveTo?: [x, y]}, about = an AnchorPoint name of its box or [x, y] (its top-left by default). A group's members follow."),
        // Engine ADR 1528 — sets of page items.
        f!("paged.transformItems", "(itemIds, change, { about?, each?, random? }?)", "bool", "write",
           "Move, scale, turn, slant or mirror page items in one undo step, as one about a point of the box around them, or each about its own (each: true). change = {matrix?, scale?: [sx, sy], size?: [w | null, h | null], shear?: deg, rotate?: deg, reflect?: horizontal|vertical|both, translate?: [dx, dy], moveTo?: [x, y]}; about = an AnchorPoint name or [x, y] (the top-left by default); random (with each) = a seed: every item takes its own part of scale, rotate and translate."),
        f!("paged.alignItems", "(itemIds, align, { to?, key?, spacing? }?)", "bool", "write",
           "Align or distribute page items in one undo step: align = left|centerH|right|top|centerV|bottom, distributeLeft|distributeH|distributeRight|distributeTop|distributeV|distributeBottom, spaceH|spaceV (equal gaps); to = selection (default)|keyObject (key: the item that stays)|margins|page|spread; spacing = a fixed step or gap in pt."),
        f!("paged.resizeItems", "(itemIds, { width?, height?, anchor? })", "bool", "write",
           "Make each item's own box a size in pt with one point of it kept (an AnchorPoint name, the centre by default); a group is scaled."),
        f!("paged.arrangeItems", "(itemIds, to)", "bool", "write",
           "Restack page items among their siblings, their order among themselves kept: to = front|back|forward|backward|{ index }."),
        f!("paged.deleteItems", "(itemIds)", "bool", "author",
           "Delete page items in one undo step: a group with everything in it, a member out of a group that stays."),
        // Engine ADR 1529 — composites: each reads the document and is one undo step.
        f!("paged.makeClippingMask", "(itemIds)", "bool", "author",
           "Make a clip group of page items: the top-most one (a rectangle, oval or polygon) clips the rest."),
        f!("paged.releaseClippingMask", "(itemIds)", "bool", "author",
           "Release clipping masks: the clip group each item is or is in is dissolved, and what is pasted into an item comes out right behind it."),
        f!("paged.insertPolygon", "(pageId, [t,l,b,r], sides, starInset?)", "string | null", "author",
           "Insert a live polygon (3 to 100 sides) or star (starInset, in percent) whose outer points lie on the ellipse in the box."),
        f!("paged.editAnchors", "(itemId, anchors, edit)", "bool", "write",
           "Edit several anchors of a path by index: edit = { move: [dx, dy] } on the page, handles included | { lineUp: horizontal|vertical } on their average | { smooth: bool } | \"remove\"."),
        f!("paged.cutPathAt", "(itemId, [x, y], { page?, tolerance? }?)", "bool", "write",
           "Cut a path where it passes a point of its page, or of another page of its spread (page), within tolerance (1 pt by default), its curve kept: a closed one opens there, an open one becomes two."),
        // Engine ADR 1550 — drawing: each reads the document and is one undo step.
        f!("paged.reversePath", "(itemIds)", "bool", "write",
           "Walk the contours of each path the other way: its arrowheads and dashes, and what a compound path cuts out, go with it."),
        f!("paged.averageEndpoints", "(itemIds)", "bool", "write",
           "Move the two ends of one open path, or the nearest ends of two, to the point between them."),
        f!("paged.makeCompoundPath", "(itemIds)", "bool", "author",
           "Make two or more paths one: the first keeps its look and takes the others in, and what lies over the back-most cuts out of it. A text frame among them stays."),
        f!("paged.releaseCompoundPath", "(itemIds)", "bool", "author",
           "Make every contour of a compound path an item of its own, each with the whole look."),
        f!("paged.convertToPath", "(itemIds)", "bool", "write",
           "Make ellipses, and frames that have no anchors, paths that can be edited; nothing looks different."),
        f!("paged.createOutlines", "(itemIds)", "string[]", "author",
           "Replace text frames by the outlines of their letters, a shape per colour, grouped: refused when text would be lost (it does not fit, runs on into a frame not named, or has a stroke or gradient)."),
        f!("paged.cutPathsAlong", "(pageId, [[x, y], …], { items? }?)", "bool", "author",
           "Cut closed paths in two or more along a line on a page: the named items, or all the line passes over. Every piece keeps the whole look."),
        f!("paged.erasePathsAlong", "(pageId, [[x, y], …], { width?, items? }?)", "bool", "author",
           "Erase the stretches of paths a round brush (width 4 pt by default) passes over: a closed path opens there, one in two parts becomes two, one erased whole is deleted."),
        f!("paged.joinPathsAlong", "(pageId, [[x, y], …], { tolerance?, items? }?)", "bool", "author",
           "Join what a scrub over open paths passes: a path's two ends, the gap between two paths, or two paths trimmed where they cross. An end counts within tolerance (4 pt by default)."),
        f!("paged.buildShapes", "(itemIds, { line?, regions?, remove? })", "bool", "author",
           "Unite the regions of overlapping closed shapes that a line on the topmost one's page passes ([[x, y], …]), or the ones named by id; remove: true takes them away. Every shape touched keeps the rest of its regions as pieces."),
        f!("paged.reshapePath", "(itemId, [x, y], [toX, toY], { radius?, tolerance? }?)", "bool", "write",
           "Pull a path at a point on it: the anchors around follow less the further along the path they are, up to radius (72 pt by default)."),
        // Engine ADR 1551 — recipes: artwork made from other artwork, which can be made again.
        f!("paged.makeRepeat", "(itemIds, { settings?, name? }?)", "string[]", "author",
           "Repeat shapes and pictures as items: settings.kind radial (count, radiusPt, startDeg, sweepDeg, rotateInstances), grid (columns, rows, spacing, flipColumns, flipRows) or mirror (angleDeg, offsetPt); clip, clipRect, fitToArtboard. Kept as a recipe; answers its group."),
        f!("paged.makePattern", "(itemIds, { settings?, name? }?)", "string[]", "author",
           "Fill a field with tiles of shapes and pictures, as items: settings layout (grid, brick, hex), tile, spacing, columns, rows, offset, dim, overlap, fitToArtboard. Kept as a recipe; answers its group."),
        f!("paged.makeBlend", "([a, b], { spine?, settings?, name? }?)", "string[]", "author",
           "Draw the steps between two shapes, or between two groups shape by shape, straight or along the path spine: settings spacing (steps, distance, smoothColor), steps, distancePt, orientation, easing. Kept as a recipe; answers its group."),
        f!("paged.putObjectsOnPath", "(itemIds, pathId, { settings?, name? }?)", "bool", "write",
           "Move items onto a path: settings distribute (count, spacing), spacingPt, startOffsetPt, alignToPath, pivot, order, reverseOrder. Kept as a recipe that knows where each came from."),
        f!("paged.updateRecipe", "(recipeId, { repeat?, pattern?, blend?, onPath?, livePaint?, path?, unset?, answers?, name?, settingsOnly? }?)", "bool", "author",
           "Make a recipe again from what it was made from, with the settings given for its kind; unset names those that go back to their default; settingsOnly: true leaves the artwork until the next update. answers settle what an update of live paint asked: { question, answer } with 'all', 'none' or a swatch. The ids: paged.lookup({ kind: 'recipes', of: [] })."),
        f!("paged.updateRecipes", "({ recipes?, of? }?)", "bool", "author",
           "Make recipes again after a change: those named by id, those made from the items `of`, or with neither all of the document, in the order in which one feeds the next."),
        f!("paged.releaseRecipe", "(recipeId, { keepArtwork? }?)", "bool", "author",
           "Take a recipe away with what it made, objects on a path back where they were; keepArtwork: true keeps the artwork as items of their own."),
        f!("paged.savePatternSwatch", "(recipeId, { settings?, name?, release? }?)", "bool", "author",
           "Save a pattern as a swatch any fill or stroke can take (Pattern/<name>); saving it again changes that swatch. release: true takes the pattern's tiles away then."),
        // Engine ADRs 1552 to 1554 — live paint, envelopes and perspective.
        f!("paged.makeLivePaint", "(itemIds, { settings?, name? }?)", "bool", "author",
           "Make overlapping paths a live paint group: the regions and edges they divide the page into can be painted on their own, and follow the paths. settings.gapSize closes gaps up to that width. Kept as a recipe: paged.lookup({ kind: 'livePaint', recipe }) answers its regions, edges and gaps."),
        f!("paged.paintLivePaint", "(recipeId, { faces?, edges?, page?, point?, part?, fill?, stroke?, weight?, clear? }?)", "bool", "author",
           "Paint regions with the swatch fill, and edges with stroke and weight, of a live paint group: by their ids, or the one at point of page (part: 'edge' for the nearest edge). clear: true takes the paint off."),
        f!("paged.closeLivePaintGap", "(recipeId, { gaps? }?)", "bool", "author",
           "Close gaps in the paths of a live paint group for good, those named or every one its gap size bridges: the path is closed, or its loose ends move to what they nearly reach."),
        f!("paged.makeEnvelope", "(itemIds, { warp?, mesh?, topObject? }?)", "bool", "write",
           "Bend shapes and text frames live: warp { style, horizontal, bendPct, distortHPct, distortVPct }, mesh { rows, columns }, or topObject: true to bend them into the outline of the frontmost, which goes. The envelope is the last entry of frameEffectStack."),
        f!("paged.expandEnvelope", "(itemIds)", "bool", "write",
           "Make the bent outline of items with an envelope their path, with the effects under it; the effects over it stay live."),
        f!("paged.setPerspectiveGrid", "(pageId, { kind?, visible?, locked?, activePlane?, handle?, to? }?)", "bool", "write",
           "The perspective grid of a page: kind starts again with 1, 2 or 3 vanishing points, activePlane is left, right, floor or none, handle and to move one of its points. It is saved with the document and is no undo step; paged.lookup({ kind: 'perspectiveGrids' }) answers those of the document."),
        f!("paged.putOnPerspective", "(itemIds, { plane?, from?, to? }?)", "bool", "write",
           "Put paths on a plane of their page's perspective grid (the active one), foreshortened as it is; the point from of the artwork is then seen at to, both on the page."),
        f!("paged.moveOnPerspective", "(itemIds, from, to)", "bool", "write",
           "Move artwork along the perspective plane it is on, as far as from from to to, points of the page; items on no plane stay."),
        f!("paged.drawOnPerspective", "(pageId, 'rectangle' | 'ellipse', from, to, { plane? }?)", "string[]", "write",
           "Draw a rectangle or an ellipse on a plane of the page's perspective grid, between two points of the page; answers it."),
        f!("paged.releaseFromPerspective", "(itemIds)", "bool", "write",
           "Keep artwork as it is seen on its perspective plane and let it forget the plane."),
        // Engine ADRs 1555 to 1559 — shapes and brushes, distortion, symbols, colours and graphic styles.
        f!("paged.insertArc", "(pageId, center, radii, { start?, sweep?, closed? }?)", "string[]", "write",
           "Draw a part of an ellipse as a path, painted as a new shape is; start and sweep are in degrees, clockwise from the right (0 and 270)."),
        f!("paged.insertSpiral", "(pageId, center, radius, { decay?, turns?, segments? }?)", "string[]", "write",
           "Draw a spiral as a path: after a turn it is decay (0.8) as wide."),
        f!("paged.insertRectGrid", "(pageId, bounds, { rows?, columns? }?)", "string[]", "write",
           "Draw a grid of lines, each a path of its own; bounds are [top, left, bottom, right]."),
        f!("paged.insertPolarGrid", "(pageId, center, radius, { rings?, spokes? }?)", "string[]", "write",
           "Draw rings and spokes, each a path of its own."),
        f!("paged.insertFlare", "(pageId, center, end, { radius?, halo?, rays?, rayLength?, rings?, ringRadius? }?)", "string[]", "write",
           "Draw a lens flare in one group: a halo, rays, a bright centre, and rings towards end."),
        f!("paged.paintStroke", "(pageId, anchors, { pressures?, nib?, live?, fill?, uniteWith? }?)", "string[]", "write",
           "Paint along a line of anchors { anchor, left, right } with a nib { size, angle, roundness }: a filled shape, or with live: true the line with a width profile. uniteWith joins it to the first of these items that has the same fill."),
        f!("paged.eraseStroke", "(pageId, anchors, itemIds, { size? }?)", "bool", "write",
           "Draw a round eraser, size points wide (6), along a line of anchors { anchor, left, right } over filled shapes."),
        f!("paged.liquifyPaths", "(pageId, 'warp' | 'twirl' | 'pucker' | 'bloat' | 'scallop' | 'crystallize' | 'wrinkle', line, { strengths?, items?, settings? }?)", "bool", "write",
           "Drag the Liquify brush along points of the page over paths: the items, or every path under it."),
        f!("paged.puppetWarp", "(itemIds, pins, { autoPins?, mode?, rest? }?)", "bool", "write",
           "Bend paths as one piece of rubber: every pin { at, to?, angle? } is a point of the page that is held, moved or turned. mode is rigid, normal or distort."),
        f!("paged.replaceSymbol", "(itemIds, { symbol?, resetTransform? }?)", "bool", "write",
           "Let instances show another symbol, or with resetTransform: true their symbol at its own size and angle."),
        f!("paged.spraySymbol", "(pageId, symbolId, line, { settings? }?)", "string[]", "write",
           "Scatter instances of a symbol along points of the page; settings { diameter, intensity, density, sizeScatter, rotationScatter, follow, seed }."),
        f!("paged.brushSymbols", "(pageId, 'shift' | 'scrunch' | 'size' | 'spin' | 'stain' | 'screen' | 'remove', line, { items?, diameter?, intensity?, reverse?, color? }?)", "bool", "write",
           "Drag a symbolism brush along points of the page: it changes the instances under it, those named or all of the page."),
        f!("paged.recolorArtwork", "(itemIds, { settings? }?)", "bool", "write",
           "Give the colours of items other swatches: settings.way harmony { rule, base, rotate, neutrals }, reduce { count }, library { colorGroup } or map { map: [{ from, to }] }; locked and spots say what stays. paged.lookup({ kind: 'artworkColors', items, settings }) answers the colours and what they would become."),
        f!("paged.replaceWithPicture", "(pageId, itemIds, bounds, uri, { keep? }?)", "string[]", "write",
           "Put a picture (a data: address) in place of artwork, at the stacking place of its topmost item; keep: true leaves the artwork under it."),
        f!("paged.saveGraphicStyle", "({ from?, look?, name?, items? })", "bool", "author",
           "Save the whole look of the item `from`, or the look given, as a graphic style, which the items then follow; paged.lookup({ kind: 'graphicStyles' }) answers the styles and their looks."),
        f!("paged.applyGraphicStyle", "(styleId, itemIds)", "bool", "write",
           "Give items the look of a graphic style and let them follow it."),
        f!("paged.redefineGraphicStyle", "(styleId, { from?, look? })", "bool", "author",
           "Give a graphic style, and every item that follows it, the look of the item `from`, or the look given."),
        f!("paged.breakGraphicStyleLink", "(itemIds)", "bool", "write",
           "Let items keep their look and follow no graphic style."),
        f!("paged.renameGraphicStyle", "(styleId, name)", "bool", "author",
           "Give a graphic style another name."),
        f!("paged.deleteGraphicStyle", "(styleId)", "bool", "author",
           "Remove a graphic style; what follows it keeps its look."),
        f!("paged.mergeGraphicStyles", "(styleIds, { name? }?)", "bool", "author",
           "Make a new graphic style of the looks of others, the first the lowest."),
        f!("paged.importGraphicStyles", "(json)", "bool", "author",
           "Add the graphic styles of a file; paged.lookup({ kind: 'graphicStyles', file: [] }) answers such a file."),
        // Engine ADR 1559 — the fills and strokes of items as lists.
        f!("paged.setAppearance", "(itemIds, { fills?, strokes? })", "bool", "write",
           "Give items these fills { color, tint?, opacity?, blendMode? } and strokes { color, weight?, opacity?, blendMode? }, each list the lowest first; a list that is not given stays. paged.lookup({ kind: 'appearances', items }) answers them."),
        f!("paged.convertAppearances", "({ items? }?)", "bool", "write",
           "Turn the fills and strokes an older version kept beside items, or drew as items of their own, into the items' own; all of the document when it names none. The editor does this when it opens a document."),
        // Engine ADR 1560 — pictures traced to paths, and older symbols.
        f!("paged.traceImage", "(itemId, { settings?, live?, copy?, replaceEdited? }?)", "string[]", "write",
           "Turn a placed picture into paths on top of it; settings are a preset (default, highFidelityPhoto, lowFidelityPhoto, colors3, colors6, colors16, shadesOfGray, blackAndWhiteLogo, sketchedArt, silhouettes, lineArt, technicalDrawing) and what differs from it. A picture traced before, or a path of the trace, is traced again in place of the old paths, unless copy; paths edited by hand since are replaced only with replaceEdited. paged.lookup({ kind: 'imageTraces', items }) answers what was traced."),
        f!("paged.setTraceLive", "(itemId, live)", "bool", "write",
           "Whether the editor traces a traced picture again by itself when the picture changes."),
        f!("paged.convertSymbols", "()", "bool", "write",
           "Turn the symbols an older version kept in a library of its own, and drew as items, into symbols of the document and instances of them. The editor does this when it opens a document."),
        // Engine ADR 1561 — brushes and width profiles.
        f!("paged.applyBrush", "(itemIds, { brush?, settings? })", "bool", "write",
           "Draw strokes with a brush of paged.lookup({ kind: 'brushes' }), by its id, with other settings where given; settings alone change the brush the strokes have. For paths, frames, ovals and text frames."),
        f!("paged.removeBrush", "(itemIds)", "bool", "write",
           "Draw strokes without their brush again."),
        f!("paged.applyWidthProfile", "(itemIds, { profile?, points? })", "bool", "write",
           "Let strokes swell and thin along their path: a profile of paged.lookup({ kind: 'brushes' }), by its id, or points [where, width], where from 0 to 1 and width as a multiple of the stroke weight. The profile uniform takes it off."),
        f!("paged.saveBrush", "(itemId, { type?, name? }?)", "bool", "author",
           "Make a brush of the document from the outline of an item: art (stretched along the path), scatter or pattern."),
        f!("paged.insertBarcode", "(pageId, symbology, data, { quietZone?, width?, height?, center? }?)", "string | null", "author",
           "Draw a barcode (ean13|upca|code128|qr) as a group of black shapes, centred on the page by default; quietZone = light modules beyond the symbology's own."),
        f!("paged.clearOverrides", "(address)", "bool", "write",
           "Remove every value set on a text range (storyRange:) or a page item itself, so its styles show."),
        f!("paged.redefineStyle", "(text, style?)", "bool", "write",
           "Give a paragraph style (a style: address, the text's own by default) the character and paragraph formatting the text at a storyRange: address shows and the style does not say."),
        f!("paged.createParagraphStyleFrom", "(text, name, { apply? }?)", "bool", "author",
           "Create a paragraph style with the formatting of the text at a storyRange: address, based on its own style; apply: true puts its paragraphs in it."),
        f!("paged.formatText", "(storyId, start, end, [{ path, value, extent? }], { cell? }?)", "bool", "write",
           "Set properties of the text between two caret offsets of a story, or of a cell of its tables: a character property on those characters, or on the word a caret touches; a paragraph property on every paragraph touched. extent: \"paragraphs\" puts a character property on those paragraphs whole."),
        f!("paged.mergeCells", "(tableId, row, col, rows, columns, { keep? }?)", "bool", "write",
           "Merge table cells into the one at row, col (0-based): keep = all (default: the covered cells' text joins the first's, a paragraph each)|first (it stays hidden in them until the cell is split)."),
        f!("paged.distributeColumns", "(tableId)", "bool", "write", "Give every column of a table their mean width."),
        f!("paged.repairConstraint", "(constraintId)", "bool", "write",
           "Move the items a broken design constraint's fix moves (paged.lookup({ kind: \"constraints\" }) lists the constraints with their fixes)."),
        f!("paged.insertSlide", "({ after?, layout? }?)", "string (page selfId) | null", "author",
           "Insert a slide after one (at the end by default) on a layout, by its master id (by default the layout of the slide before it, or the one after a title slide's), with the layout's placeholders as its own empty shapes."),
        f!("paged.deleteSlides", "(slides)", "bool", "author",
           "Delete slides (page ids) with what is on them; a section that starts at one starts at the next slide it keeps. A deck keeps one slide."),
        f!("paged.setSlideLayout", "(slides, layout)", "bool", "write",
           "Put slides on a layout: a shape goes to the placeholder of its role there, a missing placeholder is added, an empty one the layout has no place for goes."),
        f!("paged.resetSlides", "(slides)", "bool", "write",
           "Put the placeholders of slides back where their layout has them, in its size."),
        f!("paged.setSlideSection", "(slide, name | null)", "bool", "write",
           "Start a section named name at a slide, rename the one that starts there, or remove it (null); its slides stay."),
        f!("paged.insertPlaceholder", "(layout, role, [t, l, b, r]?)", "string (item address) | null", "author",
           "Add an empty placeholder to a slide layout or slide master: title|body|pic|chart|tbl|media|dt (date)|ftr (footer)|sldNum, where PowerPoint puts one or in the given bounds. Its prompt is no content of the slides."),
        f!("paged.deletePlaceholder", "(item)", "bool", "author",
           "Delete the placeholder an item belongs to, all of its items, from a layout, a slide master or a slide."),
        f!("paged.setPlaceholderStyle", "(item, [{ path, value }])", "bool", "write",
           "Set text properties of a placeholder of a layout or slide master, and of the slides' placeholders that follow it and do not say otherwise."),
        f!("paged.applySlideTheme", "({ name, colors: [[slot, hex]], major, minor, variant? })", "bool", "write",
           "Give a deck a theme's twelve colours (dk1, lt1, dk2, lt2, accent1-accent6, hlink, folHlink) and its heading (major) and body (minor) fonts: swatches, styles and text that follow the theme change with it."),
        f!("paged.setSmartArtText", "(item, point, text)", "bool", "write",
           "Write the text of a point of the SmartArt diagram an item belongs to, in every shape that shows it; a line is a paragraph."),
        f!("paged.insertBreak", "(storyId, offset, kind)", "bool", "write",
           "Break a story's text at a caret offset: page|oddPage|evenPage|column|frame|continuous; the text after it starts a paragraph there."),
        f!("paged.setPageSetup", "(pageId, { size?, margins?, columns?, gutter? })", "bool", "write",
           "Set a page's size [w, h], margins [top, left, bottom, right] and columns, with the text frames that fill the margins; the pages a section adds as its text grows take after it."),
        f!("paged.setSectionHeaders", "(storyId, { differentFirstPage?, differentOddEven?, linkToPrevious? })", "bool", "write",
           "Give a section (the story whose frames grow by pages) its own header and footer on its first page or its even pages, or show the section before's (paged.lookup({ kind: \"sectionHeaders\" }) lists them)."),
        f!("paged.insertMedia", "(pageId, media, { poster?, size?, center? }?)", "string (item address) | null", "author",
           "Insert a movie or a sound (media: what frameMedia holds) in a frame on a page, centred by default, showing the poster picture (a file's bytes)."),
        f!("paged.replaceItem", "(item, snippet)", "string (item address) | null", "author",
           "Put a copied item (paged.copyElements) in an item's place: its page, its position in the stack."),
        f!("paged.createCellStyleFrom", "(cell, name, applyTo?)", "bool", "author",
           "Create a cell style with the fill, edges and vertical justification of a cell (cell:story/table/row/col), and apply it to the cells in applyTo."),
        f!("paged.createGuides", "(pageId, { rows?, rowGutter?, columns?, columnGutter?, fit? })", "bool", "author",
           "Ruler guides on the edges between equal rows and columns of a page, both edges of every gutter: fit = margins (default)|page."),
        f!("paged.moveSwatchesToGroup", "(swatchIds, { group? | newGroup? }?)", "bool", "write",
           "Move swatches into a colour group (its id), into a new one (newGroup: its name), or out of all groups."),
        f!("paged.replaceMaster", "(masterId, withId | null, { delete? }?)", "bool", "author",
           "Apply another master (or none) to every page and master that uses one, and delete it (delete: true)."),
        f!("paged.arrangeArtboards", "(columns, spacing)", "bool", "write",
           "Place every page on the canvas in a grid, in page order, from where the first one is."),
        f!("paged.resizeArtboard", "(pageId, [x, y, width, height])", "bool", "write",
           "Give a page a place and a size on the canvas; what is on it stays where it is."),
        f!("paged.nameArtboard", "(pageId, name | null)", "bool", "write",
           "Name an artboard: what the Artboards panel, its caption and its exported files are called. null takes the name away."),
        f!("paged.addArtboard", "({ after?, size?, at?, name? }?)", "string (page selfId) | null", "write",
           "Add an artboard after one (the last by default), as large as it or [width, height], at [x, y] on the canvas or else to the right of it, clear of the others."),
        f!("paged.orderArtboard", "(pageId, after | null)", "bool", "write",
           "Give an artboard its place in the order they are counted and exported in: after another, or first. No artboard moves on the canvas."),
        f!("paged.setTemplateField", "(itemId, policy | null)", "bool", "author",
           "Set an item's template policy ({ field?, allow?, deny? }): its name follows the field, and a text or picture field gets the XML tag that carries it through IDML. null removes both."),
        f!("paged.makeAlternates", "(itemIds, field)", "bool", "author",
           "Make items the alternates of one template field: the first is shown, the others are hidden."),
        f!("paged.fitFrame", "(frameId, mode)", "bool", "write",
           "Fit a graphic frame's picture to the frame (Proportionally, FillProportionally, ContentToFrame, CenterContent, ContentAwareFit) at its fitting reference point, or the frame to its picture (FrameToContent). One mutation (Mutation::FitFrame): in a batch after the picture is placed, place and fit are one undo step."),
        f!("paged.linkFrames", "(fromId, toId)", "bool", "author", "Thread fromId's overflow into the empty frame toId."),
        f!("paged.unlinkFrames", "(frameId)", "bool", "author", "Break the text thread leaving a frame."),
        // --- shape inserts (return the created kind:id address) ---
        f!("paged.insertLine", "(pageId, [x1,y1], [x2,y2])", "string | null", "author", "Insert a two-anchor open GraphicLine."),
        f!("paged.insertOval", "(pageId, [t,l,b,r])", "string | null", "author", "Insert an Oval."),
        f!("paged.insertPath", "(pageId, anchors, open, smooth?)", "string | null", "author",
           "Insert an arbitrary path; anchors = [[x,y] | {anchor:[x,y],left?:[x,y],right?:[x,y]}, …] (a missing handle sits on its anchor)."),
        // --- path-point editing ---
        f!("paged.pathPointInsert", "(elemId, index, anchor, subpathStarts?)", "bool", "author", "Insert an anchor into a path's flat PathPointArray at index."),
        f!("paged.pathPointRemove", "(elemId, index)", "bool", "author", "Remove the anchor at flat index."),
        f!("paged.pathPointCurveType", "(elemId, index, smooth)", "bool", "write", "Toggle an anchor between corner and smooth."),
        f!("paged.pathPointSet", "(elemId, index, role, [x,y])", "bool", "write", "Write one Bezier handle (role = anchor|left|right)."),
        f!("paged.pathOpenAt", "(elemId, index)", "bool", "write", "Cut the path at the anchor at flat index."),
        f!("paged.outlineStroke", "(elemId, width, cap, join, miter)", "bool", "write", "Replace the path with its stroke-expansion outline."),
        f!("paged.offsetPath", "(elemId, delta, join, miter, side?)", "bool", "write", "Inset (delta<0) / outset (delta>0) a path; compound paths keep their holes; side (both|left|right) offsets an open contour to one side."),
        f!("paged.simplifyPath", "(elemId, tolerance, cornerAngle?)", "bool", "write", "Re-express the path with fewer anchors within tolerance pt; anchors whose interior angle is at most cornerAngle (degrees, 0-180) stay sharp corners."),
        f!("paged.pathfinderBoolean", "(keptId, [otherIds], kind)", "bool", "author",
           "Pathfinder boolean (kind = union|intersect|subtract|exclude)."),
        // --- fields & images ---
        f!("paged.insertField", "(storyId, offset, fieldKind)", "bool", "author",
           "Insert a field marker; fieldKind = \"pageNumber\" | \"nextPageNumber\" | { placeholder: { plugin, key, value? } } | { textVariable: { variableId } } (an instance of a text variable; InDesign keeps it)."),
        f!("paged.createTextVariable", "(name, contents?, textBefore?, textAfter?)", "string (address) | null", "author",
           "Define a custom text variable; returns textVariable:dTextVariablen<name>. Switch its value with paged.set(address, \"textVariableContents\", v) — every instance re-bakes."),
        f!("paged.deleteTextVariable", "(variableId)", "bool", "author",
           "Remove a text variable definition (refused while an instance is in the text)."),
        // --- XML structure (engine ADR 1002) ---
        f!("paged.createXmlTag", "(name, color?)", "bool", "author",
           "Define an XML tag (color: a tag colour such as \"Red\")."),
        f!("paged.deleteXmlTag", "(name)", "bool", "author",
           "Remove an XML tag (refused while an element uses it)."),
        f!("paged.tagItem", "(itemId, tag, elementId?)", "bool", "author",
           "Tag a page item or a story with an XML tag (a text frame's element tags its story); the tag and the root are made when missing."),
        f!("paged.untagItem", "(itemId)", "bool", "author",
           "Remove the element tagging a page item or a story."),
        f!("paged.tagRange", "(storyId, start, end, tag, elementId?)", "bool", "author",
           "Tag the story characters [start, end) with an XML tag (an untagged story is tagged Story first)."),
        f!("paged.untagRange", "(elementId)", "bool", "author",
           "Remove the element tagging a text range; the ranges inside it stay tagged."),
        f!("paged.setXmlAttribute", "(elementId, name, value?)", "bool", "author",
           "Set an XML element's attribute; no value removes it. label, maxLength and required are a template field's metadata."),
        // --- XML structure as one tree (engine ADR 1358) ---
        f!("paged.xmlTags", "()", "[{name, color}]", "read",
           "The document's XML tags with their colour (null: none set)."),
        f!("paged.xmlElement", "(elementId?)", "{id, tag, attributes, placed, text, children, parent, index} | null", "read",
           "An XML element (the root without an id): its tag, its attributes ([{name, value}]), what it tags (placed: none, story with its frame, item with its kind and picture href, range with its story characters), its text (placed text included, paragraphs separated by \n), its child elements' ids, its parent's id and its index among its siblings."),
        f!("paged.insertXmlElement", "(parentId, tag, text?, index?)", "string (element id)", "author",
           "Add an element tagged tag under parentId (the root when null; made when the document has none), before its child element number index or at the end, holding text. In placed text it tags the range its text is inserted as. One undo step."),
        f!("paged.setXmlText", "(elementId, text)", "true", "author",
           "Make text the element's content: its child elements go; the story or range it tags is replaced (\n ends a paragraph). Refused for an element tagging a page item. One undo step."),
        f!("paged.retagXmlElement", "(elementId, tag)", "true", "author",
           "Tag the element with tag (made when missing)."),
        f!("paged.removeXmlElement", "(elementId)", "true", "author",
           "Remove the element and its content: its text goes from the story it stands in, a story it tags is emptied (the frame stays), a page item it tags stays untagged. The root is refused."),
        f!("paged.untagXmlElement", "(elementId)", "true", "author",
           "Remove the element and keep its content: its text and child elements take its place; a story it tags keeps its text, untagged."),
        f!("paged.markupItem", "(itemId, elementId)", "true", "author",
           "Tag a text or graphic frame with an existing element: a text frame's story keeps its text, which becomes the element's (its former content goes). Refused when another element tags the frame."),
        f!("paged.placeXml", "(elementId, frameId)", "{element, frame, picture} JSON", "author",
           "Place an element in a frame: in a text frame its text, with the ranges its child elements tag, becomes the story; a graphic frame is tagged by it, and on a document host the picture its href names (a file: URL or an absolute path in the sandbox) is placed. One undo step."),
        f!("paged.importXml", "(pathOrText, options?)", "{into, elements, pictures} JSON", "document",
           "Import XML (a sandbox file, or the XML itself when it starts with <) into the structure of the document the call acts on, with XmlImportOptions: mode (merge: the file's root matched with the element, its children by tag in order, repeats added or merged, the rest added; append: the file's root added as the last child), under (an element id; the root when absent), ignoreWhitespace, textOnly (no picture placed), cloneRepeats (default true). A placed story element takes the file's content as its text; an href on an element tagging a graphic frame places its picture. One undo step; a file that is not well-formed is refused with its line and column. Comments, processing instructions, the DOCTYPE and namespaces are not kept. What `paged xml import` does."),
        f!("paged.exportXml", "(path, options?)", "{files, pages, bytes, diagnostics} JSON", "document",
           "Write the structure of the document the call acts on as an XML file with XmlExportOptions (from: an element id, the root when absent; characterReferences): the declaration, elements with attributes and text in order, placed stories' text, href for placed pictures. What `paged xml export` does."),
        f!("paged.evaluateXPath", "(expression, elementId?)", "[{element, attribute?, value?, text?}] JSON", "document",
           "Evaluate an XPath expression over the structure of the document the call acts on, from elementId (the document when absent): absolute and relative paths, /, //, ., .., *, names, @name, @*, text(), predicates [n], [last()], [@a], [@a='v'], [name='v'], [text()='v'] with =, !=, and, or, and unions |. Anything else is refused. Answers the hits in document order: elements, attributes with their values, texts with their element. What `paged xml xpath` does."),
        f!("paged.setFieldValue", "(storyId, offset, value?)", "bool", "write", "Update a placeholder field's cached display value (null ⇒ unresolved)."),
        f!("paged.replaceImageBytes", "(frameId, bytes?)", "bool", "write", "Commit inline image bytes (number[] of u8) on a graphic frame; null clears."),
        f!("paged.relinkImage", "(frameId, uri, bytes?)", "bool", "write",
           "Relink a graphic frame's picture to uri (with its bytes, number[] of u8, when the engine cannot read the source); the frame, its fitting and the picture's size stay. One undo step."),
        // --- tables ---
        f!("paged.insertTable", "(storyId, spec)", "string | null", "author",
           "Create a <Table> at the end of a story; spec = { rows, cols, headerRows?, footerRows?, columnWidths?, rowHeights? }. Returns the table id."),
        f!("paged.setRowHeight", "(storyId, tableId, row, height?)", "bool", "write", "Set/clear a table row height in pt."),
        f!("paged.setColumnWidth", "(storyId, tableId, col, width?)", "bool", "write", "Set/clear a table column width in pt."),
        f!("paged.insertTableRow", "(storyId, tableId, at)", "bool", "author", "Insert an empty body row at index."),
        f!("paged.deleteTable", "(storyId, tableId)", "bool", "author", "Delete a whole table and its host paragraph; undo restores every cell."),
        f!("paged.deleteTableRow", "(storyId, tableId, at)", "bool", "author", "Delete the body row at index."),
        f!("paged.insertTableColumn", "(storyId, tableId, at)", "bool", "author", "Insert an empty column at index."),
        f!("paged.deleteTableColumn", "(storyId, tableId, at)", "bool", "author", "Delete the column at index."),
        f!("paged.insertHeaderRow", "(storyId, tableId)", "bool", "author", "Insert a header-band row."),
        f!("paged.removeHeaderRow", "(storyId, tableId)", "bool", "author", "Remove the first header row."),
        f!("paged.insertFooterRow", "(storyId, tableId)", "bool", "author", "Insert a footer-band row."),
        f!("paged.removeFooterRow", "(storyId, tableId)", "bool", "author", "Remove the last footer row."),
        f!("paged.setCellSpan", "(storyId, tableId, row, col, rowSpan, columnSpan)", "bool", "write", "Set a cell's row/column span."),
        // --- style CRUD (create returns the new id) ---
        f!("paged.createParagraphStyle", "({id?,name?,basedOn?})", "string | null", "author", "Create a paragraph style; returns its selfId."),
        f!("paged.renameParagraphStyle", "(styleId, name)", "bool", "write", "Rename a paragraph style."),
        f!("paged.deleteParagraphStyle", "(styleId)", "bool", "author", "Delete a paragraph style."),
        f!("paged.createCharacterStyle", "({id?,name?,basedOn?})", "string | null", "author", "Create a character style; returns its selfId."),
        f!("paged.renameCharacterStyle", "(styleId, name)", "bool", "write", "Rename a character style."),
        f!("paged.deleteCharacterStyle", "(styleId)", "bool", "author", "Delete a character style."),
        f!("paged.createObjectStyle", "({id?,name?,basedOn?})", "string | null", "author", "Create an object style; returns its selfId."),
        f!("paged.renameObjectStyle", "(styleId, name)", "bool", "write", "Rename an object style."),
        f!("paged.deleteObjectStyle", "(styleId)", "bool", "author", "Delete an object style."),
        f!("paged.createCellStyle", "({id?,name?,basedOn?})", "string | null", "author", "Create a cell style; returns its selfId."),
        f!("paged.renameCellStyle", "(styleId, name)", "bool", "write", "Rename a cell style."),
        f!("paged.deleteCellStyle", "(styleId)", "bool", "author", "Delete a cell style."),
        f!("paged.createTableStyle", "({id?,name?,basedOn?})", "string | null", "author", "Create a table style; returns its selfId."),
        f!("paged.renameTableStyle", "(styleId, name)", "bool", "write", "Rename a table style."),
        f!("paged.deleteTableStyle", "(styleId)", "bool", "author", "Delete a table style."),
        f!("paged.setStyleProperty", "(collection, styleId, path, value)", "bool", "write",
           "Set one property on a style definition (collection = paragraph|character|object|cell|table; path = a settablePaths name, or one of the family's own style paths such as objectStyleCornerOption). A value the path does not take answers false with a [warn] naming the values it takes."),
        // --- numbering lists ---
        f!("paged.createNumberingList", "(spec)", "string | null", "author", "Create a <NumberingList>; returns its id."),
        f!("paged.editNumberingList", "(listId, spec)", "bool", "write", "Edit a <NumberingList>."),
        f!("paged.deleteNumberingList", "(listId)", "bool", "author", "Delete a <NumberingList>."),
        // --- sections ---
        f!("paged.insertSection", "(pageId, {prefix?,style?,start?})", "bool", "author", "Anchor a <Section> at a page."),
        f!("paged.editSection", "(sectionId, {prefix?,style?,start?})", "bool", "write", "Edit a <Section>; prefix/start are tri-state (omit ⇒ leave, null ⇒ clear)."),
        f!("paged.deleteSection", "(sectionId)", "bool", "author", "Delete a <Section>."),
        // --- conditions ---
        f!("paged.setConditionVisible", "(conditionId, visible)", "bool", "write", "Flip a condition's visibility."),
        f!("paged.setFlowGrowRule", "(storyId, grow, maxPages?, copyFrameOptions?, {master?, firstMaster?, evenMaster?, sectionStart?})", "bool", "write", "Let a story's frame chain grow: generated pages are added after its last frame's page while it oversets (InDesign's Smart Text Reflow), and removed when empty. copyFrameOptions gives generated frames the chain's frame options (a Word section's mode) instead of InDesign's defaults. The options pick a Word section's first / odd / even masters and an odd- or even-page start (a blank page goes in front when it lands wrong). grow=false clears the rule."),
        f!("paged.activateConditionSet", "(setId)", "bool", "write", "Activate one <ConditionSet> (\"show only this set\")."),
        // --- layers ---
        f!("paged.layerInsert", "(position, name)", "bool", "author", "Append a layer at the zero-based stacking index."),
        f!("paged.layerRemove", "(layerId)", "bool", "author", "Remove a layer and every page item on it, as InDesign does; one undo restores both."),
        f!("paged.layerMove", "(layerId, newIndex)", "bool", "write", "Reorder a layer to a new zero-based index."),
        // --- guides ---
        f!("paged.insertGuide", "(spreadId, orientation, position, pageIndex?, spread?)", "bool", "author", "Insert a ruler guide (orientation = vertical|horizontal; spread: true for a guide of the whole spread)."),
        f!("paged.moveGuide", "(guideId, position, pageId?)", "bool", "write",
           "Move a guide along its perpendicular axis, or onto another page (pageId) at a position on it; it then has another id."),
        f!("paged.deleteGuide", "(guideId)", "bool", "author", "Delete a guide."),
        // --- document defaults & colour management ---
        f!("paged.setDocumentDefaults", "({fill?,stroke?,weight?})", "bool", "write", "Set the new-object fill/stroke/weight defaults (whole-triple)."),
        f!("paged.setColorSettings", "({cmykProfileName?,rgbPolicy?,intent?,bpc?,outputIntentProfileName?})", "bool", "write", "Replace the document colour-management settings (the output intent only when named; '' returns it to the working space)."),
        f!("paged.setProofSetup", "({profileName?,simulatePaperWhite?,intent?})", "bool", "write", "Soft-proofing configuration (profileName null turns proofing off and keeps the setup)."),
        f!("paged.importSwatchLibrary", "(bytes, groupName?)", "bool", "author", "Import an .ase swatch library (bytes = number[]) as one undoable op."),
        f!("paged.setInkSetting", "(spotId, {convertToProcess?,aliasTo?})", "bool", "write", "Replace one ink's output-time settings."),
        f!("paged.setUseStandardLabForSpots", "(enabled)", "bool", "write", "Prefer spots' Lab primary over their CMYK alternate in previews."),
        f!("paged.setFacingPages", "(facing)", "bool", "write", "Lay the pages out as facing spreads (page 1 on the right) or single pages; one undo step."),
        // --- plugin metadata & batch ---
        f!("paged.setPluginMetadata", "(elemId, key, value?, caller?)", "bool", "write", "Write one Label key/value pair on a leaf page item (value null deletes)."),
        f!("paged.setDocumentMetadata", "(key, value?, caller?)", "bool", "write", "Write one document-scoped Label key/value pair (value null deletes); undoable."),
        f!("paged.runAs", "(plugin)", "undefined", "author", "Act for the plug-in `plugin` to the run's end: a label the run writes in the plug-ins' x-paged: namespace must be its own x-paged:<plugin>, whatever a call names as its caller; plain labels it writes as any script (engine ADR 1343, amendment 1). Once a run."),
        f!("paged.batch", "([mutations] | [objectOps])", "bool | per-op results JSON", "author", "Apply an array of { op, args } mutation objects as ONE undoable step (bool). An array of ADR 323 object ops ({ op: \"set\", address, path, value }) returns the per-op results JSON ([{ ok } | { ok: false, code, reason }]), all-or-nothing in ONE undo step; when any op names a plugin: address, or is a typed command ({ op: \"invoke\", id, args, handle? }), the whole batch goes to the host's object registry (a Promise of the same JSON), so a command shares the one undo step with the sets."),
        // --- selection setters (application state, NOT undoable) ---
        f!("paged.setElementSelection", "([id, ...])", "bool", "write", "Replace the element selection with the parseable ids."),
        f!("paged.clearSelection", "()", "bool", "write", "Clear the element selection."),
        f!("paged.setContentSelection", "({storyId,start,end} | null)", "bool", "write", "Set or clear the text caret/range."),
        // --- z-order & nesting ---
        f!("paged.reorderElement", "(id, target)", "bool", "author",
           "Raise or lower an element in its parent's z-order. target = front | back | forward | backward | {index: n} (n = the final slot, 0 = backmost)."),
        f!("paged.pasteInto", "(containerId, childId)", "bool", "author",
           "Nest an existing item inside a container frame."),
        f!("paged.releaseFrom", "(childId)", "bool", "author",
           "Lift a nested item back out of its container (inverse of pasteInto)."),
        // --- path topology ---
        f!("paged.closePath", "(id, subpath?)", "bool", "author",
           "Close an open contour; subpath defaults to the whole path."),
        f!("paged.joinPaths", "(id, otherId)", "bool", "author",
           "Weld two open paths into one."),
        f!("paged.splitPath", "(id, [{anchors, subpathStarts?, subpathOpen?}, ...])", "bool", "author",
           "Cut a path into pieces, given in its own space. It keeps the first; every other one is a complete copy right above it (paint, effects, group), without the item's labels. A gradient runs on across the pieces. An oval becomes a path."),
        // --- pathfinder region verbs ---
        f!("paged.pathfinderDivide", "([id, ...])", "bool", "author",
           "Divide the selection into its planar regions."),
        f!("paged.pathfinderTrim", "([id, ...])", "bool", "author",
           "Trim hidden parts of the lower shapes away."),
        f!("paged.pathfinderMerge", "([id, ...])", "bool", "author",
           "Merge adjacent same-paint regions of the selection."),
        f!("paged.pathfinderCrop", "([id, ...])", "bool", "author",
           "Crop the selection to the topmost shape."),
        f!("paged.pathfinderOutline", "([id, ...])", "bool", "author",
           "Reduce the selection to its outlined edges."),
        f!("paged.pathfinderMinusBack", "([id, ...])", "bool", "author",
           "Subtract the shapes behind from the frontmost one."),
        f!("paged.pathfinderFaces", "([id, ...], [faceId, ...], mode)", "bool", "author",
           "Build ONE element from faces of the planar arrangement, united: mode keep = the named faces, remove = every other face (none named: every face, so the inputs unite). The result goes onto the topmost input covering a selected face; every other input is removed, so faces outside the selection are not kept. Face ids come from paged.planarRegions."),
        f!("paged.planarRegions", "([id, ...], [x, y]?, {edges?}?)", "PlanarRegionsResult JSON", "read",
           "The planar arrangement of the named paths: found, faces (each with an id), inputCount, complete, reason. With a point, only the face under it. With edges: true, also the edges between the places where paths meet: the curve, the faces beside it, and whether a path draws it. This is how a script names a face for pathfinderFaces."),
        // --- opacity masks & text on a path ---
        f!("paged.applyOpacityMask", "(targetId, maskId, {maskType?, invert?}?)", "bool", "author",
           "Mask one element with another."),
        f!("paged.releaseOpacityMask", "(targetId)", "bool", "author",
           "Remove an element's opacity mask."),
        f!("paged.attachTextToPath", "(id, storyId, {pathTypeAlignment?, flipPathEffect?, startBracket?, endBracket?}?)", "bool", "author",
           "Run a story along a path."),
        f!("paged.detachTextFromPath", "(id)", "bool", "author",
           "Take a story back off its path."),
        // --- anchored frames & hyperlinks ---
        f!("paged.insertAnchoredFrame", "(storyId, offset, width, height, imageUri?)", "string|null", "author",
           "Anchor a frame in the text at a story offset; with imageUri the frame is created holding that image. Returns the frame's address (rectangle:<id>), null when refused (engine ADR 1348)."),
        f!("paged.insertHyperlink", "(storyId, start, end, url, pageId?, anchorId?)", "bool", "author",
           "Make a character range a clickable link: to url, to page pageId, or to the text anchor anchorId (a HyperlinkTextDestination id; the anchor stays when the link goes). Read the result with paged.collection(\"hyperlinks\") — paged.links() is the placed-asset list, not this."),
        f!("paged.deleteHyperlink", "(hyperlinkId)", "bool", "author",
           "Delete a hyperlink (any origin) by its id from paged.collection(\"hyperlinks\"): its text stops linking, and its URL or page destination goes when nothing else uses it."),
        f!("paged.editHyperlink", "(hyperlinkId, { name?, url?, pageId?, anchor? })", "bool", "author",
           "Rename a hyperlink or send it to a new URL, page or text anchor (anchor wins, then pageId); an empty name clears it."),
        f!("paged.updateTableOfContents", "(storyId)", "bool", "author",
           "Update Table of Contents: rewrite a TOC story (one bound to a TOC style) from its style over the current layout — the title, then one paragraph per heading with its page number. Until then it prints the text it holds."),
        f!("paged.generateIndex", "(storyId)", "bool", "author",
           "Generate Index: write the document's index into a story (replacing its text) from its topics and page references over the current layout — the title, a heading per letter, each topic with its pages and See references. Index styles the document lacks are created."),
        f!("paged.updateCrossReferences", "(sourceId?)", "bool", "author",
           "Update Cross-References: rewrite a cross-reference's text (every one's without an id) from its format and its destination paragraph; the page number is always live."),
        f!("paged.insertFootnote", "(storyId, offset, text)", "string|null", "author",
           "Insert a footnote at a story offset: its reference there, and the note (its number, the separator, then text). Returns the note's id; read the notes with paged.collection(\"footnotes\")."),
        f!("paged.deleteFootnote", "(storyId, footnoteId)", "bool", "author",
           "Delete a footnote: its reference and its note. Undo puts both back as they were."),
        f!("paged.insertNote", "(storyId, offset, text, user?, date?)", "string|null", "author",
           "Insert an editorial note at a story offset: its place there (one character that prints nothing) and its text, paragraphs separated by \\r; user and date are what it records as its author and dates. Returns the note's id; read the notes with paged.collection(\"notes\")."),
        f!("paged.editNote", "(noteId, text, date?)", "bool", "author",
           "Rewrite an editorial note's text; date becomes its modification date."),
        f!("paged.deleteNote", "(noteId)", "bool", "author",
           "Delete an editorial note and its place in the text. Undo puts it back as it was."),
        f!("paged.acceptTrackedChange", "(storyId, offset)", "bool", "author",
           "Accept a tracked deletion at its story offset (paged.collection(\"trackedChanges\")): the text stays deleted. Undoable."),
        f!("paged.rejectTrackedChange", "(storyId, offset)", "bool", "author",
           "Reject a tracked deletion at its story offset: its text comes back where it stood, as InDesign rejects one. Undoable."),
        f!("paged.recordChange", "(storyId, start, end, {kind, id?, author?, date?, beforeCharacterStyle?, beforeParagraphStyle?, beforeCharacterProperties?, beforeParagraphProperties?}, paragraph?)", "bool", "author",
           "Record a tracked change (insert, delete, format, paraProps, insertMark, deleteMark) over story chars [start, end), or on a paragraph for the paragraph kinds: what an importer writes for Word's revisions. Undoable."),
        f!("paged.acceptChange", "({storyId?, id?, author?})", "bool", "author",
           "Accept a tracked change by id, every change by an author, or all (in one story when storyId is set). One undo step."),
        f!("paged.rejectChange", "({storyId?, id?, author?})", "bool", "author",
           "Reject a tracked change by id, an author's, or all: insertions go, deletions stay, formatting goes back. One undo step."),
        f!("paged.insertComment", "(storyId, start, end, {text, id?, author?, initials?, date?})", "bool", "author",
           "A comment on story chars [start, end) (paged.collection(\"comments\")). Undoable."),
        f!("paged.replyComment", "(parentId, {text, id?, author?, initials?, date?})", "bool", "author",
           "Reply to a comment; the reply joins its thread. Undoable."),
        f!("paged.resolveComment", "(commentId, resolved?)", "bool", "author",
           "Resolve (or, with false, reopen) a comment's thread. Undoable."),
        f!("paged.deleteComment", "(commentId)", "bool", "author",
           "Delete a comment; a thread's first comment takes its replies and its range. Undoable."),
        f!("paged.editComment", "(commentId, text, date?)", "bool", "author",
           "Rewrite a comment's text. Undoable."),
        f!("paged.insertCommentThread", "(anchor, {text, id?, author?, initials?, date?}, kind?)", "bool", "author",
           "Start a comment thread on an item {kind:'item', item}, a page point {kind:'page', page, at}, a region {kind:'region', item, rect} or a module's address {kind:'cell', item, address}; kind is 'comment' or 'note'. Undoable."),
        f!("paged.setCommentAnchor", "(threadId, anchor)", "bool", "author",
           "Move a comment thread to a new anchor (also how an orphaned thread is anchored again). Undoable."),
        f!("paged.setPerson", "({id, name, initials?, userId?, providerId?})", "bool", "author",
           "Add or update an author of the document's people list that comments name. Undoable."),
        f!("paged.setTheme", "({name, colors: [{slot, value, system?}], colorSchemeName?, fontSchemeName?, major?, minor?})", "bool", "author",
           "Replace the document's theme: twelve colour slots (dk1, lt1, dk2, lt2, accent1-6, hlink, folHlink as RRGGBB) and the major (headings) and minor (body) font sets. The collection `theme` reads it. Undoable."),
        f!("paged.setThemeColor", "(slot, value)", "bool", "author",
           "Set one colour slot of the document's theme to RRGGBB. Needs a theme. Undoable."),
        f!("paged.setThemeFonts", "(which, {latin?, eastAsian?, complex?, scripts?: [{script, typeface}]})", "bool", "author",
           "Set the 'major' (headings) or 'minor' (body) font set of the document's theme. Needs a theme. Undoable."),
        f!("paged.createThemeFromSwatches", "({name?, slots: [{slot, swatch}], relink?})", "bool", "author",
           "Make a theme from swatches (a document with no theme): each slot takes its plain RGB swatch's colour and the swatch follows it; with relink, every other RGB swatch that is an exact Office tint of a slot follows it too. Undoable."),
        f!("paged.setStyleThemeFont", "(kind, styleId, which)", "bool", "author",
           "Make a 'paragraph' or 'character' style follow the theme's 'major' or 'minor' font (which = null: stop following). Needs a theme to follow. Undoable."),
        f!("paged.find", "(text, {storyId?, mode?, matchCase?, wholeWord?, paragraphStyle?, characterStyle?, limit?, range?, replace?})", "string", "read",
           "Find text (literal, Word wildcards or a regex, ^p ^t ^l ^m working in those; or mode pattern, an ECMAScript RegExp taken as written; range [start, end] searches those story characters of storyId): a JSON array of hits with story, caret and character ranges and context; with replace, each hit's replacement says what a replace would put there."),
        f!("paged.findReplace", "(text, replace, {replaceAll?, eligibleOnly?, at?, replaceParagraphStyle?, replaceCharacterStyle?, …find options})", "bool", "author",
           "Replace the first hit of a find, every hit (replaceAll), or the one that starts at { storyId, start }; ^p ^t ^l ^& and $1 work in the replacement. eligibleOnly passes by text that is locked, hidden, on a parent page or overset. One undo step."),
        f!("paged.findChange", "(text, replace, {replaceParagraphStyle?, replaceCharacterStyle?, …find options})", "string[] (storyRange addresses) JSON | null", "author",
           "Replace every hit of a find as one undo step and answer the text each replacement left, as storyRange addresses in story order ([] when nothing matches; null when refused). The object model's find/change (engine ADR 1346)."),
        f!("paged.textRange", "(storyId, start, end?)", "string (a storyRange address) | null", "read",
           "A story's characters [start, end) as a storyRange address, kept inside the story (an insertion point when end is absent or equal). null for a story the document does not have. The object model's story.range (engine ADR 1345)."),
        f!("paged.textObjects", "(address, kind)", "string[] (addresses) JSON | null", "read",
           "The tables, anchoredFrames or footnotes (each one's reference character, a storyRange) standing in a story's or a story range's text, or a table's cells, as addresses in text order. null for a target or kind the document does not have. The object model's tables, anchoredFrames, footnotes and cells (engine ADR 1348)."),
        f!("paged.textUnits", "(address, unit)", "string[] (storyRange addresses) JSON | null", "read",
           "A story's, a story range's or a text frame's characters, words, lines, paragraphs, textStyleRanges or insertionPoints as storyRange addresses in story order (an insertion point names its paragraph: @4..4#2). null for an address or unit the document does not have. The object model's text collections (engine ADR 1345)."),
        f!("paged.setListLevel", "(storyId, start, end, {level} | {delta})", "bool", "author",
           "Move the paragraphs touching story chars [start, end) to a list level 1–9, or by a delta (Tab / Shift+Tab). Undoable."),
        f!("paged.restartNumbering", "(storyId, start, end, {startAt?, continueNumbering?})", "bool", "author",
           "Restart the list count at the paragraphs touching [start, end) (or continue it). Undoable."),
        f!("paged.setStyleBasedOn", "(collection, styleId, basedOn|null)", "bool", "author",
           "Re-parent a style; refused when it would inherit from itself. Undoable."),
        f!("paged.updateFields", "({storyId?, offset?, now?})", "bool", "author",
           "Word's F9: recompute the Word fields' results (every story's, one story's, or the one field at a story offset) over the current layout; DATE and TIME read now (YYYY-MM-DDTHH:MM:SS). One undo step; refused when nothing changes."),
        f!("paged.insertTextAnchor", "(storyId, offset, name)", "string|null", "author",
           "Word's Insert Bookmark: a named text destination at a story offset, which REF and PAGEREF fields and cross-references name. Returns its id."),
        f!("paged.deleteTextAnchor", "(anchorId)", "bool", "author",
           "Delete a bookmark (a text destination). Undoable."),
        f!("paged.setContentControlValue", "(storyId, controlId, value)", "bool", "author",
           "Set a content control's value: a text or rich text control's text, a drop-down or combo box item, a date (YYYY-MM-DD) or a checkbox's true / false; the control's text becomes the value's. Refused for a locked control or a value its kind does not take (engine ADR 1052). Undoable."),
        f!("paged.toggleContentControl", "(storyId, controlId)", "bool", "author",
           "Flip a checkbox content control (engine ADR 1052). Undoable."),
        f!("paged.chooseContentControlItem", "(storyId, controlId, index)", "bool", "author",
           "Choose item index (0-based) of a drop-down or combo box content control (engine ADR 1052). Undoable."),
        f!("paged.insertCrossReference", "(storyId, offset, {bookmark} | {storyId, paragraph}, {referTo?: text|pageNumber|aboveBelow, hyperlink?})", "bool", "author",
           "Word's Insert Cross-reference: a REF or PAGEREF field with its result, to a bookmark or to a paragraph (which gets a hidden _Ref bookmark). One undo step."),
        f!("paged.insertTableOfContents", "(storyId, offset, [{style, level}], {title?, tocStyleName?, pageNumbers?, leader?, tabPosition?})", "bool", "author",
           "Word's Insert Table of Contents: the TOC style and TOC 1… entry styles (right tab with a leader) when missing, and the entries with their page numbers in paragraphs of their own at the caret. paged.updateTableOfContents rewrites them in place. One undo step."),
        f!("paged.insertIndexMarker", "(storyId, offset, topic | [topic, subtopic…], {sortOrder?})", "bool", "author",
           "Word's Mark Entry: an index marker for a topic path in the paragraph at a story offset; missing topics are created. paged.generateIndex lists it. Undoable."),
        f!("paged.convertNoteToText", "(noteId)", "bool", "author",
           "Convert to Text: an editorial note's place becomes a space and the note's text, its paragraphs the story's."),
        f!("paged.createBookmark", "(name, {page?, destination?, parent?, index?})", "string|null", "author",
           "New Bookmark: to a page (through a page destination of its own) or an existing destination, under a bookmark or at the top level, at an index among its siblings. Returns the bookmark's id; read them with paged.collection(\"bookmarks\")."),
        f!("paged.deleteBookmark", "(bookmarkId)", "bool", "author",
           "Delete a bookmark and the bookmarks under it, and the page destinations nothing else goes to. Undo puts them back."),
        f!("paged.renameBookmark", "(bookmarkId, name)", "bool", "author",
           "Rename a bookmark."),
        f!("paged.insertEndnote", "(storyId, offset, text)", "string|null", "author",
           "Insert an endnote at a story offset: its reference there and its range in the endnote story, after the note before it, as InDesign writes one. The first endnote makes the endnote story on a page of its own. Returns the endnote's id; read them with paged.collection(\"endnotes\")."),
        f!("paged.deleteEndnote", "(endnoteId)", "bool", "author",
           "Delete an endnote: its reference and its range. Undo puts both back as they were."),
        f!("paged.convertFootnoteToEndnote", "(storyId, footnoteId)", "string|null", "author",
           "Convert a footnote to an endnote: the footnote goes and an endnote of its text takes its reference's place. Returns the endnote's id."),
        f!("paged.moveBookmark", "(bookmarkId, parentId?, index?)", "bool", "author",
           "Move a bookmark with the bookmarks under it: under another bookmark (the top level for null), at an index among its siblings."),
        // --- layer attributes ---
        f!("paged.layerSetVisible", "(layerId, visible)", "bool", "write", "Show or hide a layer."),
        f!("paged.layerSetLocked", "(layerId, locked)", "bool", "write", "Lock or unlock a layer."),
        f!("paged.layerSetPrintable", "(layerId, printable)", "bool", "write",
           "Include a layer in output, or hold it back."),
        f!("paged.layerSetName", "(layerId, name)", "bool", "write", "Rename a layer."),
        // --- colour-resource CRUD ---
        f!("paged.createSwatch", "(spec)", "string (created id) | null", "author",
           "Create a swatch from a SwatchSpec ({space, value: [...], name?, model?, tint?}); returns its selfId."),
        f!("paged.editSwatch", "(swatchId, spec)", "bool", "author", "Replace a swatch's definition."),
        f!("paged.deleteSwatch", "(swatchId)", "bool", "author", "Delete a swatch."),
        f!("paged.createGradient", "(spec)", "string (created id) | null", "author",
           "Create a gradient from a GradientSpec ({kind: \"Linear\"|\"Radial\", stops: [...], name?}); returns its selfId."),
        f!("paged.editGradient", "(gradientId, spec)", "bool", "author", "Replace a gradient's definition."),
        f!("paged.deleteGradient", "(gradientId)", "bool", "author", "Delete a gradient."),
        f!("paged.createColorGroup", "(spec)", "string (created id) | null", "author",
           "Create a colour group from a ColorGroupSpec; returns its selfId."),
        f!("paged.editColorGroup", "(groupId, spec)", "bool", "author", "Replace a colour group's definition."),
        f!("paged.deleteColorGroup", "(groupId)", "bool", "author", "Delete a colour group."),
        // --- documents, on a document host (engine ADR 1323) ---
        f!("paged.open", "(path, options?)", "Document", "document",
           "Open the document at a sandbox path (a relative one is below the sandbox's root) with paged's OpenOptions (copy, fonts, fontFamily, font, noDefaultFont, cmykProfile; an unknown key throws invalidOptions); it becomes the active document. Needs a document host (the paged command line's script, a paged server): inside one document it throws noDocumentHost."),
        f!("paged.create", "(options?)", "Document", "document",
           "Create an untitled document from a NewDocument (profile — a page size, print-a4, print-letter or the operator's — size: a name or WxH in pt, else widthPt and heightPt; pages; facing; orientation; margins; columns; gutter; bleed; slug); it becomes the active document. What `paged new` makes. Needs a document host."),
        f!("paged.documents", "()", "Document[]", "document",
           "The open documents, in the order they were opened (inside one document: that one, handle 0)."),
        f!("paged.activeDocument", "()", "Document | null", "document",
           "The document paged.* calls act on when no object reference names another: the last opened, created or activated."),
        f!("paged.activateDocument", "(handle)", "undefined", "document",
           "Make a document the active one (Document.activate)."),
        f!("paged.selectDocument", "(handle | null)", "handle | null", "document",
           "Select the document the following paged.* calls act on (null: the active one) and return the previous selection. Object references select their document per call; Document.within(f) wraps it."),
        f!("paged.documentInfo", "(handle?)", "{handle, name, path, modified, pages} JSON", "document",
           "What the host knows about a document: its name, its sandbox path (null while untitled or outside the sandbox), whether it changed since it was opened or saved, its page count."),
        f!("paged.saveDocument", "(handle, path?, copy?)", "string (sandbox path)", "document",
           "Save a document to path, or where it was opened from or last saved to: .idml writes IDML, anything else .paged. With copy the document keeps its path and its unsaved state (Document.saveCopy)."),
        f!("paged.closeDocument", "(handle, save?)", "undefined", "document",
           "Close a document, saving it in place first when save is true; its unsaved changes are dropped otherwise."),
        f!("paged.exportDocument", "(handle, path, options?)", "{files, pages, bytes, diagnostics} JSON", "document",
           "Export by the path's extension: .pdf with paged's PdfExportOptions (profile — standard, print, print-marks, print-coated, print-x1a, print-x3, press, proof, small, screen — standard (pdf17, pdfx4, pdfx1a, pdfx3), outputIntent, outputCondition, marks, cropMarks, registrationMarks, colorBars, pageInfo, marksOffset, pageFrom, pageTo, title, bookmarks, headingOutline, tagged, articlesReadingOrder, comments, bleed, includeSlug, hyperlinks, downsamplePpi, downsampleAbovePpi, grayDownsamplePpi, grayDownsampleAbovePpi, monoDownsamplePpi, monoDownsampleAbovePpi, imageCompression, jpegQuality, fontSubsetBelow, pdfVersion, colorPolicy, colorDestination, iccProfiles, effectDpi, effectCompression, richBlack, flattener, flattenerPreset, flattenText, restrictedFontPolicy), .idml and .paged with none, .xml with XmlExportOptions (the XML structure, engine ADR 1358), an image's extension (.png, .jpg, .webp, .tif, .gif, .bmp, .tga, .jxl, .svg, or an options format) with RenderOptions. The same bytes `paged export` and `paged render` write."),
        f!("paged.renderDocument", "(handle, path, options?)", "{files, pages, bytes, diagnostics} JSON", "document",
           "Render pages, spreads or an item to PNG, JPEG, WebP, TIFF, GIF, BMP, TGA, JPEG XL or SVG with RenderOptions (page: 1-based or a page id; pages: 1-3,5; all: one file per page into the folder path; dpi; spreads; item; format; quality; colorSpace: rgb or gray; bleed; transparent; plates: separations plates instead of the composite, cyan, magenta, yellow, black or a spot swatch's id, as the press prints them with the Ink Manager's routing; plateMode: color or gray; for an SVG, svgText: outlines or text, minify, precision). The same files `paged render` writes."),
        f!("paged.packageDocument", "(handle, folder, options?)", "package report JSON", "document",
           "Collect the document, its links and its fonts into a new folder with PackageOptions (instructions, noPaged). The package `paged package` writes."),
        f!("paged.placeFile", "(frame, path, options?)", "{kind, bytes | items, notes} JSON", "document",
           "Place a file from the sandbox into a frame of the document the call acts on, with PlaceOptions (fit, transform; page: a PDF's or an Illustrator file's, from 1; artwork: a PDF's page or an EPS as page items; layers: a PSD's as frames): a picture in the frame, HTML as the frame's own content, or page items in its place, which a drawing (SVG, DXF) and a Word file always are. What the file is, its content says. What `paged place` does."),
        f!("paged.bakeWebFrame", "(frame)", "{items, leftOut} JSON", "document",
           "Put the content of the web frame frame (an address) on its page as page items to edit, one undo step, in the document the call acts on. The frame keeps its HTML. items counts what was made; leftOut what has no page item to be, by kind. What `paged bake` does."),
        f!("paged.fillTemplate", "(values)", "true", "document",
           "Fill the template's fields as a filler (the session takes the filler role) in the document the call acts on: a list of {name, value} or an object of name → text | boolean | runs | value; a module's field takes its module's value (a picture: {name, bytes}, bytes base64). All of them or none, one undo step. What `paged template fill` does."),
        f!("paged.dataMerge", "(input, options?)", "merge report JSON", "document",
           "Data merge (engine ADR 1350) in the document the call acts on: its record template (a page whose text frames hold <<field>> placeholders, its image placeholders an @field) filled once per record — one record per page or as many as the margin box holds — as one undo step. input is a data source's path (CSV or tab-delimited text, read by InDesign's Data Merge rules; image fields read beside it; needs a document host) or { records } (a paged.data record set or { fields, rows }). Options are DataMergeOptions (recordsPerPage, arrange, rowSpacing, columnSpacing, removeBlankLines, records, template, page, fit, imageFields, delimiter, encoding). Answers {ok, pages, records, overset, plan, template, diagnostics}. What `paged data merge` does."),
        f!("paged.preflight", "(options?)", "{profile, ok, errors, warnings, findings, rules} JSON", "document",
           "Preflight (engine ADR 1352) the document the call acts on against a profile (PreflightOptions: profile, default basic, contract, print or design; print, a printer's specification — PrintSpec: outputIntent, bleedPt, safetyPt, minPpi, errorPpi, inkLimitPct, minLinePt, spotColors — for the print profile; design, what text is held to — DesignSpec: minTextPt, styleContains, minContrast, largeTextPt, largeContrast — for the design profile, which finds broken design constraints, small and faint text, sizes that depart from the style and pictures without an alternative text, each with the address, property and value that would settle it; basic is InDesign's [Basic] checks: missing and modified links, missing fonts, overset text, unresolved variables — and the engine's render findings and a template's findings). findings name each problem's rule, severity, item, story and page; rules say which rules were checked and which could not be, and why. What `paged preflight` prints."),
        f!("paged.signOff", "(options)", "{status, by, reasons, unchecked, otherErrors, digest, signatures?} JSON", "document",
           "Sign the publication contract of the document the call acts on off (engine ADR 1388), with SignOffOptions: by (who signs; a typed name, recorded as unverified), note, at (ms since 1970; absent, the host's clock; a script inside one document says it) and dataErrors (the issues the last data run found, when known). status is approved; awaitingSecond, where the contract asks for a second person (approval.secondPerson) and one name has signed these pages; or blocked, with reasons (what the document does not meet, the contract.* errors of the contract preflight profile), and nothing is written. unchecked names what the contract asks for and this check could not see; otherErrors the errors the contract says nothing about, which do not block. Each signature keeps the digest of the pages it saw; one on pages that have changed since no longer counts. One undo step. What `paged sign-off` does."),
        f!("paged.exportSnippet", "(items, path?)", "snippet text | {path, bytes} JSON", "document",
           "Page items of the document the call acts on (an array of addresses or objects, of one spread) as an IDML snippet (engine ADR 1351): the .idms InDesign writes and places, holding the items, their stories and the styles and swatches they name. With path the snippet is written through the host; without, the call answers its text. What `paged snippet export` writes."),
        f!("paged.placeSnippet", "(source, options?)", "{items, page} JSON", "document",
           "Place an IDML snippet (engine ADR 1351) in the document the call acts on, one undo step: source is an .idms path (read through the host) or { snippet } (its text); options { page (id or 1-based number), at ([x, y], the snippet's top-left on the page in pt; absent, the items keep their place relative to the page, InDesign's original location) }. Answers the placed items' addresses. What `paged snippet place` does."),
        f!("paged.dataBindings", "()", "{bindings, sources, queries, fromElements} JSON", "document",
           "The data bindings (core ADR 1014) the labels of the document the call acts on carry: each binding with the object it writes, the source files its recipe asks for, its queries. What `paged data bindings --json` prints. Needs a document host."),
        f!("paged.dataApply", "(options?)", "{record, applied, queries, missingSources, failed} JSON", "document",
           "Resolve the data bindings of the document the call acts on at one record and write their values, with DataApplyOptions (sources: id → path in the sandbox, record, allowOrigins). failed names each binding that failed. What `paged data apply` does. With lowered (a binding's content as a data engine lowered it, { kind, binding, … }; the kinds the engine writes so far: barcode, with barcode, frame or page, and stamp; image, with frame, uri and fit; table, with table, frame or page, tableId and stamp; variable, with variable or variables, and story with offset or caret, frame or page; fieldValues, with writes; variableSpans, with spans; properties, with applies and hosts; rule, with result and target; dataSet, with applies, targets, hosts and fit; several, with parts) the engine's writer for its kind writes it on the document with no host and answers its report (PM-0023 D9); a docLabel { key, value } is set after the write in the same undo step (label: written or refused). With preview ({ page, widthPx }) as well it writes a copy and answers { preview, report, overset, oversetBefore, pages, snapshot } (engine ADR 1382), the page drawn as a base64 PNG; the document is untouched. Needs a document host, except with lowered."),
        f!("paged.dataCandidate", "(options?)", "{revision, apply, pages, overset, preflight, digest} JSON", "document",
           "What paged.dataApply with the same DataApplyOptions would make, made on a copy of the document the call acts on (engine ADR 1382): the apply's report, the copy's page count, the stories it leaves overset, the preflight report on it and its digest_report. The document, its undo history and its revision are untouched. With options.records (a range, `1-3, 7`, or `all`) it is the full check (engine ADR 1384): one candidate per record, answered as {ok, errors, warnings, coverage: {checked, of}, records, findings}, each record's findings naming it. What `paged data candidate --json` prints. Needs a document host."),
        f!("paged.dataPublish", "(options?)", "{disposition, reasons, mode, sources, candidate, signed?, apply?, reproduced?} JSON", "document",
           "The production run (engine ADR 1386) of the document the call acts on, with DataApplyOptions and proof (a path to a candidate's JSON answer the run must reproduce) or approved (true: reproduce the pages the publication contract was signed off for, engine ADR 1388); with neither it is recurring, its checks alone decide: the candidate checked as it would be published; released, applied (one undo step) and the script saves it; withheld, nothing is written and reasons says why. What `paged data publish` does, which also writes the output and its manifest. Needs a document host."),
        f!("paged.dataOverride", "(options)", "{binding, record, override, cleared, overrides} JSON", "document",
           "Keep a binding's text instead of what the data says, or stop keeping it (engine ADR 1387), in the document the call acts on, with DataOverrideOptions: binding, value or clear, onSourceChange (review, keep or follow), and the data run's sources, record or key (else where the binding is placed). With field, the text of one record in what shows many: binding is then a table (field its column's header), a record flow (the field's expression), a repeated group (the query's column) or a catalogue's template page (the template field). Saved in the document's recipe, so every apply, candidate and production run writes the kept text; one undo step. What `paged data override` does. Needs a document host."),
        f!("paged.dataCompose", "(options)", "{layout, query, copies, pages, removed, placements} | {page, query, copies, pages, removed, missing} | {binding, page, frames, targets, pages, placed, total, overflow, overset, replaced, removedPages} JSON", "document",
           "Repeat a group once per record of a query (engine ADR 1385) in the document the call acts on, with DataComposeOptions: group, query, columns, columnGapPt, rowGapPt and the data run's sources; or records given whole (records, with key: the fields naming a record), composed on the document with no host, how a plug-in repeats what it queried, with the texts kept per record (kept: {row, field, value}) in place of the data's. Each copy's <<field>> placeholders are filled from its record, each copy is laid out by the composer (an auto-sizing frame grows, what is below it moves, a background stretches) and the copies are set in columns and rows onto the pages they take; a previous run's copies and added pages are replaced, the template stays hidden. A copy taller than a page is refused. One undo step. The layout is kept in the recipe: with group alone the kept one runs again, with neither group, page nor query every kept layout and catalogue does (as every data apply does last). With page in place of group, a catalogue (data ADR 560): the template page copied once per record (or per group of the by columns), each copy's template fields filled from its record through the fields the recipe binds and those given (fields: field → expression), kept the same way; with page and plan (a data engine's catalogue plan) it is written on the document with no host, how a plug-in makes the catalogue its data engine planned. With binding, page and flow (a data engine's paginated record flow) the flow is written with no host from that page on, one text frame per paginated frame on pages added after it, the last run's frames and added pages replaced (PM-0023 D9; `paged data apply` writes the recipe's flows). With preview: true it composes in a copy of the document and answers the report only (each copy's measured height and pageIndex), writing and keeping nothing. Picture placeholders (frames marked IMG_<field>, or imageFields: frame id → field) are linked to each record's picture, fitted by fit, relative references resolved against imageBase. What `paged data compose` does. Needs a document host, except with records, a plan or a flow, where a docLabel { key, value } is set after the write in the same undo step (label: written or refused)."),
        f!("paged.dataBatch", "(job)", "lowered IR JSON", "document",
           "Run a headless data batch job (paged.data's batch runner: the recipe, the materialized results, the run mode and the frame chain) and answer the per-document lowered IR. What `paged data batch` prints. Needs a document host."),
        f!("paged.paragraphs", "(storyId)", "string[] (storyRange addresses) JSON | null", "read",
           "A story's paragraphs as storyRange addresses, in order: offsets count characters and not paragraph marks, as every story range does. null for a story the document does not have. The object model's story.paragraphs (engine ADR 1322)."),
        f!("paged.read", "(request)", "reply JSON", "read",
           "Ask one of the engine's diagnostic reads of the document the call acts on: a wire request that only answers ({ kind: \"requestFrameChain\", payload: { storyId } }, requestLayers, requestCollection, requestStoryContent, requestElementGeometry, requestSnapPoint, readPagedPart, …), answered with the reply's JSON — the text `paged read --compact` prints, byte for byte. Anything that is not a read throws invalid; a refusal throws refused. Needs a document host."),
        f!("paged.writePart", "(path, content)", "undefined", "author",
           "Write a part of the .paged container the document is saved in, under paged/ (paged/<plugin>/…; paged.read lists and reads them): content is its text, or its bytes (Uint8Array or number[]). A run that acts for a plug-in (paged.runAs) writes that plug-in's parts only. No undo step; a refusal throws."),
        f!("paged.deletePart", "(path)", "bool", "author",
           "Delete a part of the .paged container: true when it was there and is gone; false when there is none, or an item of the document names it (then it stays). No undo step."),
        f!("paged.digest", "()", "{pageDigests, combined, stateHash} JSON", "read",
           "The verification oracle: every page's display-list digest, their FNV-1a fold and the model's state hash — what `paged digest` prints."),
        // --- the direct editor's reads and writes (engine ADR 1389) ---
        f!("paged.provenance", "(items)", "ProvenanceReport JSON | null", "read",
           "Where the values of properties come from, for many objects at once: items is an address (every explained property), { address, paths? } or an array of them. Per object the facts X-Ray reads — the value in force, its source (character, paragraph, item, a style at its BasedOn depth, the default) and the levels it shadows — keyed by object-model path (characterFontSize, paragraphSpaceBefore, frameFillColor; X-Ray's names such as pointSize work too), the style chains that apply, and for a mixed text range each run's facts. A text range, a story, a page item, or a paragraph, character or object style definition. With the document's id and revision."),
        f!("paged.styleImpact", "(style, change?)", "StyleImpactReport JSON | null", "read",
           "What a style reaches and what a change of it would move: its uses (paragraphs, runs or items using it or a style based on it), the uses that keep their own value over it (overridingUses; by the changed path, or any local override), the pages they stand on, and with change { path, value } a dry run on a copy: the pages laid out differently (changedPages) and pageCountDelta. style is style:paragraph/<id or name>, style:character/… or style:object/…. A read: the document is untouched."),
        f!("paged.explain", "(address, aspect?)", "Explanation JSON | null", "read",
           "Document X-Ray: why a page item, a story or a text range looks and behaves as it does — the style cascade per property, layer, locks, visibility, link, bindings, thread and overset, effects and what editing its styles changes. aspect overview, all (default) or overset, which adds the lines overset text would set (flow.oversetLines, flow.oversetPreview) from a dry run."),
        f!("paged.clearProperty", "(address, path)", "bool", "write",
           "Remove the object's own value of one property so it takes the inherited one again — a text range's from its styles, a page item's from its object style, a style definition's from the style it is based on (Mutation::ClearProperty, one undo step). Refused (false, with a warning) for a path with no unset state."),
        f!("paged.setTextDefaults", "({paragraphStyle?, characterStyle?, fontFamily?, fontStyle?, pointSize?, leading?, textColumnCount?})", "bool", "write",
           "Set the document's text defaults, whole: new text frames start in that paragraph and character style, face, size and leading (pt; absent is Auto), with that many text columns. Stored in the document, one undo step; {} clears them. paged.documentMeta().textDefaults reads them."),
        // --- the separations plate view (engine ADR 1391) ---
        f!("paged.inkAt", "(pageId, x, y)", "InkAtReading JSON | null", "read",
           "The inks the press puts down at a point (page pt) of a page: each plate the page uses after the Ink Manager's conversion and aliases, its tint read off the separations plate view (knockout and overprint as printed), totalPct their sum, and unmeasuredPct how much of the point is content the plates cannot measure (an RGB or Lab colour, a gradient, a picture, an effect) — above 0, totalPct is a floor. null for a page the document does not have."),
        f!("paged.templateFields", "()", "TemplateFieldSummary[] JSON", "read",
           "The template's fields (engine ADR 1001): each field's name, kind, constraints and value — what `paged template fields --json` lists. A field of a module (a Word paragraph, a sheet's cell, a slide's title, ...) has the value its module reads, as {kind: \"module\", value}, where the document's host reads it, else null."),
        f!("paged.templateFieldKinds", "()", "[{kind, title, control, grants}] JSON", "document",
           "The kinds of field the host's modules offer a template beside the engine's own: a Word paragraph, a sheet's cell or range, a slide's placeholder, an image layer, a data record, ... control says what fills it (text, choice, table, picture, toggle), grants which permissions a template gives with it. What `paged template kinds` lists; empty without a document host."),
        f!("paged.openAsTemplate", "({names?, placeholders?}?)", "{fields, skipped} JSON", "document",
           "Make the document a template (engine ADR 1002): what its XML tags describe becomes the template's fields, one undo step. names also takes untagged page items by their name, placeholders a plug-in's placeholders (a data-merge field). fields are the template's fields as paged.templateFields() lists them; skipped the tags that name no field, and why. Refused where nothing in the document is a field. What `paged template ingest` does."),
        f!("paged.exportProfiles", "(kind)", "[{name, kind, description}] JSON", "document",
           "The host's named profiles of a kind: pdf (standard, print, print-marks, print-coated, print-x1a, print-x3, press, proof, small, screen), newDocument (the page sizes, print-a4, print-letter) or image; the operator's beside paged's."),
        // --- the direct editor's lookups (engine ADR 1390) ---
        f!("paged.lookup", "(query)", "LookupAnswer JSON | null", "read",
           "Ask one of the direct editor's lookups; query.kind names it, the answer ({ kind, answer }) says which. glyphCoverage { family, style?, text }: the characters the face sets in has no glyph for (missing), whether a face answered and whether it is a substitute. numbering { storyId, start?, end? }: per paragraph the range touches its list type, NumberingList, level and the label the page prints (a list continued across stories counts on from the stories before). table { tableId, storyId? }: rows, columns, header, footer and body rows, the table style, and per cell its span, cell style, the region cell style the table style gives it and the properties set on the cell itself, the paragraph and character styles its text holds as style: addresses, and its plain text. conditionUsage: per condition its runs, characters and stories. swatchUsage: per swatch and gradient its references from page items, text, styles and gradient stops. textFields { storyId? }: the text variables, Word fields and placeholders in the text, each with its field address, stored value and page, and printed: every page it prints on with the text it prints there (a master's running header, page by page). crossReferences { storyId? }: per cross-reference its source (story, start, end, page), format, destination (its story, page id and page name), the text it says now, outOfDate (Update would write other words) and unresolved. wrapContour { itemId }: a page item's text wrap in force (mode, side, offsets, invert) and the outline it keeps text out of in page coordinates (a box's corners or a contour's paths, with the reach past them), which paths are holes and whether text stands in them, the contour type and where it comes from (frame, clippingPath, alphaChannel or notAvailable), and whether invert applies (not round a picture's contour). exportTags: each paragraph style's PDF tag and each character style's tags by export type, with an EPUB class. declaredFonts: the fonts the document declares (Resources/Fonts.xml): family, style, PostScript name, the status InDesign saved, and whether this editor has the family. masterItems { pageId }: the master items a document page shows, each with its address on its master (master:<id> > rectangle:<id>, what an edit on the master names), its master, its box on the page and whether the page overrides it. alignMoves { align }: what an alignItems with these arguments would move, each item with its dx and dy on its spread; empty when nothing moves or it would be refused. guideGrid { grid }: the guides a createGuides with these arguments would make, each with its orientation and position on the page; null when the gutters leave no room. artboardGrid { columns, spacing }: where an arrangeArtboards with these arguments would put every page, each with its originPt; empty when it would be refused. pathCut { cut }: the point of the page a cutPathAt with these arguments would cut at; null where it cuts nothing. constraints { ids? }: the document's design constraints, each with its members, status (holds, broken, unknown with a reason), what was measured, the members' boxes on their pages and the fix that would make it hold (repairConstraint does a move). sectionHeaders: each section that adds pages as its text grows, with its story, the page it starts on, its top and bottom margin, whether it shows the headers of the one before, and the masters of its pages, its first page and its even pages, each with the header and footer frame, their stories and boxes. A read: the document is untouched."),
        f!("paged.pageDeleteConsequences", "(pageIds)", "PageDeleteConsequences JSON | null", "read",
           "What deleting the pages (a page id or an array of them) takes with it: the pages left, the text frames and placed pictures (by address and name) on them, each threaded story it interrupts (frames removed and left, the 1-based page the story continues on, null when no frame of it stays, and the text where it resumes), and the bookmarks and hyperlink destinations on the pages. Ids that name no page are ignored. A read: nothing is deleted."),
        // --- the Direct Layout panels' edits (engine ADR 1394) ---
        f!("paged.replaceFont", "({family, style?, withFamily, withStyle?})", "bool", "write",
           "Replace Font: every use of family (of its face style only, when given) is set in withFamily (and withStyle, when given; else each use keeps its style). The paragraph and character styles that hold the face change, then the runs whose face is still the old one take the new one as their own. One undo step (Mutation::ReplaceFont); false when nothing asks for the face."),
        f!("paged.setBookmarkDestination", "(bookmarkId, {page?, destination?})", "bool", "write",
           "Re-aim a bookmark: at page `page` (through a page destination of its own) or at the destination `destination`; its name, place and the bookmarks under it stay, so a bookmark whose destination is missing is repaired with its children. One undo step (Mutation::SetBookmarkDestination)."),
        f!("paged.createArticle", "(name, {members?, index?})", "string | null", "write",
           "New Article: `name`, the page items `members` in reading order, at `index` among the articles (the end when absent). Returns the minted id; null when a member is no page item (Mutation::CreateArticle)."),
        f!("paged.renameArticle", "(articleId, name)", "bool", "write",
           "Rename an article (Mutation::RenameArticle)."),
        f!("paged.deleteArticle", "(articleId)", "bool", "write",
           "Delete an article; its members stay on their pages (Mutation::DeleteArticle)."),
        f!("paged.addArticleMember", "(articleId, itemId, index?)", "bool", "write",
           "Add a page item to an article's reading order at `index` (the end when absent); false when it is already a member (Mutation::AddArticleMember)."),
        f!("paged.removeArticleMember", "(articleId, itemId)", "bool", "write",
           "Take a page item out of an article (Mutation::RemoveArticleMember)."),
        f!("paged.moveArticleMember", "(articleId, itemId, index)", "bool", "write",
           "Move an article member to `index` in the reading order, clamped (Mutation::MoveArticleMember)."),
        f!("paged.anchorFrame", "(frameId, storyId, offset, {position?, xOffset?, yOffset?, paragraph?})", "bool", "write",
           "Anchor an existing frame (a text or graphic frame on a page) in a story at a char offset: it leaves the page and becomes an anchored object with its id, look, picture or story. position \"inline\" (default) makes it a character of its line; \"custom\" places it from the anchor by xOffset, yOffset pt, InDesign's X and Y Offset: X runs away from a left-aligned reference and toward the right otherwise. Refused for a threaded text frame, a group's member or a text frame in its own story (Mutation::AnchorFrame)."),
        f!("paged.releaseAnchoredFrame", "(frameId)", "bool", "write",
           "Release an anchored object (a text or graphic frame anchored in a story): it leaves its text and stands on its spread where it was drawn, with its id, look, picture or story; its marker is gone. Refused for an anchored group or its member, and for an object whose text is overset (Mutation::ReleaseAnchoredFrame)."),
        f!("paged.setStyleExportTag", "(styleId, exportType, {tag?, class?})", "bool", "write",
           "Export Tagging: a style's tag for exportType PDF or EPUB (EPUB and HTML), with an EPUB/HTML class; neither removes the mapping. A paragraph style takes its PDF tag only; a character style both. Read with paged.lookup({kind: \"exportTags\"}) (Mutation::SetStyleExportTag)."),
        // --- core gaps of the Direct Layout editor (engine ADR 1397) ---
        f!("paged.removePicture", "(frameId)", "bool", "write",
           "Remove a graphic frame's picture and keep the frame: its link, bytes, image element and the picture's transform go, one undo step; false for a frame that shows no picture (Mutation::RemovePicture)."),
        f!("paged.setHiddenTextView", "(show?)", "bool", "write",
           "The session's view of hidden text: true shows it, false hides it, no argument follows the document's preference (documentShowHiddenText); the layout honours it. View state: nothing to undo, never saved (Mutation::SetHiddenTextView)."),
        f!("paged.duplicateSpread", "(spreadId)", "bool", "author",
           "Copy a whole spread (by its id or one of its pages' ids), every page and item of it, right after itself; text frames get copies of their stories. One undo step (Mutation::DuplicateSpread)."),
        // --- the last Direct Layout panels' edits (engine ADR 1398) ---
        f!("paged.setTargetEffect", "(itemId, target, path, value)", "bool", "write",
           "One InDesign effect field on a page item's fill, stroke or content target: path is the object path (frameDropShadowSize, frameInnerGlowEnabled, …), target fill | stroke | content, so a drop shadow on the text or the stroke is set or switched off alone. paged.set and paged.get name the same field as frame{Fill|Stroke|Content}{Family}{Field} (Mutation::SetTargetEffectProperty)."),
        f!("paged.setGuideLocked", "(guideId, locked)", "bool", "write",
           "Lock or unlock a ruler guide (Guide/<spread>/<n>): a locked guide refuses paged.moveGuide; the guide's `locked` path reads it (Mutation::SetGuideLocked)."),
        f!("paged.moveFrameToPage", "(frameId, pageId, [a,b,c,d,tx,ty])", "bool", "write",
           "Move a page item onto a page of any spread with that transform in the page's space; it keeps its id (Mutation::MoveFrameToPage)."),
        f!("paged.applyFieldRemedy", "(field, frameId, remedy?)", "bool", "write",
           "Put a remedy the template field's author approves in force on one of its targets: remedy {kind: \"lines\", lines} lets the value take up to that many lines in frameId (the frame grows in height, the type keeps its size). No remedy takes the one there away. Refused for a remedy the field does not approve; a filler may, it is filling the field. Each target's fit reads in paged.templateFields() (Mutation::ApplyFieldRemedy)."),
        // --- a document's links and fonts (engine ADRs 1330, 1331) ---
        f!("paged.documentLinks", "(handle?)", "[{id, name, uri, path, status, size, modified, format, drawn}]", "document",
           "The document's links: each placed file by its frame's address (id), where it resolves now (path: a sandbox path, null outside the sandbox or when missing) and its status: normal, missing, outOfDate (the file changed since the document read it) or embedded. Links are read from disk when the document draws; what `paged links list` prints."),
        f!("paged.relinkLink", "(handle, link, path)", "{id, name, uri, path, status, …}", "document",
           "Point a link (its id or a link of documentLinks) at the file at a sandbox path: one undo step that keeps the frame and the picture's size in it. What `paged links relink` does."),
        f!("paged.updateLink", "(handle, link)", "{id, name, uri, path, status, …}", "document",
           "Read a link's file again and draw the document with it: what an out-of-date link needs."),
        f!("paged.embedLink", "(handle, link)", "{id, name, uri, path, status, …}", "document",
           "Embed a link's file in the document as it is on disk now; the link keeps its name. One undo step. What `paged links embed` does."),
        f!("paged.documentFonts", "(handle?)", "[{family, style, status, origin, path, postscriptName, runs}]", "document",
           "The fonts the document's text is set in and what serves each: status installed, substituted (the fallback or another style of the family sets it) or missing; origin registered, document (its Document fonts folder), folder, system or fallback. What `paged fonts` prints."),
        // --- console (captured into the run output) ---
        // All four are declared, not folded into one: a generated
        // consumer that lists the catalog was advertising a `console`
        // with a single member while the bridge installs four.
        f!("console.log", "(...)", "undefined", "console", "Append a line to the captured output log."),
        f!("console.warn", "(...)", "undefined", "console", "Append a warn-level line to the captured output log."),
        f!("console.error", "(...)", "undefined", "console", "Append an error-level line to the captured output log."),
        f!("console.info", "(...)", "undefined", "console", "Append an info-level line to the captured output log."),
    ]
}

/// The published id grammar — GENERATED from `paged_wire::Address`'s
/// form table (ADR 131), one entry per address kind, so the parser and
/// the documentation cannot drift: `paged-wire` proves every example
/// parses and prints back byte-identically, and a new kind does not
/// compile until it has a form.
fn id_grammar() -> Vec<IdForm> {
    paged_wire::address_forms()
        .into_iter()
        .map(|f| IdForm {
            form: f.form,
            example: f.example,
            note: f.note,
        })
        .collect()
}

fn constraints() -> Vec<&'static str> {
    vec![
        "Scripts run in Boa (pure ECMAScript), NOT Node: no require/import, fetch, fs, setTimeout, or network. Use only paged.* and console.*.",
        "Reads return JSON STRINGS, not live values: JSON.parse(paged.selection()/tree()/stories()/pages()/…) before you index. Parsed elements are { kind, id } objects — address one as the string `${kind}:${id}` (e.g. textFrame:u3) for paged.set / inspect / get.",
        "Property writes (paged.set) return a boolean: true = applied, false = rejected (unknown id/path, bad value, or a failed precondition). The structural insert fns are the exception — see below. Always check the result and adapt.",
        "A value a path does not take (a token outside its enum's members, a number outside its range) is refused, never stored as something else: paged.set answers false and prints a [warn] line naming the values the path takes; paged.batch's result carries the same reason (code invalidValue). An enum's members are in propertySchemas; only rows marked open take other strings, kept as given.",
        "Writes go through the editor's Operation channel, so paged.undo()/paged.redo() work exactly as in the UI.",
        "Runtime budgets: ~10M loop iterations, recursion depth 512, and a ~2s wall-clock checked at every host call. Runaway scripts are aborted (non-catchable).",
        "insertFrame/insertTextFrame return the new element's kind:id address (and auto-select it); insertPage returns the new page's selfId. Pass the returned id straight to paged.set / placeImage / insertText (use paged.pages() for a page id, paged.stories() for the minted story).",
        "Bounds are page-local points in [top, left, bottom, right] order. The document works in points (1/72 inch).",
    ]
}

/// THE single source for property-path names: variant → JS name, for ALL
/// of them.
///
/// There used to be two lists. This one carried 176 names for
/// `paged.set` and the catalog; `paged-script`'s `property_path_label`
/// carried 217 for `paged.get` and every human label. They agreed on
/// the 176 they shared — by hand, with nothing checking it — and the 41
/// only the longer list knew about were invisible to `paged.set`, to
/// `catalog.json`, and so to docs.paged.media and the plugin SDK, which
/// generate from it. Every one of those 41 has a working `apply` arm.
///
/// Now the macro below generates both, so a `PropertyPath` variant
/// cannot be named twice, and the `wire_name` match is exhaustive with
/// no `_` arm — a new variant does not compile until it is placed in
/// one group or the other, which is the difference between "routed
/// elsewhere on purpose" and "forgotten".
///
/// `advertised` is what `settable_paths()` publishes and `lookup_path`
/// resolves — unchanged, so `catalog.json` is byte-identical.
/// `hidden` carries the name plus WHY it is not published. Several of
/// those reasons read "no recorded reason", which is the honest state
/// of them and the worklist for promoting them.
macro_rules! property_paths {
    (
        advertised { $($a_variant:ident => $a_name:literal : $a_schema:expr,)* }
        addressed { $($d_variant:ident => $d_name:literal : $d_schema:expr, $d_kind:literal,)* }
        hidden { $($h_variant:ident => $h_name:literal : $h_schema:expr, $h_reason:literal,)* }
    ) => {
        /// The advertised name → `PropertyPath` pairs, in the engine's
        /// own grouping. `parse_property_path` (via [`lookup_path`]) and
        /// `settable_paths()` both read this; there is no second list.
        pub const PROPERTY_PATHS: &[(&str, P)] = &[
            $(($a_name, P::$a_variant),)*
        ];

        /// ADR 132 — the paths that live on a non-element address kind,
        /// with that kind (`"layer"`, `"page"`, `"doc"`, `"textVariable"`,
        /// `"style:object"`, …).
        pub const ADDRESSED_PATHS: &[(&str, P, &str)] = &[
            $(($d_name, P::$d_variant, $d_kind),)*
        ];

        /// Every property path, advertised or not, generated from the
        /// same tokens as the names — so iteration and naming cannot
        /// come apart the way the two hand tables did.
        pub const ALL_PATHS: &[P] = &[
            $(P::$a_variant,)*
            $(P::$d_variant,)*
            $(P::$h_variant,)*
        ];

        /// The JS name of ANY property path, advertised or not. Backs
        /// `paged.get`, every human-facing label, and the reverse of
        /// [`lookup_path`]. Exhaustive by construction.
        pub fn wire_name(path: P) -> &'static str {
            match path {
                $(P::$a_variant => $a_name,)*
                $(P::$d_variant => $d_name,)*
                $(P::$h_variant => $h_name,)*
            }
        }

        /// ADR 132 — the typed schema of ANY property path. A variant
        /// without one does not compile: the macro arm requires the
        /// `: schema` slot on every entry.
        pub fn schema(path: P) -> PropertySchema {
            match path {
                $(P::$a_variant => $a_schema,)*
                $(P::$d_variant => $d_schema,)*
                $(P::$h_variant => $h_schema,)*
            }
        }

        /// The address kind an `addressed` path lives on; `None` for the
        /// element paths and the hidden ones.
        pub fn addressed_on(path: P) -> Option<&'static str> {
            match path {
                $(P::$d_variant => Some($d_kind),)*
                _ => None,
            }
        }

        /// `Some(reason)` when a path has a name but is deliberately not
        /// advertised as settable; `None` when it is published (as an
        /// element path or on its own address kind).
        pub fn unadvertised_reason(path: P) -> Option<&'static str> {
            match path {
                $(P::$a_variant => None,)*
                $(P::$d_variant => None,)*
                $(P::$h_variant => Some($h_reason),)*
            }
        }

        /// The Rust variant's own name. Generated from the same tokens,
        /// so it cannot drift; it exists because serde derives the RAW
        /// WIRE spelling from it (see [`wire_alias`]).
        pub fn variant_name(path: P) -> &'static str {
            match path {
                $(P::$a_variant => stringify!($a_variant),)*
                $(P::$d_variant => stringify!($d_variant),)*
                $(P::$h_variant => stringify!($h_variant),)*
            }
        }
    };
}

property_paths! {
    advertised {

        FrameBounds => "frameBounds" : bounds().idml(idml![attr(TextFrame | Rectangle | Oval | GraphicLine | Polygon, GeometricBounds)]),
        FrameFillColor => "frameFillColor" : color().idml(idml![attr(TextFrame | Rectangle | Oval | Polygon | ObjectStyle, FillColor)]),
        FrameStrokeColor => "frameStrokeColor" : color().idml(idml![attr(TextFrame | Rectangle | Oval | GraphicLine | Polygon | ObjectStyle, StrokeColor)]),
        FrameStrokeWeight => "frameStrokeWeight" : length_pos().default_num(1.0).idml(idml![attr(TextFrame | Rectangle | Oval | GraphicLine | Polygon | ObjectStyle, StrokeWeight)]),
        FrameOpacity => "frameOpacity" : pct().default_num(100.0).idml(idml![attr(BlendingSetting, Opacity)]),
        FrameTransform => "frameTransform" : transform().idml(idml![attr(TextFrame | Rectangle | Oval | GraphicLine | Polygon | Group, ItemTransform)]),
        ImageContentTransform => "imageContentTransform" : transform().idml(idml![attr(Image, ItemTransform)]),
        // Engine ADR 1393 — the picture's turn, as `frameRotationAngle` is
        // the frame's: the transform above, decomposed; a write turns it
        // about the centre of the frame's box.
        ImageContentRotationAngle => "imageContentRotationAngle" : deg(),
        FramePathPoint => "framePathPoint" : operation("PathPoint", Wire::PathPoint),
        PathPointInsert => "pathPointInsert" : operation("PathPointInsert", Wire::PathPointInsert),
        PathPointRemove => "pathPointRemove" : operation("PathPointRemove", Wire::PathPointRemove),
        PathPointCurveType => "pathPointCurveType" : operation("PathPointCurveType", Wire::PathPointCurveType),
        // NO layer* PATHS HERE, deliberately (C-33, 2026-08-07). They were
        // listed and projected into `settable_paths`, and NOTHING COULD USE
        // THEM: `ElementId` has no Layer variant, `id_grammar()` publishes
        // no layer address form, and `parse_element_id` cannot produce one —
        // so `paged.set("layer:ua", "layerVisible", false)` never parsed. A
        // layer's flags ARE mutable, through the seven dedicated `Layer*`
        // mutations, which is a different lane and is where they belong.
        //
        // This mattered beyond tidiness: docs.paged.media and the plugin SDK
        // both GENERATE from this catalog, so the false claim propagated to
        // every consumer that trusted it. `every_settable_path_is_addressable`
        // below now fails if this comes back.
        CharacterFontSize => "characterFontSize" : length().range(0.1, 1296.0).default_num(12.0).idml(idml![attr(CharacterStyleRange | ParagraphStyle | CharacterStyle, PointSize)]),
        CharacterLeading => "characterLeading" : length().min(0.0).idml(idml![attr(CharacterStyleRange | ParagraphStyle | CharacterStyle, Leading), child(CharacterStyleRange | ParagraphStyle | CharacterStyle, Leading)]),
        CharacterTracking => "characterTracking" : number().range(-1000.0, 10000.0).default_num(0.0).idml(idml![attr(CharacterStyleRange | ParagraphStyle | CharacterStyle, Tracking)]),
        CharacterFillColor => "characterFillColor" : color().idml(idml![attr(CharacterStyleRange | ParagraphStyle | CharacterStyle, FillColor)]),
        CharacterStrokeColor => "characterStrokeColor" : color().idml(idml![attr(CharacterStyleRange | ParagraphStyle | CharacterStyle, StrokeColor)]),
        CharacterStrokeWeight => "characterStrokeWeight" : length_pos().idml(idml![attr(CharacterStyleRange | ParagraphStyle | CharacterStyle, StrokeWeight)]),
        ParagraphSpaceBefore => "paragraphSpaceBefore" : length().default_num(0.0).idml(idml![attr(ParagraphStyleRange | ParagraphStyle, SpaceBefore)]),
        ParagraphSpaceAfter => "paragraphSpaceAfter" : length().default_num(0.0).idml(idml![attr(ParagraphStyleRange | ParagraphStyle, SpaceAfter)]),
        ParagraphFirstLineIndent => "paragraphFirstLineIndent" : length().default_num(0.0).idml(idml![attr(ParagraphStyleRange | ParagraphStyle, FirstLineIndent)]),
        AppliedParagraphStyle => "appliedParagraphStyle" : reference(RefKind::ParagraphStyle).idml(idml![attr(ParagraphStyleRange, AppliedParagraphStyle)]),
        AppliedCharacterStyle => "appliedCharacterStyle" : reference(RefKind::CharacterStyle).idml(idml![attr(CharacterStyleRange, AppliedCharacterStyle)]),
        AppliedObjectStyle => "appliedObjectStyle" : reference(RefKind::ObjectStyle).idml(idml![attr(TextFrame | Rectangle | Oval | GraphicLine | Polygon, AppliedObjectStyle)]),
        // C-35 (v62) — WHICH LAYER an item is on. Note the contrast with
        // the `layer*` paths refused just above: those addressed a LAYER,
        // which has no `ElementId` form, so nothing could name the target.
        // This one addresses the PAGE ITEM (`rectangle:u12`, `textFrame:u7`
        // — forms `id_grammar()` already publishes) and merely carries a
        // layer self_id as its value, so it is addressable and passes
        // `every_settable_path_is_addressable`.
        ItemLayer => "itemLayer" : reference(RefKind::Layer).idml(idml![attr(TextFrame | Rectangle | Oval | GraphicLine | Polygon, ItemLayer)]),
        AppliedCellStyle => "appliedCellStyle" : reference(RefKind::CellStyle).idml(idml![attr(Cell, AppliedCellStyle)]),
        AppliedTableStyle => "appliedTableStyle" : reference(RefKind::TableStyle).idml(idml![attr(Table, AppliedTableStyle)]),
        AppliedConditions => "appliedConditions" : reference(RefKind::Condition).idml(idml![attr(CharacterStyleRange, AppliedConditions)]),
        FrameInsetSpacing => "frameInsetSpacing" : bounds().idml(idml![child(TextFramePreference, InsetSpacing), attr(TextFramePreference, InsetSpacing)]),
        ParagraphJustification => "paragraphJustification" : enum_(JUSTIFICATION).default_text("LeftAlign").idml(idml![attr(ParagraphStyleRange | ParagraphStyle, Justification)]),
        ParagraphStylePdfExportTag => "paragraphStylePdfExportTag" : text(),
        ParagraphStyleNextStyle => "paragraphStyleNextStyle" : reference(RefKind::ParagraphStyle).idml(idml![attr(ParagraphStyle, NextStyle)]),
        ParagraphAppliedNumberingList => "paragraphAppliedNumberingList" : reference(RefKind::NumberingList).idml(idml![attr(ParagraphStyleRange | ParagraphStyle, AppliedNumberingList), child(ParagraphStyleRange | ParagraphStyle, AppliedNumberingList)]),
        FrameStrokeEndCap => "frameStrokeEndCap" : enum_(END_CAPS).default_text("ButtEndCap").idml(idml![attr(Rectangle | Oval | GraphicLine | Polygon, EndCap)]),
        FrameStrokeStartArrowhead => "frameStrokeStartArrowhead" : enum_(ARROWHEADS).default_text("None").idml(idml![attr(GraphicLine | Polygon, LeftLineEnd)]),
        FrameStrokeEndArrowhead => "frameStrokeEndArrowhead" : enum_(ARROWHEADS).default_text("None").idml(idml![attr(GraphicLine | Polygon, RightLineEnd)]),
        FrameTextWrapMode => "frameTextWrapMode" : enum_(TEXT_WRAP_MODES).default_text("None").idml(idml![attr(TextWrapPreference, TextWrapMode)]),
        FrameTextWrapOffsets => "frameTextWrapOffsets" : bounds(),
        FrameTextWrapContourType => "frameTextWrapContourType" : enum_(CONTOUR_TYPES).idml(idml![attr(ContourOption, ContourType)]),
        FrameTextWrapContourIncludeInside => "frameTextWrapContourIncludeInside" : bool_().default_bool(false).idml(idml![attr(ContourOption, IncludeInsideEdges)]),
        FrameTextWrapSide => "frameTextWrapSide" : enum_(TEXT_WRAP_SIDES).default_text("BothSides").idml(idml![attr(TextWrapPreference, TextWrapSide)]),
        FrameFittingCrops => "frameFittingCrops" : bounds(),
        FrameFittingType => "frameFittingType" : enum_(FITTING).default_text("None").idml(idml![attr(FrameFittingOption, FittingOnEmptyFrame)]),
        FrameDropShadow => "frameDropShadow" : bool_().default_bool(false),
        FrameDropShadowMode => "frameDropShadowMode" : enum_(DROP_SHADOW_MODES).idml(idml![attr(DropShadowSetting, Mode)]),
        FrameDropShadowXOffset => "frameDropShadowXOffset" : length().idml(idml![attr(DropShadowSetting, XOffset)]),
        FrameDropShadowYOffset => "frameDropShadowYOffset" : length().idml(idml![attr(DropShadowSetting, YOffset)]),
        FrameDropShadowSize => "frameDropShadowSize" : length_pos().idml(idml![attr(DropShadowSetting, Size)]),
        FrameDropShadowOpacity => "frameDropShadowOpacity" : pct().default_num(75.0).idml(idml![attr(DropShadowSetting, Opacity)]),
        FrameDropShadowColor => "frameDropShadowColor" : color().idml(idml![attr(DropShadowSetting, EffectColor)]),
        FramePath => "framePath" : structure("FramePath", Wire::FramePath).required(),
        FrameFillTint => "frameFillTint" : pct().default_num(100.0).idml(idml![attr(TextFrame | Rectangle | Oval | Polygon | ObjectStyle, FillTint)]),
        FrameNonprinting => "frameNonprinting" : bool_().default_bool(false).idml(idml![attr(TextFrame | Rectangle | Oval | Polygon | GraphicLine, Nonprinting)]),
        FrameGradientFillAngle => "frameGradientFillAngle" : deg().idml(idml![attr(TextFrame | Rectangle | Oval | Polygon, GradientFillAngle)]),
        FrameGradientFillLength => "frameGradientFillLength" : length_pos().idml(idml![attr(TextFrame | Rectangle | Oval | Polygon, GradientFillLength)]),
        FrameGradientStrokeAngle => "frameGradientStrokeAngle" : deg().idml(idml![attr(TextFrame | Rectangle | Oval | Polygon, GradientStrokeAngle)]),
        FrameGradientStrokeLength => "frameGradientStrokeLength" : length_pos().idml(idml![attr(TextFrame | Rectangle | Oval | Polygon, GradientStrokeLength)]),
        TextFrameColumnCount => "textFrameColumnCount" : count().range(1.0, 40.0).default_num(1.0).idml(idml![attr(TextFramePreference, TextColumnCount)]),
        TextFrameColumnGutter => "textFrameColumnGutter" : length_pos().default_num(12.0).idml(idml![attr(TextFramePreference, TextColumnGutter)]),
        TextFrameColumnBalance => "textFrameColumnBalance" : bool_().default_bool(false).idml(idml![attr(TextFramePreference, VerticalBalanceColumns)]),
        TextFrameVerticalJustification => "textFrameVerticalJustification" : enum_(VERTICAL_JUSTIFICATION).default_text("TopAlign").idml(idml![attr(TextFramePreference, VerticalJustification)]),
        TextFrameAutoSizing => "textFrameAutoSizing" : enum_(AUTO_SIZING).default_text("Off").idml(idml![attr(TextFramePreference, AutoSizingType)]),
        TextFrameFirstBaseline => "textFrameFirstBaseline" : enum_(FIRST_BASELINE).default_text("AscentOffset").idml(idml![attr(TextFramePreference, FirstBaselineOffset)]),
        TextWrapInvert => "frameTextWrapInvert" : bool_().default_bool(false).idml(idml![attr(TextWrapPreference, Inverse)]),
        FrameFittingReferencePoint => "frameFittingReferencePoint" : enum_(ANCHOR_POINTS).default_text("CenterAnchor").idml(idml![attr(FrameFittingOption, FittingAlignment)]),
        FrameAutoFit => "frameAutoFit" : bool_().default_bool(false).idml(idml![attr(FrameFittingOption, AutoFit)]),
        // Engine ADR 1003 — the page of a placed PDF the frame shows.
        FramePdfPage => "framePdfPage" : count().min(1.0).default_num(1.0).idml(idml![attr(PDFAttribute, PageNumber)]),
        // Engine ADR 1006 — the outline's fill rule; IDML has no attribute.
        FrameFillRule => "frameFillRule" : enum_(FILL_RULES).default_text("NonZero"),
        // Engine ADR 1037 — the placed picture's filter stack; IDML has none
        // (the export keeps it in a label and reports it).
        FrameImageAdjustments => "frameImageAdjustments" : list_of("RasterOp", Wire::ImageAdjustments),
        // Engine ADR 1027 — the medium a frame is a movie or sound of; IDML has
        // none here (the export keeps it in a label and reports it).
        FrameMedia => "frameMedia" : structure("MediaItem", Wire::Media),
        // Engine ADR 1007 — how a gradient stroke maps onto the stroke; IDML has no attribute.
        FrameGradientStrokeMode => "frameGradientStrokeMode" : enum_(STROKE_GRADIENT_MODES).default_text("Within"),
        // Engine ADRs 1007 and 1031 — the gradient fill's start, `[x, y]` in inner coordinates ([] = default).
        FrameGradientFillStart => "frameGradientFillStart" : lengths().idml(idml![attr(TextFrame | Rectangle | Oval | Polygon, GradientFillStart)]),
        // Engine ADR 1047 — live shapes; IDML has none (the outline is written, the parameters ride a label).
        FrameShapeSides => "frameShapeSides" : count().range(3.0, 100.0),
        FrameShapeStarInset => "frameShapeStarInset" : pct().range(0.0, 99.0).default_num(0.0),
        FrameShapePieStart => "frameShapePieStart" : deg().default_num(0.0),
        FrameShapePieEnd => "frameShapePieEnd" : deg().default_num(360.0),
        // Engine ADR 1096 — presets; IDML has none (the outline is written, the preset rides a label).
        FrameShapePreset => "frameShapePreset" : text(),
        FrameShapePresetAdjust => "frameShapePresetAdjust" : text(),
        FrameShapePresetHandle => "frameShapePresetHandle" : operation("PathPoint", Wire::PathPoint),
        FrameShapePresetText => "frameShapePresetText" : text(),
        // Engine ADR 1093, amendment 2 — Office's line ends; IDML writes the nearest InDesign arrowhead.
        FrameStrokeStartOfficeHead => "frameStrokeStartOfficeHead" : text(),
        FrameStrokeEndOfficeHead => "frameStrokeEndOfficeHead" : text(),
        // Engine ADR 1048 — the native mesh fill (no IDML attribute: a
        // label carries it through an IDML round trip).
        FrameFillMesh => "frameFillMesh" : structure("MeshFillSpec", Wire::FillMesh),
        // Engine ADR 1041 — the frame's own placement of a pattern paint
        // (no IDML attribute: the pattern label carries it).
        FramePatternTransform => "framePatternTransform" : transform(),
        FrameStrokeType => "frameStrokeType" : enum_open(STROKE_TYPES).idml(idml![attr(TextFrame | Rectangle | Oval | GraphicLine | Polygon, StrokeType)]),
        FrameStrokeJoin => "frameStrokeJoin" : enum_(END_JOINS).default_text("MiterEndJoin").idml(idml![attr(Rectangle | GraphicLine | Polygon, EndJoin)]),
        FrameStrokeMiterLimit => "frameStrokeMiterLimit" : number().range(1.0, 500.0).default_num(4.0).idml(idml![attr(Rectangle | GraphicLine | Polygon, MiterLimit)]),
        FrameStrokeAlignment => "frameStrokeAlignment" : enum_(STROKE_ALIGNMENT).default_text("CenterAlignment").idml(idml![attr(TextFrame | Rectangle | Oval | Polygon, StrokeAlignment)]),
        FrameStrokeGapColor => "frameStrokeGapColor" : color().idml(idml![attr(TextFrame | Rectangle | Oval | GraphicLine | Polygon, GapColor)]),
        FrameStrokeGapTint => "frameStrokeGapTint" : pct().default_num(100.0).idml(idml![attr(TextFrame | Rectangle | Oval | GraphicLine | Polygon, GapTint)]),
        FrameStrokeDashArray => "frameStrokeDashArray" : lengths().idml(idml![attr(TextFrame | Rectangle | Oval | GraphicLine | Polygon, StrokeDashAndGap)]),
        FrameCornerOptionTopLeft => "frameCornerOptionTopLeft" : enum_(CORNER_OPTIONS).default_text("None").idml(idml![attr(TextFrame | Rectangle | Oval | GraphicLine | Polygon | Group, TopLeftCornerOption)]),
        FrameCornerOptionTopRight => "frameCornerOptionTopRight" : enum_(CORNER_OPTIONS).default_text("None").idml(idml![attr(TextFrame | Rectangle | Oval | GraphicLine | Polygon | Group, TopRightCornerOption)]),
        FrameCornerOptionBottomLeft => "frameCornerOptionBottomLeft" : enum_(CORNER_OPTIONS).default_text("None").idml(idml![attr(TextFrame | Rectangle | Oval | GraphicLine | Polygon | Group, BottomLeftCornerOption)]),
        FrameCornerOptionBottomRight => "frameCornerOptionBottomRight" : enum_(CORNER_OPTIONS).default_text("None").idml(idml![attr(TextFrame | Rectangle | Oval | GraphicLine | Polygon | Group, BottomRightCornerOption)]),
        FrameCornerRadiusTopLeft => "frameCornerRadiusTopLeft" : length_pos().default_num(12.0).idml(idml![attr(TextFrame | Rectangle | Oval | GraphicLine | Polygon | Group, TopLeftCornerRadius)]),
        FrameCornerRadiusTopRight => "frameCornerRadiusTopRight" : length_pos().default_num(12.0).idml(idml![attr(TextFrame | Rectangle | Oval | GraphicLine | Polygon | Group, TopRightCornerRadius)]),
        FrameCornerRadiusBottomLeft => "frameCornerRadiusBottomLeft" : length_pos().default_num(12.0).idml(idml![attr(TextFrame | Rectangle | Oval | GraphicLine | Polygon | Group, BottomLeftCornerRadius)]),
        FrameCornerRadiusBottomRight => "frameCornerRadiusBottomRight" : length_pos().default_num(12.0).idml(idml![attr(TextFrame | Rectangle | Oval | GraphicLine | Polygon | Group, BottomRightCornerRadius)]),
        FrameRotationAngle => "frameRotationAngle" : deg().default_num(0.0),
        FrameScaleX => "frameScaleX" : number().default_num(100.0).wire(Wire::Length),
        FrameScaleY => "frameScaleY" : number().default_num(100.0).wire(Wire::Length),
        FrameFlipH => "frameFlipH" : bool_().default_bool(false),
        FrameFlipV => "frameFlipV" : bool_().default_bool(false),
        FrameOverprintFill => "frameOverprintFill" : bool_().default_bool(false).idml(idml![attr(TextFrame | Rectangle | Oval | Polygon, OverprintFill)]),
        FrameOverprintStroke => "frameOverprintStroke" : bool_().default_bool(false).idml(idml![attr(TextFrame | Rectangle | Oval | GraphicLine | Polygon, OverprintStroke)]),
        FrameInnerShadowEnabled => "frameInnerShadow" : bool_().default_bool(false).idml(idml![attr(InnerShadowSetting, Applied)]),
        FrameInnerShadowBlendMode => "frameInnerShadowBlendMode" : enum_(BLEND_MODES).idml(idml![attr(InnerShadowSetting, BlendMode)]),
        FrameInnerShadowColor => "frameInnerShadowColor" : color().idml(idml![attr(InnerShadowSetting, EffectColor)]),
        FrameInnerShadowOpacity => "frameInnerShadowOpacity" : pct().idml(idml![attr(InnerShadowSetting, Opacity)]),
        FrameInnerShadowAngle => "frameInnerShadowAngle" : deg().idml(idml![attr(InnerShadowSetting, Angle)]),
        FrameInnerShadowDistance => "frameInnerShadowDistance" : length_pos().idml(idml![attr(InnerShadowSetting, Distance)]),
        FrameInnerShadowSize => "frameInnerShadowSize" : length_pos().idml(idml![attr(InnerShadowSetting, Size)]),
        FrameInnerShadowChoke => "frameInnerShadowChoke" : pct().idml(idml![attr(InnerShadowSetting, ChokeAmount)]),
        FrameInnerShadowNoise => "frameInnerShadowNoise" : pct().idml(idml![attr(InnerShadowSetting, Noise)]),
        FrameOuterGlowEnabled => "frameOuterGlow" : bool_().default_bool(false).idml(idml![attr(OuterGlowSetting, Applied)]),
        FrameOuterGlowBlendMode => "frameOuterGlowBlendMode" : enum_(BLEND_MODES).idml(idml![attr(OuterGlowSetting, BlendMode)]),
        FrameOuterGlowColor => "frameOuterGlowColor" : color().idml(idml![attr(OuterGlowSetting, EffectColor)]),
        FrameOuterGlowOpacity => "frameOuterGlowOpacity" : pct().idml(idml![attr(OuterGlowSetting, Opacity)]),
        FrameOuterGlowSpread => "frameOuterGlowSpread" : pct().idml(idml![attr(OuterGlowSetting, Spread)]),
        FrameOuterGlowSize => "frameOuterGlowSize" : length_pos().idml(idml![attr(OuterGlowSetting, Size)]),
        FrameOuterGlowNoise => "frameOuterGlowNoise" : pct().idml(idml![attr(OuterGlowSetting, Noise)]),
        FrameInnerGlowEnabled => "frameInnerGlow" : bool_().default_bool(false).idml(idml![attr(InnerGlowSetting, Applied)]),
        FrameInnerGlowBlendMode => "frameInnerGlowBlendMode" : enum_(BLEND_MODES).idml(idml![attr(InnerGlowSetting, BlendMode)]),
        FrameInnerGlowColor => "frameInnerGlowColor" : color().idml(idml![attr(InnerGlowSetting, EffectColor)]),
        FrameInnerGlowOpacity => "frameInnerGlowOpacity" : pct().idml(idml![attr(InnerGlowSetting, Opacity)]),
        FrameInnerGlowChoke => "frameInnerGlowChoke" : pct().idml(idml![attr(InnerGlowSetting, Spread)]),
        FrameInnerGlowSize => "frameInnerGlowSize" : length_pos().idml(idml![attr(InnerGlowSetting, Size)]),
        FrameInnerGlowSource => "frameInnerGlowSource" : enum_(GLOW_SOURCES).idml(idml![attr(InnerGlowSetting, Source)]),
        FrameInnerGlowNoise => "frameInnerGlowNoise" : pct().idml(idml![attr(InnerGlowSetting, Noise)]),
        FrameBevelEnabled => "frameBevel" : bool_().default_bool(false).idml(idml![attr(BevelAndEmbossSetting, Applied)]),
        FrameBevelStyle => "frameBevelStyle" : enum_(BEVEL_STYLES).idml(idml![attr(BevelAndEmbossSetting, Style)]),
        FrameBevelTechnique => "frameBevelTechnique" : enum_(BEVEL_TECHNIQUES).idml(idml![attr(BevelAndEmbossSetting, Technique)]),
        FrameBevelDepth => "frameBevelDepth" : pct().range(1.0, 1000.0).idml(idml![attr(BevelAndEmbossSetting, Depth)]),
        FrameBevelDirection => "frameBevelDirection" : enum_(BEVEL_DIRECTIONS).idml(idml![attr(BevelAndEmbossSetting, Direction)]),
        FrameBevelSize => "frameBevelSize" : length_pos().idml(idml![attr(BevelAndEmbossSetting, Size)]),
        FrameBevelSoften => "frameBevelSoften" : length_pos().idml(idml![attr(BevelAndEmbossSetting, Soften)]),
        FrameBevelAngle => "frameBevelAngle" : deg().idml(idml![attr(BevelAndEmbossSetting, Angle)]),
        FrameBevelAltitude => "frameBevelAltitude" : deg().idml(idml![attr(BevelAndEmbossSetting, Altitude)]),
        FrameBevelHighlightColor => "frameBevelHighlightColor" : color().idml(idml![attr(BevelAndEmbossSetting, HighlightColor)]),
        FrameBevelShadowColor => "frameBevelShadowColor" : color().idml(idml![attr(BevelAndEmbossSetting, ShadowColor)]),
        FrameBevelHighlightOpacity => "frameBevelHighlightOpacity" : pct().idml(idml![attr(BevelAndEmbossSetting, HighlightOpacity)]),
        FrameBevelShadowOpacity => "frameBevelShadowOpacity" : pct().idml(idml![attr(BevelAndEmbossSetting, ShadowOpacity)]),
        FrameSatinEnabled => "frameSatin" : bool_().default_bool(false).idml(idml![attr(SatinSetting, Applied)]),
        FrameSatinBlendMode => "frameSatinBlendMode" : enum_(BLEND_MODES).idml(idml![attr(SatinSetting, BlendMode)]),
        FrameSatinColor => "frameSatinColor" : color().idml(idml![attr(SatinSetting, EffectColor)]),
        FrameSatinOpacity => "frameSatinOpacity" : pct().idml(idml![attr(SatinSetting, Opacity)]),
        FrameSatinAngle => "frameSatinAngle" : deg().idml(idml![attr(SatinSetting, Angle)]),
        FrameSatinDistance => "frameSatinDistance" : length_pos().idml(idml![attr(SatinSetting, Distance)]),
        FrameSatinSize => "frameSatinSize" : length_pos().idml(idml![attr(SatinSetting, Size)]),
        FrameSatinInvert => "frameSatinInvert" : bool_().default_bool(false).idml(idml![attr(SatinSetting, InvertEffect)]),
        FrameFeatherEnabled => "frameFeather" : bool_().default_bool(false),
        FrameFeatherWidth => "frameFeatherWidth" : length_pos().idml(idml![attr(FeatherSetting, Width)]),
        FrameFeatherCornerType => "frameFeatherCornerType" : enum_(FEATHER_CORNERS).idml(idml![attr(FeatherSetting, CornerType)]),
        FrameFeatherNoise => "frameFeatherNoise" : pct().idml(idml![attr(FeatherSetting, Noise)]),
        FrameFeatherChoke => "frameFeatherChoke" : pct().idml(idml![attr(FeatherSetting, ChokeAmount)]),
        FrameDirectionalFeatherEnabled => "frameDirectionalFeather" : bool_().default_bool(false).idml(idml![attr(DirectionalFeatherSetting, Applied)]),
        FrameDirectionalFeatherLeftWidth => "frameDirectionalFeatherLeftWidth" : length_pos().idml(idml![attr(DirectionalFeatherSetting, LeftWidth)]),
        FrameDirectionalFeatherRightWidth => "frameDirectionalFeatherRightWidth" : length_pos().idml(idml![attr(DirectionalFeatherSetting, RightWidth)]),
        FrameDirectionalFeatherTopWidth => "frameDirectionalFeatherTopWidth" : length_pos().idml(idml![attr(DirectionalFeatherSetting, TopWidth)]),
        FrameDirectionalFeatherBottomWidth => "frameDirectionalFeatherBottomWidth" : length_pos().idml(idml![attr(DirectionalFeatherSetting, BottomWidth)]),
        FrameDirectionalFeatherAngle => "frameDirectionalFeatherAngle" : deg().idml(idml![attr(DirectionalFeatherSetting, Angle)]),
        FrameDirectionalFeatherNoise => "frameDirectionalFeatherNoise" : pct().idml(idml![attr(DirectionalFeatherSetting, Noise)]),
        FrameDirectionalFeatherChoke => "frameDirectionalFeatherChoke" : pct().idml(idml![attr(DirectionalFeatherSetting, ChokeAmount)]),
        FrameBlendMode => "frameBlendMode" : enum_(BLEND_MODES).default_text("Normal").idml(idml![attr(BlendingSetting, BlendMode)]),
        // R-10 — the fill, stroke and content targets (the `<BlendingSetting>`
        // under `<Fill|Stroke|ContentTransparencySetting>`, a picture's under
        // its `<Image>`), and how a group's members composite.
        FrameFillOpacity => "frameFillOpacity" : pct().default_num(100.0).idml(idml![attr(BlendingSetting, Opacity)]),
        FrameFillBlendMode => "frameFillBlendMode" : enum_(BLEND_MODES).default_text("Normal").idml(idml![attr(BlendingSetting, BlendMode)]),
        FrameStrokeOpacity => "frameStrokeOpacity" : pct().default_num(100.0).idml(idml![attr(BlendingSetting, Opacity)]),
        FrameStrokeBlendMode => "frameStrokeBlendMode" : enum_(BLEND_MODES).default_text("Normal").idml(idml![attr(BlendingSetting, BlendMode)]),
        FrameContentOpacity => "frameContentOpacity" : pct().default_num(100.0).idml(idml![attr(BlendingSetting, Opacity)]),
        FrameContentBlendMode => "frameContentBlendMode" : enum_(BLEND_MODES).default_text("Normal").idml(idml![attr(BlendingSetting, BlendMode)]),
        GroupIsolateBlending => "groupIsolateBlending" : bool_().default_bool(false).idml(idml![attr(BlendingSetting, IsolateBlending)]),
        GroupKnockout => "groupKnockout" : bool_().default_bool(false).idml(idml![attr(BlendingSetting, KnockoutGroup)]),
        GroupClip => "groupClip" : bool_().default_bool(false),
        // Engine ADR 1042 — a group's vector effects (Pathfinder and the rest).
        GroupEffectStack => "groupEffectStack" : list_of("EffectEntrySpec", Wire::EffectStack),
        // Engine ADR 1039 — a symbol instance's tint `[r, g, b, amount]`
        // and 9-slice guides `[left, top, right, bottom]`; `[]` clears.
        // Native: IDML has no symbol (the writer expands instances).
        SymbolInstanceTint => "symbolInstanceTint" : lengths(),
        SymbolInstanceNineSlice => "symbolInstanceNineSlice" : lengths(),
        // Draw ADR 365 — the symbol an instance draws (Replace Symbol).
        SymbolInstanceSymbol => "symbolInstanceSymbol" : text(),
        // R-11 — the drop shadow's remaining attributes.
        FrameDropShadowBlendMode => "frameDropShadowBlendMode" : enum_(BLEND_MODES).default_text("Multiply").idml(idml![attr(DropShadowSetting, BlendMode)]),
        FrameDropShadowSpread => "frameDropShadowSpread" : pct().default_num(0.0).idml(idml![attr(DropShadowSetting, Spread)]),
        FrameDropShadowNoise => "frameDropShadowNoise" : pct().default_num(0.0).idml(idml![attr(DropShadowSetting, Noise)]),
        FrameDropShadowKnockedOut => "frameDropShadowKnockedOut" : bool_().default_bool(true).idml(idml![attr(DropShadowSetting, KnockedOut)]),
        FrameDropShadowUseGlobalLight => "frameDropShadowUseGlobalLight" : bool_().default_bool(false).idml(idml![attr(DropShadowSetting, UseGlobalLight)]),
        // W0.4 — the seventh frame effect. Its six siblings were
        // advertised and it was not, under "no recorded reason"; the
        // apply arm takes the same node kinds as the others and the
        // bridge already encodes its spec. PROMOTED 2026-09-09.
        FrameGradientFeather => "frameGradientFeather" : structure("GradientFeatherSpec", Wire::GradientFeather),
        // Engine ADR 1008 — the ordered effect stack per target.
        FrameEffectStack => "frameEffectStack" : list_of("EffectEntrySpec", Wire::EffectStack),
        FrameFillEffectStack => "frameFillEffectStack" : list_of("EffectEntrySpec", Wire::EffectStack),
        FrameStrokeEffectStack => "frameStrokeEffectStack" : list_of("EffectEntrySpec", Wire::EffectStack),
        FrameContentEffectStack => "frameContentEffectStack" : list_of("EffectEntrySpec", Wire::EffectStack),
        // Engine ADR 1043 — native appearance: the whole layer list, and
        // one layer by index.
        FrameAppearance => "frameAppearance" : list_of("PaintLayerSpec", Wire::Appearance),
        FrameAppearanceLayer => "frameAppearanceLayer" : operation("AppearanceLayerSpec", Wire::AppearanceLayer),
        CellFillColor => "cellFillColor" : color().idml(idml![attr(Cell | CellStyle, FillColor)]),
        CellFillTint => "cellFillTint" : pct().default_num(100.0).idml(idml![attr(Cell | CellStyle, FillTint)]),
        CellInsetTop => "cellInsetTop" : length_pos().idml(idml![attr(Cell, TextTopInset)]),
        CellInsetLeft => "cellInsetLeft" : length_pos().idml(idml![attr(Cell, TextLeftInset)]),
        CellInsetBottom => "cellInsetBottom" : length_pos().idml(idml![attr(Cell, TextBottomInset)]),
        CellInsetRight => "cellInsetRight" : length_pos().idml(idml![attr(Cell, TextRightInset)]),
        CellVerticalJustification => "cellVerticalJustification" : enum_(VERTICAL_JUSTIFICATION).default_text("TopAlign").idml(idml![attr(Cell | CellStyle, VerticalJustification)]),
        CellTopEdgeStrokeColor => "cellTopEdgeStrokeColor" : color().idml(idml![attr(Cell | CellStyle, TopEdgeStrokeColor)]),
        CellTopEdgeStrokeWeight => "cellTopEdgeStrokeWeight" : length_pos().idml(idml![attr(Cell | CellStyle, TopEdgeStrokeWeight)]),
        CellTopEdgeStrokeTint => "cellTopEdgeStrokeTint" : pct().default_num(100.0).idml(idml![attr(Cell, TopEdgeStrokeTint)]),
        CellBottomEdgeStrokeColor => "cellBottomEdgeStrokeColor" : color().idml(idml![attr(Cell | CellStyle, BottomEdgeStrokeColor)]),
        CellBottomEdgeStrokeWeight => "cellBottomEdgeStrokeWeight" : length_pos().idml(idml![attr(Cell | CellStyle, BottomEdgeStrokeWeight)]),
        CellBottomEdgeStrokeTint => "cellBottomEdgeStrokeTint" : pct().default_num(100.0).idml(idml![attr(Cell, BottomEdgeStrokeTint)]),
        CellLeftEdgeStrokeColor => "cellLeftEdgeStrokeColor" : color().idml(idml![attr(Cell | CellStyle, LeftEdgeStrokeColor)]),
        CellLeftEdgeStrokeWeight => "cellLeftEdgeStrokeWeight" : length_pos().idml(idml![attr(Cell | CellStyle, LeftEdgeStrokeWeight)]),
        CellLeftEdgeStrokeTint => "cellLeftEdgeStrokeTint" : pct().default_num(100.0).idml(idml![attr(Cell, LeftEdgeStrokeTint)]),
        CellRightEdgeStrokeColor => "cellRightEdgeStrokeColor" : color().idml(idml![attr(Cell | CellStyle, RightEdgeStrokeColor)]),
        CellRightEdgeStrokeWeight => "cellRightEdgeStrokeWeight" : length_pos().idml(idml![attr(Cell | CellStyle, RightEdgeStrokeWeight)]),
        CellRightEdgeStrokeTint => "cellRightEdgeStrokeTint" : pct().default_num(100.0).idml(idml![attr(Cell, RightEdgeStrokeTint)]),
        // ADR 175 — a row's own options, written through any of its cells.
        RowStartRow => "rowStartRow" : enum_(START_PARAGRAPH).default_text("Anywhere").idml(idml![attr(Row, StartRow)]),
        RowKeepWithNext => "rowKeepWithNext" : bool_().default_bool(false).idml(idml![attr(Row, KeepWithNextRow)]),
        PluginMetadata => "pluginMetadata" : structure("PluginMetadata", Wire::PluginMetadata).required(),
        AnchoredPosition => "anchoredPosition" : enum_(ANCHORED_POSITIONS).default_text("InlinePosition").idml(idml![attr(AnchoredObjectSetting, AnchoredPosition)]),
        AnchorPoint => "anchorPoint" : enum_(ANCHOR_POINTS).idml(idml![attr(AnchoredObjectSetting, AnchorPoint)]),
        AnchoredXOffset => "anchoredXOffset" : length().default_num(0.0).idml(idml![attr(AnchoredObjectSetting, AnchorXoffset)]),
        AnchoredYOffset => "anchoredYOffset" : length().default_num(0.0).idml(idml![attr(AnchoredObjectSetting, AnchorYoffset)]),
        AnchoredHorizontalReference => "anchoredHorizontalReference" : text().idml(idml![attr(AnchoredObjectSetting, HorizontalReferencePoint)]),
        AnchoredVerticalReference => "anchoredVerticalReference" : text().idml(idml![attr(AnchoredObjectSetting, VerticalReferencePoint)]),
        AnchoredHorizontalAlignment => "anchoredHorizontalAlignment" : text().idml(idml![attr(AnchoredObjectSetting, HorizontalAlignment)]),
        AnchoredVerticalAlignment => "anchoredVerticalAlignment" : text().idml(idml![attr(AnchoredObjectSetting, VerticalAlignment)]),
        AnchoredSpineRelative => "anchoredSpineRelative" : bool_().default_bool(false).idml(idml![attr(AnchoredObjectSetting, SpineRelative)]),
        AnchoredLockPosition => "anchoredLockPosition" : bool_().default_bool(false).idml(idml![attr(AnchoredObjectSetting, LockPosition)]),
        ElementVisible => "elementVisible" : bool_().default_bool(true).idml(idml![attr(TextFrame | Rectangle | Oval | GraphicLine | Polygon, Visible)]),
        ElementLocked => "elementLocked" : bool_().default_bool(false).idml(idml![attr(TextFrame | Rectangle | Oval | GraphicLine | Polygon, Locked)]),

        // W0.1 / W0.2 — the character and paragraph attributes a
        // `storyRange:` address has always been able to set. PROMOTED
        // 2026-09-09: the apply layer routes them through the SAME arm
        // as `characterFontSize` and `paragraphSpaceBefore`, which were
        // advertised all along, and the Boa bridge's `js_value_to_wire`
        // already named every one of them. The only thing stopping a
        // script was that `lookup_path` did not know the name — so
        // `paged.set` answered `false` for the twenty-seven properties a
        // typesetter reaches for first: the font family, the case, the
        // underline, the indents, the drop cap, the tab stops, the
        // hyphenation, the bullets.
        //
        // `paged-script/tests/it/story_range_text_paths.rs` is the probe the
        // old reason asked for: it sets every one of them through
        // `paged.set` and reads it back.
        CharacterFontFamily => "characterFontFamily" : reference(RefKind::Font).idml(idml![attr(CharacterStyleRange | ParagraphStyle | CharacterStyle, AppliedFont), child(CharacterStyleRange | ParagraphStyle | CharacterStyle, AppliedFont)]),
        CharacterFontStyle => "characterFontStyle" : text().idml(idml![attr(CharacterStyleRange | ParagraphStyle | CharacterStyle, FontStyle), child(CharacterStyleRange, FontStyle)]),
        CharacterKerningMethod => "characterKerningMethod" : enum_open(KERNING_METHODS).default_text("Metrics").idml(idml![attr(CharacterStyleRange | CharacterStyle, KerningMethod)]),
        CharacterCase => "characterCase" : enum_(CASES).default_text("Normal").idml(idml![attr(CharacterStyleRange | ParagraphStyle | CharacterStyle, Capitalization)]),
        CharacterPosition => "characterPosition" : enum_(POSITIONS).default_text("Normal").idml(idml![attr(CharacterStyleRange | ParagraphStyle | CharacterStyle, Position)]),
        CharacterLanguage => "characterLanguage" : reference(RefKind::Language).idml(idml![attr(CharacterStyleRange, AppliedLanguage)]),
        CharacterBaselineShift => "characterBaselineShift" : length().default_num(0.0).idml(idml![attr(CharacterStyleRange | ParagraphStyle | CharacterStyle, BaselineShift)]),
        CharacterHorizontalScale => "characterHorizontalScale" : pct().range(1.0, 1000.0).default_num(100.0).idml(idml![attr(CharacterStyleRange, HorizontalScale)]),
        CharacterVerticalScale => "characterVerticalScale" : pct().range(1.0, 1000.0).default_num(100.0).idml(idml![attr(CharacterStyleRange, VerticalScale)]),
        CharacterSkew => "characterSkew" : deg().range(-85.0, 85.0).default_num(0.0).idml(idml![attr(CharacterStyleRange, Skew)]),
        CharacterUnderline => "characterUnderline" : bool_().default_bool(false).idml(idml![attr(CharacterStyleRange | ParagraphStyle | CharacterStyle, Underline)]),
        CharacterStrikethru => "characterStrikethru" : bool_().default_bool(false).idml(idml![attr(CharacterStyleRange | ParagraphStyle | CharacterStyle, StrikeThru)]),
        CharacterNoBreak => "characterNoBreak" : bool_().default_bool(false).idml(idml![attr(CharacterStyleRange | CharacterStyle, NoBreak)]),
        CharacterLigatures => "characterLigatures" : bool_().default_bool(true).idml(idml![attr(CharacterStyleRange | CharacterStyle, Ligatures)]),
        CharacterOtfFeatures => "characterOtfFeatures" : text(),
        CharacterHighlightColor => "characterHighlightColor" : color(),
        // Engine ADR 1397 — the text's fill tint, run by run.
        CharacterFillTint => "characterFillTint" : pct().range(0.0, 100.0).idml(idml![attr(CharacterStyleRange, FillTint)]),
        CharacterHidden => "characterHidden" : bool_().default_bool(false),
        CharacterUnderlineType => "characterUnderlineType" : enum_(UNDERLINE_KINDS).default_text("single").idml(idml![attr(CharacterStyleRange | ParagraphStyle | CharacterStyle, UnderlineType)]),
        CharacterUnderlineColor => "characterUnderlineColor" : color().idml(idml![attr(CharacterStyleRange | ParagraphStyle | CharacterStyle, UnderlineColor)]),
        CharacterDoubleStrikethrough => "characterDoubleStrikethrough" : bool_().default_bool(false).idml(idml![attr(CharacterStyleRange | ParagraphStyle | CharacterStyle, StrikeThroughType)]),
        ParagraphDirection => "paragraphDirection" : enum_(PARAGRAPH_DIRECTIONS).idml(idml![attr(ParagraphStyleRange | ParagraphStyle, ParagraphDirection)]),
        CharacterDirection => "characterDirection" : enum_(CHARACTER_DIRECTIONS).idml(idml![attr(CharacterStyleRange | ParagraphStyle | CharacterStyle, CharacterDirection)]),
        CharacterEastAsianFont => "characterEastAsianFont" : reference(RefKind::Font),
        CharacterComplexFont => "characterComplexFont" : reference(RefKind::Font),
        CharacterComplexFontSize => "characterComplexFontSize" : length().range(0.1, 1296.0),
        CharacterComplexBold => "characterComplexBold" : bool_(),
        CharacterComplexItalic => "characterComplexItalic" : bool_(),
        CharacterComplexScript => "characterComplexScript" : bool_().default_bool(false),
        CharacterFontHint => "characterFontHint" : enum_(FONT_HINTS).default_text("default"),
        CharacterContentControl => "characterContentControl" : text(),
        ParagraphShadingOn => "paragraphShadingOn" : bool_().default_bool(false).idml(idml![attr(ParagraphStyleRange | ParagraphStyle, ParagraphShadingOn)]),
        ParagraphShadingColor => "paragraphShadingColor" : color().idml(idml![attr(ParagraphStyleRange | ParagraphStyle, ParagraphShadingColor)]),
        ParagraphShadingTint => "paragraphShadingTint" : pct().idml(idml![attr(ParagraphStyleRange | ParagraphStyle, ParagraphShadingTint)]),
        ParagraphBorderOn => "paragraphBorderOn" : bool_().default_bool(false).idml(idml![attr(ParagraphStyleRange | ParagraphStyle, ParagraphBorderOn)]),
        ParagraphBorderColor => "paragraphBorderColor" : color().idml(idml![attr(ParagraphStyleRange | ParagraphStyle, ParagraphBorderColor)]),
        ParagraphBorderWeight => "paragraphBorderWeight" : length_pos().idml(idml![attr(ParagraphStyleRange | ParagraphStyle, ParagraphBorderWeight)]),
        ParagraphLeftIndent => "paragraphLeftIndent" : length().default_num(0.0).idml(idml![attr(ParagraphStyleRange | ParagraphStyle, LeftIndent)]),
        ParagraphRightIndent => "paragraphRightIndent" : length().default_num(0.0).idml(idml![attr(ParagraphStyleRange | ParagraphStyle, RightIndent)]),
        ParagraphDropCapCharacters => "paragraphDropCapCharacters" : count().range(0.0, 150.0).default_num(0.0).idml(idml![attr(ParagraphStyleRange, DropCapCharacters)]),
        ParagraphDropCapLines => "paragraphDropCapLines" : count().range(0.0, 25.0).default_num(0.0).idml(idml![attr(ParagraphStyleRange, DropCapLines)]),
        ParagraphHyphenation => "paragraphHyphenation" : bool_().default_bool(true).idml(idml![attr(ParagraphStyleRange | ParagraphStyle, Hyphenation)]),
        ParagraphHyphenationZone => "paragraphHyphenationZone" : length_pos().idml(idml![attr(ParagraphStyleRange | ParagraphStyle, HyphenationZone)]),
        ParagraphKeepLinesTogether => "paragraphKeepLinesTogether" : bool_().default_bool(false).idml(idml![attr(ParagraphStyleRange | ParagraphStyle, KeepLinesTogether)]),
        ParagraphKeepWithNext => "paragraphKeepWithNext" : count().range(0.0, 5.0).default_num(0.0).idml(idml![attr(ParagraphStyleRange | ParagraphStyle, KeepWithNext)]),
        ParagraphKeepAllLinesTogether => "paragraphKeepAllLinesTogether" : bool_().default_bool(false).idml(idml![attr(ParagraphStyleRange | ParagraphStyle, KeepAllLinesTogether)]),
        ParagraphKeepFirstLines => "paragraphKeepFirstLines" : count().range(1.0, 50.0).default_num(2.0).idml(idml![attr(ParagraphStyleRange | ParagraphStyle, KeepFirstLines)]),
        ParagraphKeepLastLines => "paragraphKeepLastLines" : count().range(1.0, 50.0).default_num(2.0).idml(idml![attr(ParagraphStyleRange | ParagraphStyle, KeepLastLines)]),
        ParagraphStartParagraph => "paragraphStartParagraph" : enum_(START_PARAGRAPH).default_text("Anywhere").idml(idml![attr(ParagraphStyleRange | ParagraphStyle, StartParagraph)]),
        ParagraphSpanColumnType => "paragraphSpanColumnType" : enum_(SPAN_COLUMN_TYPE).default_text("SingleColumn").idml(idml![attr(ParagraphStyleRange | ParagraphStyle, SpanColumnType)]),
        ParagraphSpanSplitColumnCount => "paragraphSpanSplitColumnCount" : count().min(1.0).keywords(&["All"]).idml(idml![child(ParagraphStyleRange | ParagraphStyle, SpanSplitColumnCount)]),
        ParagraphSpanColumnMinSpaceBefore => "paragraphSpanColumnMinSpaceBefore" : length_pos().idml(idml![attr(ParagraphStyleRange | ParagraphStyle, SpanColumnMinSpaceBefore)]),
        ParagraphSpanColumnMinSpaceAfter => "paragraphSpanColumnMinSpaceAfter" : length_pos().idml(idml![attr(ParagraphStyleRange | ParagraphStyle, SpanColumnMinSpaceAfter)]),
        ParagraphSplitColumnInsideGutter => "paragraphSplitColumnInsideGutter" : length_pos().idml(idml![attr(ParagraphStyleRange | ParagraphStyle, SplitColumnInsideGutter)]),
        ParagraphSplitColumnOutsideGutter => "paragraphSplitColumnOutsideGutter" : length_pos().idml(idml![attr(ParagraphStyleRange | ParagraphStyle, SplitColumnOutsideGutter)]),
        ParagraphRuleAbove => "paragraphRuleAbove" : structure("ParagraphRuleSpec", Wire::ParagraphRule),
        ParagraphRuleBelow => "paragraphRuleBelow" : structure("ParagraphRuleSpec", Wire::ParagraphRule),
        ParagraphTabStops => "paragraphTabStops" : list_of("TabStopSpec", Wire::TabStops),
        ParagraphListType => "paragraphListType" : enum_(LIST_TYPES).default_text("NoList").idml(idml![attr(ParagraphStyleRange | ParagraphStyle, BulletsAndNumberingListType)]),
        ParagraphBulletCharacter => "paragraphBulletCharacter" : text().idml(idml![child(ParagraphStyleRange | ParagraphStyle, BulletChar)]),
        ParagraphNumberingFormat => "paragraphNumberingFormat" : text().idml(idml![child(ParagraphStyleRange | ParagraphStyle, NumberingFormat), attr(ParagraphStyle, NumberingFormat)]),
        ParagraphBulletsTextAfter => "paragraphBulletsTextAfter" : text().idml(idml![attr(ParagraphStyleRange | ParagraphStyle, BulletsTextAfter), child(ParagraphStyleRange | ParagraphStyle, BulletsTextAfter)]),
        ParagraphNumberingExpression => "paragraphNumberingExpression" : text().idml(idml![attr(ParagraphStyleRange | ParagraphStyle, NumberingExpression), child(ParagraphStyleRange | ParagraphStyle, NumberingExpression)]),
        ParagraphNumberingStartAt => "paragraphNumberingStartAt" : count().min(0.0).idml(idml![attr(ParagraphStyleRange | ParagraphStyle, NumberingStartAt)]),
        ParagraphNumberingContinue => "paragraphNumberingContinue" : bool_().default_bool(true).tristate().idml(idml![attr(ParagraphStyleRange | ParagraphStyle, NumberingContinue)]),
        // ADR 158 — a paragraph's level in a multi-level list.
        ParagraphNumberingLevel => "paragraphNumberingLevel" : count().range(1.0, 9.0).default_num(1.0).idml(idml![attr(ParagraphStyleRange | ParagraphStyle, NumberingLevel)]),
        ParagraphNumberingApplyRestartPolicy => "paragraphNumberingApplyRestartPolicy" : bool_().default_bool(true).tristate().idml(idml![attr(ParagraphStyleRange | ParagraphStyle, NumberingApplyRestartPolicy)]),
        ParagraphBulletsCharacterStyle => "paragraphBulletsCharacterStyle" : reference(RefKind::CharacterStyle).idml(idml![child(ParagraphStyleRange | ParagraphStyle, BulletsCharacterStyle), attr(ParagraphStyle, BulletsCharacterStyle)]),
        ParagraphNumberingCharacterStyle => "paragraphNumberingCharacterStyle" : reference(RefKind::CharacterStyle).idml(idml![child(ParagraphStyleRange | ParagraphStyle, NumberingCharacterStyle), attr(ParagraphStyle, BulletsAndNumberingDigitsCharacterStyle)]),
        // ADR 131/132 — the IDML `Name` of a page item; also the `name`
        // virtual path on frame / group targets.
        ItemName => "itemName" : text().idml(idml![attr(TextFrame | Rectangle | Oval | Polygon | GraphicLine | Group, Name)]),
        // Engine ADR 1532 — what the item shows, in words.
        ItemAltText => "itemAltText" : text().idml(idml![attr(ObjectExportOption, CustomAltText)]),
        ParagraphComposer => "paragraphComposer" : enum_(COMPOSERS).idml(idml![attr(ParagraphStyleRange | ParagraphStyle, Composer)]),
        // ADR 153 — a paragraph's line setting.
        ParagraphAutoLeading => "paragraphAutoLeading" : pct().range(0.0, 500.0).default_num(120.0).idml(idml![attr(ParagraphStyleRange | ParagraphStyle, AutoLeading)]),
        ParagraphSingleWordJustification => "paragraphSingleWordJustification" : enum_(SINGLE_WORD_JUSTIFICATION).default_text("FullyJustified").idml(idml![attr(ParagraphStyleRange | ParagraphStyle, SingleWordJustification)]),
        ParagraphLastLineIndent => "paragraphLastLineIndent" : length().default_num(0.0).idml(idml![attr(ParagraphStyleRange | ParagraphStyle, LastLineIndent)]),
        ParagraphBalanceRaggedLines => "paragraphBalanceRaggedLines" : enum_(BALANCE_RAGGED_LINES).default_text("NoBalancing").idml(idml![child(ParagraphStyleRange | ParagraphStyle, BalanceRaggedLines)]),
    }

    // ADR 132 — paths whose TARGET is not a page item: a layer, a page,
    // the document, a text variable, a style definition. `ElementId`
    // cannot name those, so they are not `paged.set(element, …)` paths
    // and not in `settablePaths`; they are reached through `Mutation::Set`
    // on the address kind named here, and published in `propertySchemas`.
    addressed {
        LayerVisible => "layerVisible" : bool_().default_bool(true).idml(idml![attr(Layer, Visible)]), "layer",
        LayerLocked => "layerLocked" : bool_().default_bool(false).idml(idml![attr(Layer, Locked)]), "layer",
        LayerPrintable => "layerPrintable" : bool_().default_bool(true).idml(idml![attr(Layer, Printable)]), "layer",
        LayerName => "layerName" : text().required().idml(idml![attr(Layer, Name)]), "layer",
        PageBounds => "pageBounds" : bounds().idml(idml![attr(Page, GeometricBounds)]), "page",
        // Engine ADR 1011 — a page's place on the canvas (an artboard
        // position), `[x, y]` pt; `[]` is the default slot. Native: IDML
        // stacks its spreads (a loss on export).
        PageCanvasOrigin => "pageCanvasOrigin" : lengths(), "page",
        PageMarginTop => "pageMarginTop" : length_pos().default_num(36.0).idml(idml![attr(MarginPreference, Top)]), "page",
        PageMarginBottom => "pageMarginBottom" : length_pos().default_num(36.0).idml(idml![attr(MarginPreference, Bottom)]), "page",
        PageMarginLeft => "pageMarginLeft" : length_pos().default_num(36.0).idml(idml![attr(MarginPreference, Left)]), "page",
        PageMarginRight => "pageMarginRight" : length_pos().default_num(36.0).idml(idml![attr(MarginPreference, Right)]), "page",
        PageColumnCount => "pageColumnCount" : count().range(1.0, 216.0).default_num(1.0).idml(idml![attr(MarginPreference, ColumnCount)]), "page",
        PageColumnGutter => "pageColumnGutter" : length_pos().default_num(12.0).idml(idml![attr(MarginPreference, ColumnGutter)]), "page",
        DocumentBleedTop => "documentBleedTop" : length_pos().default_num(0.0).idml(idml![attr(DocumentPreference, DocumentBleedTopOffset)]), "doc",
        DocumentBleedBottom => "documentBleedBottom" : length_pos().default_num(0.0).idml(idml![attr(DocumentPreference, DocumentBleedBottomOffset)]), "doc",
        DocumentBleedInsideOrLeft => "documentBleedInsideOrLeft" : length_pos().default_num(0.0).idml(idml![attr(DocumentPreference, DocumentBleedInsideOrLeftOffset)]), "doc",
        DocumentBleedOutsideOrRight => "documentBleedOutsideOrRight" : length_pos().default_num(0.0).idml(idml![attr(DocumentPreference, DocumentBleedOutsideOrRightOffset)]), "doc",
        DocumentSlugTop => "documentSlugTop" : length_pos().default_num(0.0).idml(idml![attr(DocumentPreference, SlugTopOffset)]), "doc",
        DocumentSlugBottom => "documentSlugBottom" : length_pos().default_num(0.0).idml(idml![attr(DocumentPreference, SlugBottomOffset)]), "doc",
        DocumentSlugInsideOrLeft => "documentSlugInsideOrLeft" : length_pos().default_num(0.0).idml(idml![attr(DocumentPreference, SlugInsideOrLeftOffset)]), "doc",
        DocumentSlugRightOrOutside => "documentSlugRightOrOutside" : length_pos().default_num(0.0).idml(idml![attr(DocumentPreference, SlugRightOrOutsideOffset)]), "doc",
        // Engine ADR 1378 — the page size new pages take.
        DocumentPageWidth => "documentPageWidth" : length_pos().range(1.0, 15552.0).idml(idml![attr(DocumentPreference, PageWidth)]), "doc",
        DocumentPageHeight => "documentPageHeight" : length_pos().range(1.0, 15552.0).idml(idml![attr(DocumentPreference, PageHeight)]), "doc",
        // R-11 — the document's global light.
        DocumentGlobalLightAngle => "documentGlobalLightAngle" : deg().default_num(120.0).idml(idml![attr(TransparencyPreference, GlobalLightAngle)]), "doc",
        DocumentGlobalLightAltitude => "documentGlobalLightAltitude" : deg().default_num(30.0).idml(idml![attr(TransparencyPreference, GlobalLightAltitude)]), "doc",
        // ADR 162 — the document's footnote options.
        DocumentFootnoteNumberingStyle => "documentFootnoteNumberingStyle" : enum_(FOOTNOTE_NUMBERING_STYLES).default_text("Arabic").idml(idml![child(FootnoteOption, FootnoteNumberingStyle)]), "doc",
        DocumentFootnoteStartAt => "documentFootnoteStartAt" : count().min(1.0).default_num(1.0).idml(idml![attr(FootnoteOption, StartAt)]), "doc",
        DocumentFootnoteRestartNumbering => "documentFootnoteRestartNumbering" : enum_(FOOTNOTE_RESTARTS).default_text("DontRestart").idml(idml![child(FootnoteOption, RestartNumbering)]), "doc",
        DocumentFootnotePrefix => "documentFootnotePrefix" : text().idml(idml![attr(FootnoteOption, Prefix)]), "doc",
        DocumentFootnoteSuffix => "documentFootnoteSuffix" : text().idml(idml![attr(FootnoteOption, Suffix)]), "doc",
        DocumentFootnoteShowPrefixSuffix => "documentFootnoteShowPrefixSuffix" : enum_(FOOTNOTE_SHOW_PREFIX_SUFFIX).default_text("NoPrefixSuffix").idml(idml![child(FootnoteOption, ShowPrefixSuffix)]), "doc",
        DocumentFootnoteEnableStraddling => "documentFootnoteEnableStraddling" : bool_().default_bool(false).idml(idml![attr(FootnoteOption, EnableStraddling)]), "doc",
        DocumentFootnoteNoSplitting => "documentFootnoteNoSplitting" : bool_().default_bool(false).idml(idml![attr(FootnoteOption, NoSplitting)]), "doc",
        DocumentFootnoteSpaceBetween => "documentFootnoteSpaceBetween" : length_pos().default_num(0.0).idml(idml![attr(FootnoteOption, SpaceBetween)]), "doc",
        DocumentFootnoteSpacer => "documentFootnoteSpacer" : length_pos().default_num(0.0).idml(idml![attr(FootnoteOption, Spacer)]), "doc",
        DocumentFootnoteRuleOn => "documentFootnoteRuleOn" : bool_().default_bool(true).idml(idml![attr(FootnoteOption, RuleOn)]), "doc",
        DocumentFootnoteContinuingRuleOn => "documentFootnoteContinuingRuleOn" : bool_().default_bool(true).idml(idml![attr(FootnoteOption, ContinuingRuleOn)]), "doc",
        DocumentShowHiddenText => "documentShowHiddenText" : bool_().default_bool(false), "doc",
        DocumentShowFieldCodes => "documentShowFieldCodes" : bool_().default_bool(false), "doc",
        DocumentTrackChanges => "documentTrackChanges" : bool_().default_bool(false), "doc",
        DocumentTrackChangesAuthor => "documentTrackChangesAuthor" : text(), "doc",
        DocumentMarkupView => "documentMarkupView" : enum_(MARKUP_VIEWS).default_text("all"), "doc",
        // Engine ADR 1342 — the document's rulers: the origin and units its
        // positions are shown in, and the zero point.
        DocumentRulerOrigin => "documentRulerOrigin" : enum_(RULER_ORIGINS).default_text("SpreadOrigin").idml(idml![attr(ViewPreference, RulerOrigin)]), "doc",
        DocumentHorizontalUnits => "documentHorizontalUnits" : enum_(MEASUREMENT_UNITS).default_text("Points").idml(idml![attr(ViewPreference, HorizontalMeasurementUnits)]), "doc",
        DocumentVerticalUnits => "documentVerticalUnits" : enum_(MEASUREMENT_UNITS).default_text("Points").idml(idml![attr(ViewPreference, VerticalMeasurementUnits)]), "doc",
        DocumentZeroPoint => "documentZeroPoint" : lengths().idml(idml![attr(Document, ZeroPoint)]), "doc",
        // Engine ADR 1357 — [Black] at 100 % overprints.
        DocumentOverprintBlack => "documentOverprintBlack" : bool_().default_bool(true).idml(idml![attr(DocumentPreference, OverprintBlack)]), "doc",
        TextVariableName => "textVariableName" : text().idml(idml![attr(TextVariable, Name)]), "textVariable",
        TextVariableType => "textVariableType" : enum_open(TEXT_VARIABLE_TYPES).idml(idml![attr(TextVariable, VariableType)]), "textVariable",
        TextVariableContents => "textVariableContents" : text().idml(idml![child(CustomTextVariablePreference, Contents)]), "textVariable",
        TextVariableTextBefore => "textVariableTextBefore" : text().idml(idml![attr(MatchParagraphStylePreference | MatchCharacterStylePreference | PageNumberVariablePreference | ChapterNumberVariablePreference | FileNameVariablePreference | DateVariablePreference | CustomTextVariablePreference, TextBefore)]), "textVariable",
        TextVariableTextAfter => "textVariableTextAfter" : text().idml(idml![attr(MatchParagraphStylePreference | MatchCharacterStylePreference | PageNumberVariablePreference | ChapterNumberVariablePreference | FileNameVariablePreference | DateVariablePreference | CustomTextVariablePreference, TextAfter)]), "textVariable",
        TextVariableDateFormat => "textVariableDateFormat" : text().idml(idml![attr(DateVariablePreference, Format)]), "textVariable",
        ObjectStyleStrokeTint => "objectStyleStrokeTint" : pct().idml(idml![attr(ObjectStyle, StrokeTint)]), "style:object",
        ObjectStyleCornerRadius => "objectStyleCornerRadius" : length_pos().idml(idml![attr(ObjectStyle, CornerRadius)]), "style:object",
        ObjectStyleCornerOption => "objectStyleCornerOption" : enum_(CORNER_OPTIONS).idml(idml![attr(ObjectStyle, CornerOption)]), "style:object",
        CellStyleRotationAngle => "cellStyleRotationAngle" : deg().idml(idml![attr(CellStyle, RotationAngle)]), "style:cell",
        TableStyleHeaderRegionCellStyle => "tableStyleHeaderRegionCellStyle" : reference(RefKind::CellStyle).idml(idml![attr(TableStyle, HeaderRegionCellStyle)]), "style:table",
        TableStyleBodyRegionCellStyle => "tableStyleBodyRegionCellStyle" : reference(RefKind::CellStyle).idml(idml![attr(TableStyle, BodyRegionCellStyle)]), "style:table",
        TableStyleFooterRegionCellStyle => "tableStyleFooterRegionCellStyle" : reference(RefKind::CellStyle).idml(idml![attr(TableStyle, FooterRegionCellStyle)]), "style:table",
        TableStyleLeftColumnRegionCellStyle => "tableStyleLeftColumnRegionCellStyle" : reference(RefKind::CellStyle).idml(idml![attr(TableStyle, LeftColumnRegionCellStyle)]), "style:table",
        TableStyleRightColumnRegionCellStyle => "tableStyleRightColumnRegionCellStyle" : reference(RefKind::CellStyle).idml(idml![attr(TableStyle, RightColumnRegionCellStyle)]), "style:table",
        TableStyleTopBorderStrokeColor => "tableStyleTopBorderStrokeColor" : color().idml(idml![attr(TableStyle, TopBorderStrokeColor)]), "style:table",
        TableStyleTopBorderStrokeWeight => "tableStyleTopBorderStrokeWeight" : length_pos().idml(idml![attr(TableStyle, TopBorderStrokeWeight)]), "style:table",
        TableStyleBottomBorderStrokeColor => "tableStyleBottomBorderStrokeColor" : color().idml(idml![attr(TableStyle, BottomBorderStrokeColor)]), "style:table",
        TableStyleBottomBorderStrokeWeight => "tableStyleBottomBorderStrokeWeight" : length_pos().idml(idml![attr(TableStyle, BottomBorderStrokeWeight)]), "style:table",
        TableStyleLeftBorderStrokeColor => "tableStyleLeftBorderStrokeColor" : color().idml(idml![attr(TableStyle, LeftBorderStrokeColor)]), "style:table",
        TableStyleLeftBorderStrokeWeight => "tableStyleLeftBorderStrokeWeight" : length_pos().idml(idml![attr(TableStyle, LeftBorderStrokeWeight)]), "style:table",
        TableStyleRightBorderStrokeColor => "tableStyleRightBorderStrokeColor" : color().idml(idml![attr(TableStyle, RightBorderStrokeColor)]), "style:table",
        TableStyleRightBorderStrokeWeight => "tableStyleRightBorderStrokeWeight" : length_pos().idml(idml![attr(TableStyle, RightBorderStrokeWeight)]), "style:table",
        TableStyleAlternatingFills => "tableStyleAlternatingFills" : enum_(ALTERNATING_FILLS).idml(idml![attr(TableStyle, AlternatingFills)]), "style:table",
        TableStyleStartRowFillColor => "tableStyleStartRowFillColor" : color().idml(idml![attr(TableStyle, StartRowFillColor)]), "style:table",
        TableStyleStartRowFillCount => "tableStyleStartRowFillCount" : count().idml(idml![attr(TableStyle, StartRowFillCount)]), "style:table",
        TableStyleStartRowFillTint => "tableStyleStartRowFillTint" : pct().idml(idml![attr(TableStyle, StartRowFillTint)]), "style:table",
        TableStyleEndRowFillColor => "tableStyleEndRowFillColor" : color().idml(idml![attr(TableStyle, EndRowFillColor)]), "style:table",
        TableStyleEndRowFillCount => "tableStyleEndRowFillCount" : count().idml(idml![attr(TableStyle, EndRowFillCount)]), "style:table",
        TableStyleEndRowFillTint => "tableStyleEndRowFillTint" : pct().idml(idml![attr(TableStyle, EndRowFillTint)]), "style:table",
    }

    hidden {
        PathOpenAt => "pathOpenAt" : operation("PathOpenAt", Wire::PathOpenAt),
            "a path OPERATION carried as a `PropertyPath` for the apply/invert algebra; every surface reaches it through its own `Mutation`, not a property write",
        OutlineStroke => "outlineStroke" : operation("OutlineStroke", Wire::OutlineStroke),
            "a path OPERATION carried as a `PropertyPath` for the apply/invert algebra; every surface reaches it through its own `Mutation`, not a property write",
        OutlineStrokeVariable => "outlineStrokeVariable" : operation("OutlineStrokeVariable", Wire::OutlineStrokeVariable),
            "a path OPERATION carried as a `PropertyPath` for the apply/invert algebra; every surface reaches it through its own `Mutation`, not a property write",
        OffsetPath => "offsetPath" : operation("OffsetPath", Wire::OffsetPath),
            "a path OPERATION carried as a `PropertyPath` for the apply/invert algebra; every surface reaches it through its own `Mutation`, not a property write",
        SimplifyPath => "simplifyPath" : operation("SimplifyPath", Wire::SimplifyPath),
            "a path OPERATION carried as a `PropertyPath` for the apply/invert algebra; every surface reaches it through its own `Mutation`, not a property write",
        ClosePath => "closePath" : operation("ClosePath", Wire::ClosePath),
            "a path OPERATION carried as a `PropertyPath` for the apply/invert algebra; every surface reaches it through its own `Mutation`, not a property write",
        TableRowCount => "tableRowCount" : count().derived(),
            "READ-ONLY by contract: `SetProperty` carrying either table count is rejected, and structure edits go through Insert/DeleteTableRow and Insert/DeleteTableColumn. `settablePaths` means settable, so advertising them published a promise the apply layer refuses. `paged.get` still reads them — it matches on `wire_name`, not on this list",
        TableColumnCount => "tableColumnCount" : count().derived(),
            "READ-ONLY by contract: `SetProperty` carrying either table count is rejected, and structure edits go through Insert/DeleteTableRow and Insert/DeleteTableColumn. `settablePaths` means settable, so advertising them published a promise the apply layer refuses. `paged.get` still reads them — it matches on `wire_name`, not on this list",
        TableHeaderRowCount => "tableHeaderRowCount" : count().derived(),
            "READ-ONLY by contract, like `tableRowCount` (v0.71.13): the header band grows and shrinks through InsertHeaderRow / RemoveHeaderRow, which mint and remove the rows with it. A count setter would have to choose between InDesign's two meanings (Table Options adds or removes rows, Convert Rows re-designates existing ones), so none is advertised. `paged.get` and `RequestGet` on a `table:` address read it",
        TableFooterRowCount => "tableFooterRowCount" : count().derived(),
            "READ-ONLY by contract, like `tableRowCount` (v0.71.13): the footer band grows and shrinks through InsertFooterRow / RemoveFooterRow, which mint and remove the rows with it. A count setter would have to choose between InDesign's two meanings (Table Options adds or removes rows, Convert Rows re-designates existing ones), so none is advertised. `paged.get` and `RequestGet` on a `table:` address read it",
        NextTextFrame => "nextTextFrame" : text().derived(),
            "NOT settable at all: the apply layer has no arm for it, so the old reason here — `settable on a TextFrame` — was untrue about the engine. And it could not usefully gain one: a forward pointer on its own does nothing, because the chain walk starts from the STORY, and `linkFrames` is what also rewrites the target's ParentStory. A raw property write would apply cleanly, change the model and move no pixels — the defect that lane already shipped once",
        PreviousTextFrame => "previousTextFrame" : text().derived(),
            "NOT settable at all, and nothing to set: `paged_model::TextFrame` carries no back-pointer. IDML has the attribute and the parser drops it, because a singly-linked chain plus the story is all the composer reads",
    }
}

/// The IDML elements the parser recognises, with their notable attributes. Hand
/// curated against `paged-parse` (spread.rs page items, plus structural Page /
/// Spread / Layer / Story and text-range styling) and cross-referenced to
/// [`PROPERTY_PATHS`] for the `settable_path` that mutates each — a test asserts
/// every cited path resolves, so the IDML⇄scripting cross-links can't dangle.
fn elements() -> Vec<ElementType> {
    const fn attr(
        name: &'static str,
        type_hint: &'static str,
        settable_path: Option<&'static str>,
        summary: &'static str,
    ) -> ElementAttr {
        ElementAttr {
            name,
            type_hint,
            settable_path,
            summary,
        }
    }
    vec![
        ElementType {
            name: "TextFrame",
            chapter: "frames-paths",
            summary: "A frame that pours a story. Geometry + fill/stroke like any page item, plus text-frame preferences (columns, inset, vertical justification).",
            attributes: vec![
                attr("Self", "id", None, "The element's IDML id; how everything references it."),
                attr("ParentStory", "story ref", None, "The story this frame pours; the threading link, not a settable property."),
                attr("GeometricBounds", "[t,l,b,r] points", Some("frameBounds"), "Page-local bounds in points."),
                attr("ItemTransform", "affine [a,b,c,d,e,f]", Some("frameTransform"), "The frame's affine placement transform."),
                attr("FillColor", "swatch ref", Some("frameFillColor"), "Fill swatch (e.g. Color/Red)."),
                attr("StrokeColor", "swatch ref", Some("frameStrokeColor"), "Stroke swatch."),
                attr("StrokeWeight", "points", Some("frameStrokeWeight"), "Stroke weight in points."),
            ],
        },
        ElementType {
            name: "Rectangle",
            chapter: "frames-paths",
            summary: "A rectangular graphic frame — a vector shape that can also hold a placed image.",
            attributes: vec![
                attr("Self", "id", None, "Element id."),
                attr("GeometricBounds", "[t,l,b,r] points", Some("frameBounds"), "Page-local bounds in points."),
                attr("ItemTransform", "affine", Some("frameTransform"), "Affine placement transform."),
                attr("FillColor", "swatch ref", Some("frameFillColor"), "Fill swatch."),
                attr("FillTint", "0–100", Some("frameFillTint"), "Fill tint percentage."),
                attr("StrokeColor", "swatch ref", Some("frameStrokeColor"), "Stroke swatch."),
                attr("StrokeWeight", "points", Some("frameStrokeWeight"), "Stroke weight."),
            ],
        },
        ElementType {
            name: "Oval",
            chapter: "frames-paths",
            summary: "An elliptical graphic frame.",
            attributes: vec![
                attr("GeometricBounds", "[t,l,b,r] points", Some("frameBounds"), "Bounding box of the ellipse."),
                attr("ItemTransform", "affine", Some("frameTransform"), "Affine placement transform."),
                attr("FillColor", "swatch ref", Some("frameFillColor"), "Fill swatch."),
                attr("StrokeColor", "swatch ref", Some("frameStrokeColor"), "Stroke swatch."),
            ],
        },
        ElementType {
            name: "Polygon",
            chapter: "frames-paths",
            summary: "An arbitrary closed vector shape; may carry multiple GeometryPathType contours (compound paths).",
            attributes: vec![
                attr("GeometricBounds", "[t,l,b,r] points", Some("frameBounds"), "Bounding box."),
                attr("ItemTransform", "affine", Some("frameTransform"), "Affine placement transform."),
                attr("FillColor", "swatch ref", Some("frameFillColor"), "Fill swatch."),
                attr("StrokeColor", "swatch ref", Some("frameStrokeColor"), "Stroke swatch."),
            ],
        },
        ElementType {
            name: "GraphicLine",
            chapter: "frames-paths",
            summary: "A straight or curved open path.",
            attributes: vec![
                attr("GeometricBounds", "[t,l,b,r] points", Some("frameBounds"), "Bounding box of the line."),
                attr("ItemTransform", "affine", Some("frameTransform"), "Affine placement transform."),
                attr("StrokeColor", "swatch ref", Some("frameStrokeColor"), "Stroke swatch."),
                attr("StrokeWeight", "points", Some("frameStrokeWeight"), "Stroke weight."),
            ],
        },
        ElementType {
            name: "Group",
            chapter: "frames-paths",
            summary: "A grouping container that transforms its children as a unit.",
            attributes: vec![
                attr("Self", "id", None, "Element id."),
                attr("ItemTransform", "affine", Some("frameTransform"), "The group's affine transform, applied to all children."),
            ],
        },
        ElementType {
            name: "Layer",
            chapter: "layers",
            summary: "A document layer; controls visibility, lock, and print state for the items assigned to it.",
            attributes: vec![
                // `None` — NOT settable through the property-path lane.
                // A layer has no addressable `ElementId`, so these move
                // only through the dedicated `Layer*` mutations. See the
                // note in PROPERTY_PATHS.
                attr("Name", "string", None, "Layer name. Changed by the `layerSetName` mutation, not `paged.set` — a layer has no element address."),
                attr("Visible", "boolean", None, "Whether the layer's items render. Changed by `layerSetVisible`."),
                attr("Locked", "boolean", None, "Whether the layer's items are editable. Changed by `layerSetLocked`. NOTE: enforced at hit-test only — a dispatched mutation is not blocked by it."),
                attr("Printable", "boolean", None, "Whether the layer prints/exports. Changed by `layerSetPrintable`."),
            ],
        },
        ElementType {
            name: "Page",
            chapter: "layout-model",
            summary: "A single page within a spread.",
            attributes: vec![
                attr("Self", "id", None, "Element id; the target for paged.insertTextFrame / insertFrame."),
                attr("GeometricBounds", "[t,l,b,r] points", None, "Page bounds in the spread's coordinate space."),
            ],
        },
        ElementType {
            name: "Spread",
            chapter: "layout-model",
            summary: "A spread: one or more pages laid out together, with its own page-item stacking order.",
            attributes: vec![
                attr("Self", "id", None, "Element id."),
                attr("ItemTransform", "affine", None, "The spread's transform in pasteboard space."),
            ],
        },
        ElementType {
            name: "Story",
            chapter: "stories-text",
            summary: "A flow of text, independent of the frame(s) that pour it. Edited by character offset, not by frame.",
            attributes: vec![
                attr("Self", "id", None, "Story id; the target for paged.insertText / deleteRange / applyStyle."),
            ],
        },
        ElementType {
            name: "ParagraphStyleRange",
            chapter: "styles",
            summary: "A run of paragraphs sharing a paragraph style and overrides, inside a story.",
            attributes: vec![
                attr("AppliedParagraphStyle", "style ref", Some("appliedParagraphStyle"), "The paragraph style applied to the range."),
                attr("Justification", "enum", Some("paragraphJustification"), "Paragraph alignment/justification."),
                attr("SpaceBefore", "points", Some("paragraphSpaceBefore"), "Space above the paragraph."),
                attr("SpaceAfter", "points", Some("paragraphSpaceAfter"), "Space below the paragraph."),
            ],
        },
        ElementType {
            name: "CharacterStyleRange",
            chapter: "styles",
            summary: "A run of characters sharing a character style and overrides, inside a paragraph.",
            attributes: vec![
                attr("AppliedCharacterStyle", "style ref", Some("appliedCharacterStyle"), "The character style applied to the range."),
                attr("PointSize", "points", Some("characterFontSize"), "Font size in points."),
                attr("Leading", "points | Auto", Some("characterLeading"), "Line leading."),
                attr("Tracking", "1/1000 em", Some("characterTracking"), "Letter tracking."),
                attr("FillColor", "swatch ref", Some("characterFillColor"), "Text fill swatch."),
            ],
        },
    ]
}

#[cfg(test)]
mod tests;
