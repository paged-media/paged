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

//! Production jobs (engine ADR 1354): InDesign's Data Merge, snippets,
//! preflight and Package for Print, each onto paged's own capability —
//! `doc.dataMerge` (engine ADR 1350), `doc.exportSnippet` and
//! `doc.placeSnippet` (1351), `doc.preflight` (1352) and `doc.package`
//! (1353) of paged's object model. Only InDesign's names, enumerations,
//! argument orders and answers are kept here.

use boa_engine::object::builtins::JsArray;
use boa_engine::{Context, JsArgs, JsResult, JsString, JsValue};
use serde_json::{json, Value};

use super::coll::{Coll, Source};
use super::doc::{document, host_error, live, path_or_error};
use super::{class_index, enum_arg, preference_of, unsupported, DomRef, Target};
use crate::description::{ClassDef, MemberDef};
use crate::error::throw;
use crate::generated::CLASSES;
use crate::{model, with_state};

/// InDesign's preflight profiles paged maps: the name, the spellings other
/// installs answer, and paged's profile.
pub(crate) const PROFILES: &[(&str, &[&str], &str)] = &[("[Basic]", &["[Grundprofil]"], "basic")];

/// One preflight a script started: its document, its profile and paged's
/// report.
#[derive(Debug, Clone)]
pub(crate) struct Preflight {
    pub doc: u32,
    pub profile: usize,
    pub report: Value,
    pub removed: bool,
}

/// `app.preflightProfiles`.
pub(crate) fn profiles() -> Coll {
    Coll {
        class: class_index("PreflightProfile"),
        specifier: "/preflight-profile".into(),
        source: Source::PreflightProfiles,
    }
}

/// `app.preflightProcesses`.
pub(crate) fn processes() -> Coll {
    Coll {
        class: class_index("PreflightProcess"),
        specifier: "/preflight-process".into(),
        source: Source::PreflightProcesses,
    }
}

/// The profile a name names, in any spelling.
pub(crate) fn profile_named(name: &str) -> Option<usize> {
    PROFILES
        .iter()
        .position(|(n, spellings, _)| *n == name || spellings.contains(&name))
}

/// The preflights not removed, by index.
pub(crate) fn live_processes(ctx: &mut Context) -> Vec<usize> {
    with_state(ctx, |s| {
        s.preflights
            .iter()
            .enumerate()
            .filter(|(_, p)| !p.removed)
            .map(|(i, _)| i)
            .collect()
    })
}

/// A view of a document as another class (its Data Merge, its options).
fn view(ctx: &mut Context, r: &DomRef, class: &str, doc: u32) -> JsResult<JsValue> {
    let c = class_index(class);
    Ok(super::dom_object(
        ctx,
        DomRef {
            class: c,
            specifier: format!("{}/{}", r.specifier, CLASSES[c].specifier),
            target: Target::Doc {
                doc,
                address: "doc".into(),
            },
        },
    )?
    .into())
}

/// A Data Merge property of a document.
pub(crate) fn get(
    ctx: &mut Context,
    r: &DomRef,
    resolver: &str,
    doc: u32,
) -> Option<JsResult<JsValue>> {
    Some(match resolver {
        "data-merge" => view(ctx, r, "DataMerge", doc),
        "data-merge-options" => view(ctx, r, "DataMergeOption", doc),
        "dm-preferences" => view(ctx, r, "DataMergePreference", doc),
        _ => return None,
    })
}

fn enum_pref(
    ctx: &mut Context,
    class: &str,
    member: &str,
    e: &str,
) -> JsResult<Option<&'static str>> {
    let v = preference_of(ctx, class, member)?;
    Ok(enum_arg(&v, e))
}

fn number_pref(ctx: &mut Context, class: &str, member: &str) -> JsResult<f64> {
    Ok(preference_of(ctx, class, member)?
        .to_number(ctx)
        .unwrap_or(0.0))
}

/// paged's merge options for the session's Data Merge preferences.
fn merge_options(ctx: &mut Context) -> JsResult<Value> {
    let p = "DataMergePreference";
    let mut o = serde_json::Map::new();
    o.insert("template".into(), json!("consume"));
    if enum_pref(ctx, p, "recordsPerPage", "RecordsPerPage")? == Some("MULTIPLE_RECORD") {
        o.insert("recordsPerPage".into(), json!("multiple"));
        let arrange = match enum_pref(ctx, p, "arrangeBy", "ArrangeBy")? {
            Some("COLUMNS_FIRST") => "columns",
            _ => "rows",
        };
        o.insert("arrange".into(), json!(arrange));
        o.insert(
            "rowSpacing".into(),
            json!(number_pref(ctx, p, "rowSpacing")?),
        );
        o.insert(
            "columnSpacing".into(),
            json!(number_pref(ctx, p, "columnSpacing")?),
        );
    }
    match enum_pref(ctx, p, "recordSelection", "RecordSelection")? {
        Some("ONE_RECORD") => {
            let n = number_pref(ctx, p, "recordNumber")?.max(1.0) as u64;
            o.insert("records".into(), json!(n.to_string()));
        }
        Some("RANGE") => {
            let range = preference_of(ctx, p, "recordRange")?
                .to_string(ctx)?
                .to_std_string_escaped();
            o.insert("records".into(), json!(range));
        }
        _ => {}
    }
    let opt = "DataMergeOption";
    let remove = preference_of(ctx, opt, "removeBlankLines")?.to_boolean();
    o.insert("removeBlankLines".into(), json!(remove));
    let fit = match enum_pref(ctx, opt, "fittingOption", "Fitting")? {
        Some("FILL_PROPORTIONAL") => Some("FillProportionally"),
        Some("FIT_CONTENT_TO_FRAME") => Some("ContentToFrame"),
        Some("FIT_FRAME_TO_CONTENT") => Some("FrameToContent"),
        Some("CONTENT_AWARE_FITTING") => Some("ContentAwareFit"),
        Some("PRESERVE_SIZES") | Some("HONOUR_EXISTING_STYLE") => None,
        _ => Some("Proportionally"),
    };
    if let Some(fit) = fit {
        o.insert("fit".into(), json!(fit));
    }
    Ok(Value::Object(o))
}

/// A copy of document `doc` (the file it was opened from, untitled), its
/// template consumed by the merge: InDesign's merged document.
fn merged_copy(ctx: &mut Context, doc: u32, class: &ClassDef, member: &MemberDef) -> JsResult<u32> {
    let Some(source) = with_state(ctx, |s| s.session.data_sources.get(&doc).cloned()) else {
        return Err(throw(
            ctx,
            "invalidParameter",
            class.name,
            member.name,
            " No data source is selected (selectDataSource).",
        ));
    };
    let from = with_state(ctx, |s| s.session.opened_from.get(&doc).cloned())
        .or_else(|| {
            model::info(ctx, doc)
                .ok()
                .and_then(|i| i["path"].as_str().map(str::to_string))
        })
        .ok_or_else(|| {
            unsupported(
                ctx,
                class.name,
                member.name,
                "merge-untitled",
                "a document paged did not open from a file: save it first, the merge copies it",
            )
        })?;
    let copy = model::call(
        ctx,
        "open",
        &[JsString::from(from.as_str()).into(), JsValue::from(true)],
    )
    .map_err(|e| host_error(ctx, &e, class.name, member.name))?;
    let copy = copy.as_number().unwrap_or(0.0) as u32;
    let options = merge_options(ctx)?;
    model::invoke(
        ctx,
        copy,
        "doc",
        "dataMerge",
        &[json!(source), options],
        None,
    )
    .map_err(|e| host_error(ctx, &e, class.name, member.name))?;
    Ok(copy)
}

/// A Data Merge method, a package or a page item's export.
pub(crate) fn call(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &'static MemberDef,
    resolver: &str,
    args: &[JsValue],
) -> Option<JsResult<JsValue>> {
    let run = |ctx: &mut Context| -> JsResult<JsValue> {
        let (doc, address) = live(ctx, r, member.name)?;
        match resolver {
            "dm-select-source" => {
                let path = path_or_error(ctx, class, member, args.get_or_undefined(0))?;
                let exists = crate::host::with_host(ctx, |h| h.fs().exists(&path));
                if !exists {
                    return Err(throw(
                        ctx,
                        "missingFile",
                        class.name,
                        member.name,
                        path.as_str(),
                    ));
                }
                with_state(ctx, |s| {
                    s.session
                        .data_sources
                        .insert(doc, path.as_str().to_string())
                });
                Ok(JsValue::undefined())
            }
            "dm-remove-source" => {
                with_state(ctx, |s| s.session.data_sources.remove(&doc));
                Ok(JsValue::undefined())
            }
            "dm-update-source" => Ok(JsValue::undefined()),
            "dm-merge-records" => {
                let copy = merged_copy(ctx, doc, class, member)?;
                super::coll::windowed(ctx, copy)?;
                Ok(JsValue::undefined())
            }
            "dm-export-file" => {
                let to = path_or_error(ctx, class, member, args.get_or_undefined(0))?;
                let profile =
                    super::export::profile_of(ctx, class, member, args.get_or_undefined(1))?;
                let copy = merged_copy(ctx, doc, class, member)?;
                let options = model::json(ctx, &json!({ "profile": profile }));
                let exported = model::call(
                    ctx,
                    "exportFile",
                    &[
                        JsValue::from(copy),
                        JsString::from(to.as_str()).into(),
                        options,
                    ],
                );
                let _ = model::call(ctx, "close", &[JsValue::from(copy), JsValue::from(false)]);
                exported.map_err(|e| host_error(ctx, &e, class.name, member.name))?;
                Ok(JsValue::undefined())
            }
            "package-for-print" => package(ctx, doc, class, member, args),
            "export-snippet" => {
                if enum_arg(args.get_or_undefined(0), "ExportFormat") != Some("INDESIGN_SNIPPET") {
                    return Err(unsupported(
                        ctx,
                        class.name,
                        member.name,
                        "export-format",
                        "a page item exports as ExportFormat.INDESIGN_SNIPPET here",
                    ));
                }
                let to = path_or_error(ctx, class, member, args.get_or_undefined(1))?;
                model::invoke(
                    ctx,
                    doc,
                    "doc",
                    "exportSnippet",
                    &[json!([address]), json!(to.as_str())],
                    None,
                )
                .map_err(|e| host_error(ctx, &e, class.name, member.name))?;
                Ok(JsValue::undefined())
            }
            _ => Err(super::not_run(ctx, class, member, member.bind)),
        }
    };
    matches!(
        resolver,
        "dm-select-source"
            | "dm-remove-source"
            | "dm-update-source"
            | "dm-merge-records"
            | "dm-export-file"
            | "package-for-print"
            | "export-snippet"
    )
    .then(|| run(ctx))
}

/// `packageForPrint(to, copyingFonts, copyingLinkedGraphics,
/// copyingProfiles, updatingGraphics, includingHiddenLayers,
/// ignorePreflightErrors, creatingReport, includeIdml, includePdf, pdfStyle,
/// …)`: paged's package into the folder; `true` when it is written.
fn package(
    ctx: &mut Context,
    doc: u32,
    class: &ClassDef,
    member: &MemberDef,
    args: &[JsValue],
) -> JsResult<JsValue> {
    let to = path_or_error(ctx, class, member, args.get_or_undefined(0))?;
    let flag = |i: usize, default: bool| match args.get_or_undefined(i) {
        v if v.is_undefined() || v.is_null() => default,
        v => v.to_boolean(),
    };
    let mut o = serde_json::Map::new();
    o.insert("noFonts".into(), json!(!flag(1, true)));
    o.insert("noLinks".into(), json!(!flag(2, true)));
    o.insert("noReport".into(), json!(!flag(7, true)));
    o.insert("noPaged".into(), json!(true));
    if flag(9, false) {
        let profile = super::export::profile_of(ctx, class, member, args.get_or_undefined(10))?;
        o.insert("pdf".into(), json!({ "profile": profile }));
    }
    // A package goes into a new or empty folder; InDesign's scripts make
    // it first.
    crate::host::with_host(ctx, |h| {
        if !h.fs().exists(&to) {
            let _ = h.fs().mkdir(&to);
        }
    });
    model::invoke(
        ctx,
        doc,
        "doc",
        "package",
        &[json!(to.as_str()), Value::Object(o)],
        None,
    )
    .map_err(|e| host_error(ctx, &e, class.name, member.name))?;
    Ok(JsValue::from(true))
}

/// `place(file, placePoint)` of an IDML snippet onto a page: paged's
/// `placeSnippet`, in place (the items keep their place relative to the
/// page, InDesign's original location), then moved so their top-left is at
/// the point (in the script's unit and the document's rulers). Answers the
/// placed items.
pub(crate) fn place_snippet(
    ctx: &mut Context,
    class: &ClassDef,
    member: &MemberDef,
    doc: u32,
    page: &str,
    args: &[JsValue],
) -> JsResult<JsValue> {
    let path = path_or_error(ctx, class, member, args.get_or_undefined(0))?;
    let page_id = page.strip_prefix("page:").unwrap_or(page);
    let placed = model::invoke(
        ctx,
        doc,
        "doc",
        "placeSnippet",
        &[json!(path.as_str()), json!({ "page": page_id })],
        None,
    )
    .map_err(|e| host_error(ctx, &e, class.name, member.name))?;
    let items: Vec<String> = placed
        .as_array()
        .map(|a| a.iter().filter_map(model::address_of).collect())
        .unwrap_or_default();
    let point = args.get_or_undefined(1);
    if let Some(list) = point.as_object().filter(|o| o.is_array()) {
        let list = JsArray::from_object(list)?;
        let x = list.get(0, ctx)?.to_number(ctx)?;
        let y = list.get(1, ctx)?.to_number(ctx)?;
        let unit = super::convert::script_unit(ctx)?;
        let mut top = f64::INFINITY;
        let mut left = f64::INFINITY;
        for a in &items {
            let b = model::get(ctx, doc, a, "frameBounds", Some(unit))?;
            if let Some(b) = b.as_array() {
                top = top.min(b[0].as_f64().unwrap_or(0.0));
                left = left.min(b[1].as_f64().unwrap_or(0.0));
            }
        }
        if top.is_finite() && left.is_finite() {
            for a in &items {
                model::invoke(
                    ctx,
                    doc,
                    a,
                    "transform",
                    &[json!({ "translate": [x - left, y - top] }), Value::Null],
                    Some(unit),
                )
                .map_err(|e| host_error(ctx, &e, class.name, member.name))?;
            }
        }
    }
    let mut out = Vec::with_capacity(items.len());
    for a in &items {
        out.push(super::doc::reference(ctx, doc, a)?);
    }
    Ok(JsArray::from_iter(out, ctx).into())
}

/// `app.preflightProcesses.add(target, profile)`: paged's preflight of the
/// document by the profile, run now.
pub(crate) fn add_process(ctx: &mut Context, args: &[JsValue]) -> JsResult<JsValue> {
    let class = "PreflightProcesses";
    let target = super::dom_ref_of(args.get_or_undefined(0), ctx);
    let Some(Target::Doc { doc, .. }) = target.map(|r| r.target) else {
        let received = super::received(ctx, args.get_or_undefined(0))?;
        return Err(throw(
            ctx,
            "invalidParameter",
            class,
            "add",
            &format!("Document, but received {received}."),
        ));
    };
    let given = args.get_or_undefined(1);
    let profile = match super::dom_ref_of(given, ctx).map(|r| r.target) {
        Some(Target::Profile(i)) => Some(i),
        _ if given.is_string() => profile_named(&given.to_string(ctx)?.to_std_string_escaped()),
        _ if given.is_undefined() => Some(0),
        _ => None,
    };
    let Some(profile) = profile else {
        return Err(unsupported(
            ctx,
            class,
            "add",
            "preflight-profile",
            "a preflight profile paged does not map: paged maps [Basic] onto its own `basic`",
        ));
    };
    let report = model::invoke(
        ctx,
        doc,
        "doc",
        "preflight",
        &[json!({ "profile": PROFILES[profile].2 })],
        None,
    )
    .map_err(|e| host_error(ctx, &e, class, "add"))?;
    let i = with_state(ctx, |s| {
        s.preflights.push(Preflight {
            doc,
            profile,
            report,
            removed: false,
        });
        s.preflights.len() - 1
    });
    process_object(ctx, i)
}

fn process_object(ctx: &mut Context, i: usize) -> JsResult<JsValue> {
    let c = class_index("PreflightProcess");
    Ok(super::dom_object(
        ctx,
        DomRef {
            class: c,
            specifier: format!("/preflight-process[@id={}]", i + 1),
            target: Target::Process(i),
        },
    )?
    .into())
}

/// A report's errors as InDesign's results tree: by category (the rule's
/// first part, `text` of `text.overset`), then rule, then the findings.
type ErrorTree<'a> = Vec<(&'a str, Vec<(&'a str, Vec<&'a Value>)>)>;

fn error_tree(report: &Value) -> ErrorTree<'_> {
    let mut tree: ErrorTree<'_> = Vec::new();
    let errors = report["findings"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|f| f["severity"] == "error");
    for f in errors {
        let rule = f["rule"].as_str().unwrap_or_default();
        let category = rule.split('.').next().unwrap_or(rule);
        let at = match tree.iter().position(|(c, _)| *c == category) {
            Some(at) => at,
            None => {
                tree.push((category, Vec::new()));
                tree.len() - 1
            }
        };
        let rules = &mut tree[at].1;
        match rules.iter_mut().find(|(r, _)| *r == rule) {
            Some((_, found)) => found.push(f),
            None => rules.push((rule, vec![f])),
        }
    }
    tree
}

/// `processResults`: `None`, or `Errors Found (n):` and the tree as
/// InDesign prints it, a CRLF after each line.
fn results_text(tree: &ErrorTree<'_>) -> String {
    let count: usize = tree.iter().flat_map(|(_, r)| r).map(|(_, f)| f.len()).sum();
    if count == 0 {
        return "None\r\n".into();
    }
    let mut out = format!("Errors Found ({count}):\r\n");
    for (category, rules) in tree {
        out.push_str(&format!("   {category}\r\n"));
        for (rule, found) in rules {
            out.push_str(&format!("      {rule}\r\n"));
            for f in found {
                let page = f["page"]
                    .as_u64()
                    .map(|n| format!(" (P={n})"))
                    .unwrap_or_default();
                out.push_str(&format!(
                    "         {}{page}\r\n",
                    f["message"].as_str().unwrap_or_default()
                ));
            }
        }
    }
    out
}

/// `aggregatedResults[2]`: the tree's nodes as InDesign lists them, one row
/// each, `[node, name, page, info, item]`, numbered from 1 in order.
fn aggregated_rows(tree: &ErrorTree<'_>) -> Vec<Value> {
    let mut rows = Vec::new();
    let mut node = 0;
    let mut row = |name: &str, page: String, info: &str, item: Value| {
        node += 1;
        rows.push(json!([node, name, page, info, item]));
    };
    for (category, rules) in tree {
        row(category, String::new(), "", Value::Null);
        for (rule, found) in rules {
            row(rule, String::new(), "", Value::Null);
            for f in found {
                let page = f["page"]
                    .as_u64()
                    .map(|n| n.to_string())
                    .unwrap_or_default();
                let item = f["item"]
                    .as_str()
                    .or(f["subject"].as_str())
                    .map_or(Value::Null, |s| json!([s]));
                row(
                    f["message"].as_str().unwrap_or_default(),
                    page,
                    f["rule"].as_str().unwrap_or_default(),
                    item,
                );
            }
        }
    }
    rows
}

/// A member of a preflight profile or process.
pub(crate) fn preflight_get(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &MemberDef,
    resolver: &str,
) -> JsResult<JsValue> {
    if let Target::Profile(i) = r.target {
        return match resolver {
            "preflight-profile-name" => Ok(JsString::from(PROFILES[i].0).into()),
            _ => Err(throw(ctx, "invalidObject", class.name, member.name, "")),
        };
    }
    let Target::Process(i) = r.target else {
        return Err(throw(ctx, "invalidObject", class.name, member.name, ""));
    };
    let Some(p) = with_state(ctx, |s| s.preflights.get(i).cloned()).filter(|p| !p.removed) else {
        return Err(throw(ctx, "removedObject", class.name, member.name, ""));
    };
    let tree = error_tree(&p.report);
    match resolver {
        "preflight-results" => Ok(JsString::from(results_text(&tree)).into()),
        "preflight-aggregated" => {
            let name = model::info(ctx, p.doc)?["name"]
                .as_str()
                .unwrap_or_default()
                .to_string();
            let v = json!([name, PROFILES[p.profile].0, aggregated_rows(&tree)]);
            JsValue::from_json(&v, ctx)
        }
        "preflight-profile" => {
            let c = class_index("PreflightProfile");
            Ok(super::dom_object(
                ctx,
                DomRef {
                    class: c,
                    specifier: format!("/preflight-profile[@name=\"{}\"]", PROFILES[p.profile].0),
                    target: Target::Profile(p.profile),
                },
            )?
            .into())
        }
        "preflight-target" => document(ctx, p.doc),
        _ => Err(throw(ctx, "invalidObject", class.name, member.name, "")),
    }
}

/// A method of a preflight process.
pub(crate) fn preflight_call(
    ctx: &mut Context,
    r: &DomRef,
    class: &ClassDef,
    member: &MemberDef,
    resolver: &str,
) -> JsResult<JsValue> {
    let Target::Process(i) = r.target else {
        return Err(throw(ctx, "invalidObject", class.name, member.name, ""));
    };
    let live = with_state(ctx, |s| s.preflights.get(i).is_some_and(|p| !p.removed));
    if !live {
        return Err(throw(ctx, "removedObject", class.name, member.name, ""));
    }
    match resolver {
        // The preflight ran when the process was added.
        "preflight-wait" => Ok(JsValue::from(true)),
        "preflight-remove" => {
            with_state(ctx, |s| s.preflights[i].removed = true);
            Ok(JsValue::undefined())
        }
        _ => Err(throw(ctx, "invalidObject", class.name, member.name, "")),
    }
}

/// The items of the adapter's own preflight collections.
pub(crate) fn list(ctx: &mut Context, source: &Source) -> Option<Vec<Target>> {
    match source {
        Source::PreflightProfiles => Some((0..PROFILES.len()).map(Target::Profile).collect()),
        Source::PreflightProcesses => Some(
            live_processes(ctx)
                .into_iter()
                .map(Target::Process)
                .collect(),
        ),
        _ => None,
    }
}
