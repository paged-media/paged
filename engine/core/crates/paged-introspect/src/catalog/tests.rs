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

//! The catalog against the model and its committed artifact.

use super::*;

/// The 41 paths that have a name and are not advertised. Every one
/// is settable — each has a working `apply` arm — so this list is a
/// WORKLIST, and the ratchet below makes it shrink-only: promoting
/// one is a deliberate edit, and nobody can quietly add a 42nd.
///
/// It exists at all because the two name tables that preceded it
/// disagreed silently. `paged.get` knew 217 names, `paged.set` and
/// `catalog.json` knew 176, and the difference — `characterLanguage`,
/// `characterUnderline`, `paragraphLeftIndent`, `paragraphTabStops`
/// and 37 more — was not written down anywhere as either deliberate
/// or accidental.
// 41 → 14 on 2026-09-09: the twenty-seven `NodeId::StoryRange`
// text paths were promoted (see the note in `advertised`). What is
// left is the honest residue — eleven that are structurally not
// property writes or have no address form, plus three still
// carrying "no recorded reason".
// 10 → 12 on 2026-10-15 (v0.71.13): `tableHeaderRowCount` and
// `tableFooterRowCount`, read-only by the same decision as the two
// table counts above them — not a capability hidden without one.
const UNADVERTISED: usize = 12;

/// Every variant has exactly one name, and no two variants share one.
///
/// `wire_name` is exhaustive by construction (the macro writes a
/// `match` with no `_` arm), so totality is the compiler's job; what
/// this adds is uniqueness, which a `match` cannot express — two
/// arms may return the same string and nothing complains.
#[test]
fn every_path_has_one_name_and_no_name_has_two_paths() {
    let mut seen: std::collections::HashMap<&str, P> = std::collections::HashMap::new();
    for (name, path) in PROPERTY_PATHS {
        assert_eq!(
            wire_name(*path),
            *name,
            "advertised table and wire_name disagree for {path:?}"
        );
        if let Some(other) = seen.insert(name, *path) {
            panic!("{name:?} names two paths: {other:?} and {path:?}");
        }
    }
}

/// An unadvertised path carries a name AND a reason; an advertised
/// one carries no reason. Both directions, so a path cannot be
/// dropped from the published set without saying why, and cannot
/// keep a stale excuse after it is published.
#[test]
fn the_unadvertised_are_named_and_explained_and_only_shrink() {
    let advertised: std::collections::HashSet<P> = PROPERTY_PATHS.iter().map(|(_, p)| *p).collect();
    let mut unadvertised = 0usize;
    for (_, path) in PROPERTY_PATHS {
        assert!(
            unadvertised_reason(*path).is_none(),
            "{path:?} is advertised and still carries a reason not to be"
        );
    }
    // Walk the names the macro generated: every path reachable by
    // name is either in the advertised table or has a reason.
    for path in ALL_PATHS {
        let name = wire_name(*path);
        assert!(!name.is_empty(), "{path:?} has an empty name");
        match unadvertised_reason(*path) {
            // Published either as an element path or (ADR 132) on
            // its own address kind.
            None => assert!(
                advertised.contains(path) || addressed_on(*path).is_some(),
                "{path:?} has no reason to be unadvertised but is not in the table"
            ),
            Some(reason) => {
                assert!(
                    !advertised.contains(path),
                    "{path:?} is advertised AND carries a reason"
                );
                assert!(
                    reason.len() >= 60,
                    "{path:?}: an exemption costs a real sentence, got {reason:?}"
                );
                // "no recorded reason" was the honest state of 30 of
                // these and the worklist for promoting them; the last
                // was cleared on 2026-09-09. It may not come back: a
                // path hidden without a decision is a capability the
                // catalog withholds and cannot say why, which is the
                // shape the whole 176-vs-217 split had.
                assert!(
                    !reason.contains("no recorded reason"),
                    "{path:?} is hidden with no decision behind it. Either promote it \
                     (a probe through `paged.set` is the proof) or write what makes it \
                     unadvertisable: {reason:?}"
                );
                unadvertised += 1;
            }
        }
    }
    assert_eq!(
        unadvertised, UNADVERTISED,
        "the unadvertised list may only SHRINK. Promoting a path means \
         moving it into `advertised` and lowering UNADVERTISED in the same \
         commit; a new entry here means a capability was hidden without a \
         decision."
    );
    assert_eq!(
        ALL_PATHS.len(),
        PROPERTY_PATHS.len() + ADDRESSED_PATHS.len() + UNADVERTISED,
        "every named path is advertised, addressed or explained — exactly one"
    );
}

#[test]
fn catalog_resolves_and_is_complete() {
    let cat = api_catalog();
    // 179 -> 175: the four unreachable `layer*` paths were removed
    // (C-33). A DROP in this count is the unusual direction and is
    // the whole point of the change — the catalog stopped claiming
    // four mutations no caller could perform.
    //
    // 175 -> 176: `itemLayer` (C-35, protocol 62). Note this is the
    // OPPOSITE of the C-33 removal above and is not a reversal of
    // it: those four addressed a LAYER, which has no `ElementId`
    // form, so no caller could name the target. This one addresses
    // the PAGE ITEM and carries a layer id as its value, so it is
    // reachable — `every_settable_path_is_addressable` is what
    // tells the two cases apart, and it passes.
    //
    // 203 -> 207: the ADR 028 keep options and break-before rule
    // (`paragraphKeepAllLinesTogether`, `paragraphKeepFirstLines`,
    // `paragraphKeepLastLines`, `paragraphStartParagraph`, protocol
    // 64) — modelled and rendered, but with no setter until now.
    //
    // 207 -> 213: span and split columns (`paragraphSpanColumnType`,
    // `paragraphSpanSplitColumnCount`, `paragraphSpanColumnMinSpace
    // Before` / `After`, `paragraphSplitColumnInside` / `Outside
    // Gutter`, protocol 64) — modelled (ef4cb28) and rendered
    // (a3e5a0c), but with no setter until now.
    //
    // 213 -> 219: the list-marker attributes set on a paragraph or a
    // paragraph style (`paragraphBulletsTextAfter`, `paragraph
    // NumberingExpression`, `paragraphNumberingStartAt`, `paragraph
    // NumberingContinue`, `paragraphBulletsCharacterStyle`,
    // `paragraphNumberingCharacterStyle`, protocol 64) — modelled on
    // the paragraph (d10ffc9) and rendered (6192c72), but with no
    // setter until now.
    //
    // 219 -> 220: `paragraphComposer` (protocol 65) — modelled and
    // laid out since fc2df8a (the Single-line Composer), with no
    // setter until now.
    //
    // 220 -> 221: `itemName` (ADR 131/132) — the IDML `Name` of a page
    // item, the stable handle a stored selector points at. The paths
    // ADR 132 closed on other kinds (page margins, document setup,
    // text variables, style definitions) are not element paths: they
    // are `propertySchemas` rows on their own address kinds.
    //
    // 221 -> 234: ADR 135 (R-10, R-11) — the fill, stroke and content
    // transparency targets' opacity and blend mode (6), a group's
    // isolate and knockout (2), and the drop shadow's blend mode,
    // spread, noise, knocked-out and global-light flag (5). The
    // document's global light is a `doc` schema row, not an element
    // path.
    //
    // 234 -> 239: ADR 153 — a paragraph's line setting (auto leading,
    // single-word justification, the last line's indent, balanced
    // ragged lines) and a run's no-break.
    //
    // 239 -> 241: ADR 158 — a paragraph's level in a multi-level list
    // and whether its restart policy applies.
    //
    // 241 -> 243: ADR 175 — a table row's start rule and its keep with
    // the next row, written through any cell of the row.
    //
    // 243 -> 244: ADR 1003 — the page of a placed PDF.
    //
    // 244 -> 245: ADR 1006 — a frame's fill rule.
    //
    // 245 -> 246: ADR 1010 — a group is a clip group.
    //
    // 246 -> 257: ADR 1018 — Word's character additions (five) and the
    // paragraph's own shading and border (six).
    //
    // 257 -> 258: ADR 1031 — where a frame's gradient fill starts.
    //
    // 258 -> 262: ADR 1008 — the effect stack of each transparency
    // target.
    //
    // 262 -> 264: ADR 1039 — a symbol instance's tint and 9-slice guides.
    //
    // 264 -> 265: draw ADR 365 — the symbol an instance draws.
    //
    // 265 -> 266: ADR 1037 — an image frame's filter stack.
    //
    // 266 -> 268: ADR 1043 — an item's appearance, and one layer of it.
    //
    // 268 -> 272: ADR 1047 — live shapes (a polygon's sides and star
    // inset, an oval's pie angles).
    //
    // 272 -> 273: ADR 1042 — a group's vector effects.
    //
    // 273 -> 274: ADR 1007 — a frame's stroke gradient mode (its
    // gradient's start point is ADR 1031's path).
    //
    // 274 -> 275: ADR 1048 — a frame's gradient mesh or freeform
    // gradient.
    //
    // 275 -> 286: ADR 1041 — a frame's own pattern transform; ADR 1051 — the paragraph direction and the eight
    // script paths; ADR 1052 — a range's content control.
    //
    // 286 -> 287: ADR 1027 — a frame's medium (movie and sound items).
    //
    // 287 -> 288: ADR 1054 — a paragraph style's PDF export tag.
    //
    // 288 -> 294: ADR 1096 — a path's preset, its adjust values, its
    // adjust handle drag and a shape's text frame; ADR 1093 amendment
    // 2 — Office's two line ends.
    //
    // 294 -> 295: ADR 1393 — a picture's turn in its frame
    // (`imageContentRotationAngle`).
    //
    // 295 -> 296: ADR 1397 — a run's fill tint (`characterFillTint`).
    // 296 -> 298: ADR 1398 — a range's text stroke (`characterStrokeColor`,
    // `characterStrokeWeight`).
    //
    // 298 -> 299: ADR 1501 — the side a wrap keeps its text to
    // (`frameTextWrapSide`).
    //
    // 299 -> 300: ADR 1532 — an item's alternative text (`itemAltText`).
    assert_eq!(cat.settable_paths.len(), 300, "settable path count drifted");
    assert!(cat.host_functions.len() >= 20);
    assert!(!cat.elements.is_empty(), "elements section is empty");
    // representative + alias mappings
    assert_eq!(lookup_path("characterFontSize"), Some(P::CharacterFontSize));
    assert_eq!(lookup_path("frameBevel"), Some(P::FrameBevelEnabled));
    assert_eq!(lookup_path("notARealPath"), None);
}

/// Every `settable_path` cited by an element attribute must be a real
/// `paged.set` path — otherwise the docs' IDML⇄scripting cross-link dangles.
#[test]
fn element_settable_paths_resolve() {
    for el in elements() {
        for a in &el.attributes {
            if let Some(path) = a.settable_path {
                assert!(
                    lookup_path(path).is_some(),
                    "{}.{} cites unknown settable path '{path}'",
                    el.name,
                    a.name
                );
            }
        }
    }
}

/// C-33 — EVERY SETTABLE PATH MUST BE REACHABLE BY SOME ADDRESS.
///
/// `element_settable_paths_resolve` above checks one link of the
/// chain: that a cited path exists in `PROPERTY_PATHS`. It never
/// checked the other, and the gap shipped: four `layer*` paths were
/// listed as settable while `ElementId` has no Layer variant,
/// `id_grammar()` publishes no layer form and `parse_element_id`
/// cannot produce one. So the catalog advertised a mutation nobody
/// could perform — and because docs.paged.media and the plugin SDK
/// GENERATE from this catalog, the false claim propagated to every
/// consumer that trusted it.
///
/// The mapping below is EXPLICIT rather than inferred from the
/// name, because IDML element names and address forms deliberately
/// differ: a `ParagraphStyleRange` is written through
/// `storyRange:<id>@<a>..<b>`. A first cut of this test matched on
/// the name and reported that as a second bug; it is not one, and
/// the false positive is why the table is spelled out. The cost of
/// the table is the point — a NEW element type carrying settable
/// paths cannot compile past this without someone classifying it.
#[test]
fn every_settable_path_is_addressable() {
    /// `Some(form)` — the published id form that reaches this
    /// element. `None` — NOT addressable, which is legal only if the
    /// element declares no settable path at all.
    fn address_form(element: &str) -> Option<&'static str> {
        match element {
            "TextFrame" => Some("textFrame:"),
            "Rectangle" => Some("rectangle:"),
            "Oval" => Some("oval:"),
            "Polygon" => Some("polygon:"),
            "GraphicLine" => Some("graphicLine:"),
            "Group" => Some("group:"),
            // Both style ranges are addressed as a character range
            // within a story — the paragraph paths apply to the
            // paragraphs that range touches.
            "CharacterStyleRange" | "ParagraphStyleRange" => Some("storyRange:"),
            // Structural: no ElementId variant, hence no way to name
            // one as a write target. Each must therefore declare
            // every attribute read-only.
            "Layer" | "Page" | "Spread" | "Story" => None,
            // Unknown element type — fail loudly rather than pass by
            // default, so adding one forces this decision.
            _ => Some("<<unclassified>>"),
        }
    }

    let published: Vec<&str> = id_grammar()
        .iter()
        .map(|f| f.form.split('<').next().unwrap_or_default())
        .collect();

    for el in elements() {
        let settable: Vec<&str> = el
            .attributes
            .iter()
            .filter_map(|a| a.settable_path)
            .collect();
        let form = address_form(el.name);
        match form {
            None => assert!(
                settable.is_empty(),
                "element type '{}' is NOT addressable (no ElementId variant, no id \
                 form) but declares settable paths {:?}. Nothing can name a target \
                 to write them. Set those attributes to `None` and document the \
                 mutation that really changes them.",
                el.name,
                settable
            ),
            Some(f) => assert!(
                published.iter().any(|p| p.eq_ignore_ascii_case(f))
                    || published
                        .iter()
                        .any(|p| p.eq_ignore_ascii_case("textFrame:")
                            && matches!(el.name, "Rectangle" | "Oval" | "Polygon" | "GraphicLine")),
                "element type '{}' maps to address form '{f}', which id_grammar() \
                 does not publish. Either publish it or reclassify the element.",
                el.name
            ),
        }
    }
}

/// One capability, one name — or, where there are two, both doors
/// take both.
///
/// `PropertyPath` derives its wire spelling from the variant and the
/// catalog chooses its advertised name by hand, and for eight paths
/// those disagree. Before this, a script that read `paged.inspect`'s
/// `frameInnerShadowEnabled` and handed it back to `paged.set` was
/// told the path did not exist, and a `paged.batch` written with the
/// advertised `frameInnerShadow` failed to deserialise. Neither door
/// took the other's word.
#[test]
fn every_advertised_path_resolves_under_both_of_its_names() {
    for (name, path) in PROPERTY_PATHS {
        assert_eq!(
            lookup_path(name),
            Some(*path),
            "{name} is advertised and does not resolve"
        );
        if let Some(alias) = wire_alias(*path) {
            assert_eq!(
                lookup_path(&alias),
                Some(*path),
                "{name} travels the wire as {alias} and that spelling is rejected"
            );
        }
    }
}

/// The name a caller READS BACK is a name they can WRITE.
///
/// `wire_alias` computes the raw spelling by lowercasing the first
/// character, which is what `rename_all = "camelCase"` does to a
/// PascalCase variant — but "is what it does" is an assumption, and
/// this asks serde itself. `PropertyDescriptor.path` serialises with
/// that derive, so this is precisely the round trip a script makes
/// when it inspects an element and then sets one of the properties
/// it just read.
#[test]
fn the_name_serde_emits_is_a_name_lookup_accepts() {
    for (advertised, path) in PROPERTY_PATHS {
        let emitted = serde_json::to_value(path).expect("a path serialises");
        let emitted = emitted.as_str().expect("as a string");
        assert_eq!(
            lookup_path(emitted),
            Some(*path),
            "{advertised} serialises as {emitted}, which `paged.set` rejects"
        );
    }
}

/// An alias may not shadow another path's advertised name — that
/// would silently retarget a write.
#[test]
fn no_alias_collides_with_an_advertised_name() {
    for (name, path) in PROPERTY_PATHS {
        let Some(alias) = wire_alias(*path) else {
            continue;
        };
        let clash = PROPERTY_PATHS
            .iter()
            .find(|(other, other_path)| *other == alias && other_path != path);
        assert!(
            clash.is_none(),
            "{name}'s wire alias {alias} is another path's advertised name"
        );
    }
}

/// The alias list may only SHRINK: two names for one capability is a
/// wart, and the cure is to make the catalog name match the wire
/// spelling (or the reverse) rather than to add a ninth.
#[test]
fn the_two_vocabularies_disagree_about_exactly_eight_paths() {
    let aliases = path_aliases();
    let names: Vec<&str> = aliases.iter().map(|a| a.name).collect();
    assert_eq!(
        aliases.len(),
        8,
        "the advertised and wire vocabularies now disagree about {} paths, not 8: {names:?}",
        aliases.len()
    );
}

/// The committed `catalog.json` build-time artifact (read by the plugin SDK
/// sync, `state`'s catalog ingest, and docs) must match `api_catalog()`.
#[test]
fn catalog_json_artifact_is_current() {
    let generated = serde_json::to_string_pretty(&api_catalog()).unwrap();
    let committed = include_str!("../../catalog.json");
    assert_eq!(
        committed.trim_end(),
        generated.trim_end(),
        "catalog.json is stale — regenerate: \
         cargo run -p paged-introspect --example emit-catalog > crates/paged-introspect/catalog.json"
    );
}
