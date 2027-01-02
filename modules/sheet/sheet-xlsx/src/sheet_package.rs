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

//! The sheets of a package moved, copied and deleted (sheet ADR 544).
//!
//! A file refers to its sheets by name, and only the workbook part counts
//! them (`localSheetId`, `activeTab`). So these edits are made on the
//! package: the `<sheet>` rows, the counted attributes, the references in
//! formula text (`sheet_refs.rs`) and, for a copy, the parts two sheets may
//! not share. [`SheetPackage::open`] reads the result as a document again,
//! which puts every table kept by sheet number right at once.

use std::collections::{BTreeMap, BTreeSet};

use sheet_core::casefold::eq;
use sheet_core::names::{NameDef, NameTable};
use sheet_core::SheetId;

use crate::error::XlsxError;
use crate::opc::{OpcContainer, PartEntry};
use crate::preserve::CapturedSubtrees;
use crate::rels::{parse_rels, part_dir, rels_part_name, resolve_target, Relationship};
use crate::sheet_doc::SheetBinding;
use crate::sheet_refs::{edit_refs, edit_xml, moved_index, SheetEdit};
use crate::splice::{
    attr_local, attrs_of, children_of, render_tag, replace_start_tag, root_children, set_attr,
    splice, Span,
};
use crate::table_doc::TableDef;
use crate::threaded::GuidGen;
use crate::XlsxDocument;

/// The longest name a sheet may have.
const MAX_SHEET_NAME: usize = 31;

/// A package opened for an edit of its sheets.
pub struct SheetPackage {
    /// Only the package side is read: parts, sheet parts, defined names.
    doc: XlsxDocument,
    names: Vec<String>,
}

/// What a relationship of a copied part leads to.
enum Follow {
    /// A part of its own for the copy.
    Copy,
    /// One part both use (a picture, a pivot cache).
    Share,
    /// Something Paged cannot copy, named for the message.
    Refuse(String),
}

fn follow(rel: &Relationship) -> Follow {
    let kind = rel.rel_type.rsplit('/').next().unwrap_or_default();
    match kind {
        "drawing"
        | "vmlDrawing"
        | "comments"
        | "threadedComment"
        | "table"
        | "printerSettings"
        | "ctrlProp"
        | "control"
        | "activeXControlBinary"
        | "oleObject"
        | "package"
        | "chart"
        | "chartEx"
        | "chartUserShapes"
        | "chartStyle"
        | "chartColorStyle"
        | "themeOverride"
        | "diagramData"
        | "diagramLayout"
        | "diagramQuickStyle"
        | "diagramColors"
        | "diagramDrawing"
        | "pivotTable"
        | "customProperty" => Follow::Copy,
        "image"
        | "hdphoto"
        | "media"
        | "audio"
        | "video"
        | "hyperlink"
        | "pivotCacheDefinition" => Follow::Share,
        "slicer" => Follow::Refuse("a slicer".into()),
        "timeline" => Follow::Refuse("a timeline".into()),
        "queryTable" => Follow::Refuse("a data connection".into()),
        other => Follow::Refuse(format!("content Paged does not know ({other})")),
    }
}

/// What a copy changes, and which parts it has made.
struct Copying<'a> {
    edit: SheetEdit<'a>,
    /// Per table part of the sheet: the copy's id and name.
    tables: &'a BTreeMap<String, (u32, String)>,
    /// What a chart's hidden `_xlchart` names stand for.
    hidden_names: &'a [(String, String)],
    /// Old thread ids and the copy's.
    guids: &'a [(String, String)],
    made: BTreeMap<String, String>,
}

/// The content types whose parts name sheets in formula text. A linked
/// workbook's sheets are its own, and custom XML is the user's.
fn names_sheets(content_type: &str) -> bool {
    [
        "sheet+xml",
        "drawing+xml",
        "vmlDrawing",
        "chart+xml",
        "chartex+xml",
        "chartshapes+xml",
        "table+xml",
        "pivotCacheDefinition+xml",
        "controlproperties+xml",
        "activeX+xml",
    ]
    .iter()
    .any(|k| content_type.ends_with(k))
}

fn external(rel: &Relationship) -> bool {
    rel.target_mode.as_deref() == Some("External")
}

impl XlsxDocument {
    /// A document of which only the package is read.
    fn package_only(
        container: OpcContainer,
        workbook_part: String,
        wb_rels_part: String,
    ) -> XlsxDocument {
        XlsxDocument {
            model: Default::default(),
            properties: Default::default(),
            formula_texts: Default::default(),
            visual_styles: Default::default(),
            dxfs: Default::default(),
            dxf_models: Default::default(),
            conditional_formats: Default::default(),
            cf_models: Default::default(),
            charts: Default::default(),
            chartsheets: Default::default(),
            sparklines: Default::default(),
            chart_theme: Default::default(),
            chart_style: Default::default(),
            external_links: Default::default(),
            freeze_panes: Default::default(),
            data_validations: Default::default(),
            comments: Default::default(),
            data_tables: Default::default(),
            shared_strings: Default::default(),
            shared_part: None,
            container,
            bindings: Vec::new(),
            workbook_part,
            wb_rels_part,
            loaded_calc: Default::default(),
            styles_part: None,
            metadata_part: None,
            dynamic_cm: None,
        }
    }

    /// The package's parts that name sheets in formula text.
    pub(crate) fn parts_naming_sheets(&self) -> Vec<String> {
        self.container
            .parts
            .iter()
            .map(PartEntry::name)
            .filter(|n| {
                self.container
                    .content_types
                    .content_type_of(&format!("/{n}"))
                    .is_some_and(names_sheets)
            })
            .map(str::to_string)
            .collect()
    }

    /// Edit the sheet names in the links between parts: a shape's link to a
    /// place in the workbook is a relationship (`#Data!A1`).
    pub(crate) fn edit_link_targets(&mut self, edit: &SheetEdit<'_>) -> Result<(), XlsxError> {
        let rels: Vec<String> = self
            .container
            .parts
            .iter()
            .map(PartEntry::name)
            .filter(|n| n.contains("drawings/_rels/") && n.ends_with(".rels"))
            .map(str::to_string)
            .collect();
        for part in rels {
            let Some(raw) = self.part_bytes(&part) else {
                continue;
            };
            let out = with_link_targets(&raw, edit)?;
            if out != raw {
                self.set_part_bytes(&part, out);
            }
        }
        Ok(())
    }

    /// Edit every formula text of the package's parts and defined names.
    fn edit_all_refs(&mut self, edit: &SheetEdit<'_>) -> Result<(), XlsxError> {
        for part in self.parts_naming_sheets() {
            let Some(raw) = self.part_bytes(&part) else {
                continue;
            };
            if let Some(out) = edit_xml(&raw, edit)? {
                self.set_part_bytes(&part, out);
            }
        }
        if !matches!(edit, SheetEdit::Delete { .. }) {
            self.edit_link_targets(edit)?;
        }
        self.edit_defined_names(|_, text| {
            Some(edit_refs(text, edit).unwrap_or_else(|| text.to_string()))
        })
    }
}

/// A `.rels` part with the places its `#Sheet!A1` targets name edited.
fn with_link_targets(raw: &[u8], edit: &SheetEdit<'_>) -> Result<Vec<u8>, XlsxError> {
    let (kids, _) = root_children(raw)?;
    let mut out = raw.to_vec();
    for k in kids.iter().rev().filter(|k| k.local == "Relationship") {
        let mut a = attrs_of(raw, k)?;
        let Some(target) = attr_local(&a, "Target") else {
            continue;
        };
        let Some(place) = target.strip_prefix('#') else {
            continue;
        };
        if let Some(new) = edit_refs(&place.replace("%20", " "), edit) {
            set_attr(
                &mut a,
                "Target",
                Some(format!("#{}", new.replace(' ', "%20"))),
            );
            out = replace_start_tag(&out, k, &render_tag(&k.qname, &a, k.empty));
        }
    }
    Ok(out)
}

/// `name (2)`, or the next free number, within a sheet name's 31 characters.
/// A name that ends in a number counts on from it (`Plan (2024)` becomes
/// `Plan (2025)`), as in Excel.
fn copy_name(name: &str, taken: &[String]) -> String {
    let numbered = || {
        let (base, n) = name.strip_suffix(')')?.rsplit_once(" (")?;
        let digits = !n.is_empty() && n.bytes().all(|c| c.is_ascii_digit());
        Some((base, n.parse::<u32>().ok().filter(|_| digits)?))
    };
    let (base, last) = numbered().unwrap_or((name, 1));
    let mut n = u64::from(last) + 1;
    loop {
        let tail = format!(" ({n})");
        let room = MAX_SHEET_NAME - tail.len();
        let head: String = base.chars().take(room).collect();
        let cand = format!("{head}{tail}");
        if !taken.iter().any(|t| eq(t, &cand)) {
            return cand;
        }
        n += 1;
    }
}

impl SheetPackage {
    /// Read the package (not its cells).
    pub fn read(bytes: &[u8]) -> Result<SheetPackage, XlsxError> {
        let container = OpcContainer::read(bytes)?;
        let part = |name: &str| container.part(name).map(|p| p.bytes());
        let root = part("_rels/.rels")
            .ok_or_else(|| XlsxError::Structure("missing _rels/.rels".into()))?;
        let workbook_part = parse_rels(root)?
            .by_type_suffix(crate::rels::REL_OFFICE_DOCUMENT)
            .map(|r| resolve_target("", &r.target))
            .ok_or_else(|| XlsxError::Structure("no officeDocument relationship".into()))?;
        let wb_rels_part = rels_part_name(&workbook_part);
        let workbook = part(&workbook_part)
            .ok_or_else(|| XlsxError::Structure(format!("missing workbook {workbook_part}")))?;
        let parsed = crate::parts::workbook::parse(workbook)?;
        let rels = match part(&wb_rels_part) {
            Some(b) => parse_rels(b)?,
            None => Default::default(),
        };
        let base = part_dir(&workbook_part).to_string();
        let mut bindings = Vec::with_capacity(parsed.sheets.len());
        for (i, s) in parsed.sheets.iter().enumerate() {
            let target = rels
                .target_of(&s.rid)
                .ok_or_else(|| XlsxError::Structure(format!("sheet {} has no part", s.name)))?;
            bindings.push(SheetBinding {
                sheet_id: i as SheetId,
                part_name: resolve_target(&base, target),
                captured: CapturedSubtrees::default(),
                edits: Vec::new(),
                data_tables: Vec::new(),
            });
        }
        let names = parsed.sheets.iter().map(|s| s.name.clone()).collect();
        let mut doc = XlsxDocument::package_only(container, workbook_part, wb_rels_part);
        doc.model.names = parsed.names;
        doc.bindings = bindings;
        Ok(SheetPackage { doc, names })
    }

    /// The sheets' names, in tab order.
    pub fn names(&self) -> &[String] {
        &self.names
    }

    /// The edited package, read as a document.
    pub fn open(self) -> Result<XlsxDocument, XlsxError> {
        XlsxDocument::from_container(self.doc.container)
    }

    fn part_of(&self, sheet: usize) -> Result<String, XlsxError> {
        self.doc
            .bindings
            .get(sheet)
            .map(|b| b.part_name.clone())
            .ok_or_else(|| XlsxError::Structure(format!("no sheet {sheet}")))
    }

    /// Rewrite the workbook part: `f` gets its bytes and the `<sheet>` rows.
    fn edit_workbook(
        &mut self,
        f: impl FnOnce(&[u8], &[Span]) -> Result<Vec<u8>, XlsxError>,
    ) -> Result<(), XlsxError> {
        let wb = self.doc.workbook_bytes()?;
        let (_, rows, _) = self.doc.sheet_spans(&wb)?;
        let out = f(&wb, &rows)?;
        let part = self.doc.workbook_part.clone();
        self.doc.set_part_bytes(&part, out);
        Ok(())
    }

    /// Renumber what counts the sheets: the views' active and first tab and
    /// the sheet of each sheet-local name. A name whose sheet is gone goes.
    fn renumber(
        &mut self,
        active: impl Fn(usize) -> usize,
        first: impl Fn(usize) -> usize,
        local: impl Fn(usize) -> Option<usize>,
    ) -> Result<(), XlsxError> {
        self.edit_workbook(|wb, _| {
            let (kids, _) = root_children(wb)?;
            let Some(views) = kids.iter().find(|k| k.local == "bookViews") else {
                return Ok(wb.to_vec());
            };
            let (views, _) = children_of(wb, views)?;
            let mut out = wb.to_vec();
            for v in views.iter().rev() {
                let mut a = attrs_of(wb, v)?;
                let was = a.clone();
                let read = |a: &[(String, String)], key: &str| {
                    attr_local(a, key).and_then(|s| s.parse::<usize>().ok())
                };
                // No `activeTab` is the first tab.
                let now = active(read(&a, "activeTab").unwrap_or(0));
                if now != 0 || read(&a, "activeTab").is_some() {
                    set_attr(&mut a, "activeTab", Some(now.to_string()));
                }
                if let Some(n) = read(&a, "firstSheet") {
                    set_attr(&mut a, "firstSheet", Some(first(n).to_string()));
                }
                if a != was {
                    out = replace_start_tag(&out, v, &render_tag(&v.qname, &a, v.empty));
                }
            }
            Ok(out)
        })?;
        self.doc.edit_defined_names(|a, text| {
            if let Some(n) = attr_local(a, "localSheetId").and_then(|s| s.parse::<usize>().ok()) {
                set_attr(a, "localSheetId", Some(local(n)?.to_string()));
            }
            Some(text.to_string())
        })
    }

    /// Put the sheet at `from` at position `to` of the tabs.
    pub fn move_sheet(&mut self, from: usize, to: usize) -> Result<(), XlsxError> {
        let n = self.names.len();
        if from >= n || to >= n {
            return Err(XlsxError::Structure(format!("no sheet {}", from.max(to))));
        }
        if from == to {
            return Ok(());
        }
        self.edit_workbook(|wb, rows| {
            let mut order: Vec<&Span> = rows.iter().collect();
            let row = order.remove(from);
            order.insert(to, row);
            // Each place keeps what stands around it; the rows change places.
            let mut out = wb[..rows[0].start].to_vec();
            for (i, row) in order.iter().enumerate() {
                out.extend_from_slice(&wb[row.start..row.end]);
                let next = rows.get(i + 1).map_or(wb.len(), |r| r.start);
                out.extend_from_slice(&wb[rows[i].end..next]);
            }
            Ok(out)
        })?;
        let tabs = std::mem::take(&mut self.names);
        self.renumber(
            |i| moved_index(i, from, to),
            |i| i,
            |i| Some(moved_index(i, from, to)),
        )?;
        self.doc.edit_all_refs(&SheetEdit::Move {
            tabs: &tabs,
            from,
            to,
        })?;
        self.names = tabs;
        let name = self.names.remove(from);
        self.names.insert(to, name);
        Ok(())
    }

    /// Delete the sheet at `at` with the parts only it uses. What referred
    /// to it, or to a table on it, reads `#REF!`.
    pub fn delete_sheet(&mut self, at: usize) -> Result<(), XlsxError> {
        let part = self.part_of(at)?;
        if self.names.len() <= 1 {
            return Err(XlsxError::Structure(
                "a workbook must keep at least one sheet".into(),
            ));
        }
        self.refuse_slicers(at, &part)?;
        let tables: Vec<String> = self
            .doc
            .table_defs(at as SheetId)
            .iter()
            .map(TableDef::name)
            .collect();
        let mut rid = String::new();
        self.edit_workbook(|wb, rows| {
            let row = rows
                .get(at)
                .ok_or_else(|| XlsxError::Structure(format!("no <sheet> row {at}")))?;
            rid = attr_local(&attrs_of(wb, row)?, "id").unwrap_or_default();
            Ok(splice(wb, row.start, row.end, b""))
        })?;
        let last = self.names.len() - 2;
        let down = |i: usize| if i > at { i - 1 } else { i }.min(last);
        self.renumber(down, down, |i| (i != at).then(|| down(i)))?;
        let rels = self.doc.wb_rels_part.clone();
        self.doc.remove_rel(&rels, &rid)?;
        for part in self.doc.parts_only_reached_from(&part)? {
            self.doc.container.parts.retain(|p| p.name() != part);
            self.doc.remove_override(&part)?;
        }
        let tabs = std::mem::take(&mut self.names);
        self.doc.edit_all_refs(&SheetEdit::Delete {
            tabs: &tabs,
            at,
            tables: &tables,
        })?;
        self.names = tabs;
        self.names.remove(at);
        self.doc.bindings.remove(at);
        for (i, b) in self.doc.bindings.iter_mut().enumerate() {
            b.sheet_id = i as SheetId;
        }
        Ok(())
    }

    /// A slicer filters a table or a pivot table by its number. Without that
    /// table Excel finds the workbook damaged, so the delete is refused.
    fn refuse_slicers(&self, at: usize, part: &str) -> Result<(), XlsxError> {
        let refuse = || {
            Err(XlsxError::Structure(
                "a slicer or timeline belongs to this sheet; remove it in Excel first".into(),
            ))
        };
        if let Some(raw) = self.doc.part_bytes(&rels_part_name(part)) {
            if parse_rels(&raw)?
                .items
                .iter()
                .any(|r| r.is_type("/slicer") || r.is_type("/timeline"))
            {
                return refuse();
            }
        }
        let wb = self.doc.workbook_bytes()?;
        let (_, rows, _) = self.doc.sheet_spans(&wb)?;
        let mut needles: Vec<String> = self
            .doc
            .table_defs(at as SheetId)
            .iter()
            .map(|t| format!("tableId=\"{}\"", t.id()))
            .collect();
        if let Some(row) = rows.get(at) {
            if let Some(id) = attr_local(&attrs_of(&wb, row)?, "sheetId") {
                needles.push(format!("tabId=\"{id}\""));
            }
        }
        for p in &self.doc.container.parts {
            if !(p.name().contains("slicerCaches/") || p.name().contains("timelineCaches/")) {
                continue;
            }
            let text = String::from_utf8_lossy(p.bytes());
            if needles.iter().any(|n| text.contains(n.as_str())) {
                return refuse();
            }
        }
        Ok(())
    }

    /// Copy the sheet at `at` and put the copy right after it. Returns the
    /// copy's position; its name is in [`names`](Self::names). Refuses, with
    /// nothing changed, a sheet that holds something Paged cannot copy.
    pub fn duplicate_sheet(&mut self, at: usize) -> Result<usize, XlsxError> {
        let part = self.part_of(at)?;
        let old = self.names[at].clone();
        if self.doc.has_vba_project() {
            return Err(XlsxError::Structure(
                "this workbook has macros, and the code behind a sheet cannot be copied".into(),
            ));
        }
        self.refuse_uncopied(&part)?;
        let new = copy_name(&old, &self.names);
        let tables = self.copied_tables(at as SheetId);
        let renamed: Vec<(String, String)> = self
            .doc
            .table_defs(at as SheetId)
            .iter()
            .filter_map(|t| Some((t.name(), tables.get(&t.part)?.1.clone())))
            .collect();
        let edit = SheetEdit::Copy {
            old: &old,
            new: &new,
            tables: &renamed,
        };
        let guids = self.copied_guids(&part, &new)?;
        let hidden = self.hidden_chart_names(&edit);
        let mut cx = Copying {
            edit,
            tables: &tables,
            hidden_names: &hidden,
            guids: &guids,
            made: BTreeMap::new(),
        };
        let copy = self.copy_part(&part, &mut cx)?;

        // The workbook: the relationship, the tab, the names.
        let raw = self.doc.part_bytes(&self.doc.wb_rels_part);
        let rels = parse_rels(raw.as_deref().unwrap_or_default())?;
        let base = part_dir(&self.doc.workbook_part).to_string();
        let rel = rels
            .items
            .iter()
            .find(|r| resolve_target(&base, &r.target) == part)
            .ok_or_else(|| XlsxError::Structure(format!("no relationship to {part}")))?;
        let rid = self
            .doc
            .add_workbook_rel(&rel.rel_type, &sibling(&rel.target, &copy))?;
        self.edit_workbook(|wb, rows| {
            let row = rows
                .get(at)
                .ok_or_else(|| XlsxError::Structure(format!("no <sheet> row {at}")))?;
            let mut next = 1u32;
            for r in rows {
                let id = attr_local(&attrs_of(wb, r)?, "sheetId").and_then(|v| v.parse().ok());
                next = next.max(id.unwrap_or(0) + 1);
            }
            let mut a = attrs_of(wb, row)?;
            set_attr(&mut a, "name", Some(new.clone()));
            set_attr(&mut a, "sheetId", Some(next.to_string()));
            set_attr(&mut a, "id", Some(rid));
            let tag = render_tag(&row.qname, &a, true);
            Ok(splice(wb, row.end, row.end, tag.as_bytes()))
        })?;
        let up = |i: usize| if i > at { i + 1 } else { i };
        self.renumber(up, up, |i| Some(up(i)))?;
        self.copy_names(at, &edit)?;

        self.names.insert(at + 1, new);
        for b in &mut self.doc.bindings {
            b.sheet_id = up(b.sheet_id as usize) as SheetId;
        }
        self.doc.bindings.insert(
            at + 1,
            SheetBinding {
                sheet_id: (at + 1) as SheetId,
                part_name: copy,
                captured: CapturedSubtrees::default(),
                edits: Vec::new(),
                data_tables: Vec::new(),
            },
        );
        Ok(at + 1)
    }

    /// Refuse before anything changes: every part the copy would need.
    fn refuse_uncopied(&self, root: &str) -> Result<(), XlsxError> {
        let mut seen = BTreeSet::from([root.to_string()]);
        let mut work = vec![root.to_string()];
        while let Some(part) = work.pop() {
            let Some(raw) = self.doc.part_bytes(&rels_part_name(&part)) else {
                continue;
            };
            for r in parse_rels(&raw)?.items.iter().filter(|r| !external(r)) {
                match follow(r) {
                    Follow::Refuse(what) => {
                        return Err(XlsxError::Structure(format!(
                            "this sheet cannot be copied: it has {what}"
                        )))
                    }
                    Follow::Share => {}
                    Follow::Copy => {
                        let target = resolve_target(part_dir(&part), &r.target);
                        if seen.insert(target.clone()) {
                            work.push(target);
                        }
                    }
                }
            }
        }
        Ok(())
    }

    /// The id and name each table of `sheet` gets on the copy: the next free
    /// id, and the old name followed by the number after it (`Table1` becomes
    /// `Table13`), as Excel names them. Per table part.
    fn copied_tables(&self, sheet: SheetId) -> BTreeMap<String, (u32, String)> {
        let all = self.doc.all_table_defs();
        let mut id = all.iter().map(TableDef::id).max().unwrap_or(0);
        let mut taken: Vec<String> = all.iter().map(TableDef::name).collect();
        taken.extend(
            self.doc
                .model
                .names
                .iter()
                .map(|(_, d): (_, &NameDef)| d.name.to_string()),
        );
        let mut out = BTreeMap::new();
        for t in self.doc.table_defs(sheet) {
            id += 1;
            let mut n = id + 1;
            let name = loop {
                let plain = format!("{}{n}", t.name());
                // `ABC` followed by a number would be a cell.
                let cand = match sheet_core::parse_a1(&plain) {
                    Some(_) => format!("{}_{n}", t.name()),
                    None => plain,
                };
                if !taken.iter().any(|x| eq(x, &cand)) {
                    break cand;
                }
                n += 1;
            };
            taken.push(name.clone());
            out.insert(t.part, (id, name));
        }
        out
    }

    /// New ids for the threads on the sheet: a comment's id is unique in a
    /// workbook, and its note names it (`tc={…}`).
    fn copied_guids(&self, part: &str, new: &str) -> Result<Vec<(String, String)>, XlsxError> {
        let ids = |bytes: &[u8]| -> Result<Vec<String>, XlsxError> {
            let (kids, _) = root_children(bytes)?;
            let mut out = Vec::new();
            for k in &kids {
                out.extend(attr_local(&attrs_of(bytes, k)?, "id"));
            }
            Ok(out)
        };
        let Some(raw) = self.doc.part_bytes(&rels_part_name(part)) else {
            return Ok(Vec::new());
        };
        let rels = parse_rels(&raw)?;
        let mut used = BTreeSet::new();
        for p in &self.doc.container.parts {
            if p.name().contains("threadedComments/") && !p.name().ends_with(".rels") {
                used.extend(ids(p.bytes())?);
            }
        }
        let mut out = Vec::new();
        // Seeded by the copy's name: the same copy gets the same ids.
        let seed = new.bytes().fold(0xcbf2_9ce4_8422_2325u64, |h, b| {
            (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3)
        });
        let mut gen = GuidGen::new(seed);
        for rel in rels.all_of_type("/threadedComment") {
            let Some(bytes) = self
                .doc
                .part_bytes(&resolve_target(part_dir(part), &rel.target))
            else {
                continue;
            };
            for old in ids(&bytes)? {
                let fresh = loop {
                    let g = gen.next_guid();
                    if used.insert(g.clone()) {
                        break g;
                    }
                };
                out.push((old, fresh));
            }
        }
        Ok(out)
    }

    /// What the workbook's hidden `_xlchart` names say on the copy. Excel
    /// keeps a newer chart's ranges in them; the copy's chart states its own.
    fn hidden_chart_names(&self, edit: &SheetEdit<'_>) -> Vec<(String, String)> {
        let names: &NameTable = &self.doc.model.names;
        names
            .iter()
            .filter(|(_, d)| d.name.starts_with("_xlchart"))
            .filter_map(|(_, d)| match &d.target {
                sheet_core::names::NameTarget::Formula(t) => Some((
                    d.name.to_string(),
                    edit_refs(t, edit).unwrap_or_else(|| t.to_string()),
                )),
                _ => None,
            })
            .collect()
    }

    /// Copy `part` with every part of its own it leads to, edited for the
    /// copy. Returns the new part's name.
    fn copy_part(&mut self, part: &str, cx: &mut Copying<'_>) -> Result<String, XlsxError> {
        if let Some(made) = cx.made.get(part) {
            return Ok(made.clone());
        }
        let bytes = self
            .doc
            .part_bytes(part)
            .ok_or_else(|| XlsxError::Structure(format!("missing part {part}")))?;
        let new = self.free_part_name(part);
        cx.made.insert(part.to_string(), new.clone());
        let content_type = self
            .doc
            .container
            .content_types
            .content_type_of(&format!("/{part}"))
            .map(str::to_string);
        let bytes = copied_bytes(part, bytes, content_type.as_deref().unwrap_or_default(), cx)?;
        self.doc.container.parts.push(PartEntry::Opaque {
            name: new.clone(),
            bytes,
        });
        self.doc.container.dirty = true;
        if self
            .doc
            .container
            .content_types
            .has_override(&format!("/{part}"))
        {
            if let Some(ct) = &content_type {
                self.doc.add_override(&new, ct)?;
            }
        }
        let rels_part = rels_part_name(part);
        let Some(raw) = self.doc.part_bytes(&rels_part) else {
            return Ok(new);
        };
        // The copy's relationships keep their ids, so the part's own
        // references to them stay true.
        let mut targets: BTreeMap<String, String> = BTreeMap::new();
        for r in parse_rels(&raw)?.items.iter().filter(|r| !external(r)) {
            if !matches!(follow(r), Follow::Copy) {
                continue;
            }
            let target = resolve_target(part_dir(part), &r.target);
            if self.doc.container.part(&target).is_some() {
                let made = self.copy_part(&target, cx)?;
                targets.insert(r.id.clone(), sibling(&r.target, &made));
            }
        }
        let mut out = raw.clone();
        let (kids, _) = root_children(&raw)?;
        for k in kids.iter().rev() {
            let mut a = attrs_of(&raw, k)?;
            let Some(target) = attr_local(&a, "Id").and_then(|id| targets.get(&id)) else {
                continue;
            };
            set_attr(&mut a, "Target", Some(target.clone()));
            out = replace_start_tag(&out, k, &render_tag(&k.qname, &a, k.empty));
        }
        self.doc.container.parts.push(PartEntry::Opaque {
            name: rels_part_name(&new),
            bytes: with_link_targets(&out, &cx.edit)?,
        });
        Ok(new)
    }

    /// The first free name of `part`'s kind: `drawing1.xml` → `drawing2.xml`.
    fn free_part_name(&self, part: &str) -> String {
        let (stem, ext) = part.rsplit_once('.').unwrap_or((part, ""));
        let stem = stem.trim_end_matches(|c: char| c.is_ascii_digit());
        (1usize..)
            .map(|n| {
                if ext.is_empty() {
                    format!("{stem}{n}")
                } else {
                    format!("{stem}{n}.{ext}")
                }
            })
            .find(|cand| {
                !self
                    .doc
                    .container
                    .parts
                    .iter()
                    .any(|p| p.name().eq_ignore_ascii_case(cand))
            })
            .unwrap_or_default()
    }

    /// The copy's defined names: those of the sheet itself, and a name of the
    /// workbook that refers to the sheet gets one of the same name on the
    /// copy, which means the copy there (as Excel does).
    fn copy_names(&mut self, at: usize, edit: &SheetEdit<'_>) -> Result<(), XlsxError> {
        let wb = self.doc.workbook_bytes()?;
        let (kids, _) = root_children(&wb)?;
        let Some(list) = kids.iter().find(|k| k.local == "definedNames") else {
            return Ok(());
        };
        let (items, close) = children_of(&wb, list)?;
        let mut own: Vec<String> = Vec::new();
        let mut rows = Vec::new();
        for it in items
            .iter()
            .filter(|i| i.local == "definedName" && !i.empty)
        {
            let a = attrs_of(&wb, it)?;
            let name = attr_local(&a, "name").unwrap_or_default();
            let scope = attr_local(&a, "localSheetId").and_then(|s| s.parse::<usize>().ok());
            if scope == Some(at) {
                own.push(name.clone());
            }
            rows.push((it, a, name, scope));
        }
        let mut add = String::new();
        for (it, mut a, name, scope) in rows {
            let close_len = it.qname.len() + 3;
            let written = String::from_utf8_lossy(&wb[it.tag_end..it.end - close_len]);
            let text = quick_xml::escape::unescape(&written)
                .map_or_else(|_| written.to_string(), |t| t.into_owned());
            let edited = edit_refs(&text, edit);
            let copied = match scope {
                Some(s) => s == at,
                None => {
                    edited.is_some()
                        && !name.starts_with("_xlchart")
                        && !own.iter().any(|o| eq(o, &name))
                }
            };
            if !copied {
                continue;
            }
            set_attr(&mut a, "localSheetId", Some((at + 1).to_string()));
            add.push_str(&format!(
                "{}{}</{}>",
                render_tag(&it.qname, &a, false),
                paged_ooxml::xml::escape_text(&edited.unwrap_or(text)),
                it.qname
            ));
        }
        if add.is_empty() {
            return Ok(());
        }
        let out = splice(&wb, close, close, add.as_bytes());
        let part = self.doc.workbook_part.clone();
        self.doc.set_part_bytes(&part, out);
        Ok(())
    }
}

/// The target `target` with the file name of `part`.
fn sibling(target: &str, part: &str) -> String {
    let file = part.rsplit('/').next().unwrap_or(part);
    match target.rsplit_once('/') {
        Some((dir, _)) => format!("{dir}/{file}"),
        None => file.to_string(),
    }
}

/// A part's bytes as the copy has them.
fn copied_bytes(
    part: &str,
    bytes: Vec<u8>,
    content_type: &str,
    cx: &Copying<'_>,
) -> Result<Vec<u8>, XlsxError> {
    let mut out = bytes;
    if names_sheets(content_type) {
        out = edit_xml(&out, &cx.edit)?.unwrap_or(out);
    }
    if let Some((id, name)) = cx.tables.get(part) {
        let root = root_of(&out)?;
        let mut a = attrs_of(&out, &root)?;
        set_attr(&mut a, "id", Some(id.to_string()));
        set_attr(&mut a, "name", Some(name.clone()));
        set_attr(&mut a, "displayName", Some(name.clone()));
        out = replace_start_tag(&out, &root, &render_tag(&root.qname, &a, root.empty));
    }
    if content_type.ends_with("sheet+xml") {
        out = without_tab_state(out)?;
    }
    if content_type.ends_with("chartex+xml") && !cx.hidden_names.is_empty() {
        let mut text = String::from_utf8_lossy(&out).into_owned();
        for (name, range) in cx.hidden_names {
            text = text.replace(
                &format!(">{name}</"),
                &format!(">{}</", paged_ooxml::xml::escape_text(range)),
            );
        }
        out = text.into_bytes();
    }
    if !cx.guids.is_empty() && content_type.to_ascii_lowercase().ends_with("comments+xml") {
        let mut text = String::from_utf8_lossy(&out).into_owned();
        for (old, new) in cx.guids {
            text = text.replace(old.as_str(), new);
        }
        out = text.into_bytes();
    }
    Ok(out)
}

/// The root element of a part.
fn root_of(xml: &[u8]) -> Result<Span, XlsxError> {
    use quick_xml::events::Event;
    let mut reader = quick_xml::Reader::from_reader(xml);
    let mut buf = Vec::new();
    loop {
        let start = reader.buffer_position() as usize;
        let event = reader.read_event_into(&mut buf)?;
        let tag_end = reader.buffer_position() as usize;
        let empty = matches!(event, Event::Empty(_));
        match event {
            Event::Start(e) | Event::Empty(e) => {
                return Ok(Span {
                    local: String::from_utf8_lossy(e.local_name().as_ref()).into_owned(),
                    qname: String::from_utf8_lossy(e.name().as_ref()).into_owned(),
                    start,
                    tag_end,
                    end: if empty { tag_end } else { xml.len() },
                    empty,
                })
            }
            Event::Eof => return Err(XlsxError::Structure("a part without a root".into())),
            _ => {}
        }
        buf.clear();
    }
}

/// A worksheet that is not the selected tab and has no code name (the name
/// its macros know it by; two sheets cannot share one).
fn without_tab_state(xml: Vec<u8>) -> Result<Vec<u8>, XlsxError> {
    let (kids, _) = root_children(&xml)?;
    let mut out = xml.clone();
    let mut tags: Vec<Span> = Vec::new();
    for k in &kids {
        match k.local.as_str() {
            "sheetPr" => tags.push(k.clone()),
            "sheetViews" => tags.extend(children_of(&xml, k)?.0),
            _ => {}
        }
    }
    for t in tags.iter().rev() {
        let mut a = attrs_of(&xml, t)?;
        let was = a.len();
        set_attr(&mut a, "codeName", None);
        set_attr(&mut a, "tabSelected", None);
        if a.len() != was {
            out = replace_start_tag(&out, t, &render_tag(&t.qname, &a, t.empty));
        }
    }
    Ok(out)
}

#[cfg(test)]
#[allow(non_snake_case)] // `__feat__<id>` test-name links
#[path = "sheet_package_tests.rs"]
mod tests;
