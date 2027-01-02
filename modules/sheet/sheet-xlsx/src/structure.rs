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

//! Workbook-STRUCTURE writes (Wave 4): the `<calcPr>` iteration knobs, adding
//! / renaming / deleting a worksheet. (What a row/column insert or delete
//! does to the preserved content is `shift.rs`.)
//!
//! Every write here is a byte splice (`splice.rs`) of the one element it
//! changes — the workbook part, the workbook `.rels` and `[Content_Types].xml`
//! otherwise re-emit verbatim, exactly as the zero-edit round-trip demands.
//!
//! The MODEL side of each operation (the sheet vector, the formula ASTs, the
//! name table) is the consumer's job (`sheet-js` owns the engine and the
//! model); these methods keep the PACKAGE in step with it.

use std::collections::BTreeSet;

use sheet_core::calc_settings::CalcSettings;
use sheet_core::SheetId;

use crate::error::XlsxError;
use crate::opc::{ModeledKind, PartEntry, CONTENT_TYPES_PART};
use crate::preserve::CapturedSubtrees;
use crate::rels::{parse_rels, part_dir, rels_part_name, resolve_target};
use crate::sheet_doc::SheetBinding;
use crate::sheet_refs::{edit_refs, edit_xml, SheetEdit};
use crate::splice::{
    attr_local, attrs_of, children_of, prefix_of, render_tag, replace_start_tag, root_children,
    set_attr, splice, Span,
};
use crate::XlsxDocument;
use paged_ooxml::xml::escape_text;

/// The worksheet content type (`[Content_Types].xml` override).
pub const CT_WORKSHEET: &str =
    "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml";
/// The workbook → worksheet relationship type.
pub const REL_TYPE_WORKSHEET: &str =
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet";

/// The `<calcPr>` knobs as written (ECMA-376 §18.2.2): iteration, and (W1.0,
/// sheet ADR 513) the calculation mode, precision as displayed and full calc
/// on load. Absent attributes stay `None` so the loader can keep Excel's
/// defaults.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct CalcPr {
    pub iterate: Option<bool>,
    pub iterate_count: Option<u32>,
    pub iterate_delta: Option<f64>,
    pub calc_mode: Option<sheet_core::calc_settings::CalcMode>,
    pub full_precision: Option<bool>,
    pub full_calc_on_load: Option<bool>,
}

impl CalcPr {
    /// Fold into the model's calc settings (absent knobs keep the default).
    pub fn apply(&self, calc: &mut CalcSettings) {
        if let Some(on) = self.iterate {
            calc.iterative = on;
        }
        if let Some(n) = self.iterate_count {
            calc.max_iter = n;
        }
        if let Some(d) = self.iterate_delta {
            calc.max_change = d;
        }
        if let Some(m) = self.calc_mode {
            calc.calc_mode = m;
        }
        if let Some(p) = self.full_precision {
            calc.full_precision = p;
        }
        if let Some(f) = self.full_calc_on_load {
            calc.full_calc_on_load = f;
        }
    }
}

/// Format `true`/`false` as the OOXML boolean the writer emits.
fn xml_bool(b: bool) -> String {
    if b { "1" } else { "0" }.to_string()
}

/// Shortest round-trip f64 text (`0.001`, `100`).
fn xml_num(n: f64) -> String {
    if n.fract() == 0.0 && n.is_finite() && n.abs() < 1e15 {
        format!("{}", n as i64)
    } else {
        format!("{n}")
    }
}

/// Rewrite (or insert) the workbook's `<calcPr>` so it carries `calc`'s
/// iteration knobs, calculation mode, precision as displayed and full calc on
/// load. An attribute at its default that the part does not carry stays
/// absent; every other attribute (calcId, …) and every other byte of the part
/// is kept.
pub fn patch_calc_pr(xml: &[u8], calc: &CalcSettings) -> Result<Vec<u8>, XlsxError> {
    let defaults = CalcSettings::default();
    let (kids, close) = root_children(xml)?;
    if let Some(span) = kids.iter().find(|k| k.local == "calcPr") {
        let mut a = attrs_of(xml, span)?;
        set_attr(&mut a, "iterate", Some(xml_bool(calc.iterative)));
        let keep_count = calc.iterative
            || calc.max_iter != defaults.max_iter
            || attr_local(&a, "iterateCount").is_some();
        set_attr(
            &mut a,
            "iterateCount",
            keep_count.then(|| calc.max_iter.to_string()),
        );
        let keep_delta = calc.iterative
            || calc.max_change != defaults.max_change
            || attr_local(&a, "iterateDelta").is_some();
        set_attr(
            &mut a,
            "iterateDelta",
            keep_delta.then(|| xml_num(calc.max_change)),
        );
        patch_w10_attrs(&mut a, calc, &defaults);
        return Ok(replace_start_tag(
            xml,
            span,
            &render_tag(&span.qname, &a, span.empty),
        ));
    }
    // No <calcPr>: insert one in schema position — after the last of
    // sheets / functionGroups / externalReferences / definedNames
    // (ECMA-376 §18.2.27 CT_Workbook child order).
    let anchor = kids
        .iter()
        .filter(|k| {
            matches!(
                k.local.as_str(),
                "sheets" | "functionGroups" | "externalReferences" | "definedNames"
            )
        })
        .map(|k| k.end)
        .max()
        .unwrap_or(close);
    let prefix = kids
        .iter()
        .find(|k| k.local == "sheets")
        .map(|k| prefix_of(&k.qname).to_string())
        .unwrap_or_default();
    let mut a = vec![
        ("iterate".into(), xml_bool(calc.iterative)),
        ("iterateCount".into(), calc.max_iter.to_string()),
        ("iterateDelta".into(), xml_num(calc.max_change)),
    ];
    patch_w10_attrs(&mut a, calc, &defaults);
    let tag = render_tag(&format!("{prefix}calcPr"), &a, true);
    Ok(splice(xml, anchor, anchor, tag.as_bytes()))
}

/// `calcMode`, `fullPrecision`, `fullCalcOnLoad`: written when they differ
/// from Excel's default or the part already carries them.
fn patch_w10_attrs(a: &mut Vec<(String, String)>, calc: &CalcSettings, d: &CalcSettings) {
    let keep = |a: &Vec<(String, String)>, name: &str, differs: bool| {
        differs || attr_local(a, name).is_some()
    };
    let mode = keep(a, "calcMode", calc.calc_mode != d.calc_mode);
    set_attr(
        a,
        "calcMode",
        mode.then(|| calc.calc_mode.as_str().to_string()),
    );
    let prec = keep(a, "fullPrecision", calc.full_precision != d.full_precision);
    set_attr(
        a,
        "fullPrecision",
        prec.then(|| xml_bool(calc.full_precision)),
    );
    let full = keep(
        a,
        "fullCalcOnLoad",
        calc.full_calc_on_load != d.full_calc_on_load,
    );
    set_attr(
        a,
        "fullCalcOnLoad",
        full.then(|| xml_bool(calc.full_calc_on_load)),
    );
}

/// True when an identifier char (a sheet name run continues through it).
fn ident_char(c: char) -> bool {
    c.is_alphanumeric() || c == '_' || c == '.'
}

/// Whether Excel reads `name` as an address: a cell (`Q1`) or its R1C1 form
/// (`R`, `C`, `RC`, `R1C1`).
fn reads_as_address(name: &str) -> bool {
    let digits = |s: &str| s.bytes().all(|c| c.is_ascii_digit());
    let upper = name.to_ascii_uppercase();
    let r1c1 = match upper.strip_prefix('R') {
        Some(rest) => rest
            .split_once('C')
            .map_or(digits(rest), |(r, c)| digits(r) && digits(c)),
        None => upper.strip_prefix('C').is_some_and(digits),
    };
    r1c1 || sheet_core::parse_a1(name).is_some()
}

/// Quote a sheet name for a formula when it needs it (`'Q1 Sales'!`).
pub fn quote_sheet(name: &str) -> String {
    let plain = !name.is_empty()
        && name.chars().all(ident_char)
        && !name.chars().next().is_some_and(|c| c.is_ascii_digit())
        && !reads_as_address(name);
    if plain {
        name.to_string()
    } else {
        format!("'{}'", name.replace('\'', "''"))
    }
}

impl XlsxDocument {
    /// The current bytes of a part (`None` when absent).
    pub(crate) fn part_bytes(&self, name: &str) -> Option<Vec<u8>> {
        self.container.part(name).map(|p| p.bytes().to_vec())
    }

    /// Replace a part's bytes in place (its kind and dirty flag are kept, so
    /// a modelled part keeps re-emitting these bytes verbatim).
    pub(crate) fn set_part_bytes(&mut self, name: &str, bytes: Vec<u8>) {
        match self.container.part_mut(name) {
            Some(PartEntry::Opaque { bytes: b, .. }) => *b = bytes,
            Some(PartEntry::Modeled { raw, .. }) => *raw = bytes,
            None => {}
        }
        self.container.dirty = true;
    }

    /// The `<sheet>` element spans of `workbook.xml`, in tab order, plus the
    /// `<sheets>` span itself.
    pub(crate) fn sheet_spans(&self, wb: &[u8]) -> Result<(Span, Vec<Span>, usize), XlsxError> {
        let (kids, _) = root_children(wb)?;
        let sheets = kids
            .into_iter()
            .find(|k| k.local == "sheets")
            .ok_or_else(|| XlsxError::Structure("workbook has no <sheets>".into()))?;
        let (items, close) = children_of(wb, &sheets)?;
        let items = items.into_iter().filter(|s| s.local == "sheet").collect();
        Ok((sheets, items, close))
    }

    /// The workbook part bytes (it always exists after `open`).
    pub(crate) fn workbook_bytes(&self) -> Result<Vec<u8>, XlsxError> {
        self.part_bytes(&self.workbook_part)
            .ok_or_else(|| XlsxError::Structure("missing workbook part".into()))
    }

    /// Apply `f` to every `<definedName>` element of the workbook part:
    /// `f(attrs, text) -> Some((attrs, text))` rewrites it, `None` drops it.
    pub(crate) fn edit_defined_names(
        &mut self,
        mut f: impl FnMut(&mut Vec<(String, String)>, &str) -> Option<String>,
    ) -> Result<(), XlsxError> {
        let wb = self.workbook_bytes()?;
        let (kids, _) = root_children(&wb)?;
        let Some(dn) = kids.into_iter().find(|k| k.local == "definedNames") else {
            return Ok(());
        };
        let (items, _) = children_of(&wb, &dn)?;
        // Rebuild back to front so earlier offsets stay valid.
        let mut out = wb.clone();
        for item in items.iter().rev().filter(|s| s.local == "definedName") {
            let mut a = attrs_of(&wb, item)?;
            let close_len = format!("</{}>", item.qname).len();
            let raw_text = if item.empty {
                String::new()
            } else {
                let body = &wb[item.tag_end..item.end - close_len];
                let s = String::from_utf8_lossy(body);
                quick_xml::escape::unescape(&s)
                    .map(|c| c.into_owned())
                    .unwrap_or_else(|_| s.into_owned())
            };
            match f(&mut a, &raw_text) {
                Some(text) => {
                    let new = format!(
                        "{}{}</{}>",
                        render_tag(&item.qname, &a, false),
                        escape_text(&text),
                        item.qname
                    );
                    out = splice(&out, item.start, item.end, new.as_bytes());
                }
                None => out = splice(&out, item.start, item.end, b""),
            }
        }
        let wb_part = self.workbook_part.clone();
        self.set_part_bytes(&wb_part, out);
        Ok(())
    }

    /// Splice a `<Relationship>` into the workbook `.rels`; returns its id.
    pub(crate) fn add_workbook_rel(
        &mut self,
        rel_type: &str,
        target: &str,
    ) -> Result<String, XlsxError> {
        let rels_part = self.wb_rels_part.clone();
        let raw = self.part_bytes(&rels_part).unwrap_or_else(|| {
            br#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>"#
                .to_vec()
        });
        let rels = parse_rels(&raw)?;
        let used: BTreeSet<&str> = rels.items.iter().map(|r| r.id.as_str()).collect();
        let mut n = rels.items.len() + 1;
        let id = loop {
            let cand = format!("rId{n}");
            if !used.contains(cand.as_str()) {
                break cand;
            }
            n += 1;
        };
        let (_, close) = root_children(&raw)?;
        let tag = render_tag(
            "Relationship",
            &[
                ("Id".into(), id.clone()),
                ("Type".into(), rel_type.into()),
                ("Target".into(), target.into()),
            ],
            true,
        );
        let out = splice(&raw, close, close, tag.as_bytes());
        if self.container.part(&rels_part).is_some() {
            self.set_part_bytes(&rels_part, out);
        } else {
            self.container.parts.push(PartEntry::Modeled {
                name: rels_part,
                kind: ModeledKind::WorkbookRels,
                raw: out,
                dirty: false,
            });
        }
        Ok(id)
    }

    /// Remove the `<Relationship Id=id>` row from a `.rels` part.
    pub(crate) fn remove_rel(&mut self, rels_part: &str, id: &str) -> Result<(), XlsxError> {
        let Some(raw) = self.part_bytes(rels_part) else {
            return Ok(());
        };
        let (kids, _) = root_children(&raw)?;
        for k in kids.iter().rev() {
            if k.local == "Relationship"
                && attr_local(&attrs_of(&raw, k)?, "Id").as_deref() == Some(id)
            {
                let out = splice(&raw, k.start, k.end, b"");
                self.set_part_bytes(rels_part, out);
                break;
            }
        }
        Ok(())
    }

    /// Add a `[Content_Types]` override (model + bytes).
    pub(crate) fn add_override(&mut self, part: &str, content_type: &str) -> Result<(), XlsxError> {
        let pn = format!("/{part}");
        if self.container.content_types.has_override(&pn) {
            return Ok(());
        }
        self.container
            .content_types
            .overrides
            .push((pn.clone(), content_type.to_string()));
        self.patch_content_types(&paged_ooxml::content_types::Patch {
            add_overrides: vec![(pn.as_str(), content_type)],
            ..Default::default()
        })
    }

    /// Say what the parts with a file extension are, when nothing does yet.
    pub(crate) fn add_default_type(
        &mut self,
        ext: &str,
        content_type: &str,
    ) -> Result<(), XlsxError> {
        let defaults = &mut self.container.content_types.defaults;
        if defaults.iter().any(|(e, _)| e.eq_ignore_ascii_case(ext)) {
            return Ok(());
        }
        defaults.push((ext.to_string(), content_type.to_string()));
        self.patch_content_types(&paged_ooxml::content_types::Patch {
            add_defaults: vec![(ext, content_type)],
            ..Default::default()
        })
    }

    /// Remove a `[Content_Types]` override (model + bytes).
    pub(crate) fn remove_override(&mut self, part: &str) -> Result<(), XlsxError> {
        let pn = format!("/{part}");
        self.container
            .content_types
            .overrides
            .retain(|(p, _)| p != &pn);
        self.patch_content_types(&paged_ooxml::content_types::Patch {
            remove_overrides: vec![pn.as_str()],
            ..Default::default()
        })
    }

    /// Edit the bytes of `[Content_Types].xml` (when the package has one).
    fn patch_content_types(
        &mut self,
        edit: &paged_ooxml::content_types::Patch<'_>,
    ) -> Result<(), XlsxError> {
        let Some(raw) = self.part_bytes(CONTENT_TYPES_PART) else {
            return Ok(());
        };
        let text = std::str::from_utf8(&raw)
            .map_err(|_| XlsxError::Structure("[Content_Types].xml is not UTF-8".into()))?;
        let patched = paged_ooxml::content_types::patch(text, edit);
        if patched != text {
            self.set_part_bytes(CONTENT_TYPES_PART, patched.into_bytes());
        }
        Ok(())
    }

    /// ADD a worksheet part for model sheet `sheet_id` (which the consumer has
    /// just appended to the model as the LAST sheet) named `name`: a new
    /// `xl/worksheets/sheetN.xml` (encoded from the model on save), its
    /// workbook relationship, its content-type override and its `<sheet>`
    /// row. Nothing else in the package changes.
    pub fn add_sheet_part(&mut self, sheet_id: SheetId, name: &str) -> Result<(), XlsxError> {
        let wb_dir = part_dir(&self.workbook_part);
        let mut n = 1;
        let (part, target) = loop {
            let target = format!("worksheets/sheet{n}.xml");
            let part = resolve_target(wb_dir, &target);
            if self.container.part(&part).is_none() {
                break (part, target);
            }
            n += 1;
        };
        let rid = self.add_workbook_rel(REL_TYPE_WORKSHEET, &target)?;
        self.add_override(&part, CT_WORKSHEET)?;

        let wb = self.workbook_bytes()?;
        let (sheets, items, close) = self.sheet_spans(&wb)?;
        let mut next_id = 1u32;
        let mut rid_key = "r:id".to_string();
        for s in &items {
            let a = attrs_of(&wb, s)?;
            if let Some(v) = attr_local(&a, "sheetId").and_then(|v| v.parse::<u32>().ok()) {
                next_id = next_id.max(v + 1);
            }
            if let Some((k, _)) = a.iter().find(|(k, _)| k.ends_with(":id")) {
                rid_key = k.clone();
            }
        }
        let tag = render_tag(
            &format!("{}sheet", prefix_of(&sheets.qname)),
            &[
                ("name".into(), name.to_string()),
                ("sheetId".into(), next_id.to_string()),
                (rid_key, rid),
            ],
            true,
        );
        let out = if sheets.empty {
            return Err(XlsxError::Structure("workbook <sheets/> is empty".into()));
        } else {
            splice(&wb, close, close, tag.as_bytes())
        };
        let wb_part = self.workbook_part.clone();
        self.set_part_bytes(&wb_part, out);

        self.container.parts.push(PartEntry::Modeled {
            name: part.clone(),
            kind: ModeledKind::Worksheet,
            raw: br#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData/></worksheet>"#
                .to_vec(),
            dirty: true,
        });
        self.bindings.push(SheetBinding {
            edits: Vec::new(),
            sheet_id,
            part_name: part,
            captured: CapturedSubtrees::default(),
            data_tables: Vec::new(),
        });
        self.container.dirty = true;
        Ok(())
    }

    /// RENAME the `<sheet>` row of model sheet `sheet_id` from `old` to `new`,
    /// and every reference to the sheet the package holds as text: defined
    /// names, chart series, conditional formats, validations, links, tables,
    /// shapes and form controls. (The cells' formulas are the consumer's.)
    /// Returns the sheets whose own part changed, to be written on the next
    /// save.
    pub fn rename_sheet_part(
        &mut self,
        sheet_id: SheetId,
        old: &str,
        new: &str,
    ) -> Result<BTreeSet<SheetId>, XlsxError> {
        let wb = self.workbook_bytes()?;
        let (_, items, _) = self.sheet_spans(&wb)?;
        let span = items
            .get(sheet_id as usize)
            .ok_or_else(|| XlsxError::Structure(format!("no <sheet> row {sheet_id}")))?;
        let mut a = attrs_of(&wb, span)?;
        set_attr(&mut a, "name", Some(new.to_string()));
        let out = replace_start_tag(&wb, span, &render_tag(&span.qname, &a, span.empty));

        // Everything that can fail comes before the first change.
        let edit = SheetEdit::Rename { old, new };
        let worksheets: BTreeSet<&str> =
            self.bindings.iter().map(|b| b.part_name.as_str()).collect();
        let mut parts = Vec::new();
        for name in self.parts_naming_sheets() {
            if worksheets.contains(name.as_str()) {
                continue;
            }
            if let Some(raw) = self.part_bytes(&name) {
                // A part that is not XML after all stays as it is.
                if let Ok(Some(bytes)) = edit_xml(&raw, &edit) {
                    parts.push((name, bytes));
                }
            }
        }
        let mut children = Vec::new();
        for (bi, b) in self.bindings.iter().enumerate() {
            for (ci, c) in b.captured.items.iter().enumerate() {
                if let Some(bytes) = edit_xml(&c.bytes, &edit)? {
                    children.push((bi, ci, bytes));
                }
            }
        }

        let wb_part = self.workbook_part.clone();
        self.set_part_bytes(&wb_part, out);
        self.edit_defined_names(|_, text| {
            Some(edit_refs(text, &edit).unwrap_or_else(|| text.to_string()))
        })?;
        for (name, bytes) in parts {
            self.set_part_bytes(&name, bytes);
        }
        self.edit_link_targets(&edit)?;
        let mut changed = BTreeSet::new();
        for (bi, ci, bytes) in children {
            changed.insert(self.bindings[bi].sheet_id);
            self.bindings[bi].captured.items[ci].bytes = bytes;
        }
        self.refresh_derived(&changed);
        Ok(changed)
    }

    /// `root` plus its `.rels` plus every part reachable from it through
    /// relationships that NO part outside that set also references.
    pub(crate) fn parts_only_reached_from(&self, root: &str) -> Result<Vec<String>, XlsxError> {
        // Every (owner part → resolved target) edge in the package.
        let mut edges: Vec<(String, String)> = Vec::new();
        for p in &self.container.parts {
            let name = p.name();
            let Some(dir_end) = name.find("_rels/") else {
                continue;
            };
            if !name.ends_with(".rels") {
                continue;
            }
            let owner_dir = &name[..dir_end];
            let owner_file = &name[dir_end + "_rels/".len()..name.len() - ".rels".len()];
            let owner = format!("{owner_dir}{owner_file}");
            let rels = parse_rels(p.bytes())?;
            for r in &rels.items {
                edges.push((owner.clone(), resolve_target(owner_dir, &r.target)));
            }
        }
        let mut set: BTreeSet<String> = BTreeSet::new();
        set.insert(root.to_string());
        let mut work = vec![root.to_string()];
        while let Some(p) = work.pop() {
            for (owner, target) in &edges {
                if owner != &p || set.contains(target) || self.container.part(target).is_none() {
                    continue;
                }
                // Shared with something outside the set? Keep it.
                let shared = edges
                    .iter()
                    .any(|(o, t)| t == target && !set.contains(o) && o != &p);
                if !shared {
                    set.insert(target.clone());
                    work.push(target.clone());
                }
            }
        }
        let mut out: Vec<String> = Vec::new();
        for p in &set {
            out.push(p.clone());
            let rels = rels_part_name(p);
            if self.container.part(&rels).is_some() {
                out.push(rels);
            }
        }
        Ok(out)
    }

    /// Record a row/column insert or delete the consumer applied to its
    /// model of `sheet_id`, so the next save finds each original row and cell
    /// of the part at its new address (patch.rs).
    pub fn record_structural_edit(&mut self, sheet_id: SheetId, edit: sheet_parser::Edit) {
        if let Some(b) = self.bindings.iter_mut().find(|b| b.sheet_id == sheet_id) {
            b.edits.push(edit);
        }
    }

    /// The `<calcPr>` the workbook part needs for `model`'s calc settings, or
    /// `None` when the knobs are what the file was loaded with (the part then
    /// stays verbatim). `model` is the one being saved (the session lends the
    /// engine's — see [`XlsxDocument::save_model`]).
    pub(crate) fn calc_pr_override(
        &self,
        model: &sheet_core::SheetModel,
    ) -> Result<Option<Vec<u8>>, XlsxError> {
        let now = &model.calc;
        let was = &self.loaded_calc;
        if now.iterative == was.iterative
            && now.max_iter == was.max_iter
            && now.max_change == was.max_change
            && now.calc_mode == was.calc_mode
            && now.full_precision == was.full_precision
            && now.full_calc_on_load == was.full_calc_on_load
        {
            return Ok(None);
        }
        let wb = self.workbook_bytes()?;
        Ok(Some(patch_calc_pr(&wb, now)?))
    }
}

impl XlsxDocument {
    /// Take chart `index` (a chart read from the package) out of the
    /// package: its anchor in the drawing (the one drawing element whose
    /// `<c:chart r:id>` names it — a whole `mc:AlternateContent` when it is
    /// wrapped in one), the drawing relationship, the chart part and the
    /// parts only it reached (its style and colour parts, an embedded
    /// workbook), with their `[Content_Types]` overrides; a chartsheet's chart
    /// stays (the tab is the chart). Every other part,
    /// and every other byte of the drawing and its `.rels`, stays as it was.
    /// The chart keeps its slot (and its index); its part is cleared, so a
    /// second call is a no-op. Returns whether anything was removed.
    pub fn remove_chart_parts(&mut self, index: usize) -> Result<bool, XlsxError> {
        let Some((chart_part, drawing_part, rel_id)) = self
            .charts
            .get(index)
            .filter(|c| !c.chartsheet)
            .and_then(|c| Some((c.part.clone()?, c.drawing.clone()?, c.rel_id.clone()?)))
        else {
            return Ok(false);
        };
        // 1. The anchor.
        if let Some(dr) = self.part_bytes(&drawing_part) {
            let (kids, _) = root_children(&dr)?;
            if let Some(k) = kids
                .iter()
                .rev()
                .find(|k| names_chart(&dr[k.start..k.end], &rel_id))
            {
                let out = splice(&dr, k.start, k.end, b"");
                self.set_part_bytes(&drawing_part, out);
            }
        }
        // 2. The relationship and the parts.
        self.drop_chart_part(&drawing_part, &rel_id, &chart_part)?;
        if let Some(c) = self.charts.get_mut(index) {
            c.part = None;
            c.drawing = None;
            c.rel_id = None;
            c.dirty = false;
        }
        self.container.dirty = true;
        Ok(true)
    }

    /// Take the relationship of a drawing to a chart out, with the chart's
    /// part and what only it reached, unless another relationship still
    /// names it.
    pub(crate) fn drop_chart_part(
        &mut self,
        drawing: &str,
        rel_id: &str,
        chart: &str,
    ) -> Result<(), XlsxError> {
        self.remove_rel(&rels_part_name(drawing), rel_id)?;
        if !self.part_is_targeted(chart)? {
            for part in self.parts_only_reached_from(chart)? {
                self.container.parts.retain(|p| p.name() != part);
                self.remove_override(&part)?;
            }
        }
        Ok(())
    }

    /// Whether any `.rels` part of the package resolves to `part`.
    pub(crate) fn part_is_targeted(&self, part: &str) -> Result<bool, XlsxError> {
        for p in &self.container.parts {
            let name = p.name();
            let Some(dir_end) = name.find("_rels/") else {
                continue;
            };
            if !name.ends_with(".rels") {
                continue;
            }
            let owner_dir = &name[..dir_end];
            let rels = parse_rels(p.bytes())?;
            if rels
                .items
                .iter()
                .any(|r| resolve_target(owner_dir, &r.target) == part)
            {
                return Ok(true);
            }
        }
        Ok(false)
    }
}

/// Whether the XML fragment holds a `<…:chart>` element whose `…:id`
/// attribute is `rel_id` (a drawing anchor's chart reference).
pub(crate) fn names_chart(xml: &[u8], rel_id: &str) -> bool {
    use quick_xml::events::Event;
    let mut reader = quick_xml::Reader::from_reader(xml);
    let mut buf = Vec::new();
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) | Ok(Event::Empty(e)) => {
                if e.local_name().as_ref() == b"chart"
                    && e.attributes().flatten().any(|a| {
                        a.key.local_name().as_ref() == b"id"
                            && a.value.as_ref() == rel_id.as_bytes()
                    })
                {
                    return true;
                }
            }
            Ok(Event::Eof) | Err(_) => return false,
            _ => {}
        }
        buf.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn calc_pr_patched_in_place_or_inserted_in_schema_position() {
        let calc = CalcSettings {
            iterative: true,
            max_iter: 50,
            max_change: 0.0001,
            ..CalcSettings::default()
        };
        let with = br#"<workbook><sheets><sheet name="A" sheetId="1" r:id="rId1"/></sheets><definedNames><definedName name="x">A!$A$1</definedName></definedNames><calcPr calcId="191029"/><extLst/></workbook>"#;
        let out = String::from_utf8(patch_calc_pr(with, &calc).unwrap()).unwrap();
        assert!(out.contains(
            r#"<calcPr calcId="191029" iterate="1" iterateCount="50" iterateDelta="0.0001"/><extLst/>"#
        ));
        let without = br#"<workbook><sheets><sheet name="A" sheetId="1" r:id="rId1"/></sheets><definedNames><definedName name="x">A!$A$1</definedName></definedNames><extLst/></workbook>"#;
        let out = String::from_utf8(patch_calc_pr(without, &calc).unwrap()).unwrap();
        assert!(out.contains(
            r#"</definedNames><calcPr iterate="1" iterateCount="50" iterateDelta="0.0001"/><extLst/>"#
        ));
    }

    #[test]
    fn a_sheet_name_is_quoted_when_excel_reads_something_else() {
        for plain in ["Plain_1", "Sheet1", "Übersicht", "Rate", "Cash"] {
            assert_eq!(quote_sheet(plain), plain);
        }
        assert_eq!(quote_sheet("It's"), "'It''s'");
        for quoted in ["1st", "Q1", "FY24", "R", "rc", "R1C1", "c3"] {
            assert_eq!(quote_sheet(quoted), format!("'{quoted}'"));
        }
    }
}
