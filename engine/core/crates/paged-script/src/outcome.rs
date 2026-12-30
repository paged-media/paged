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

//! How a run's top level ended, and what it reports: one conclusion for a
//! run on one model and a run on a document host.

use boa_engine::builtins::promise::PromiseState;
use boa_engine::object::builtins::JsPromise;
use boa_engine::{js_string, Context, JsError, JsObject, JsValue};

use serde::{Deserialize, Serialize};

use crate::{format_error, host_bridge, push_output, ScriptBudgetKind};

/// Result of one `execute_script` call. Output is the accumulated
/// `console.log` / `console.warn` / etc. lines (in emission order).
/// `error` is set when the script threw an unhandled exception.
/// `budget_kind` is set (and `error` is also set) when the abort was a
/// runtime-budget exhaustion rather than an ordinary script error —
/// the typed half of the B-09 / W-08 contract.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScriptResult {
    pub output: Vec<String>,
    pub error: Option<String>,
    /// `Some(kind)` iff the script aborted on a runtime budget. Always
    /// accompanied by a human-readable `error`. Additive: absent in
    /// the JSON for ordinary results.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub budget_kind: Option<ScriptBudgetKind>,
    /// v0.71.13 — how many writes the run committed to the document itself (each a step the engine
    /// logged). `0` for a read-only script. The writes a host made answering a suspended script are
    /// its own replies' to report, not counted here. `None` only where no run happened. Additive:
    /// absent in the JSON when `None`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub writes: Option<u32>,
    /// v0.71.13 — the pages the run's writes changed, in document order, as
    /// the engine's rebuilds named them (a text edit narrows to its
    /// story's pages; any other write names every page). Empty when no
    /// write changed a page. `None` when it cannot say.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub page_ids: Option<Vec<paged_canvas::PageId>>,
    /// Engine ADR 1004 (amendment 2026-10-23) — the undo step the run's
    /// writes ended in, when they are ONE step a follow-up write may still
    /// join (`AmendMutation`): the script's own, the last in the history,
    /// with no undo or redo since it began. Absent for a read-only run, a
    /// run that moved the history, and one a foreign edit split.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub applied_seq: Option<u64>,
    /// Engine ADR 1538 — the items selected after the run, when it left
    /// another selection than it found (`paged.setElementSelection`, an
    /// undo that removed a selected item). Absent when the selection is
    /// what it was, and from a run on a host's documents.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub selection: Option<Vec<paged_canvas::ElementId>>,
}

/// How the script's top level ended: a value, a promise still settling
/// (an async body, or a script whose last expression is a promise), or a
/// synchronous throw.
pub(crate) enum Outcome {
    Value(JsValue),
    Promise(JsObject),
    Failed(String),
}

pub(crate) fn outcome_of(v: JsValue) -> Outcome {
    match v.as_object() {
        Some(obj) if obj.is::<boa_engine::builtins::promise::Promise>() => {
            Outcome::Promise(obj.clone())
        }
        _ => Outcome::Value(v),
    }
}

/// The run's error, if it failed; a completion value that is not
/// `undefined` is printed as the last output line. A rejected bridge
/// promise nobody handled fails the run.
pub(crate) fn conclude(
    outcome: &Outcome,
    ctx: &mut Context,
    rejected: &[JsObject],
) -> Option<String> {
    let error = match outcome {
        Outcome::Failed(e) => Some(e.clone()),
        Outcome::Value(v) => {
            if !v.is_undefined() {
                push_output(format_value(v, ctx));
            }
            None
        }
        Outcome::Promise(p) => {
            let state = JsPromise::from_object(p.clone()).map(|p| p.state());
            match state {
                Ok(PromiseState::Fulfilled(v)) => {
                    if !v.is_undefined() {
                        push_output(format_value(&v, ctx));
                    }
                    None
                }
                Ok(PromiseState::Rejected(v)) => Some(format_error(&JsError::from_opaque(v), ctx)),
                Ok(PromiseState::Pending) | Err(_) => Some(
                    "the script awaited a promise that never settles (no host call is pending)"
                        .to_string(),
                ),
            }
        }
    };
    error.or_else(|| {
        host_bridge::first_unhandled(rejected, ctx).map(|v| {
            format!(
                "unhandled rejection: {}",
                format_error(&JsError::from_opaque(v), ctx)
            )
        })
    })
}

// ---------------------------------------------------------------- formatting

/// If `obj` is an `ElementId`-shaped object (`{kind: string, id: string}`),
/// return its `kind:id` address string. Used to pretty-print parsed element
/// ids in `console.log`.
pub(crate) fn element_id_address_of(
    obj: &boa_engine::object::JsObject,
    ctx: &mut Context,
) -> Option<String> {
    let kind = obj.get(js_string!("kind"), ctx).ok()?;
    let id = obj.get(js_string!("id"), ctx).ok()?;
    let kind = kind.as_string()?.to_std_string_escaped();
    let id = id.as_string()?.to_std_string_escaped();
    if kind.is_empty() || id.is_empty() {
        return None;
    }
    Some(format!("{kind}:{id}"))
}

/// Render a JS array as `[addr, addr, …]` iff every element is
/// `ElementId`-shaped; otherwise `None` (so the caller falls back to JSON
/// and non-element arrays keep their compact-JSON formatting).
fn render_element_id_array(
    obj: &boa_engine::object::JsObject,
    ctx: &mut Context,
) -> Option<String> {
    let len = obj.get(js_string!("length"), ctx).ok()?.as_number()? as usize;
    if len == 0 {
        return None;
    }
    // No capacity from `len`: a script sets an array's length to anything
    // (`a.length = 4294967295`), and the first non-element ends the loop.
    let mut parts = Vec::new();
    for i in 0..len {
        let el = obj.get(i as u32, ctx).ok()?;
        let el_obj = el.as_object()?;
        parts.push(element_id_address_of(&el_obj, ctx)?);
    }
    Some(format!("[{}]", parts.join(", ")))
}

pub(crate) fn format_value(value: &JsValue, ctx: &mut Context) -> String {
    format_value_at(value, ctx, 0)
}

/// How many error-shaped objects [`format_value`] follows through `name`,
/// `message` and `stack`. A script can make an object its own `message`
/// (`e.message = e`), or a getter that answers a fresh one each time;
/// following that without a bound overflows the stack.
const MAX_FORMAT_DEPTH: usize = 8;

fn format_value_at(value: &JsValue, ctx: &mut Context, depth: usize) -> String {
    if value.is_undefined() {
        return "undefined".to_string();
    }
    if value.is_null() {
        return "null".to_string();
    }
    if let Some(b) = value.as_boolean() {
        return b.to_string();
    }
    if let Some(n) = value.as_number() {
        if n.is_finite() && n == n.trunc() && n.abs() < 1e15 {
            return (n as i64).to_string();
        }
        return n.to_string();
    }
    if let Some(s) = value.as_string() {
        return s.to_std_string_escaped();
    }
    if let Some(obj) = value.as_object() {
        // An `ElementId`-shaped object `{kind, id}` — what
        // `JSON.parse(paged.selection())[0]` yields — reads far better as its
        // `kind:id` address than as raw JSON, so `console.log('sel', sel[0])`
        // prints `sel textFrame:u123`.
        if let Some(addr) = element_id_address_of(&obj, ctx) {
            return addr;
        }
        if depth >= MAX_FORMAT_DEPTH {
            return "[nested]".to_string();
        }
        // An array of `ElementId`s (e.g. the parsed selection) prints as
        // `[textFrame:u1, rectangle:u2]`. Only arrays whose every element is
        // ElementId-shaped take this path; all other arrays fall through to
        // JSON so numbers/strings are unaffected.
        if obj.is_array() {
            if let Some(rendered) = render_element_id_array(&obj, ctx) {
                return rendered;
            }
        }
        // Error-shaped objects: pull `.name`, `.message` and an own `.stack`.
        let name_v = obj.get(js_string!("name"), ctx).ok();
        let msg_v = obj.get(js_string!("message"), ctx).ok();
        let has_msg = msg_v
            .as_ref()
            .is_some_and(|v| !v.is_undefined() && !v.is_null());
        if has_msg {
            let mut head = String::new();
            if let Some(nv) = name_v {
                if !nv.is_undefined() && !nv.is_null() {
                    head.push_str(&format_value_at(&nv, ctx, depth + 1));
                }
            }
            let msg_s = format_value_at(msg_v.as_ref().unwrap(), ctx, depth + 1);
            if !head.is_empty() {
                head.push_str(": ");
            }
            head.push_str(&msg_s);
            // Only a `stack` the script set itself. Since 0.22 Boa gives every
            // Error a `stack` accessor on `Error.prototype` (its own trace);
            // reading only an OWN property prints Boa's errors as before.
            if obj
                .has_own_property(js_string!("stack"), ctx)
                .unwrap_or(false)
            {
                if let Ok(stack) = obj.get(js_string!("stack"), ctx) {
                    if !stack.is_undefined() && !stack.is_null() {
                        return format!("{head}\n{}", format_value_at(&stack, ctx, depth + 1));
                    }
                }
            }
            return head;
        }
    }
    // Fallback: JSON.stringify equivalent via Boa's to_json.
    if let Ok(Some(json)) = paged_action::js::value_to_json(value, ctx) {
        return serde_json::to_string(&json).unwrap_or_else(|_| "[opaque]".to_string());
    }
    "[opaque]".to_string()
}
