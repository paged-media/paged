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

//! # sheet-core — the frozen paged.sheet type contract
//!
//! The leaf crate of the paged.sheet engine (spec §5): the stored
//! [`CellValue`], cell/range [`refs`], the canonical dialect-neutral [`ast`],
//! the [`SheetModel`] document model, interners, and the registry-generated
//! function table ([`funcs`]). It depends on nothing in the workspace —
//! every other `sheet-*` crate depends on it.
//!
//! ## FROZEN at M0 phase 0 (interface freeze)
//!
//! These types, the AST, and the registry YAML schema are **frozen**.
//! Changes go through the orchestrator as **versioned amendments**, never
//! drive-by edits (repo constitution, CLAUDE.md §"Interface freeze"); the
//! latest are the filter criteria of 2026-10-23 (docs/adr/517-interactive-
//! workbook-features.md) and W1.0 (2026-10-22, docs/adr/513-calc-model-
//! amendment.md). The function table is **registry-driven**: it is generated at build time
//! from `registry/functions/*.yaml` (`build.rs`), so an unregistered
//! function has no [`ast::FuncId`] and is uncallable by construction.

pub mod ast;
pub mod calc_settings;
pub mod casefold;
pub mod cell;
pub mod collate;
pub mod condfmt;
pub mod filter;
pub mod funcs;
pub mod intern;
pub mod model;
pub mod names;
pub mod preserved;
pub mod refs;
pub mod style;
pub mod table;
pub mod value;
pub mod visual;
pub mod width;

// ---- Crate-root re-exports of the key public types (spec §5). ----

pub use value::{CellError, CellValue};

pub use refs::{
    a1_to_col, col_to_a1, format_a1, parse_a1, CellRef, RangeRef, SheetId, MAX_COL, MAX_ROW,
};

pub use cell::{Cell, FormulaId, StyleId};

pub use ast::{
    BinOp, Expr, Formula, FuncId, LitValue, NameId, OrderedF64, Range3D, Ref3D, SheetSpan,
    StructuredRef, TableArea, UnOp,
};

pub use names::{NameDef, NameScope, NameTable, NameTarget};

pub use style::{Align, CellStyle, NumFmtId, StyleTable};

pub use table::Table;

pub use visual::{
    BorderEdge, BorderStyle, CellAlignment, CellBorder, CellFill, CellVisual, ColorRef,
    ConcreteColor, DifferentialFormat, DocColorModel, DocSwatchRef, FontDelta, FontSpec,
    GradientKind, GradientStop, HAlign, NamedCellStyle, PatternKind, RichRunVisual, TextStyleRef,
    UnderlineKind, VAlign, VertAlign,
};

pub use filter::{ColumnFilter, CustomCondition, DateGroup, FilterCriterion, FilterOp, FilterView};

pub use calc_settings::{CalcMode, CalcSettings, DateSystem, Locale};

pub use intern::Interner;

pub use preserved::PreservedParts;

pub use model::{
    ColMeta, RowMeta, SheetModel, SheetState, UsedRange, Worksheet, EXTERNAL_SHEET_BASE,
};
