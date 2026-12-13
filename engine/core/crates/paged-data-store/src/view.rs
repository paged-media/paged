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

//! A view of a query or a table (data ADR 568): a filter, a sort and, for the
//! selected records, a list of record keys, kept as a definition and compiled
//! here to the one SQL every surface runs. A view is saved as a query whose
//! SQL this writes, so a table placed from it, a flow over it and a headless
//! run all read the same records in the same order.
//!
//! The filter and sort clauses are the text the Data panel's grid writes for
//! the same filter and sort (`gridSql`): `modules/data/conformance/views/
//! cases.json` holds both to it, so the records a user saw in the grid are the
//! records the view gives.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::guard::{check_query, trim_sql, GuardError};
use crate::store::ident;

/// A view of `base`: the records its filter admits, in its sort's order.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueryView {
    /// The query or table the view reads.
    pub base: String,
    /// The conditions, joined by `match`. A row whose field is empty is no
    /// condition (the grid's unfinished row).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub filter: Vec<ViewFilter>,
    #[serde(default, skip_serializing_if = "ViewMatch::is_all")]
    pub r#match: ViewMatch,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sort: Vec<ViewSort>,
    /// The selected records, by key (`{ "sku": "P-101" }`), in the order they
    /// were selected: the view keeps only them and, without a sort, keeps
    /// that order.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub keys: Vec<BTreeMap<String, KeyScalar>>,
}

/// One condition of a view's filter.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ViewFilter {
    pub field: String,
    pub op: ViewOp,
    /// The value as the user typed it: a number when it reads as one.
    #[serde(default)]
    pub value: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ViewOp {
    #[serde(rename = "=")]
    Eq,
    #[serde(rename = "<>")]
    Ne,
    #[serde(rename = "<")]
    Lt,
    #[serde(rename = "<=")]
    Le,
    #[serde(rename = ">")]
    Gt,
    #[serde(rename = ">=")]
    Ge,
    #[serde(rename = "contains")]
    Contains,
    #[serde(rename = "blank")]
    Blank,
    #[serde(rename = "notBlank")]
    NotBlank,
}

/// Whether every condition must hold, or any.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ViewMatch {
    #[default]
    All,
    Any,
}

impl ViewMatch {
    fn is_all(&self) -> bool {
        *self == ViewMatch::All
    }
}

/// One sort key.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ViewSort {
    pub field: String,
    #[serde(default)]
    pub desc: bool,
}

/// A key field's value. Typed: `"001"` names another record than `1`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum KeyScalar {
    Bool(bool),
    Number(f64),
    Text(String),
}

/// Whether `t` reads as a number literal the grid passes bare (`-1`, `2.5`,
/// `.5`, `1e3`): the grid's `sqlLiteral` test, ASCII digits only.
fn is_number(t: &str) -> bool {
    let b = t.as_bytes();
    let mut i = usize::from(b.first() == Some(&b'-'));
    let digits = |i: &mut usize| {
        let start = *i;
        while *i < b.len() && b[*i].is_ascii_digit() {
            *i += 1;
        }
        *i - start
    };
    let whole = digits(&mut i);
    if whole > 0 {
        if b.get(i) == Some(&b'.') {
            i += 1;
            digits(&mut i);
        }
    } else if b.get(i) == Some(&b'.') {
        i += 1;
        if digits(&mut i) == 0 {
            return false;
        }
    } else {
        return false;
    }
    if matches!(b.get(i), Some(b'e' | b'E')) {
        i += 1;
        if matches!(b.get(i), Some(b'+' | b'-')) {
            i += 1;
        }
        if digits(&mut i) == 0 {
            return false;
        }
    }
    i == b.len()
}

/// A literal of what the user typed: a number as it is, anything else as a
/// string.
fn literal(v: &str) -> String {
    let t = v.trim();
    if is_number(t) {
        t.to_string()
    } else {
        format!("'{}'", v.replace('\'', "''"))
    }
}

fn key_literal(v: &KeyScalar) -> String {
    match v {
        KeyScalar::Bool(b) => if *b { "1" } else { "0" }.to_string(),
        KeyScalar::Number(n) => format!("{n}"),
        KeyScalar::Text(s) => format!("'{}'", s.replace('\'', "''")),
    }
}

fn condition(f: &ViewFilter) -> String {
    let c = ident(&f.field);
    let op = match f.op {
        ViewOp::Blank => return format!("({c} IS NULL OR {c} = '')"),
        ViewOp::NotBlank => return format!("({c} IS NOT NULL AND {c} <> '')"),
        ViewOp::Contains => {
            return format!(
                "instr(lower(CAST({c} AS TEXT)), lower({})) > 0",
                literal(&f.value)
            )
        }
        ViewOp::Eq => "=",
        ViewOp::Ne => "<>",
        ViewOp::Lt => "<",
        ViewOp::Le => "<=",
        ViewOp::Gt => ">",
        ViewOp::Ge => ">=",
    };
    format!("{c} {op} {}", literal(&f.value))
}

/// One selected record's condition: each key field equal to its value.
fn key_condition(key: &BTreeMap<String, KeyScalar>) -> String {
    let parts: Vec<String> = key
        .iter()
        .map(|(f, v)| format!("{} = {}", ident(f), key_literal(v)))
        .collect();
    format!("({})", parts.join(" AND "))
}

/// A view's WHERE and ORDER BY clauses, each after a space, or nothing.
pub fn view_clauses(view: &QueryView) -> String {
    let conditions: Vec<String> = view
        .filter
        .iter()
        .filter(|f| !f.field.is_empty())
        .map(condition)
        .collect();
    let joined = conditions.join(match view.r#match {
        ViewMatch::All => " AND ",
        ViewMatch::Any => " OR ",
    });
    let keys: Vec<String> = view.keys.iter().map(key_condition).collect();
    let mut sql = String::new();
    match (conditions.is_empty(), keys.is_empty()) {
        (true, true) => {}
        (false, true) => sql = format!(" WHERE {joined}"),
        (true, false) => sql = format!(" WHERE {}", keys.join(" OR ")),
        (false, false) => sql = format!(" WHERE ({joined}) AND ({})", keys.join(" OR ")),
    }
    if !view.sort.is_empty() {
        let keys: Vec<String> = view
            .sort
            .iter()
            .map(|s| format!("{}{}", ident(&s.field), if s.desc { " DESC" } else { "" }))
            .collect();
        sql.push_str(&format!(" ORDER BY {}", keys.join(", ")));
    } else if !keys.is_empty() {
        let whens: Vec<String> = keys
            .iter()
            .enumerate()
            .map(|(i, k)| format!("WHEN {k} THEN {i}"))
            .collect();
        sql.push_str(&format!(" ORDER BY CASE {} END", whens.join(" ")));
    }
    sql
}

/// A view's SQL over its base's: the base as a subquery under the base's
/// name, then the view's clauses. Guarded like every user query.
pub fn view_sql(base_sql: &str, view: &QueryView) -> Result<String, GuardError> {
    let sql = format!(
        "SELECT * FROM ({}) AS {}{}",
        trim_sql(base_sql),
        ident(&view.base),
        view_clauses(view)
    );
    check_query(&sql)?;
    Ok(sql)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn view(json: &str) -> QueryView {
        serde_json::from_str(json).unwrap()
    }

    #[test]
    fn numbers_read_as_the_grid_reads_them() {
        for t in ["1", "-1", "2.5", "2.", ".5", "1e3", "1E-3", "-0.5e+2"] {
            assert!(is_number(t), "{t}");
        }
        for t in ["", "-", ".", "e3", "1e", "1.2.3", "0x10", "1 2", "١"] {
            assert!(!is_number(t), "{t}");
        }
        assert_eq!(literal(" 12 "), "12");
        assert_eq!(literal("O'Neil"), "'O''Neil'");
        assert_eq!(literal(" a "), "' a '");
    }

    #[test]
    fn selected_records_keep_their_order_unless_sorted() {
        let v = view(r#"{"base":"q","keys":[{"sku":"P-101"},{"sku":"P-100"}]}"#);
        assert_eq!(
            view_clauses(&v),
            " WHERE (\"sku\" = 'P-101') OR (\"sku\" = 'P-100') ORDER BY CASE WHEN (\"sku\" = 'P-101') THEN 0 WHEN (\"sku\" = 'P-100') THEN 1 END"
        );
        let v = view(
            r#"{"base":"q","filter":[{"field":"cat","op":"=","value":"Lighting"}],"sort":[{"field":"price","desc":true}],"keys":[{"n":1,"ok":true}]}"#,
        );
        assert_eq!(
            view_clauses(&v),
            " WHERE (\"cat\" = 'Lighting') AND ((\"n\" = 1 AND \"ok\" = 1)) ORDER BY \"price\" DESC"
        );
    }

    #[test]
    fn a_view_reads_its_base_as_a_subquery_and_is_guarded() {
        let v = view(r#"{"base":"lighting","sort":[{"field":"sku"}]}"#);
        assert_eq!(
            view_sql("SELECT * FROM \"products\" WHERE cat = 'Lighting';", &v).unwrap(),
            "SELECT * FROM (SELECT * FROM \"products\" WHERE cat = 'Lighting') AS \"lighting\" ORDER BY \"sku\""
        );
        assert!(view_sql("DELETE FROM products", &v).is_err());
        // The JSON a view is saved as leaves out what is empty or default.
        assert_eq!(
            serde_json::to_string(&v).unwrap(),
            r#"{"base":"lighting","sort":[{"field":"sku","desc":false}]}"#
        );
    }
}
