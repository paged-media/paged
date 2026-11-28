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

//! Whether a written `.docx` or `.pptx` is a sound package: the structure
//! Word and PowerPoint refuse or repair a file for, checked without them.
//!
//! - no zip entry twice;
//! - every XML part parses;
//! - `[Content_Types].xml` gives every part a type, names no part twice and
//!   no part that is not there;
//! - every relationships part belongs to a part, has no id twice, and every
//!   internal target is in the package;
//! - every relationship id a part uses (`r:id`, `r:embed`, …) is in its
//!   relationships;
//! - the parts the format needs are there (the main part and its type; for
//!   a deck each slide, its layout, the layout's master, the master's theme);
//! - no id twice where the format asks for one of each (comments, notes,
//!   drawing objects and bookmarks of a Word part; slide, master and layout
//!   ids of a deck, shape ids of a slide);
//! - no part a slide owns on two slides (its chart, the parts of its
//!   diagram, its notes slide, its comments), and no embedded workbook under
//!   two charts.
//!
//! The round-trip tests of doc (`docx-conformance`) and slide (`pptx-export`)
//! put every file they write through [`assert_written`]. A file written from
//! another is held to what the writer added: a fault the original already has
//! is the fixture's, and stays (the preservation rule).
//!
//! This file is compiled into both test crates (doc includes it by path).

use std::collections::{BTreeMap, BTreeSet};
use std::sync::Mutex;

use paged_ooxml::opc::{read_zip, ZipEntry, MAX_UNCOMPRESSED_BYTES};
use paged_ooxml::tree::{self, El, Ns};
use paged_ooxml::{part_dir, resolve_target, ContentTypes, Relationships, CONTENT_TYPES_PART};

/// The format a package is held to.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub enum Kind {
    Word,
    PowerPoint,
}

/// Everything wrong with the package's structure, one line each.
pub fn problems(bytes: &[u8], kind: Kind) -> BTreeSet<String> {
    let mut out = BTreeSet::new();
    let entries = match read_zip(bytes, MAX_UNCOMPRESSED_BYTES) {
        Ok(e) => e,
        Err(e) => {
            out.insert(format!("zip: not readable: {e:?}"));
            return out;
        }
    };
    let mut parts: BTreeMap<&str, &[u8]> = BTreeMap::new();
    for e in &entries {
        if let ZipEntry::File { name, bytes } = e {
            if parts.insert(name, bytes).is_some() {
                out.insert(format!("zip: entry {name} twice"));
            }
            if name.contains('\\') || name.starts_with('/') {
                out.insert(format!("zip: entry name {name} is not a part name"));
            }
        }
    }

    // Content types.
    let types = match parts.get(CONTENT_TYPES_PART) {
        None => {
            out.insert(format!("{CONTENT_TYPES_PART}: missing"));
            ContentTypes::default()
        }
        Some(b) => ContentTypes::parse(b).unwrap_or_else(|e| {
            out.insert(format!("{CONTENT_TYPES_PART}: does not parse: {e:?}"));
            ContentTypes::default()
        }),
    };
    let type_of = |name: &str| -> Option<&str> {
        let abs = format!("/{name}");
        if let Some((_, t)) = types
            .overrides
            .iter()
            .find(|(p, _)| p.eq_ignore_ascii_case(&abs))
        {
            return Some(t);
        }
        let ext = name.rsplit('/').next()?.rsplit_once('.')?.1;
        types
            .defaults
            .iter()
            .find(|(e, _)| e.eq_ignore_ascii_case(ext))
            .map(|(_, t)| t.as_str())
    };
    let mut seen = BTreeSet::new();
    for (part, _) in &types.overrides {
        if !seen.insert(part.to_ascii_lowercase()) {
            out.insert(format!("{CONTENT_TYPES_PART}: override for {part} twice"));
        }
        let name = part.trim_start_matches('/');
        if !parts.keys().any(|p| p.eq_ignore_ascii_case(name)) {
            out.insert(format!(
                "{CONTENT_TYPES_PART}: override for {part}, which is not in the package"
            ));
        }
    }
    let mut seen = BTreeSet::new();
    for (ext, _) in &types.defaults {
        if !seen.insert(ext.to_ascii_lowercase()) {
            out.insert(format!("{CONTENT_TYPES_PART}: default for .{ext} twice"));
        }
    }
    for name in parts.keys() {
        if *name != CONTENT_TYPES_PART && type_of(name).is_none() {
            out.insert(format!("{name}: no content type"));
        }
    }

    // Every XML part parses.
    let mut trees: BTreeMap<&str, El> = BTreeMap::new();
    for (name, bytes) in &parts {
        let xml = *name == CONTENT_TYPES_PART
            || [".xml", ".rels", ".vml"].iter().any(|x| name.ends_with(x))
            || type_of(name).is_some_and(|t| t.ends_with("xml"));
        if !xml {
            continue;
        }
        match tree::parse(bytes) {
            Ok(root) => {
                trees.insert(name, root);
            }
            Err(e) => {
                out.insert(format!("{name}: XML does not parse: {e}"));
            }
        }
    }

    // Relationships: each part's, by the part's name ("" is the package).
    let mut rels: BTreeMap<String, Relationships> = BTreeMap::new();
    for (name, bytes) in &parts {
        let Some(source) = rels_source(name) else {
            continue;
        };
        if !source.is_empty() && !parts.contains_key(source.as_str()) {
            out.insert(format!(
                "{name}: the relationships of {source}, which is not in the package"
            ));
        }
        let Ok(r) = Relationships::try_parse(bytes) else {
            // Reported above as XML that does not parse.
            continue;
        };
        let mut ids = BTreeSet::new();
        for rel in &r.items {
            if !ids.insert(rel.id.as_str()) {
                out.insert(format!("{name}: relationship id {} twice", rel.id));
            }
            if rel.target_mode.as_deref() == Some("External") {
                continue;
            }
            let target = rel.target.split('#').next().unwrap_or_default();
            let resolved = resolve_target(part_dir(&source), target);
            if !parts.contains_key(resolved.as_str()) {
                out.insert(format!(
                    "{name}: {} targets {resolved}, which is not in the package",
                    rel.id
                ));
            }
        }
        rels.insert(source, r);
    }

    // Every relationship id a part uses is one of its relationships.
    for (name, root) in &trees {
        if rels_source(name).is_some() || *name == CONTENT_TYPES_PART {
            continue;
        }
        let own = rels.get(*name);
        let mut used = BTreeSet::new();
        relationship_ids(root, &mut used);
        for (attr, id) in used {
            if own.is_none_or(|r| r.by_id(&id).is_none()) {
                out.insert(format!("{name}: r:{attr}=\"{id}\" has no relationship"));
            }
        }
    }

    // The parts the format needs, and the ids it wants once.
    let main = rels
        .get("")
        .and_then(|r| r.by_type_suffix("/officeDocument"))
        .map(|r| resolve_target("", &r.target));
    let Some(main) = main else {
        out.insert("_rels/.rels: no officeDocument relationship".to_string());
        return out;
    };
    let family = match kind {
        Kind::Word => "wordprocessingml",
        Kind::PowerPoint => "presentationml",
    };
    match type_of(&main) {
        Some(t) if t.contains(family) || t.contains("ms-word") || t.contains("ms-powerpoint") => {}
        t => {
            out.insert(format!(
                "{main}: the main part's content type is {t:?}, not a {family} one"
            ));
        }
    }
    let Some(root) = trees.get(main.as_str()) else {
        return out;
    };
    match kind {
        Kind::Word => word(&main, root, &trees, &type_of, &mut out),
        Kind::PowerPoint => deck(&main, root, &trees, &rels, &parts, &mut out),
    }
    out
}

/// The part a relationships part belongs to (`""` for the package's own),
/// or `None` when `name` is not a relationships part.
fn rels_source(name: &str) -> Option<String> {
    let file = name.strip_suffix(".rels")?;
    let (dir, file) = match file.rfind('/') {
        Some(i) => (&file[..i], &file[i + 1..]),
        None => ("", file),
    };
    let parent = dir.strip_suffix("_rels")?;
    Some(format!("{parent}{file}"))
}

/// The children to walk: an `mc:AlternateContent` is one of its branches,
/// the first (the other repeats the same object for an older reader).
fn walk(el: &El) -> Vec<&El> {
    if el.ns == Ns::Mc && el.local == "AlternateContent" {
        return el.children.iter().take(1).collect();
    }
    el.children.iter().collect()
}

fn relationship_ids(el: &El, out: &mut BTreeSet<(String, String)>) {
    for a in &el.attrs {
        if a.ns == Ns::R && !a.value.is_empty() {
            out.insert((a.local.clone(), a.value.clone()));
        }
    }
    // Both branches of an alternate content are read by someone.
    for c in &el.children {
        relationship_ids(c, out);
    }
}

fn attr<'a>(el: &'a El, local: &str) -> Option<&'a str> {
    el.attrs
        .iter()
        .find(|a| a.local == local)
        .map(|a| a.value.as_str())
}

/// The `id` attribute of every `local` element below `el`.
fn ids_of<'a>(el: &'a El, local: &str, out: &mut Vec<&'a str>) {
    for c in walk(el) {
        if c.local == local {
            out.extend(attr(c, "id"));
        }
        ids_of(c, local, out);
    }
}

fn twice(name: &str, what: &str, ids: &[&str], out: &mut BTreeSet<String>) {
    let mut seen = BTreeSet::new();
    for id in ids {
        if !seen.insert(*id) {
            out.insert(format!("{name}: {what} id {id} twice"));
        }
    }
}

fn word<'a>(
    main: &str,
    root: &El,
    trees: &BTreeMap<&str, El>,
    type_of: &dyn Fn(&str) -> Option<&'a str>,
    out: &mut BTreeSet<String>,
) {
    if root.local != "document" || !root.children.iter().any(|c| c.local == "body") {
        out.insert(format!("{main}: not a w:document with a w:body"));
    }
    for (name, root) in trees {
        if !type_of(name).is_some_and(|t| t.contains("wordprocessingml")) {
            continue;
        }
        for (element, what) in [
            ("comment", "comment"),
            ("footnote", "footnote"),
            ("endnote", "endnote"),
        ] {
            // The notes and comments are their part's direct children.
            if root.local == format!("{element}s") {
                let ids: Vec<&str> = root
                    .children
                    .iter()
                    .filter(|c| c.local == element)
                    .filter_map(|c| attr(c, "id"))
                    .collect();
                twice(name, what, &ids, out);
            }
        }
        for (element, what) in [("docPr", "drawing object"), ("bookmarkStart", "bookmark")] {
            let mut ids = Vec::new();
            ids_of(root, element, &mut ids);
            twice(name, what, &ids, out);
        }
    }
}

fn deck(
    main: &str,
    root: &El,
    trees: &BTreeMap<&str, El>,
    rels: &BTreeMap<String, Relationships>,
    parts: &BTreeMap<&str, &[u8]>,
    out: &mut BTreeSet<String>,
) {
    if root.local != "presentation" {
        out.insert(format!("{main}: not a p:presentation"));
        return;
    }
    let own = rels.get(main);
    let target = |part: &str, suffix: &str| -> Option<String> {
        rels.get(part)?
            .all_of_type(suffix)
            .map(|r| resolve_target(part_dir(part), &r.target))
            .find(|t| parts.contains_key(t.as_str()))
    };
    let listed = |list: &str, item: &str| -> Vec<(&str, &str)> {
        root.children
            .iter()
            .filter(|c| c.local == list)
            .flat_map(|l| &l.children)
            .filter(|c| c.local == item)
            .map(|c| {
                let rid = c
                    .attrs
                    .iter()
                    .find(|a| a.ns == Ns::R && a.local == "id")
                    .map_or("", |a| a.value.as_str());
                (attr_no_ns(c, "id"), rid)
            })
            .collect()
    };
    let slides = listed("sldIdLst", "sldId");
    let masters = listed("sldMasterIdLst", "sldMasterId");
    if masters.is_empty() {
        out.insert(format!("{main}: no slide master listed"));
    }
    twice(
        main,
        "slide",
        &slides.iter().map(|s| s.0).collect::<Vec<_>>(),
        out,
    );
    twice(
        main,
        "slide relationship",
        &slides.iter().map(|s| s.1).collect::<Vec<_>>(),
        out,
    );
    // Masters and their layouts draw their ids from one set.
    let mut layout_ids: Vec<String> = masters.iter().map(|m| m.0.to_string()).collect();

    let part_of = |rid: &str, suffix: &str| -> Option<String> {
        let rel = own?.by_id(rid)?;
        rel.is_type(suffix)
            .then(|| resolve_target(part_dir(main), &rel.target))
    };
    for (_, rid) in &masters {
        let Some(master) = part_of(rid, "/slideMaster") else {
            out.insert(format!(
                "{main}: master {rid} is not a slideMaster relationship"
            ));
            continue;
        };
        if target(&master, "/theme").is_none() {
            out.insert(format!("{master}: no theme"));
        }
        if let Some(m) = trees.get(master.as_str()) {
            let mut ids = Vec::new();
            ids_of(m, "sldLayoutId", &mut ids);
            layout_ids.extend(ids.iter().map(|s| s.to_string()));
            shape_ids(&master, m, out);
        }
    }
    twice(
        main,
        "master or layout",
        &layout_ids.iter().map(String::as_str).collect::<Vec<_>>(),
        out,
    );
    let mut owner: BTreeMap<String, String> = BTreeMap::new();
    let mut charts: BTreeSet<String> = BTreeSet::new();
    for (_, rid) in &slides {
        let Some(slide) = part_of(rid, "/slide") else {
            out.insert(format!("{main}: slide {rid} is not a slide relationship"));
            continue;
        };
        let Some(layout) = target(&slide, "/slideLayout") else {
            out.insert(format!("{slide}: no slide layout"));
            continue;
        };
        if target(&layout, "/slideMaster").is_none() {
            out.insert(format!("{layout}: no slide master"));
        }
        if let Some(s) = trees.get(slide.as_str()) {
            shape_ids(&slide, s, out);
        }
        // What a slide owns belongs to one slide: PowerPoint 16.115 loads a
        // deck in which two slides share a chart or a diagram part and then
        // refuses the next file it is given (the open-check lane's duplicated
        // slides), and a copy of a slide it makes itself has its own copy of
        // each of these parts.
        for owned in owned_targets(rels, &slide, &OWNED_BY_A_SLIDE) {
            if type_is(rels, &slide, &owned, "/chart") {
                charts.insert(owned.clone());
            }
            if let Some(first) = owner.insert(owned.clone(), slide.clone()) {
                if first != slide {
                    out.insert(format!("{owned}: shared by {first} and {slide}"));
                }
            }
        }
    }
    // A chart's embedded workbook is that chart's.
    let mut owner: BTreeMap<String, String> = BTreeMap::new();
    for chart in &charts {
        for owned in owned_targets(rels, chart, &["/package"]) {
            if let Some(first) = owner.insert(owned.clone(), chart.clone()) {
                out.insert(format!("{owned}: shared by {first} and {chart}"));
            }
        }
    }
}

/// The relationships of a slide whose target is that slide's alone.
const OWNED_BY_A_SLIDE: [&str; 9] = [
    "/chart",
    "/chartEx",
    "/diagramData",
    "/diagramLayout",
    "/diagramQuickStyle",
    "/diagramColors",
    "/diagramDrawing",
    "/notesSlide",
    "/comments",
];

/// The parts `part` names through an internal relationship of one of
/// `types`, each once.
fn owned_targets(
    rels: &BTreeMap<String, Relationships>,
    part: &str,
    types: &[&str],
) -> BTreeSet<String> {
    rels.get(part)
        .into_iter()
        .flat_map(|r| &r.items)
        .filter(|r| r.target_mode.as_deref() != Some("External"))
        .filter(|r| types.iter().any(|t| r.is_type(t)))
        .map(|r| resolve_target(part_dir(part), &r.target))
        .collect()
}

/// Whether `part` names `target` through a relationship of type `suffix`.
fn type_is(rels: &BTreeMap<String, Relationships>, part: &str, target: &str, suffix: &str) -> bool {
    rels.get(part)
        .into_iter()
        .flat_map(|r| &r.items)
        .any(|r| r.is_type(suffix) && resolve_target(part_dir(part), &r.target) == target)
}

/// An attribute in no namespace (`id`, beside `r:id`).
fn attr_no_ns<'a>(el: &'a El, local: &str) -> &'a str {
    el.attrs
        .iter()
        .find(|a| a.ns != Ns::R && a.local == local)
        .map_or("", |a| a.value.as_str())
}

fn shape_ids(name: &str, root: &El, out: &mut BTreeSet<String>) {
    let mut ids = Vec::new();
    ids_of(root, "cNvPr", &mut ids);
    twice(name, "shape", &ids, out);
}

/// What the writer made wrong: the problems of `written` that `original`
/// (the file it was written from, when there is one) does not have.
pub fn introduced(original: Option<&[u8]>, written: &[u8], kind: Kind) -> Vec<String> {
    // A test writes from one original many times: its problems are read once.
    static SEEN: Mutex<BTreeMap<(u64, usize, Kind), BTreeSet<String>>> =
        Mutex::new(BTreeMap::new());
    let before = original
        .map(|o| {
            let mut h = 0xcbf2_9ce4_8422_2325u64;
            for b in o {
                h = (h ^ u64::from(*b)).wrapping_mul(0x0000_0100_0000_01b3);
            }
            let key = (h, o.len(), kind);
            if let Some(p) = SEEN.lock().unwrap().get(&key) {
                return p.clone();
            }
            let p = problems(o, kind);
            SEEN.lock().unwrap().insert(key, p.clone());
            p
        })
        .unwrap_or_default();
    problems(written, kind)
        .into_iter()
        .filter(|p| !before.contains(p))
        .collect()
}

/// Panics, naming each fault, when the writer made a package Word or
/// PowerPoint would refuse or repair.
#[track_caller]
pub fn assert_written(original: Option<&[u8]>, written: &[u8], kind: Kind) {
    let found = introduced(original, written, kind);
    assert!(
        found.is_empty(),
        "the written {} is not a sound package:\n  {}",
        match kind {
            Kind::Word => ".docx",
            Kind::PowerPoint => ".pptx",
        },
        found.join("\n  ")
    );
}
