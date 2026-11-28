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

//! The parts a slide owns: a duplicate gets copies of them.
//!
//! PowerPoint holds some parts to one slide. Asked for a copy of a slide in
//! the same deck, it writes the copy its own chart part with the chart's
//! embedded workbook, its own diagram data, layout, quick style, colours and
//! drawing, its own tags, its own notes slide and its own comments part,
//! each a copy under the next free name; the layout, the pictures, the media
//! and an embedded object's file stay shared (PowerPoint 16.115, slide ADR
//! 726). A deck in which two slides share a chart or a diagram part is
//! loaded and then leaves PowerPoint refusing every later open.
//!
//! The notes slide and the comments are written with the slide (`lib.rs`).
//! This pass runs over the written package and gives every duplicate its
//! own copy of whatever else it would share: the part, the parts that part
//! depends on, their relationships and content types.

use std::collections::{BTreeMap, BTreeSet};

use paged_ooxml::opc::OpcPackage;
use paged_ooxml::rels::{part_dir, rels_part_name, resolve_target, Relationship, Relationships};
use paged_ooxml::ContentTypes;

use crate::slide::relative;
use crate::write_rels;

/// The relationships of a slide whose target belongs to that slide alone.
/// An embedded object's file (`/package`, `/oleObject`) is not among them:
/// PowerPoint leaves it shared.
const OWNED: [&str; 8] = [
    "/chart",
    "/chartEx",
    "/diagramData",
    "/diagramLayout",
    "/diagramQuickStyle",
    "/diagramColors",
    "/diagramDrawing",
    "/tags",
];

/// The relationships of an owned part whose target stays shared: pictures
/// and media, links, and the deck's own structure. Every other part an
/// owned part names is copied with it (a chart's workbook, style, colours,
/// user shapes and theme override).
const SHARED: [&str; 12] = [
    "/image",
    "/hdphoto",
    "/media",
    "/video",
    "/audio",
    "/font",
    "/hyperlink",
    "/slide",
    "/slideLayout",
    "/slideMaster",
    "/notesMaster",
    "/theme",
];

fn internal(r: &Relationship) -> bool {
    r.target_mode.as_deref() != Some("External") && !r.target.is_empty() && r.target != "NULL"
}

fn owned(r: &Relationship) -> bool {
    internal(r) && OWNED.iter().any(|t| r.is_type(t))
}

/// A written slide: its part, and whether it is a duplicate (a second
/// slide part made from one source slide).
pub(crate) struct Slide<'a> {
    pub part: &'a str,
    pub duplicate: bool,
}

struct Copier<'a> {
    pkg: &'a OpcPackage,
    out: &'a mut BTreeMap<String, Vec<u8>>,
    /// The deck's content types, and the ones this export added.
    types: &'a ContentTypes,
    added: &'a [(String, &'a str)],
    /// The content type overrides of the copies: (part, content type).
    new_types: Vec<(String, String)>,
}

impl Copier<'_> {
    fn bytes(&self, part: &str) -> Option<Vec<u8>> {
        self.out
            .get(part)
            .cloned()
            .or_else(|| self.pkg.part(part).map(|b| b.to_vec()))
    }

    /// The next free name beside `part`: `chart1.xml` → `chart6.xml`, with
    /// the number after the highest one in use.
    fn fresh_name(&self, part: &str) -> String {
        let dir = part_dir(part);
        let file = part.rsplit('/').next().unwrap_or(part);
        let (base, ext) = match file.rsplit_once('.') {
            Some((b, e)) => (b, format!(".{e}")),
            None => (file, String::new()),
        };
        let stem = base.trim_end_matches(|c: char| c.is_ascii_digit());
        let number = |name: &str| -> Option<u32> {
            let f = name.strip_prefix(dir)?.strip_prefix('/')?;
            let digits = f.strip_prefix(stem)?.strip_suffix(ext.as_str())?;
            if digits.is_empty() {
                return Some(0);
            }
            digits.parse().ok()
        };
        let next = self
            .pkg
            .file_names()
            .chain(self.out.keys().map(String::as_str))
            .filter_map(number)
            .max()
            .unwrap_or(0)
            + 1;
        format!("{dir}/{stem}{next}{ext}")
    }

    /// Copies `part` and what it depends on; answers the copy's name, or
    /// `None` when the part is not in the package. `made` holds the copies
    /// of one slide by their source, so a part named twice is copied once.
    fn copy(&mut self, part: &str, made: &mut BTreeMap<String, String>) -> Option<String> {
        if let Some(done) = made.get(part) {
            return Some(done.clone());
        }
        let bytes = self.bytes(part)?;
        let name = self.fresh_name(part);
        self.out.insert(name.clone(), bytes);
        made.insert(part.to_string(), name.clone());
        let abs = format!("/{part}");
        let ct = self
            .added
            .iter()
            .find(|(p, _)| p == part)
            .map(|(_, ct)| (*ct).to_string())
            .or_else(|| {
                self.types
                    .overrides
                    .iter()
                    .find(|(p, _)| p.eq_ignore_ascii_case(&abs))
                    .map(|(_, ct)| ct.clone())
            });
        if let Some(ct) = ct {
            self.new_types.push((name.clone(), ct));
        }
        if let Some(rels) = self.bytes(&rels_part_name(part)) {
            let mut r = Relationships::parse(&rels);
            let mut changed = false;
            for rel in &mut r.items {
                if !internal(rel) || SHARED.iter().any(|t| rel.is_type(t)) {
                    continue;
                }
                let target = resolve_target(part_dir(part), &rel.target);
                if let Some(copy) = self.copy(&target, made) {
                    rel.target = relative(part_dir(&name), &copy);
                    changed = true;
                }
            }
            let rels = if changed { write_rels(&r) } else { rels };
            self.out.insert(rels_part_name(&name), rels);
        }
        Some(name)
    }
}

/// Gives every duplicate among `slides` its own copy of each owned part
/// another written slide also names. `out` holds the parts this export
/// wrote (every written slide's relationships among them) and takes the
/// copies; the answer is the copies' content type overrides.
pub(crate) fn give_duplicates_their_own(
    pkg: &OpcPackage,
    slides: &[Slide<'_>],
    types: &ContentTypes,
    added: &[(String, &str)],
    out: &mut BTreeMap<String, Vec<u8>>,
) -> Vec<(String, String)> {
    let mut c = Copier {
        pkg,
        out,
        types,
        added,
        new_types: Vec::new(),
    };
    // What the slides that keep their parts name is theirs.
    let mut claimed: BTreeSet<String> = BTreeSet::new();
    for s in slides.iter().filter(|s| !s.duplicate) {
        let Some(b) = c.bytes(&rels_part_name(s.part)) else {
            continue;
        };
        for r in Relationships::parse(&b).items.iter().filter(|r| owned(r)) {
            claimed.insert(resolve_target(part_dir(s.part), &r.target));
        }
    }
    for s in slides.iter().filter(|s| s.duplicate) {
        let rp = rels_part_name(s.part);
        let Some(b) = c.bytes(&rp) else { continue };
        let mut r = Relationships::parse(&b);
        let mut made: BTreeMap<String, String> = BTreeMap::new();
        let mut changed = false;
        for rel in r.items.iter_mut().filter(|r| owned(r)) {
            let target = resolve_target(part_dir(s.part), &rel.target);
            if !claimed.contains(&target) {
                claimed.insert(target);
                continue;
            }
            if let Some(copy) = c.copy(&target, &mut made) {
                rel.target = relative(part_dir(s.part), &copy);
                changed = true;
            }
        }
        claimed.extend(made.into_values());
        if changed {
            c.out.insert(rp, write_rels(&r));
        }
    }
    c.new_types
}
