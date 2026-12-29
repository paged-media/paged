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

//! The byte-level targeted patcher. quick-xml is used ONLY as a locator: a single
//! streaming pass computes the source byte ranges of the `<w:t>`/`<w:rPr>` to
//! rewrite, and every byte outside those ranges is copied verbatim from `src`.
//! Untouched subtrees (and every other part, via `OpcPackage`) are therefore
//! byte-identical **by construction** — no serializer, no re-emission. The
//! ooxmlsdk `write_to` path is never touched (the 8 MiB wasm-budget guard).

use std::collections::BTreeMap;

use quick_xml::events::Event;
use quick_xml::name::QName;
use quick_xml::Reader;

// The attribute is read as written (no unescaping), as before the helpers moved.
use paged_ooxml::xml::{attr_raw as attr, local_name};

use crate::edit::RunFormat;
use crate::rpr::{merge_rpr, render_text_from, RunSpecials, SpecialSource};
use docx_core::{LINE_BREAK, SOFT_HYPHEN};

/// A run to patch, addressed by source ordinals + the pre-rendered replacements.
#[derive(Debug, Clone)]
pub struct ResolvedTarget {
    /// The run's paragraph ordinal (direct `<w:p>` child of `<w:body>`).
    pub para_ord: u32,
    /// The run's ordinal (direct `<w:r>` child of the `<w:p>`).
    pub run_ord: u32,
    /// New run text (`Some` ⇒ rewrite the run's `<w:t>`).
    pub new_text: Option<String>,
    /// Pre-rendered `<w:rPr>…</w:rPr>` bytes (`Some` ⇒ replace/insert the rPr).
    pub new_rpr: Option<Vec<u8>>,
    /// Increment 2 — drop the whole `<w:r>` subtree instead of editing it.
    pub delete: bool,
    /// Increment 2 — pre-rendered `<w:r>…</w:r>` fragments to emit immediately
    /// after this run's `</w:r>`.
    pub insert_after: Vec<Vec<u8>>,
    /// Increment 3 — when set, `run_ord` counts `<w:r>` inside the n-th
    /// `<w:hyperlink>` / `<w:fldSimple>` child instead of the paragraph's direct
    /// `<w:r>` children.
    pub wrapper: Option<crate::bindings::Wrapper>,
    /// How a refusal names this run (`"run edit skipped: block 3 run 1"`).
    pub label: String,
    /// The run's look before and after: its `<w:rPr>` gets only what
    /// differs rewritten (`merge_rpr`), every other child kept. Takes the
    /// place of `new_rpr`.
    pub rpr_merge: Option<(RunFormat, RunFormat)>,
    /// Split the run into these pieces, each a copy of it carrying its
    /// text (and its look, merged into the copy's `<w:rPr>`).
    pub split: Vec<SplitPiece>,
    /// Where in `new_text` (char offsets) the children that sit INSIDE the
    /// run's text (a drawing, a field character, a note reference between
    /// two of its texts) go, in order. `None`: where the edit leaves them
    /// ([`inside_offsets`]).
    pub inside_at: Option<Vec<usize>>,
    /// Pre-rendered `<w:r>` fragments to emit after split piece `i` (doc
    /// ADR 611: a note reference or a field written between the two
    /// halves of the run it was put into). Only with [`Self::split`].
    pub between: Vec<(usize, Vec<u8>)>,
}

/// One piece of a split run ([`ResolvedTarget::split`]): its text and, when
/// its look is not the run's, the run's look and its own.
#[derive(Debug, Clone)]
pub struct SplitPiece {
    pub text: String,
    pub rpr_merge: Option<(RunFormat, RunFormat)>,
}

impl ResolvedTarget {
    /// A target that only edits (no structural change).
    pub fn edit(para_ord: u32, run_ord: u32) -> Self {
        ResolvedTarget {
            para_ord,
            run_ord,
            new_text: None,
            new_rpr: None,
            delete: false,
            insert_after: Vec::new(),
            wrapper: None,
            label: format!("run edit skipped: paragraph {para_ord} run {run_ord}"),
            rpr_merge: None,
            split: Vec::new(),
            inside_at: None,
            between: Vec::new(),
        }
    }
}

/// A TABLE-CELL run to patch: the `w:tbl`/`w:tr`/`w:tc`/`w:p` path + the run
/// ordinal within that cell paragraph, plus the replacements.
#[derive(Debug, Clone)]
pub struct ResolvedCellTarget {
    pub table_ord: u32,
    pub row: u32,
    pub cell: u32,
    pub para: u32,
    pub run_ord: u32,
    /// When set, `run_ord` counts the `<w:r>` inside the n-th `<w:hyperlink>`
    /// / `<w:fldSimple>` child of the cell paragraph.
    pub wrapper: Option<crate::bindings::Wrapper>,
    pub new_text: Option<String>,
    pub new_rpr: Option<Vec<u8>>,
    /// How a refusal names this run.
    pub label: String,
    /// As [`ResolvedTarget::rpr_merge`].
    pub rpr_merge: Option<(RunFormat, RunFormat)>,
    /// As [`ResolvedTarget::split`].
    pub split: Vec<SplitPiece>,
    /// All the run's text is gone: as [`ResolvedTarget::delete`].
    pub delete: bool,
}

/// A COLUMN-level structural action on one table. Applied to the `<w:tblGrid>`
/// AND to the matching `<w:tc>` of every row, so the grid and the rows stay
/// consistent (a bare cell insert/remove would leave the row inconsistent with
/// `tblGrid`, which is why this is a column op rather than a cell op).
#[derive(Debug, Clone)]
pub enum ColumnAction {
    /// Drop grid column `col` — its `<w:gridCol>` and each row's `col`-th `<w:tc>`.
    Delete { col: u32 },
    /// Add a column after `after_col`: a copy of that `<w:gridCol>` plus a fresh
    /// `<w:tc>` carrying `text` in every row.
    Insert { after_col: u32, text: String },
}

/// A ROW-level structural action, addressed by `(table_ord, row)`.
#[derive(Debug, Clone, Default)]
pub struct ResolvedRowTarget {
    /// Drop the whole `<w:tr>` subtree.
    pub delete: bool,
    /// Pre-rendered `<w:tr>…</w:tr>` fragments to emit after this row's `</w:tr>`.
    pub insert_after: Vec<Vec<u8>>,
    /// Pre-rendered `<w:tr>…</w:tr>` fragments to emit before this row's `<w:tr>`.
    pub insert_before: Vec<Vec<u8>>,
}

/// A paragraph-level structural action, addressed by `<w:p>` ordinal.
#[derive(Debug, Clone, Default)]
pub struct ResolvedParaTarget {
    /// Drop the whole `<w:p>` subtree.
    pub delete: bool,
    /// Pre-rendered `<w:p>…</w:p>` fragments to emit after this paragraph's
    /// `</w:p>`.
    pub insert_after: Vec<Vec<u8>>,
    /// Pre-rendered `<w:r>…</w:r>` fragments to emit at the START of this
    /// paragraph's content (used by `InsertRun { run: None }`).
    pub prepend_runs: Vec<Vec<u8>>,
    /// Increment 3 — pre-rendered `<w:pPr>…</w:pPr>` bytes replacing (or, when
    /// the paragraph has none, inserted as) the paragraph's first child.
    pub new_ppr: Option<Vec<u8>>,
}

/// A structural action on one TABLE-CELL paragraph, keyed by its
/// `(table_ord, row, cell, para)` source path.
#[derive(Debug, Clone, Default)]
pub struct CellParaAction {
    /// Drop the whole `<w:p>` subtree.
    pub delete: bool,
    /// Pre-rendered `<w:p>…</w:p>` fragments to emit before this paragraph.
    pub insert_before: Vec<Vec<u8>>,
    /// Pre-rendered `<w:p>…</w:p>` fragments to emit after its `</w:p>`.
    pub insert_after: Vec<Vec<u8>>,
    /// Pre-rendered `<w:r>…</w:r>` fragments to emit at the end of its
    /// content (just before `</w:p>`).
    pub append_runs: Vec<Vec<u8>>,
}

/// How an element's local name goes on the patcher's stack: the root of a
/// header or footer part (`w:hdr` / `w:ftr`) and a note (`w:footnote` /
/// `w:endnote`) hold paragraphs as `w:body` does, so the patcher addresses
/// their paragraphs as body paragraphs (doc ADR 611). None of these names
/// occurs in the main document part.
fn stack_name(ln: Vec<u8>) -> Vec<u8> {
    match ln.as_slice() {
        b"hdr" | b"ftr" | b"footnote" | b"endnote" => b"body".to_vec(),
        _ => ln,
    }
}

/// Whether the open elements end in `names` (the last one being the parent
/// of the element at hand).
fn ends_with(stack: &[Vec<u8>], names: &[&[u8]]) -> bool {
    stack.len() >= names.len()
        && stack[stack.len() - names.len()..]
            .iter()
            .zip(names)
            .all(|(a, b)| a.as_slice() == *b)
}

/// The element at hand is a direct child of a BODY paragraph (`body › p`).
/// Only those children carry the run and wrapper ordinals the import
/// records: a paragraph inside a content control, a text box or a cell is
/// not one, and its runs must not shift the body paragraph's counts.
fn at_body_para(stack: &[Vec<u8>]) -> bool {
    ends_with(stack, &[b"body", b"p"])
}

/// The element at hand is a direct child of a hyperlink / fldSimple that is
/// itself a direct child of a body paragraph.
fn at_body_wrapper(stack: &[Vec<u8>]) -> bool {
    ends_with(stack, &[b"body", b"p", b"hyperlink"])
        || ends_with(stack, &[b"body", b"p", b"fldSimple"])
}

/// The element at hand is a direct child of a CELL paragraph (`tc › p`).
fn at_cell_para(stack: &[Vec<u8>]) -> bool {
    ends_with(stack, &[b"tc", b"p"])
}

/// As [`at_body_wrapper`], inside a cell paragraph.
fn at_cell_wrapper(stack: &[Vec<u8>]) -> bool {
    ends_with(stack, &[b"tc", b"p", b"hyperlink"]) || ends_with(stack, &[b"tc", b"p", b"fldSimple"])
}

/// The element at hand sits at body level: a child of `<w:body>`, or of the
/// content of a body-level block content control (`body › (sdt ›
/// sdtContent)*`). A table there is one the import counts; one in a text box
/// or a note is not.
fn at_body_level(stack: &[Vec<u8>]) -> bool {
    let Some(i) = stack.iter().position(|n| n.as_slice() == b"body") else {
        return false;
    };
    let rest = &stack[i + 1..];
    rest.len().is_multiple_of(2)
        && rest
            .chunks(2)
            .all(|c| c[0].as_slice() == b"sdt" && c[1].as_slice() == b"sdtContent")
}

/// Run-edits-only convenience over [`patch_document_xml_full`] (tests).
#[cfg(test)]
pub fn patch_document_xml(src: &[u8], targets: &[ResolvedTarget]) -> Vec<u8> {
    patch_document_xml_all(src, targets, &BTreeMap::new(), &[])
}

/// Body-only convenience over [`patch_document_xml_all`] (tests): run targets +
/// paragraph-level structural actions keyed by `<w:p>` ordinal.
#[cfg(test)]
pub fn patch_document_xml_full(
    src: &[u8],
    targets: &[ResolvedTarget],
    paras: &BTreeMap<u32, ResolvedParaTarget>,
) -> Vec<u8> {
    patch_document_xml_all(src, targets, paras, &[])
}

/// As [`patch_document_xml_full`], plus TABLE-CELL run targets (their own
/// `w:tbl`/`w:tr`/`w:tc`/`w:p` locator path).
///
/// NOTE: the cell counters assume tables are not NESTED (a `<w:tbl>` inside a
/// `<w:tc>`); a nested table's rows would be counted against the outer table.
/// Nested-table cell content is therefore not patched — the bindings only ever
/// address top-level tables.
#[cfg(test)]
pub fn patch_document_xml_all(
    src: &[u8],
    targets: &[ResolvedTarget],
    paras: &BTreeMap<u32, ResolvedParaTarget>,
    cells: &[ResolvedCellTarget],
) -> Vec<u8> {
    patch_document_xml_rows(src, targets, paras, cells, &BTreeMap::new())
}

/// As [`patch_document_xml_all`], plus ROW-level structural actions keyed by
/// `(table_ord, row)`.
#[cfg(test)]
pub fn patch_document_xml_rows(
    src: &[u8],
    targets: &[ResolvedTarget],
    paras: &BTreeMap<u32, ResolvedParaTarget>,
    cells: &[ResolvedCellTarget],
    rows: &BTreeMap<(u32, u32), ResolvedRowTarget>,
) -> Vec<u8> {
    patch_document_xml_cols(
        src,
        targets,
        paras,
        cells,
        rows,
        &BTreeMap::new(),
        &BTreeMap::new(),
    )
    .0
}

/// As [`patch_document_xml_rows`], plus COLUMN actions keyed by table ordinal
/// and CELL-PARAGRAPH actions keyed by `(table_ord, row, cell, para)`.
/// Returns the patched part and the run edits it refused (each under its
/// target's label, with the reason) — those runs are left byte-identical.
#[allow(clippy::too_many_arguments)]
pub fn patch_document_xml_cols(
    src: &[u8],
    targets: &[ResolvedTarget],
    paras: &BTreeMap<u32, ResolvedParaTarget>,
    cells: &[ResolvedCellTarget],
    rows: &BTreeMap<(u32, u32), ResolvedRowTarget>,
    columns: &BTreeMap<u32, ColumnAction>,
    cell_paras: &BTreeMap<(u32, u32, u32, u32), CellParaAction>,
) -> (Vec<u8>, Vec<String>) {
    let mut refusals: Vec<String> = Vec::new();
    let mut reader = Reader::from_reader(src);
    reader.config_mut().trim_text(false);

    let mut out: Vec<u8> = Vec::with_capacity(src.len() + 128);
    let mut cursor: usize = 0; // next source byte not yet flushed to `out`
    let mut stack: Vec<Vec<u8>> = Vec::new();
    let mut p_ord: i64 = -1;
    let mut r_ord: i64 = -1;
    // Table-cell locator counters (see the nesting note above).
    let mut tbl_ord: i64 = -1;
    let mut tr_ord: i64 = -1;
    let mut tc_ord: i64 = -1;
    let mut cp_ord: i64 = -1;
    let mut cr_ord: i64 = -1;
    // The paragraph currently open at body level, if it carries actions.
    let mut open_para: Option<(u32, ResolvedParaTarget)> = None;
    let mut prepended = false;
    // Whether the open paragraph's `<w:pPr>` action has been discharged.
    // Wrapper locator (`<w:hyperlink>` / `<w:fldSimple>` children of a body
    // paragraph, and the `<w:r>` index inside the open wrapper).
    let mut hl_ord: i64 = -1;
    let mut fld_ord: i64 = -1;
    let mut wrap_run_ord: i64 = -1;
    let mut open_wrapper: Option<crate::bindings::Wrapper> = None;
    // The same locator inside the open cell paragraph.
    let mut c_hl_ord: i64 = -1;
    let mut c_fld_ord: i64 = -1;
    let mut c_wrap_run_ord: i64 = -1;
    let mut open_cell_wrapper: Option<crate::bindings::Wrapper> = None;
    let mut open_row: Option<ResolvedRowTarget> = None;
    // The open cell paragraph's action, while it has runs to append or
    // paragraphs to emit after it.
    let mut open_cell_para: Option<CellParaAction> = None;
    // Column locator: the `<w:gridCol>` index inside the open `<w:tblGrid>`.
    let mut gc_ord: i64 = -1;
    // The open `<w:tbl>`s, each marked addressable or not. A NESTED table's
    // rows/cells sit under their own `<w:tbl>`, so without this they would be
    // counted against the OUTER table and an edit aimed at an outer row would
    // land inside the nested one. Only a body-level table with no table open
    // around it (`top`) is addressed; a table in a text box is not.
    let mut tbls: Vec<bool> = Vec::new();
    let top = |tbls: &[bool]| tbls == [true];
    // Targets the pass met, so one it never met is reported, not dropped.
    let mut met_runs = vec![false; targets.len()];
    let mut met_cells = vec![false; cells.len()];

    loop {
        // The byte offset of the `<` that begins the event we are about to read
        // — the anchor every structural splice needs.
        let event_start = reader.buffer_position() as usize;
        match reader.read_event() {
            Ok(Event::Eof) | Err(_) => break,
            Ok(Event::Start(e)) => {
                let name = e.name().as_ref().to_vec();
                let ln = local_name(&name).to_vec();
                let parent = stack.last().map(Vec::as_slice);
                if ln == b"p" && parent == Some(b"body".as_ref()) {
                    // One this save put in: complete, and not counted.
                    if crate::paragraphs::is_new(&e) {
                        let _ = reader.read_to_end(QName(&name));
                        continue;
                    }
                    p_ord += 1;
                    r_ord = -1;
                    hl_ord = -1;
                    fld_ord = -1;
                    open_wrapper = None;
                    let para_start = event_start;
                    if let Some(pt) = paras.get(&(p_ord as u32)) {
                        if pt.delete {
                            // Drop the whole `<w:p>` subtree.
                            let _ = reader.read_to_end(QName(&name));
                            let end = reader.buffer_position() as usize;
                            out.extend_from_slice(&src[cursor..para_start]);
                            // Any paragraphs to add still land here.
                            for frag in &pt.insert_after {
                                out.extend_from_slice(frag);
                            }
                            cursor = end;
                            continue;
                        }
                        open_para = Some((p_ord as u32, pt.clone()));
                        prepended = false;
                        // A paragraph without properties takes its own at
                        // once: they are its first child.
                        let after = reader.buffer_position() as usize;
                        if let Some(ppr) = pt.new_ppr.as_deref().filter(|_| !has_ppr(&src[after..]))
                        {
                            out.extend_from_slice(&src[cursor..after]);
                            out.extend_from_slice(ppr);
                            cursor = after;
                        }
                    } else {
                        open_para = None;
                    }
                }
                // Increment 3 — wrapper elements whose runs carry their own address.
                if at_body_para(&stack) {
                    if ln == b"hyperlink" {
                        hl_ord += 1;
                        wrap_run_ord = -1;
                        open_wrapper = Some(crate::bindings::Wrapper::Hyperlink(hl_ord as u32));
                    } else if ln == b"fldSimple" {
                        fld_ord += 1;
                        wrap_run_ord = -1;
                        open_wrapper = Some(crate::bindings::Wrapper::Field(fld_ord as u32));
                    }
                }
                // A `<w:r>` inside an open wrapper resolves on the wrapper path.
                if ln == b"r" && open_wrapper.is_some() && at_body_wrapper(&stack) {
                    wrap_run_ord += 1;
                    if let Some(i) = targets.iter().position(|t| {
                        t.wrapper == open_wrapper
                            && t.para_ord as i64 == p_ord
                            && t.run_ord as i64 == wrap_run_ord
                    }) {
                        met_runs[i] = true;
                        let t = &targets[i];
                        if t.delete && !holds_more_than_text(src, reader.buffer_position() as usize)
                        {
                            let _ = reader.read_to_end(QName(&name));
                            out.extend_from_slice(&src[cursor..event_start]);
                            cursor = reader.buffer_position() as usize;
                            continue;
                        }
                        patch_run(
                            &mut reader,
                            src,
                            &emptied(t),
                            event_start,
                            &mut out,
                            &mut cursor,
                            &mut refusals,
                        );
                        continue;
                    }
                }
                // Increment 3 — replace a targeted paragraph's `<w:pPr>`.
                if ln == b"pPr" && at_body_para(&stack) {
                    if let Some((_, pt)) = open_para.as_ref() {
                        if let Some(ppr) = pt.new_ppr.clone() {
                            let _ = reader.read_to_end(QName(&name));
                            let end = reader.buffer_position() as usize;
                            out.extend_from_slice(&src[cursor..event_start]);
                            // Keep what the edit does not own (numbering,
                            // borders, line spacing, the section's sectPr …).
                            out.extend_from_slice(&crate::rpr::merge_ppr(
                                Some(&src[event_start..end]),
                                &ppr,
                            ));
                            cursor = end;
                            continue;
                        }
                    }
                }
                // --- table-cell locator path (tbl → tr → tc → p → r) ---
                if ln == b"tbl" {
                    let addressable = tbls.is_empty() && at_body_level(&stack);
                    if addressable {
                        tbl_ord += 1;
                        tr_ord = -1;
                    }
                    tbls.push(addressable);
                }
                if ln == b"tblGrid" && parent == Some(b"tbl".as_ref()) && top(&tbls) {
                    gc_ord = -1;
                }
                if ln == b"tr" && parent == Some(b"tbl".as_ref()) && top(&tbls) {
                    tr_ord += 1;
                    tc_ord = -1;
                    open_row = rows.get(&(tbl_ord as u32, tr_ord as u32)).cloned();
                    if let Some(rt) = open_row.as_ref() {
                        if !rt.insert_before.is_empty() {
                            out.extend_from_slice(&src[cursor..event_start]);
                            for frag in &rt.insert_before {
                                out.extend_from_slice(frag);
                            }
                            cursor = event_start;
                        }
                        if rt.delete {
                            let _ = reader.read_to_end(QName(&name));
                            let end = reader.buffer_position() as usize;
                            out.extend_from_slice(&src[cursor..event_start]);
                            for frag in &rt.insert_after {
                                out.extend_from_slice(frag);
                            }
                            cursor = end;
                            open_row = None;
                            continue;
                        }
                    }
                }
                if ln == b"tc" && parent == Some(b"tr".as_ref()) && top(&tbls) {
                    tc_ord += 1;
                    cp_ord = -1;
                    // Column ops: the grid is uniform here (guarded upstream), so
                    // the `<w:tc>` index IS the grid column.
                    if let Some(action) = columns.get(&(tbl_ord as u32)) {
                        match action {
                            ColumnAction::Delete { col } if *col as i64 == tc_ord => {
                                let _ = reader.read_to_end(QName(&name));
                                let end = reader.buffer_position() as usize;
                                out.extend_from_slice(&src[cursor..event_start]);
                                cursor = end;
                                continue;
                            }
                            ColumnAction::Insert { after_col, text }
                                if *after_col as i64 == tc_ord =>
                            {
                                let _ = reader.read_to_end(QName(&name));
                                let end = reader.buffer_position() as usize;
                                // Copy the reference cell verbatim, then append a
                                // fresh one carrying the new column's text.
                                out.extend_from_slice(&src[cursor..end]);
                                out.extend_from_slice(b"<w:tc><w:p>");
                                if !text.is_empty() {
                                    out.extend_from_slice(&crate::rpr::render_run(
                                        text,
                                        &docx_core::RunProps::default(),
                                        None,
                                    ));
                                }
                                out.extend_from_slice(b"</w:p></w:tc>");
                                cursor = end;
                                continue;
                            }
                            _ => {}
                        }
                    }
                }
                if ln == b"p" && parent == Some(b"tc".as_ref()) && top(&tbls) {
                    cp_ord += 1;
                    cr_ord = -1;
                    c_hl_ord = -1;
                    c_fld_ord = -1;
                    open_cell_wrapper = None;
                    open_cell_para = None;
                    let key = (tbl_ord as u32, tr_ord as u32, tc_ord as u32, cp_ord as u32);
                    if let Some(a) = cell_paras.get(&key) {
                        out.extend_from_slice(&src[cursor..event_start]);
                        for frag in &a.insert_before {
                            out.extend_from_slice(frag);
                        }
                        cursor = event_start;
                        if a.delete {
                            let _ = reader.read_to_end(QName(&name));
                            cursor = reader.buffer_position() as usize;
                            for frag in &a.insert_after {
                                out.extend_from_slice(frag);
                            }
                            continue;
                        }
                        open_cell_para = Some(a.clone());
                    }
                }
                // A cell paragraph's wrappers, and the runs inside the open one.
                if at_cell_para(&stack) && top(&tbls) {
                    if ln == b"hyperlink" {
                        c_hl_ord += 1;
                        c_wrap_run_ord = -1;
                        open_cell_wrapper =
                            Some(crate::bindings::Wrapper::Hyperlink(c_hl_ord as u32));
                    } else if ln == b"fldSimple" {
                        c_fld_ord += 1;
                        c_wrap_run_ord = -1;
                        open_cell_wrapper = Some(crate::bindings::Wrapper::Field(c_fld_ord as u32));
                    }
                }
                if ln == b"r"
                    && open_cell_wrapper.is_some()
                    && at_cell_wrapper(&stack)
                    && top(&tbls)
                {
                    c_wrap_run_ord += 1;
                    if let Some(i) = cells.iter().position(|c| {
                        c.wrapper == open_cell_wrapper
                            && c.table_ord as i64 == tbl_ord
                            && c.row as i64 == tr_ord
                            && c.cell as i64 == tc_ord
                            && c.para as i64 == cp_ord
                            && c.run_ord as i64 == c_wrap_run_ord
                    }) {
                        met_cells[i] = true;
                        let ct = &cells[i];
                        let t = ResolvedTarget {
                            para_ord: 0,
                            run_ord: 0,
                            new_text: ct.new_text.clone(),
                            new_rpr: ct.new_rpr.clone(),
                            delete: ct.delete,
                            insert_after: Vec::new(),
                            wrapper: None,
                            label: ct.label.clone(),
                            rpr_merge: ct.rpr_merge.clone(),
                            split: ct.split.clone(),
                            inside_at: None,
                            between: Vec::new(),
                        };
                        if t.delete && !holds_more_than_text(src, reader.buffer_position() as usize)
                        {
                            let _ = reader.read_to_end(QName(&name));
                            out.extend_from_slice(&src[cursor..event_start]);
                            cursor = reader.buffer_position() as usize;
                            continue;
                        }
                        patch_run(
                            &mut reader,
                            src,
                            &emptied(&t),
                            event_start,
                            &mut out,
                            &mut cursor,
                            &mut refusals,
                        );
                        continue;
                    }
                }
                if ln == b"r" && at_cell_para(&stack) && top(&tbls) {
                    cr_ord += 1;
                    if let Some(i) = cells.iter().position(|c| {
                        c.wrapper.is_none()
                            && c.table_ord as i64 == tbl_ord
                            && c.row as i64 == tr_ord
                            && c.cell as i64 == tc_ord
                            && c.para as i64 == cp_ord
                            && c.run_ord as i64 == cr_ord
                    }) {
                        met_cells[i] = true;
                        let ct = &cells[i];
                        let t = ResolvedTarget {
                            para_ord: 0,
                            run_ord: 0,
                            new_text: ct.new_text.clone(),
                            new_rpr: ct.new_rpr.clone(),
                            delete: ct.delete,
                            insert_after: Vec::new(),
                            wrapper: None,
                            label: ct.label.clone(),
                            rpr_merge: ct.rpr_merge.clone(),
                            split: ct.split.clone(),
                            inside_at: None,
                            between: Vec::new(),
                        };
                        if t.delete && !holds_more_than_text(src, reader.buffer_position() as usize)
                        {
                            let _ = reader.read_to_end(QName(&name));
                            out.extend_from_slice(&src[cursor..event_start]);
                            cursor = reader.buffer_position() as usize;
                            continue;
                        }
                        patch_run(
                            &mut reader,
                            src,
                            &emptied(&t),
                            event_start,
                            &mut out,
                            &mut cursor,
                            &mut refusals,
                        );
                        continue;
                    }
                }
                if ln == b"r" && at_body_para(&stack) {
                    r_ord += 1;
                    // The prepends land before the first run.
                    if let Some((_, pt)) = open_para.as_ref() {
                        if !prepended && !pt.prepend_runs.is_empty() {
                            let at = event_start;
                            out.extend_from_slice(&src[cursor..at]);
                            for frag in &pt.prepend_runs {
                                out.extend_from_slice(frag);
                            }
                            cursor = at;
                            prepended = true;
                        }
                    }
                    if let Some(i) = targets.iter().position(|t| {
                        t.wrapper.is_none()
                            && t.para_ord as i64 == p_ord
                            && t.run_ord as i64 == r_ord
                    }) {
                        met_runs[i] = true;
                        let t = &targets[i];
                        let run_start = event_start;
                        if t.delete && !holds_more_than_text(src, reader.buffer_position() as usize)
                        {
                            let _ = reader.read_to_end(QName(&name));
                            let end = reader.buffer_position() as usize;
                            out.extend_from_slice(&src[cursor..run_start]);
                            for frag in &t.insert_after {
                                out.extend_from_slice(frag);
                            }
                            cursor = end;
                            continue;
                        }
                        // reader is positioned just after the `<w:r …>` start tag.
                        patch_run(
                            &mut reader,
                            src,
                            &emptied(t),
                            run_start,
                            &mut out,
                            &mut cursor,
                            &mut refusals,
                        );
                        if !t.insert_after.is_empty() {
                            let after = reader.buffer_position() as usize;
                            out.extend_from_slice(&src[cursor..after]);
                            for frag in &t.insert_after {
                                out.extend_from_slice(frag);
                            }
                            cursor = after;
                        }
                        continue; // run fully consumed — do not push onto the stack
                    }
                }
                stack.push(stack_name(ln));
            }
            Ok(Event::Empty(e)) => {
                let ln = local_name(e.name().as_ref()).to_vec();
                let parent = stack.last().map(Vec::as_slice);
                if ln == b"gridCol" && parent == Some(b"tblGrid".as_ref()) && top(&tbls) {
                    gc_ord += 1;
                    if let Some(action) = columns.get(&(tbl_ord as u32)) {
                        let end = reader.buffer_position() as usize;
                        match action {
                            ColumnAction::Delete { col } if *col as i64 == gc_ord => {
                                out.extend_from_slice(&src[cursor..event_start]);
                                cursor = end;
                            }
                            ColumnAction::Insert { after_col, .. }
                                if *after_col as i64 == gc_ord =>
                            {
                                // Duplicate this `<w:gridCol>` (keeps its width).
                                out.extend_from_slice(&src[cursor..end]);
                                out.extend_from_slice(&src[event_start..end]);
                                cursor = end;
                            }
                            _ => {}
                        }
                    }
                }
                if ln == b"p" && parent == Some(b"body".as_ref()) {
                    p_ord += 1;
                    r_ord = -1;
                    hl_ord = -1;
                    fld_ord = -1;
                    open_wrapper = None;
                    // `<w:p …/>`: it opens for what it takes.
                    if let Some(pt) = paras.get(&(p_ord as u32)) {
                        let end = reader.buffer_position() as usize;
                        out.extend_from_slice(&src[cursor..event_start]);
                        cursor = end;
                        if !pt.delete {
                            let inner: Vec<&[u8]> = pt
                                .new_ppr
                                .iter()
                                .chain(&pt.prepend_runs)
                                .map(Vec::as_slice)
                                .collect();
                            open_empty(&src[event_start..end], e.name().as_ref(), &inner, &mut out);
                        }
                        for frag in &pt.insert_after {
                            out.extend_from_slice(frag);
                        }
                    }
                }
                // An empty `<w:r/>` has no text/rPr to patch, but it counts,
                // as it does in the import; so does an empty wrapper.
                if ln == b"r" {
                    if at_body_para(&stack) {
                        r_ord += 1;
                    } else if at_body_wrapper(&stack) && open_wrapper.is_some() {
                        wrap_run_ord += 1;
                    } else if at_cell_para(&stack) && top(&tbls) {
                        cr_ord += 1;
                    } else if at_cell_wrapper(&stack) && open_cell_wrapper.is_some() && top(&tbls) {
                        c_wrap_run_ord += 1;
                    }
                }
                if at_body_para(&stack) {
                    if ln == b"hyperlink" {
                        hl_ord += 1;
                    } else if ln == b"fldSimple" {
                        fld_ord += 1;
                    }
                }
                if at_cell_para(&stack) && top(&tbls) {
                    if ln == b"hyperlink" {
                        c_hl_ord += 1;
                    } else if ln == b"fldSimple" {
                        c_fld_ord += 1;
                    }
                }
                // An empty cell paragraph (`<w:p/>`) counts like any other.
                if ln == b"p" && parent == Some(b"tc".as_ref()) && top(&tbls) {
                    cp_ord += 1;
                    cr_ord = -1;
                    open_cell_para = None;
                    let key = (tbl_ord as u32, tr_ord as u32, tc_ord as u32, cp_ord as u32);
                    if let Some(a) = cell_paras.get(&key) {
                        let end = reader.buffer_position() as usize;
                        out.extend_from_slice(&src[cursor..event_start]);
                        for frag in &a.insert_before {
                            out.extend_from_slice(frag);
                        }
                        if !a.delete {
                            let inner: Vec<&[u8]> =
                                a.append_runs.iter().map(Vec::as_slice).collect();
                            open_empty(&src[event_start..end], e.name().as_ref(), &inner, &mut out);
                        }
                        for frag in &a.insert_after {
                            out.extend_from_slice(frag);
                        }
                        cursor = end;
                    }
                }
            }
            Ok(Event::End(e)) => {
                let ln = local_name(e.name().as_ref()).to_vec();
                stack.pop();
                if ln == b"tbl" {
                    tbls.pop();
                }
                // Only the wrapper that opened closes it (one nested in a
                // content control or another wrapper never opened one).
                if ln == b"hyperlink" || ln == b"fldSimple" {
                    if at_body_para(&stack) {
                        open_wrapper = None;
                    }
                    if at_cell_para(&stack) {
                        open_cell_wrapper = None;
                    }
                }
                // A cell paragraph closes: its appended runs go before its
                // `</w:p>`, the paragraphs queued after it after.
                if ln == b"p"
                    && stack.last().map(Vec::as_slice) == Some(b"tc".as_ref())
                    && top(&tbls)
                {
                    if let Some(a) = open_cell_para.take() {
                        out.extend_from_slice(&src[cursor..event_start]);
                        for frag in &a.append_runs {
                            out.extend_from_slice(frag);
                        }
                        cursor = event_start;
                        let after = reader.buffer_position() as usize;
                        out.extend_from_slice(&src[cursor..after]);
                        for frag in &a.insert_after {
                            out.extend_from_slice(frag);
                        }
                        cursor = after;
                    }
                }
                if ln == b"tr" {
                    if let Some(rt) = open_row.take() {
                        if !rt.insert_after.is_empty() {
                            let after = reader.buffer_position() as usize;
                            out.extend_from_slice(&src[cursor..after]);
                            for frag in &rt.insert_after {
                                out.extend_from_slice(frag);
                            }
                            cursor = after;
                        }
                    }
                }
                // A body paragraph just closed — emit any paragraphs queued to
                // follow it (the reader is positioned just past `</w:p>`).
                if ln == b"p" && stack.last().map(Vec::as_slice) == Some(b"body".as_ref()) {
                    if let Some((_, pt)) = open_para.take() {
                        // No run came before which its new ones go.
                        if !prepended && !pt.prepend_runs.is_empty() {
                            out.extend_from_slice(&src[cursor..event_start]);
                            for frag in &pt.prepend_runs {
                                out.extend_from_slice(frag);
                            }
                            cursor = event_start;
                            prepended = true;
                        }
                        if !pt.insert_after.is_empty() {
                            let after = reader.buffer_position() as usize;
                            out.extend_from_slice(&src[cursor..after]);
                            for frag in &pt.insert_after {
                                out.extend_from_slice(frag);
                            }
                            cursor = after;
                        }
                    }
                }
            }
            Ok(_) => {}
        }
    }

    out.extend_from_slice(&src[cursor..]);
    // A target the pass never met is not silently dropped.
    for (t, met) in targets.iter().zip(&met_runs) {
        if !met {
            refusals.push(format!("{}: its run is not in the document part", t.label));
        }
    }
    for (c, met) in cells.iter().zip(&met_cells) {
        if !met {
            refusals.push(format!("{}: its run is not in the document part", c.label));
        }
    }
    (out, refusals)
}

/// Whether the element whose content `body` starts with begins with a
/// `<w:pPr>`, which is a paragraph's first child.
fn has_ppr(body: &[u8]) -> bool {
    let mut reader = Reader::from_reader(body);
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) | Ok(Event::Empty(e)) => {
                return local_name(e.name().as_ref()) == b"pPr";
            }
            Ok(Event::End(_)) | Ok(Event::Eof) | Err(_) => return false,
            Ok(_) => {}
        }
    }
}

/// Write the element `tag` (`<w:p …/>`) with `inner` in it, or as it is when
/// there is nothing to hold.
fn open_empty(tag: &[u8], name: &[u8], inner: &[&[u8]], out: &mut Vec<u8>) {
    if inner.is_empty() {
        out.extend_from_slice(tag);
        return;
    }
    let open = tag.strip_suffix(b"/>").unwrap_or(tag);
    out.extend_from_slice(open.strip_suffix(b" ").unwrap_or(open));
    out.push(b'>');
    for part in inner {
        out.extend_from_slice(part);
    }
    out.extend_from_slice(b"</");
    out.extend_from_slice(name);
    out.push(b'>');
}

/// A new `<w:p>` like the body paragraph `para_ord` of `src`: its `<w:pPr>`
/// bytes verbatim and one `<w:r>` carrying `text` with the paragraph's first
/// direct run's `<w:rPr>` bytes verbatim. `None` when there is no such
/// paragraph, or its `<w:pPr>` holds a `<w:sectPr>` (the copy would start a
/// section of its own).
pub fn clone_paragraph(src: &[u8], para_ord: u32, text: &str) -> Option<Vec<u8>> {
    let mut reader = Reader::from_reader(src);
    let mut stack: Vec<Vec<u8>> = Vec::new();
    let mut p_ord: i64 = -1;
    let mut inside = false;
    let mut ppr: Option<&[u8]> = None;
    let mut rpr: Option<&[u8]> = None;
    loop {
        let event_start = reader.buffer_position() as usize;
        let ev = reader.read_event().ok()?;
        match ev {
            Event::Eof => return None,
            Event::Start(e) => {
                let name = e.name().as_ref().to_vec();
                let ln = local_name(&name).to_vec();
                let parent = stack.last().map(Vec::as_slice);
                if ln == b"p" && parent == Some(b"body".as_ref()) {
                    p_ord += 1;
                    inside = p_ord == para_ord as i64;
                } else if inside && parent == Some(b"p".as_ref()) && ln == b"pPr" {
                    reader.read_to_end(QName(&name)).ok()?;
                    ppr = Some(&src[event_start..reader.buffer_position() as usize]);
                    continue;
                } else if inside && parent == Some(b"p".as_ref()) && ln == b"r" {
                    // The run's first child is its `<w:rPr>`, when it has one.
                    let child_start = reader.buffer_position() as usize;
                    match reader.read_event().ok()? {
                        Event::Start(c) if local_name(c.name().as_ref()) == b"rPr" => {
                            let cname = c.name().as_ref().to_vec();
                            reader.read_to_end(QName(&cname)).ok()?;
                            rpr = Some(&src[child_start..reader.buffer_position() as usize]);
                        }
                        Event::Empty(c) if local_name(c.name().as_ref()) == b"rPr" => {
                            rpr = Some(&src[child_start..reader.buffer_position() as usize]);
                        }
                        _ => {}
                    }
                    break;
                }
                stack.push(stack_name(ln));
            }
            Event::Empty(e) => {
                let ln = local_name(e.name().as_ref()).to_vec();
                let parent = stack.last().map(Vec::as_slice);
                if ln == b"p" && parent == Some(b"body".as_ref()) {
                    p_ord += 1;
                    if p_ord == para_ord as i64 {
                        break;
                    }
                } else if inside && parent == Some(b"p".as_ref()) && ln == b"pPr" {
                    ppr = Some(&src[event_start..reader.buffer_position() as usize]);
                }
            }
            Event::End(e) => {
                stack.pop();
                if inside
                    && local_name(e.name().as_ref()) == b"p"
                    && stack.last().map(Vec::as_slice) == Some(b"body".as_ref())
                {
                    break;
                }
            }
            _ => {}
        }
    }
    if p_ord != para_ord as i64 {
        return None;
    }
    if ppr.is_some_and(|b| b.windows(6).any(|w| w == b"sectPr")) {
        return None;
    }
    let mut out = b"<w:p>".to_vec();
    out.extend_from_slice(ppr.unwrap_or_default());
    out.extend_from_slice(b"<w:r>");
    out.extend_from_slice(rpr.unwrap_or_default());
    out.extend_from_slice(&crate::rpr::render_wt(text));
    out.extend_from_slice(b"</w:r></w:p>");
    Some(out)
}

/// The source byte range of the TABLE-CELL paragraph at `path` (a body-level
/// table's `<w:tbl>`/`<w:tr>`/`<w:tc>`/`<w:p>` ordinals, as the cell
/// locator counts them). `None` when there is no such paragraph.
fn cell_paragraph_range(src: &[u8], path: docx_core::CellPath) -> Option<(usize, usize)> {
    let mut reader = Reader::from_reader(src);
    let mut stack: Vec<Vec<u8>> = Vec::new();
    let (mut tbl, mut tr, mut tc, mut cp) = (-1i64, -1i64, -1i64, -1i64);
    let mut depth = 0i32;
    loop {
        let start = reader.buffer_position() as usize;
        match reader.read_event().ok()? {
            Event::Eof => return None,
            Event::Start(e) => {
                let name = e.name().as_ref().to_vec();
                let ln = local_name(&name).to_vec();
                let parent = stack.last().map(Vec::as_slice);
                if ln == b"tbl" {
                    depth += 1;
                    if depth == 1 {
                        tbl += 1;
                        tr = -1;
                    }
                } else if ln == b"tr" && parent == Some(b"tbl".as_ref()) && depth == 1 {
                    tr += 1;
                    tc = -1;
                } else if ln == b"tc" && parent == Some(b"tr".as_ref()) && depth == 1 {
                    tc += 1;
                    cp = -1;
                } else if ln == b"p" && parent == Some(b"tc".as_ref()) && depth == 1 {
                    cp += 1;
                    if (tbl, tr, tc, cp)
                        == (
                            path.table_ord as i64,
                            path.row as i64,
                            path.cell as i64,
                            path.para as i64,
                        )
                    {
                        reader.read_to_end(QName(&name)).ok()?;
                        return Some((start, reader.buffer_position() as usize));
                    }
                }
                stack.push(stack_name(ln));
            }
            Event::Empty(e) => {
                let ln = local_name(e.name().as_ref()).to_vec();
                let parent = stack.last().map(Vec::as_slice);
                if ln == b"p" && parent == Some(b"tc".as_ref()) && depth == 1 {
                    cp += 1;
                    if (tbl, tr, tc, cp)
                        == (
                            path.table_ord as i64,
                            path.row as i64,
                            path.cell as i64,
                            path.para as i64,
                        )
                    {
                        return Some((start, reader.buffer_position() as usize));
                    }
                }
            }
            Event::End(e) => {
                stack.pop();
                if local_name(e.name().as_ref()) == b"tbl" {
                    depth -= 1;
                }
            }
            _ => {}
        }
    }
}

/// A paragraph's `<w:pPr>` bytes and each direct `<w:r>`'s `<w:rPr>` bytes
/// (`None` for a run without one), from the paragraph's own bytes `p`.
fn paragraph_parts(p: &[u8]) -> (Option<&[u8]>, Vec<Option<&[u8]>>) {
    let mut reader = Reader::from_reader(p);
    let mut depth = 0i32;
    let mut ppr: Option<&[u8]> = None;
    let mut runs: Vec<Option<&[u8]>> = Vec::new();
    loop {
        let start = reader.buffer_position() as usize;
        let Ok(ev) = reader.read_event() else { break };
        match ev {
            Event::Eof => break,
            Event::Start(e) => {
                let name = e.name().as_ref().to_vec();
                let ln = local_name(&name);
                if depth == 1 && ln == b"pPr" {
                    if reader.read_to_end(QName(&name)).is_err() {
                        break;
                    }
                    ppr = Some(&p[start..reader.buffer_position() as usize]);
                    continue;
                }
                if depth == 1 && ln == b"r" {
                    // The run's first child is its `<w:rPr>`, when it has one.
                    let mut child = reader.buffer_position() as usize;
                    let mut ev = reader.read_event();
                    while matches!(ev, Ok(Event::Text(_))) {
                        child = reader.buffer_position() as usize;
                        ev = reader.read_event();
                    }
                    let rpr = match ev {
                        Ok(Event::Start(c)) if local_name(c.name().as_ref()) == b"rPr" => {
                            let cname = c.name().as_ref().to_vec();
                            if reader.read_to_end(QName(&cname)).is_err() {
                                break;
                            }
                            Some(&p[child..reader.buffer_position() as usize])
                        }
                        Ok(Event::Empty(c)) if local_name(c.name().as_ref()) == b"rPr" => {
                            Some(&p[child..reader.buffer_position() as usize])
                        }
                        Ok(Event::End(_)) => {
                            // `<w:r></w:r>`: already closed.
                            runs.push(None);
                            continue;
                        }
                        _ => None,
                    };
                    runs.push(rpr);
                    if reader.read_to_end(QName(&name)).is_err() {
                        break;
                    }
                    continue;
                }
                depth += 1;
            }
            Event::Empty(e) => {
                let qn = e.name();
                let ln = local_name(qn.as_ref());
                if depth == 1 && ln == b"pPr" {
                    ppr = Some(&p[start..reader.buffer_position() as usize]);
                } else if depth == 1 && ln == b"r" {
                    runs.push(None);
                }
            }
            Event::End(_) => depth -= 1,
            _ => {}
        }
    }
    (ppr, runs)
}

/// A new `<w:p>` like the TABLE-CELL paragraph at `path`: its `<w:pPr>` bytes
/// verbatim and, for non-empty `text`, one `<w:r>` carrying it with the
/// `<w:rPr>` bytes of the paragraph's last direct run (`last_run`) or its
/// first — the run the new paragraph continues. `None` when there is no
/// such paragraph.
pub fn clone_cell_paragraph(
    src: &[u8],
    path: docx_core::CellPath,
    text: &str,
    last_run: bool,
    base: Option<&RunFormat>,
    pieces: &[crate::edit::RunPiece],
    new_ppr: Option<&[u8]>,
) -> Option<Vec<u8>> {
    let (start, end) = cell_paragraph_range(src, path)?;
    let (ppr, runs) = paragraph_parts(&src[start..end]);
    let rpr = if last_run { runs.last() } else { runs.first() }
        .copied()
        .flatten();
    let mut out = b"<w:p>".to_vec();
    match new_ppr {
        // Its own paragraph look over the copied `<w:pPr>`.
        Some(new) => out.extend_from_slice(&crate::rpr::merge_ppr(ppr, new)),
        None => out.extend_from_slice(ppr.unwrap_or_default()),
    }
    if let (Some(base), false) = (base, pieces.is_empty()) {
        // The paragraph's runs as the canvas made them, each the copied
        // `<w:rPr>` with the piece's look merged in.
        for piece in pieces.iter().filter(|p| !p.text.is_empty()) {
            out.extend_from_slice(b"<w:r>");
            let merged = piece.format.as_ref().and_then(|f| merge_rpr(rpr, base, f));
            match merged {
                // A look with nothing left to say needs no `<w:rPr>`.
                Some(m) if m.as_slice() == b"<w:rPr></w:rPr>" => {}
                Some(m) => out.extend_from_slice(&m),
                None => out.extend_from_slice(rpr.unwrap_or_default()),
            }
            out.extend_from_slice(&crate::rpr::render_wt(&piece.text));
            out.extend_from_slice(b"</w:r>");
        }
    } else if !text.is_empty() {
        out.extend_from_slice(b"<w:r>");
        out.extend_from_slice(rpr.unwrap_or_default());
        out.extend_from_slice(&crate::rpr::render_wt(text));
        out.extend_from_slice(b"</w:r>");
    }
    out.extend_from_slice(b"</w:p>");
    Some(out)
}

/// What a run child is to the run's text.
enum Special {
    /// The import turned it into this ONE character of the text:
    /// `<w:br/>` with no `w:type` or `w:type="textWrapping"` and `<w:cr/>`
    /// (U+2028), `<w:tab/>` and `<w:ptab>` (`\t`), `<w:noBreakHyphen/>`
    /// (U+2011), `<w:softHyphen/>` (U+00AD), a `<w:sym>` with a Unicode
    /// equivalent (that character, [`docx_core::symbol_char`]).
    Char(char),
    /// It has no character in the text (a `<w:sym>` with no equivalent), so
    /// an edited text cannot say where it goes.
    Unplaceable,
    /// Not text at all (a page or column `w:br` is a pagination
    /// instruction; an `rPr`, a drawing, …).
    No,
}

fn special(e: &quick_xml::events::BytesStart<'_>) -> Special {
    match local_name(e.name().as_ref()) {
        b"cr" => Special::Char(LINE_BREAK),
        b"tab" | b"ptab" => Special::Char('\t'),
        b"noBreakHyphen" => Special::Char('\u{2011}'),
        b"softHyphen" => Special::Char(SOFT_HYPHEN),
        b"sym" => match docx_core::symbol_char(
            attr(e, b"font").as_deref(),
            &attr(e, b"char").unwrap_or_default(),
        ) {
            Some(c) => Special::Char(c),
            None => Special::Unplaceable,
        },
        b"br" if attr(e, b"type").is_none_or(|t| t == "textWrapping") => Special::Char(LINE_BREAK),
        _ => Special::No,
    }
}

fn is_special_char(e: &quick_xml::events::BytesStart<'_>) -> bool {
    matches!(special(e), Special::Char(_))
}

/// The text content of a `<w:t>` (the reader just past its start tag), as
/// far as special characters go.
fn wt_text(reader: &mut Reader<&[u8]>) -> String {
    let mut out = String::new();
    loop {
        match reader.read_event() {
            Ok(Event::Text(t)) => {
                if let Ok(s) = t.decode() {
                    out.push_str(&s);
                }
            }
            Ok(Event::CData(t)) => {
                if let Ok(s) = t.decode() {
                    out.push_str(&s);
                }
            }
            Ok(Event::GeneralRef(r)) => {
                // A character reference may be a special character (`&#9;`);
                // the predefined entities never are, so they are not needed.
                if let Ok(Some(c)) = r.resolve_char_ref() {
                    out.push(c);
                }
            }
            Ok(Event::End(_)) | Ok(Event::Eof) | Err(_) => return out,
            Ok(_) => {}
        }
    }
}

/// Read the children of the run whose open tag ends at `run_open_end`: how
/// the run writes each special character of its text ([`RunSpecials`]), or
/// why its text cannot be rewritten safely.
///
/// The new text is written once, where the run's first text-bearing child
/// (`<w:t>` or a special element) was, and every later one is dropped. So a
/// child that is neither, sitting BETWEEN two of them (a `<w:drawing>`, a
/// page break, a `<w:footnoteReference>`), would move behind the text: that
/// is refused. `<w:lastRenderedPageBreak/>` is only Word's layout cache, so
/// it may move. And content the import drops ([`Special::Unplaceable`]) is refused
/// wherever it sits.
fn scan_run(src: &[u8], run_open_end: usize) -> Result<ScannedRun<'_>, String> {
    let body = &src[run_open_end..];
    let mut reader = Reader::from_reader(body);
    reader.config_mut().trim_text(false);
    // The run's text-bearing children in order: a `<w:t>`'s text, or a
    // special element's character and bytes. Which characters count as
    // special is only known at the end (a `<w:sym>`'s character may also
    // stand literally in an earlier `<w:t>`), so the specials are built
    // from this list.
    enum Piece<'a> {
        Text(String),
        Element(char, &'a [u8]),
    }
    let mut pieces: Vec<Piece<'_>> = Vec::new();
    let mut first_text: Option<usize> = None;
    let mut last_text: Option<usize> = None;
    let mut opaque: Vec<(usize, String, usize)> = Vec::new();
    let mut chars = 0usize;
    let mut k = 0usize;
    loop {
        let start = reader.buffer_position() as usize;
        let (e, empty) = match reader.read_event() {
            Ok(Event::Start(e)) => (e.into_owned(), false),
            Ok(Event::Empty(e)) => (e.into_owned(), true),
            Ok(Event::End(_)) | Ok(Event::Eof) | Err(_) => break,
            Ok(_) => continue,
        };
        k += 1;
        let name = e.name().as_ref().to_vec();
        let ln = local_name(&name).to_vec();
        let mut text_bearing = false;
        if ln == b"t" {
            if !empty {
                let t = wt_text(&mut reader);
                chars += t.chars().count();
                pieces.push(Piece::Text(t));
            }
            text_bearing = true;
        } else {
            if !empty {
                let _ = reader.read_to_end(QName(&name));
            }
            let bytes = &body[start..reader.buffer_position() as usize];
            let kind = special(&e);
            if let Special::Char(c) = kind {
                pieces.push(Piece::Element(c, bytes));
                chars += 1;
                text_bearing = true;
            } else if matches!(kind, Special::Unplaceable) {
                return Err(format!(
                    "it holds a <w:{}> with no character in the text ({}), so the \
                     edited text has no place for it",
                    String::from_utf8_lossy(&ln),
                    String::from_utf8_lossy(bytes)
                ));
            } else if ln != b"rPr" && ln != b"lastRenderedPageBreak" {
                opaque.push((k, String::from_utf8_lossy(&name).into_owned(), chars));
            }
        }
        if text_bearing {
            first_text.get_or_insert(k);
            last_text = Some(k);
        }
    }
    // The children between two of the run's texts: the edited text is
    // written around them (`splice_run`).
    let inside: Vec<(usize, usize)> = match (first_text, last_text) {
        (Some(first), Some(last)) => opaque
            .iter()
            .filter(|(k, _, _)| first < *k && *k < last)
            .map(|(k, _, at)| (*k, *at))
            .collect(),
        _ => Vec::new(),
    };
    let old_text: String = pieces
        .iter()
        .map(|p| match p {
            Piece::Text(t) => t.clone(),
            Piece::Element(c, _) => c.to_string(),
        })
        .collect();
    let tracked = |c: char| {
        crate::rpr::word_element(c).is_some()
            || pieces
                .iter()
                .any(|p| matches!(p, Piece::Element(e, _) if *e == c))
    };
    let mut specials = RunSpecials::default();
    for piece in &pieces {
        match piece {
            Piece::Text(t) => {
                for c in t.chars().filter(|c| tracked(*c)) {
                    specials.push(c, SpecialSource::Literal);
                }
            }
            Piece::Element(c, bytes) => specials.push(*c, SpecialSource::Element(bytes)),
        }
    }
    Ok(ScannedRun {
        specials,
        inside,
        old_text,
    })
}

/// What [`scan_run`] learns of a run: how it writes its special characters,
/// the children inside its text (`(child ordinal, char offset in the old
/// text)`), and its old text.
struct ScannedRun<'a> {
    specials: RunSpecials<'a>,
    inside: Vec<(usize, usize)>,
    old_text: String,
}

/// Where children at `at` (char offsets into `old`) go in `new`: a child
/// before the edited span keeps its offset, one after it moves with the
/// text after it, one inside it goes after the inserted text.
pub(crate) fn inside_offsets(old: &str, new: &str, at: &[usize]) -> Vec<usize> {
    let a: Vec<char> = old.chars().collect();
    let b: Vec<char> = new.chars().collect();
    let prefix = a.iter().zip(&b).take_while(|(x, y)| x == y).count();
    let max_suffix = a.len().min(b.len()) - prefix;
    let suffix = a
        .iter()
        .rev()
        .zip(b.iter().rev())
        .take(max_suffix)
        .take_while(|(x, y)| x == y)
        .count();
    at.iter()
        .map(|&o| {
            if o <= prefix {
                o
            } else if o >= a.len() - suffix {
                o + b.len() - a.len()
            } else {
                b.len() - suffix
            }
        })
        .collect()
}

/// Copy the rest of the run verbatim: consume its children up to `</w:r>`
/// without moving `cursor`.
fn skip_run(reader: &mut Reader<&[u8]>) {
    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let name = e.name().as_ref().to_vec();
                let _ = reader.read_to_end(QName(&name));
            }
            Ok(Event::End(_)) | Ok(Event::Eof) | Err(_) => return,
            Ok(_) => {}
        }
    }
}

/// A run has its `<w:rPr>` as its FIRST child (schema). When the run has
/// none and one is owed, it goes in before the first child that is not one,
/// whatever that child is (a `<w:lastRenderedPageBreak/>`, a `<w:tab/>`).
fn place_rpr_first(
    ln: &[u8],
    src: &[u8],
    child_start: usize,
    out: &mut Vec<u8>,
    cursor: &mut usize,
    rpr_pending: &mut Option<&[u8]>,
) {
    if ln == b"rPr" {
        return;
    }
    if let Some(rpr) = rpr_pending.take() {
        out.extend_from_slice(&src[*cursor..child_start]);
        out.extend_from_slice(rpr);
        *cursor = child_start;
    }
}

/// The run's `<w:rPr>` element (its first child), if it has one.
fn run_rpr(src: &[u8], run_open_end: usize) -> Option<&[u8]> {
    let body = &src[run_open_end..];
    let mut reader = Reader::from_reader(body);
    reader.config_mut().trim_text(false);
    loop {
        let start = reader.buffer_position() as usize;
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let name = e.name().as_ref().to_vec();
                if local_name(&name) != b"rPr" {
                    return None;
                }
                let _ = reader.read_to_end(QName(&name));
                return Some(&body[start..reader.buffer_position() as usize]);
            }
            Ok(Event::Empty(e)) => {
                return (local_name(e.name().as_ref()) == b"rPr")
                    .then(|| &body[start..reader.buffer_position() as usize]);
            }
            Ok(Event::Text(_)) => continue,
            _ => return None,
        }
    }
}

/// Patch one targeted run whose `<w:r>` start tag began at `run_start`
/// (the reader just past it): split it ([`split_run`]) or splice it
/// ([`splice_run`]).
fn patch_run(
    reader: &mut Reader<&[u8]>,
    src: &[u8],
    t: &ResolvedTarget,
    run_start: usize,
    out: &mut Vec<u8>,
    cursor: &mut usize,
    refusals: &mut Vec<String>,
) {
    let run_open_end = reader.buffer_position() as usize;
    if t.split.is_empty() {
        splice_run(reader, src, t, run_open_end, out, cursor, refusals);
    } else {
        split_run(reader, src, t, run_start, out, cursor, refusals);
    }
}

/// Replace one `<w:r>` by its pieces ([`ResolvedTarget::split`]): each a
/// copy of the run — its start tag, its `<w:rPr>`, its other children —
/// with the piece's text spliced in as an edit of the run would be, and the
/// piece's look merged into the copy's `<w:rPr>`. A child that is not text
/// (a drawing, a field character, a note reference) is kept once, in the
/// piece at its place: one before the run's text goes with the first piece,
/// one after it with the last ([`run_children`]). One inside the text goes
/// to the piece its place in the new text falls in, at that place (doc ADR
/// 610). A piece's own refusal leaves the run as it was.
fn split_run(
    reader: &mut Reader<&[u8]>,
    src: &[u8],
    t: &ResolvedTarget,
    run_start: usize,
    out: &mut Vec<u8>,
    cursor: &mut usize,
    refusals: &mut Vec<String>,
) {
    let run_open_end = reader.buffer_position() as usize;
    skip_run(reader);
    let end = reader.buffer_position() as usize;
    let run = &src[run_start..end];
    let open_len = run_open_end - run_start;
    let children = run_children(&src[run_open_end..end]);
    // A child inside the run's text goes to the piece its place in the new
    // text falls in, at that place (`inside_offsets`).
    let mut owner: Vec<(usize, usize)> = Vec::new();
    if children.iter().any(|c| c.place == Place::Inside) {
        let scanned = match scan_run(src, run_open_end) {
            Ok(s) => s,
            Err(reason) => {
                refusals.push(format!("{}: {reason}", t.label));
                return;
            }
        };
        let full: String = t.split.iter().map(|p| p.text.as_str()).collect();
        let at: Vec<usize> = scanned.inside.iter().map(|(_, o)| *o).collect();
        let total = full.chars().count();
        let mut starts = Vec::new();
        let mut n = 0usize;
        for p in &t.split {
            starts.push(n);
            n += p.text.chars().count();
        }
        for g in inside_offsets(&scanned.old_text, &full, &at) {
            // At a boundary between two pieces it stays with the text
            // before it (a note reference follows its word).
            let i = if g >= total {
                t.split.len().saturating_sub(1)
            } else {
                starts.iter().rposition(|&s| s < g).unwrap_or(0)
            };
            owner.push((i, g - starts.get(i).copied().unwrap_or(0)));
        }
    }
    let last = t.split.len().saturating_sub(1);
    let mut pieces: Vec<u8> = Vec::new();
    let mut refused: Vec<String> = Vec::new();
    for (i, piece) in t.split.iter().enumerate() {
        // The run's bytes without the children another piece keeps.
        let mut copy: Vec<u8> = Vec::with_capacity(run.len());
        let mut at = 0usize;
        let mut inside_k = 0usize;
        let mut mine: Vec<usize> = Vec::new();
        for c in &children {
            let drop = match c.place {
                Place::Before => i != 0,
                Place::After => i != last,
                Place::Inside => {
                    let (o, local) = owner.get(inside_k).copied().unwrap_or((0, 0));
                    inside_k += 1;
                    if o == i {
                        mine.push(local);
                    }
                    o != i
                }
            };
            if drop {
                copy.extend_from_slice(&run[at..open_len + c.start]);
                at = open_len + c.end;
            }
        }
        copy.extend_from_slice(&run[at..]);
        let mut r = Reader::from_reader(copy.as_slice());
        r.config_mut().trim_text(false);
        // The `<w:r …>` start tag.
        if !matches!(r.read_event(), Ok(Event::Start(_))) {
            refused.push(format!("{}: the run cannot be read", t.label));
            break;
        }
        let open_end = r.buffer_position() as usize;
        let sub = ResolvedTarget {
            new_text: Some(piece.text.clone()),
            rpr_merge: piece.rpr_merge.clone(),
            split: Vec::new(),
            inside_at: Some(mine),
            between: Vec::new(),
            ..t.clone()
        };
        let mut c = 0usize;
        splice_run(
            &mut r,
            &copy,
            &sub,
            open_end,
            &mut pieces,
            &mut c,
            &mut refused,
        );
        pieces.extend_from_slice(&copy[c..]);
        for (k, frag) in &t.between {
            if *k == i {
                pieces.extend_from_slice(frag);
            }
        }
    }
    if !refused.is_empty() {
        refusals.extend(refused);
        return;
    }
    out.extend_from_slice(&src[*cursor..run_start]);
    out.extend_from_slice(&pieces);
    *cursor = end;
}

/// Where a run child that is not text sits relative to the run's text.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Place {
    Before,
    Inside,
    After,
}

/// A run whose text is all gone ([`ResolvedTarget::delete`]) is removed
/// when it holds nothing but text; one holding more (a drawing, a field
/// character, a note reference) keeps it and is emptied instead, in body
/// paragraphs and table cells alike: what the text edit did not touch
/// stays. `t` as patched: emptied when it is a delete, else as it is.
fn emptied(t: &ResolvedTarget) -> std::borrow::Cow<'_, ResolvedTarget> {
    if !t.delete {
        return std::borrow::Cow::Borrowed(t);
    }
    let mut e = t.clone();
    e.delete = false;
    e.new_text = Some(String::new());
    std::borrow::Cow::Owned(e)
}

/// Whether the `<w:r>` whose start tag ends at `open_end` holds a child
/// that is not text ([`run_children`]).
fn holds_more_than_text(src: &[u8], open_end: usize) -> bool {
    !run_children(&src[open_end..]).is_empty()
}

/// A run child that is not text ([`run_children`]): its byte range within
/// the run's content and its place.
struct OpaqueChild {
    start: usize,
    end: usize,
    place: Place,
}

/// The children of a run's content (`body`, after its start tag) that are
/// neither its `<w:rPr>`, text, a character Word writes as an element, nor
/// Word's layout cache — what a split must not duplicate — with their place
/// relative to the run's text. A run with no text puts them all `Before`.
fn run_children(body: &[u8]) -> Vec<OpaqueChild> {
    let mut reader = Reader::from_reader(body);
    reader.config_mut().trim_text(false);
    let mut out: Vec<OpaqueChild> = Vec::new();
    let mut seen_text = false;
    // Opaque children after the last text seen so far (they become `Inside`
    // when text follows them).
    let mut since_text: Vec<usize> = Vec::new();
    loop {
        let start = reader.buffer_position() as usize;
        let (e, empty) = match reader.read_event() {
            Ok(Event::Start(e)) => (e.into_owned(), false),
            Ok(Event::Empty(e)) => (e.into_owned(), true),
            Ok(Event::End(_)) | Ok(Event::Eof) | Err(_) => break,
            Ok(_) => continue,
        };
        let name = e.name().as_ref().to_vec();
        let ln = local_name(&name).to_vec();
        if !empty {
            let _ = reader.read_to_end(QName(&name));
        }
        let end = reader.buffer_position() as usize;
        if ln == b"t" || matches!(special(&e), Special::Char(_)) {
            if seen_text {
                for k in since_text.drain(..) {
                    out[k].place = Place::Inside;
                }
            }
            since_text.clear();
            seen_text = true;
        } else if ln != b"rPr" && ln != b"lastRenderedPageBreak" {
            if seen_text {
                since_text.push(out.len());
            }
            out.push(OpaqueChild {
                start,
                end,
                place: if seen_text {
                    Place::After
                } else {
                    Place::Before
                },
            });
        }
    }
    out
}

/// Walk one targeted `<w:r>`'s direct children, splicing its `<w:rPr>` and/or
/// `<w:t>` and copying the rest verbatim. On return the reader is positioned just
/// after `</w:r>`, and `cursor` is advanced past every spliced hole.
///
/// A new text replaces ALL of the run's `<w:t>` AND its special children
/// (line breaks, tabs, non-breaking hyphens — the text carries those as
/// characters): it is written once, where the first of them was (or before
/// `</w:r>` when the run had none), with the run's original elements
/// re-emitted in order for its special characters ([`render_text`]). A run
/// whose text cannot be rewritten that way ([`scan_run`]) is left untouched
/// and the refusal is recorded in `refusals` under the target's label.
fn splice_run(
    reader: &mut Reader<&[u8]>,
    src: &[u8],
    t: &ResolvedTarget,
    run_open_end: usize,
    out: &mut Vec<u8>,
    cursor: &mut usize,
    refusals: &mut Vec<String>,
) {
    // `Some` while an rPr replacement/insertion is still owed. It is placed at
    // the existing `<w:rPr>` if present, else just before the text, else
    // right after the `<w:r>` open tag (schema: rPr is the run's first child).
    let merged: Option<Vec<u8>> = t
        .rpr_merge
        .as_ref()
        .and_then(|(from, to)| merge_rpr(run_rpr(src, run_open_end), from, to));
    let new_rpr: Option<&[u8]> = merged.as_deref().or(t.new_rpr.as_deref());
    let mut rpr_pending: Option<&[u8]> = new_rpr;
    let mut text_done = false;
    let scanned = if t.new_text.is_some() {
        match scan_run(src, run_open_end) {
            Ok(o) => Some(o),
            Err(reason) => {
                refusals.push(format!("{}: {reason}", t.label));
                skip_run(reader);
                return;
            }
        }
    } else {
        None
    };
    let originals = scanned
        .as_ref()
        .map(|s| s.specials.clone())
        .unwrap_or_default();
    let new_text = t.new_text.as_deref().unwrap_or("");
    // The new text in segments, one per stretch between two children inside
    // it (one segment when there are none).
    let inside: Vec<usize> = scanned
        .as_ref()
        .map(|s| s.inside.iter().map(|(k, _)| *k).collect())
        .unwrap_or_default();
    let segments: Vec<String> = match &scanned {
        Some(sc) if !sc.inside.is_empty() => {
            let at: Vec<usize> = sc.inside.iter().map(|(_, o)| *o).collect();
            let mut cuts = match &t.inside_at {
                Some(v) if v.len() == at.len() => v.clone(),
                Some(_) => {
                    refusals.push(format!(
                        "{}: the run's content inside its text cannot be placed",
                        t.label
                    ));
                    skip_run(reader);
                    return;
                }
                None => inside_offsets(&sc.old_text, new_text, &at),
            };
            let chars: Vec<char> = new_text.chars().collect();
            let mut prev = 0usize;
            let mut segs = Vec::new();
            for c in cuts.iter_mut() {
                *c = (*c).clamp(prev, chars.len());
                segs.push(chars[prev..*c].iter().collect());
                prev = *c;
            }
            segs.push(chars[prev..].iter().collect());
            segs
        }
        _ => vec![new_text.to_string()],
    };
    let mut seen: Vec<(char, usize)> = Vec::new();
    let single = segments.len() == 1;
    let mut render_seg = |i: usize| {
        render_text_from(
            segments.get(i).map(String::as_str).unwrap_or(""),
            &originals,
            &mut seen,
            single,
        )
    };
    // The segment the next text-bearing child carries (`None`: dropped).
    let mut seg: Option<usize> = Some(0);
    let mut k = 0usize;

    loop {
        let child_start = reader.buffer_position() as usize;
        match reader.read_event() {
            Ok(Event::Eof) | Err(_) => return,
            Ok(Event::Start(e)) => {
                k += 1;
                let name = e.name().as_ref().to_vec();
                let ln = local_name(&name).to_vec();
                if let Some(j) = inside.iter().position(|&i| i == k) {
                    seg = Some(j + 1);
                }
                place_rpr_first(&ln, src, child_start, out, cursor, &mut rpr_pending);
                if let (b"rPr", Some(rpr)) = (ln.as_slice(), new_rpr) {
                    let _ = reader.read_to_end(QName(&name));
                    let end = reader.buffer_position() as usize;
                    out.extend_from_slice(&src[*cursor..child_start]);
                    out.extend_from_slice(rpr);
                    *cursor = end;
                    rpr_pending = None;
                    continue;
                }
                if t.new_text.is_some() && (ln == b"t" || is_special_char(&e)) {
                    let _ = reader.read_to_end(QName(&name));
                    let end = reader.buffer_position() as usize;
                    out.extend_from_slice(&src[*cursor..child_start]);
                    // A pending rPr must land before the text (schema order).
                    if let Some(rpr) = rpr_pending.take() {
                        out.extend_from_slice(rpr);
                    }
                    if let Some(i) = seg.take() {
                        out.extend_from_slice(&render_seg(i));
                        text_done = true;
                    }
                    // The first text-bearing child of a segment carries its
                    // text; every later one is dropped (collapsed).
                    *cursor = end;
                    continue;
                }
                // A child we don't touch — skip its subtree, leave bytes verbatim.
                let _ = reader.read_to_end(QName(&name));
            }
            Ok(Event::Empty(e)) => {
                k += 1;
                let ln = local_name(e.name().as_ref()).to_vec();
                let end = reader.buffer_position() as usize;
                if let Some(j) = inside.iter().position(|&i| i == k) {
                    seg = Some(j + 1);
                }
                place_rpr_first(&ln, src, child_start, out, cursor, &mut rpr_pending);
                if let (b"rPr", Some(rpr)) = (ln.as_slice(), new_rpr) {
                    out.extend_from_slice(&src[*cursor..child_start]);
                    out.extend_from_slice(rpr);
                    *cursor = end;
                    rpr_pending = None;
                } else if t.new_text.is_some() && (ln == b"t" || is_special_char(&e)) {
                    out.extend_from_slice(&src[*cursor..child_start]);
                    if let Some(rpr) = rpr_pending.take() {
                        out.extend_from_slice(rpr);
                    }
                    if let Some(i) = seg.take() {
                        out.extend_from_slice(&render_seg(i));
                        text_done = true;
                    }
                    *cursor = end;
                }
            }
            Ok(Event::End(e)) => {
                if local_name(e.name().as_ref()) == b"r" {
                    // No rPr element existed — insert it right after `<w:r>`.
                    if let Some(rpr) = rpr_pending.take() {
                        out.extend_from_slice(&src[*cursor..run_open_end]);
                        out.extend_from_slice(rpr);
                        *cursor = run_open_end;
                    }
                    // No text-bearing child to write the new text at: it goes
                    // last.
                    if t.new_text.is_some() && !text_done {
                        out.extend_from_slice(&src[*cursor..child_start]);
                        out.extend_from_slice(&render_seg(0));
                        *cursor = child_start;
                    }
                    return;
                }
            }
            Ok(_) => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // Two paragraphs: p0 has a plain run, p1 has a bold run with an rPr.
    const DOC: &[u8] = br#"<?xml version="1.0"?><w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:t xml:space="preserve">Hello</w:t></w:r></w:p><w:p><w:r><w:rPr><w:b/><w:color w:val="FF0000"/></w:rPr><w:t>bold red</w:t></w:r></w:p></w:body></w:document>"#;

    #[test]
    fn text_change_rewrites_only_the_wt_and_is_byte_identical_elsewhere() {
        let targets = {
            let mut t = ResolvedTarget::edit(0, 0);
            t.new_text = Some("World".into());
            vec![t]
        };
        let out = patch_document_xml(DOC, &targets);
        let expected = String::from_utf8(DOC.to_vec())
            .unwrap()
            .replace(">Hello<", ">World<");
        assert_eq!(String::from_utf8(out).unwrap(), expected);
    }

    #[test]
    fn prop_change_replaces_only_the_rpr_leaving_text_verbatim() {
        // Drop bold, keep color — the slice's edit shape.
        let new_rpr = crate::rpr::render_rpr(
            &docx_core::RunProps {
                color: Some("FF0000".into()),
                ..Default::default()
            },
            None,
        );
        let targets = {
            let mut t = ResolvedTarget::edit(1, 0);
            t.new_rpr = Some(new_rpr);
            vec![t]
        };
        let out = String::from_utf8(patch_document_xml(DOC, &targets)).unwrap();
        let expected = String::from_utf8(DOC.to_vec()).unwrap().replace(
            r#"<w:rPr><w:b/><w:color w:val="FF0000"/></w:rPr>"#,
            r#"<w:rPr><w:color w:val="FF0000"/></w:rPr>"#,
        );
        assert_eq!(out, expected);
        // The run's text is untouched.
        assert!(out.contains(">bold red<"));
    }

    #[test]
    fn ordinals_target_the_right_paragraph_and_run() {
        // Editing (p1, r0) must NOT touch p0's run.
        let targets = {
            let mut t = ResolvedTarget::edit(1, 0);
            t.new_text = Some("BOLD".into());
            vec![t]
        };
        let out = String::from_utf8(patch_document_xml(DOC, &targets)).unwrap();
        assert!(out.contains(">Hello<"), "p0 run untouched");
        assert!(out.contains(">BOLD<"));
        assert!(!out.contains(">bold red<"));
    }

    fn patch_one(src: &[u8], text: &str) -> String {
        let mut t = ResolvedTarget::edit(0, 0);
        t.new_text = Some(text.into());
        String::from_utf8(patch_document_xml(src, &[t])).unwrap()
    }

    #[test]
    fn line_breaks_patch_back_as_w_br_in_place() {
        // U+2028 in the edited text is Word's `<w:br/>`; the run's OWN
        // break elements are re-emitted verbatim (the `w:clear`, the `w:cr`).
        let src = br#"<w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:t>one</w:t><w:br w:clear="all"/><w:t>two</w:t><w:cr/><w:t>three</w:t></w:r></w:p></w:body></w:document>"#;
        let out = patch_one(src, "one\u{2028}TWO\u{2028}three");
        assert!(
            out.contains(r#"<w:r><w:t xml:space="preserve">one</w:t><w:br w:clear="all"/><w:t xml:space="preserve">TWO</w:t><w:cr/><w:t xml:space="preserve">three</w:t></w:r>"#),
            "{out}"
        );
        // A break added by the edit is a plain `<w:br/>`.
        let out = patch_one(src, "one\u{2028}two\u{2028}three\u{2028}four");
        assert!(out.contains(r#"<w:t xml:space="preserve">three</w:t><w:br/><w:t xml:space="preserve">four</w:t></w:r>"#), "{out}");
        // A break removed by the edit is gone, the others keep their bytes.
        let out = patch_one(src, "one\u{2028}two three");
        assert!(out.contains(r#"<w:r><w:t xml:space="preserve">one</w:t><w:br w:clear="all"/><w:t xml:space="preserve">two three</w:t></w:r>"#), "{out}");
        assert!(!out.contains("<w:cr/>"), "{out}");
    }

    #[test]
    fn line_breaks_at_run_edges_and_page_breaks() {
        // A break before the first `<w:t>` and a run of only breaks; a page
        // break is pagination, not text, and is left where it is.
        let src = br#"<w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:br/><w:t>x</w:t><w:br w:type="page"/></w:r><w:r><w:br/><w:br w:type="textWrapping"/></w:r></w:p></w:body></w:document>"#;
        let mut a = ResolvedTarget::edit(0, 0);
        a.new_text = Some("\u{2028}y".into());
        let mut b = ResolvedTarget::edit(0, 1);
        b.new_text = Some("\u{2028}z\u{2028}".into());
        let out = String::from_utf8(patch_document_xml(src, &[a, b])).unwrap();
        assert!(
            out.contains(
                r#"<w:r><w:br/><w:t xml:space="preserve">y</w:t><w:br w:type="page"/></w:r>"#
            ),
            "{out}"
        );
        assert!(
            out.contains(r#"<w:r><w:br/><w:t xml:space="preserve">z</w:t><w:br w:type="textWrapping"/></w:r>"#),
            "{out}"
        );
    }

    #[test]
    fn tabs_patch_back_as_w_tab_in_place() {
        // A tab is `\t` in the text and `<w:tab/>` in the run: the edit keeps
        // the element where it was and writes NO tab character into `<w:t>`.
        let src = br#"<w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:t>a</w:t><w:tab/><w:t>b</w:t></w:r></w:p></w:body></w:document>"#;
        let out = patch_one(src, "a\tB");
        assert!(
            out.contains(r#"<w:r><w:t xml:space="preserve">a</w:t><w:tab/><w:t xml:space="preserve">B</w:t></w:r>"#),
            "{out}"
        );
        // A tab removed by the edit is gone; one added is `<w:tab/>`.
        assert!(patch_one(src, "ab").contains(r#"<w:r><w:t xml:space="preserve">ab</w:t></w:r>"#));
        assert!(patch_one(src, "a\tb\tc").contains(
            r#"<w:t xml:space="preserve">b</w:t><w:tab/><w:t xml:space="preserve">c</w:t></w:r>"#
        ));
    }

    #[test]
    fn content_inside_the_text_stays_in_place_and_a_symbol_without_a_character_refuses() {
        let patch = |run: &str| {
            let src = format!(
                r#"<w:document xmlns:w="urn:w"><w:body><w:p>{run}</w:p></w:body></w:document>"#
            );
            let mut t = ResolvedTarget::edit(0, 0);
            t.new_text = Some("xy".into());
            t.new_rpr = Some(b"<w:rPr><w:b/></w:rPr>".to_vec());
            let (out, refused) = patch_document_xml_cols(
                src.as_bytes(),
                &[t],
                &BTreeMap::new(),
                &[],
                &BTreeMap::new(),
                &BTreeMap::new(),
                &BTreeMap::new(),
            );
            (src, String::from_utf8(out).unwrap(), refused)
        };
        // A footnote reference or a page break between two pieces of text:
        // the whole text changed, so it goes after the new text (doc ADR 610).
        for (run, kept) in [
            (
                r#"<w:r><w:t>a</w:t><w:footnoteReference w:id="1"/><w:t>b</w:t></w:r>"#,
                r#"<w:footnoteReference w:id="1"/>"#,
            ),
            (
                r#"<w:r><w:t>a</w:t><w:br w:type="page"/><w:t>b</w:t></w:r>"#,
                r#"<w:br w:type="page"/>"#,
            ),
        ] {
            let (_, out, refused) = patch(run);
            assert!(refused.is_empty(), "{refused:?}");
            assert!(
                out.contains(&format!(
                    r#"<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">xy</w:t>{kept}</w:r>"#
                )),
                "{out}"
            );
        }
        // A `w:sym` with no Unicode equivalent (Wingdings' Windows logo) has
        // no character to place at all.
        let (src, out, refused) =
            patch(r#"<w:r><w:sym w:font="Wingdings" w:char="F0FF"/><w:t>b</w:t></w:r>"#);
        assert_eq!(out, src, "the run keeps its bytes");
        assert_eq!(refused.len(), 1);
        assert!(refused[0].starts_with("run edit skipped: paragraph 0 run 0: "));
    }

    #[test]
    fn multi_wt_run_collapses_into_one() {
        // A run whose text is split across several `<w:t>` children (Word does
        // this after edits/spell-check). `LoweredRun.text` is the CONCATENATION,
        // so replacing the run's text must replace ALL of them — the first `<w:t>`
        // carries the new text and the rest are dropped, never duplicated or left
        // stale.
        let src = br#"<w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:t>Hel</w:t><w:t>lo</w:t><w:t> there</w:t></w:r></w:p></w:body></w:document>"#;
        let mut t = ResolvedTarget::edit(0, 0);
        t.new_text = Some("Replaced".into());
        let out = String::from_utf8(patch_document_xml(src, &[t])).unwrap();
        assert!(
            out.contains("<w:r><w:t xml:space=\"preserve\">Replaced</w:t></w:r>"),
            "one <w:t> carries the whole new text:\n{out}"
        );
        assert!(!out.contains(">Hel<"), "stale fragment gone");
        assert!(!out.contains(">lo<"), "stale fragment gone");
        assert!(!out.contains("> there<"), "stale fragment gone");
        assert_eq!(out.matches("<w:t").count(), 1, "exactly one <w:t> remains");
    }

    #[test]
    fn an_emptied_run_is_removed_unless_it_holds_more_than_text_in_body_and_cell() {
        let run_ops =
            |src: &[u8], body: Option<ResolvedTarget>, cell: Option<ResolvedCellTarget>| {
                let (out, refused) = patch_document_xml_cols(
                    src,
                    &body.into_iter().collect::<Vec<_>>(),
                    &BTreeMap::new(),
                    &cell.into_iter().collect::<Vec<_>>(),
                    &BTreeMap::new(),
                    &BTreeMap::new(),
                    &BTreeMap::new(),
                );
                assert!(refused.is_empty(), "{refused:?}");
                String::from_utf8(out).unwrap()
            };
        let delete_body = |run: u32| {
            let mut t = ResolvedTarget::edit(0, run);
            t.delete = true;
            t
        };
        let delete_cell = |run: u32| ResolvedCellTarget {
            table_ord: 0,
            row: 0,
            cell: 0,
            para: 0,
            run_ord: run,
            wrapper: None,
            new_text: None,
            new_rpr: None,
            label: "cell".into(),
            rpr_merge: None,
            split: Vec::new(),
            delete: true,
        };
        // A run of text only: removed, in a body paragraph and in a cell.
        let body = br#"<w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:t>a</w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>b</w:t><w:tab/></w:r></w:p></w:body></w:document>"#;
        assert_eq!(
            run_ops(body, Some(delete_body(1)), None),
            r#"<w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:t>a</w:t></w:r></w:p></w:body></w:document>"#
        );
        let cell = br#"<w:document xmlns:w="urn:w"><w:body><w:tbl><w:tr><w:tc><w:p><w:r><w:t>a</w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>b</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>"#;
        assert_eq!(
            run_ops(cell, None, Some(delete_cell(1))),
            r#"<w:document xmlns:w="urn:w"><w:body><w:tbl><w:tr><w:tc><w:p><w:r><w:t>a</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>"#
        );
        // A run holding a note reference keeps it, its text emptied: the
        // same in both.
        let body = br#"<w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:t>a</w:t><w:footnoteReference w:id="2"/></w:r></w:p></w:body></w:document>"#;
        assert_eq!(
            run_ops(body, Some(delete_body(0)), None),
            r#"<w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:t xml:space="preserve"></w:t><w:footnoteReference w:id="2"/></w:r></w:p></w:body></w:document>"#
        );
        let cell = br#"<w:document xmlns:w="urn:w"><w:body><w:tbl><w:tr><w:tc><w:p><w:r><w:t>a</w:t><w:footnoteReference w:id="2"/></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>"#;
        assert_eq!(
            run_ops(cell, None, Some(delete_cell(0))),
            r#"<w:document xmlns:w="urn:w"><w:body><w:tbl><w:tr><w:tc><w:p><w:r><w:t xml:space="preserve"></w:t><w:footnoteReference w:id="2"/></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>"#
        );
        // A body run inside a hyperlink is removed too (it was left as it
        // was before).
        let body = br#"<w:document xmlns:w="urn:w"><w:body><w:p><w:hyperlink r:id="x"><w:r><w:t>a</w:t></w:r><w:r><w:t>b</w:t></w:r></w:hyperlink></w:p></w:body></w:document>"#;
        let mut t = delete_body(1);
        t.wrapper = Some(crate::bindings::Wrapper::Hyperlink(0));
        assert_eq!(
            run_ops(body, Some(t), None),
            r#"<w:document xmlns:w="urn:w"><w:body><w:p><w:hyperlink r:id="x"><w:r><w:t>a</w:t></w:r></w:hyperlink></w:p></w:body></w:document>"#
        );
    }

    #[test]
    fn a_split_copies_the_run_per_piece_and_keeps_other_content_once() {
        use crate::edit::RunFormat;
        let bold = RunFormat {
            props: docx_core::RunProps {
                bold: Some(true),
                ..Default::default()
            },
            rstyle: None,
        };
        let split = |src: &[u8]| {
            let mut t = ResolvedTarget::edit(0, 0);
            t.split = vec![
                SplitPiece {
                    text: "ab".into(),
                    rpr_merge: None,
                },
                SplitPiece {
                    text: "cd".into(),
                    rpr_merge: Some((RunFormat::default(), bold.clone())),
                },
            ];
            patch_document_xml_cols(
                src,
                &[t],
                &BTreeMap::new(),
                &[],
                &BTreeMap::new(),
                &BTreeMap::new(),
                &BTreeMap::new(),
            )
        };
        let src = br#"<w:document xmlns:w="urn:w"><w:body><w:p><w:r w:rsidR="7"><w:rPr><w:lang w:val="de"/></w:rPr><w:t>abcd</w:t></w:r></w:p></w:body></w:document>"#;
        let (out, refused) = split(src);
        assert!(refused.is_empty(), "{refused:?}");
        assert_eq!(
            String::from_utf8(out).unwrap(),
            r#"<w:document xmlns:w="urn:w"><w:body><w:p><w:r w:rsidR="7"><w:rPr><w:lang w:val="de"/></w:rPr><w:t xml:space="preserve">ab</w:t></w:r><w:r w:rsidR="7"><w:rPr><w:b/><w:lang w:val="de"/></w:rPr><w:t xml:space="preserve">cd</w:t></w:r></w:p></w:body></w:document>"#
        );
        // A note reference after the text stays once, with the last piece;
        // a drawing before it with the first.
        let src = br#"<w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:drawing>D</w:drawing><w:t>abcd</w:t><w:footnoteReference w:id="1"/></w:r></w:p></w:body></w:document>"#;
        let (out, refused) = split(src);
        assert!(refused.is_empty(), "{refused:?}");
        assert_eq!(
            String::from_utf8(out).unwrap(),
            r#"<w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:drawing>D</w:drawing><w:t xml:space="preserve">ab</w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">cd</w:t><w:footnoteReference w:id="1"/></w:r></w:p></w:body></w:document>"#
        );
        // One inside the text goes with the piece at its place: between
        // `ab` and `cd`, the end of the first piece.
        let src = br#"<w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:t>ab</w:t><w:footnoteReference w:id="1"/><w:t>cd</w:t></w:r></w:p></w:body></w:document>"#;
        let (out, refused) = split(src);
        assert!(refused.is_empty(), "{refused:?}");
        assert_eq!(
            String::from_utf8(out).unwrap(),
            r#"<w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:t xml:space="preserve">ab</w:t><w:footnoteReference w:id="1"/></w:r><w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">cd</w:t></w:r></w:p></w:body></w:document>"#
        );
    }

    #[test]
    fn no_targets_is_byte_identical() {
        assert_eq!(patch_document_xml(DOC, &[]), DOC);
    }

    #[test]
    fn delete_run_drops_the_whole_subtree() {
        let mut t = ResolvedTarget::edit(1, 0);
        t.delete = true;
        let out = String::from_utf8(patch_document_xml(DOC, &[t])).unwrap();
        assert!(!out.contains("bold red"), "run's text gone");
        assert!(!out.contains("<w:b/>"), "run's rPr gone");
        assert!(
            out.contains("<w:p></w:p>"),
            "the paragraph remains, now empty"
        );
        assert!(out.contains(">Hello<"), "the other paragraph is untouched");
    }

    #[test]
    fn insert_run_after_places_the_fragment() {
        let mut t = ResolvedTarget::edit(0, 0);
        t.insert_after.push(crate::rpr::render_run(
            "added",
            &docx_core::RunProps::default(),
            None,
        ));
        let out = String::from_utf8(patch_document_xml(DOC, &[t])).unwrap();
        assert!(
            out.contains(
                "<w:t xml:space=\"preserve\">Hello</w:t></w:r><w:r><w:t xml:space=\"preserve\">added</w:t></w:r>"
            ),
            "new run follows the existing one:\n{out}"
        );
    }

    #[test]
    fn delete_and_insert_paragraphs() {
        use std::collections::BTreeMap;
        let mut paras: BTreeMap<u32, ResolvedParaTarget> = BTreeMap::new();
        // Delete p0; append a new paragraph after p1.
        paras.entry(0).or_default().delete = true;
        paras
            .entry(1)
            .or_default()
            .insert_after
            .push(crate::rpr::render_paragraph(
                "new para",
                &docx_core::RunProps::default(),
                None,
                None,
            ));
        let out = String::from_utf8(patch_document_xml_full(DOC, &[], &paras)).unwrap();
        assert!(!out.contains(">Hello<"), "p0 deleted");
        assert!(out.contains(">bold red<"), "p1 survives");
        assert!(
            out.contains("</w:p><w:p><w:r><w:t xml:space=\"preserve\">new para</w:t></w:r></w:p>"),
            "new paragraph appended after p1:\n{out}"
        );
        assert!(out.contains("</w:body>"), "document structure intact");
    }

    #[test]
    fn text_and_properties_go_into_a_paragraph_without_a_run() {
        let doc = br#"<w:document xmlns:w="urn:w"><w:body><w:p w:rsidR="1"/><w:p><w:pPr><w:shd w:val="clear"/></w:pPr></w:p><w:p><w:bookmarkStart w:id="1"/></w:p><w:p/></w:body></w:document>"#;
        let mut paras = BTreeMap::new();
        for ord in 0..3 {
            let pt = ResolvedParaTarget {
                prepend_runs: vec![b"<w:r><w:t>new</w:t></w:r>".to_vec()],
                new_ppr: Some(b"<w:pPr><w:jc w:val=\"center\"/></w:pPr>".to_vec()),
                ..ResolvedParaTarget::default()
            };
            paras.insert(ord, pt);
        }
        let out = patch_document_xml_all(doc, &[], &paras, &[]);
        let run = "<w:r><w:t>new</w:t></w:r>";
        let jc = r#"<w:jc w:val="center"/>"#;
        assert_eq!(
            String::from_utf8(out).unwrap(),
            format!(
                "<w:document xmlns:w=\"urn:w\"><w:body><w:p w:rsidR=\"1\"><w:pPr>{jc}</w:pPr>{run}\
                 </w:p><w:p><w:pPr><w:shd w:val=\"clear\"/>{jc}</w:pPr>{run}</w:p><w:p><w:pPr>{jc}</w:pPr>\
                 <w:bookmarkStart w:id=\"1\"/>{run}</w:p><w:p/></w:body></w:document>"
            )
        );
    }

    #[test]
    fn prepend_run_lands_before_the_first_run() {
        use std::collections::BTreeMap;
        let mut paras: BTreeMap<u32, ResolvedParaTarget> = BTreeMap::new();
        paras
            .entry(0)
            .or_default()
            .prepend_runs
            .push(crate::rpr::render_run(
                "first! ",
                &docx_core::RunProps::default(),
                None,
            ));
        let out = String::from_utf8(patch_document_xml_full(DOC, &[], &paras)).unwrap();
        assert!(
            out.contains("<w:p><w:r><w:t xml:space=\"preserve\">first! </w:t></w:r><w:r>"),
            "prepended run precedes the original:\n{out}"
        );
        assert!(out.contains(">Hello<"), "original run kept");
    }

    #[test]
    fn rpr_inserted_when_run_has_none() {
        let src = br#"<w:document xmlns:w="urn:w"><w:body><w:p><w:r><w:t>x</w:t></w:r></w:p></w:body></w:document>"#;
        let new_rpr = crate::rpr::render_rpr(
            &docx_core::RunProps {
                bold: Some(true),
                ..Default::default()
            },
            None,
        );
        let targets = {
            let mut t = ResolvedTarget::edit(0, 0);
            t.new_rpr = Some(new_rpr);
            vec![t]
        };
        let out = String::from_utf8(patch_document_xml(src, &targets)).unwrap();
        assert!(out.contains("<w:r><w:rPr><w:b/></w:rPr><w:t>x</w:t></w:r>"));
    }
}
