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

//! The document lifecycle in `paged.*` (engine ADR 1323): open, create,
//! save, save a copy, close, export, render, package, place a file, fill a
//! template, through the [`DocumentHost`] the run is on, with the host's
//! option types (a script's option object deserialises into them, an
//! unknown key refused). The object model's `Document` methods call these
//! functions.
//!
//! A script that runs inside one document (the editor's) has the one
//! document, handle `0`; what needs a host throws `noDocumentHost`.

use boa_engine::{js_string, Context, JsArgs, JsError, JsResult, JsValue};
use paged_host_api::{
    DocHandle, DocumentHost, ExportFormat, ExportRequest, HostError, ImageFormat, NewDocument,
    OpenOptions, PackageOptions, PageRange, PdfExportOptions, PdfSettings, PlaceOptions,
    RenderOptions, SaveChoice, VPath,
};
use serde::de::DeserializeOwned;
use serde_json::Value;

use crate::host::{self, handle_of, handle_value, with_host};
use crate::host_bridge::coded_error;

/// The handle of the one document a script without a host runs in.
const THE_DOCUMENT: DocHandle = DocHandle(0);

pub(crate) fn throw(code: &str, message: impl std::fmt::Display, ctx: &mut Context) -> JsError {
    JsError::from_opaque(coded_error(code, &message.to_string(), ctx))
}

fn host_error(e: HostError, ctx: &mut Context) -> JsError {
    let code = serde_json::to_value(e.kind)
        .ok()
        .and_then(|v| v.as_str().map(str::to_string))
        .unwrap_or_else(|| "hostError".into());
    throw(&code, e.message, ctx)
}

fn no_host(what: &str, ctx: &mut Context) -> JsError {
    throw(
        "noDocumentHost",
        format!(
            "{what} needs a document host (the paged command line, a paged server): this \
             script runs inside one document"
        ),
        ctx,
    )
}

/// Run `f` on the run's host, or throw `noDocumentHost`.
pub(crate) fn on_host<R>(
    what: &str,
    ctx: &mut Context,
    f: impl FnOnce(&mut dyn DocumentHost) -> Result<R, HostError>,
) -> JsResult<R> {
    match with_host(f) {
        Some(Ok(r)) => Ok(r),
        Some(Err(e)) => Err(host_error(e, ctx)),
        None => Err(no_host(what, ctx)),
    }
}

/// A script's option object as the host's option type: absent or
/// `undefined` is the defaults, an unknown key is refused.
pub(crate) fn options<T: DeserializeOwned + Default>(
    v: &JsValue,
    what: &str,
    ctx: &mut Context,
) -> JsResult<T> {
    if v.is_undefined() || v.is_null() {
        return Ok(T::default());
    }
    let json = paged_action::js::value_to_json(v, ctx)?.unwrap_or(Value::Null);
    serde_json::from_value(json).map_err(|e| throw("invalidOptions", format!("{what}: {e}"), ctx))
}

/// A path a script names, as a sandbox path: an absolute one as it is, a
/// relative one below the sandbox's root.
pub(crate) fn path_arg(v: &JsValue, ctx: &mut Context) -> JsResult<VPath> {
    let Some(s) = v.as_string().map(|s| s.to_std_string_escaped()) else {
        return Err(throw("invalidPath", "a path is a string", ctx));
    };
    VPath::root().join(&s).map_err(|e| host_error(e, ctx))
}

pub(crate) fn json_value(v: &Value, ctx: &mut Context) -> JsResult<JsValue> {
    JsValue::from_json(v, ctx)
}

/// The document a call names, or the one the next `paged.*` call acts on.
pub(crate) fn doc_arg(v: &JsValue, ctx: &mut Context) -> JsResult<DocHandle> {
    if v.is_undefined() || v.is_null() {
        return match host::current() {
            Some(doc) => Ok(doc),
            None if !host::armed() => Ok(THE_DOCUMENT),
            None => Err(throw("noDocument", "no document is open", ctx)),
        };
    }
    handle_of(v, ctx)
}

/// `paged.open(path, options?)` → handle. The opened document becomes the
/// active one.
pub(crate) fn open(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let path = path_arg(args.get_or_undefined(0), ctx)?;
    let opts: OpenOptions = options(args.get_or_undefined(1), "open", ctx)?;
    let doc = on_host("opening a document", ctx, |h| {
        let doc = h.open(&path, &opts)?;
        host::set_active_document(h, Some(doc));
        Ok(doc)
    })?;
    Ok(handle_value(doc))
}

/// `paged.create(options?)` → handle. The new document becomes the active
/// one.
pub(crate) fn create(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let spec: NewDocument = options(args.get_or_undefined(0), "create", ctx)?;
    let doc = on_host("creating a document", ctx, |h| {
        let doc = h.create(&spec)?;
        host::set_active_document(h, Some(doc));
        Ok(doc)
    })?;
    Ok(handle_value(doc))
}

/// `paged.documents()` → handles, in the order they were opened.
pub(crate) fn documents(_: &JsValue, _: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let docs = with_host(|h| h.documents()).unwrap_or_else(|| vec![THE_DOCUMENT]);
    let v: Vec<Value> = docs.into_iter().map(|d| Value::from(d.0)).collect();
    json_value(&Value::Array(v), ctx)
}

/// `paged.activeDocument()` → handle | null.
pub(crate) fn active(_: &JsValue, _: &[JsValue], _: &mut Context) -> JsResult<JsValue> {
    Ok(match with_host(host::active_document) {
        Some(Some(doc)) => handle_value(doc),
        Some(None) => JsValue::null(),
        None => handle_value(THE_DOCUMENT),
    })
}

/// `paged.activateDocument(handle)`.
pub(crate) fn activate(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let doc = handle_of(args.get_or_undefined(0), ctx)?;
    on_host("activating a document", ctx, |h| {
        h.info(doc)?;
        host::set_active_document(h, Some(doc));
        Ok(())
    })?;
    Ok(JsValue::undefined())
}

/// `paged.selectDocument(handle | null)` → the previous selection.
pub(crate) fn select(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let arg = args.get_or_undefined(0);
    let doc = if arg.is_undefined() || arg.is_null() {
        None
    } else {
        Some(handle_of(arg, ctx)?)
    };
    Ok(match host::select(doc) {
        Some(prev) => handle_value(prev),
        None => JsValue::null(),
    })
}

/// `paged.documentInfo(handle?)` → `{ handle, name, path, modified, pages }`.
pub(crate) fn info(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let doc = doc_arg(args.get_or_undefined(0), ctx)?;
    let info = match with_host(|h| h.info(doc)) {
        Some(r) => serde_json::to_value(r.map_err(|e| host_error(e, ctx))?).unwrap_or_default(),
        None => {
            let pages = crate::with_model(|m| m.page_count());
            serde_json::json!({
                "handle": THE_DOCUMENT.0, "name": "document", "path": null,
                "modified": false, "pages": pages,
            })
        }
    };
    json_value(&info, ctx)
}

/// `paged.saveDocument(handle, path?, copy?)` → the sandbox path written.
pub(crate) fn save(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let doc = doc_arg(args.get_or_undefined(0), ctx)?;
    let to = match args.get_or_undefined(1) {
        v if v.is_undefined() || v.is_null() => None,
        v => Some(path_arg(v, ctx)?),
    };
    let copy = args.get_or_undefined(2).to_boolean();
    let written = on_host("saving a document", ctx, |h| h.save(doc, to.as_ref(), copy))?;
    Ok(js_string!(written.as_str()).into())
}

/// `paged.closeDocument(handle, save?)`.
pub(crate) fn close(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let doc = doc_arg(args.get_or_undefined(0), ctx)?;
    let choice = if args.get_or_undefined(1).to_boolean() {
        SaveChoice::Save
    } else {
        SaveChoice::Discard
    };
    on_host("closing a document", ctx, |h| {
        h.close(doc, choice)?;
        if host::active_document(h) == Some(doc) {
            host::set_active_document(h, None);
        }
        Ok(())
    })?;
    Ok(JsValue::undefined())
}

/// `paged.exportDocument(handle, path, options?)` → the export's report.
/// The format follows the path: `.pdf` (the options are `PdfExportOptions`),
/// `.idml`, `.paged`, the Office format it was opened from (`.pptx`:
/// `ExportFormat`, engine ADR 1535), an image's (`.png`, `.jpg`, `.svg` …: `ImageFormat`,
/// the options are `RenderOptions`, engine ADRs 1356 and 1534), `.xml` (the
/// XML structure, the options are `XmlExportOptions`, engine ADR 1358); an
/// option object's `format` names an image format for a path without an
/// extension.
pub(crate) fn export(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let doc = doc_arg(args.get_or_undefined(0), ctx)?;
    let to = path_arg(args.get_or_undefined(1), ctx)?;
    let opts = args.get_or_undefined(2);
    let image_format = opts
        .as_object()
        .map(|o| o.get(js_string!("format"), ctx))
        .transpose()?
        .and_then(|v| v.as_string().map(|s| s.to_std_string_escaped()))
        .and_then(|f| ImageFormat::parse(&f));
    let ext = to.extension().map(str::to_ascii_lowercase);
    let is_image = image_format.is_some() || ext.as_deref().and_then(ImageFormat::parse).is_some();
    let file = ext.as_deref().and_then(ExportFormat::parse);
    let report = match ext.as_deref() {
        _ if is_image => {
            let render: RenderOptions = options(opts, "export", ctx)?;
            on_host("exporting a document", ctx, |h| h.render(doc, &to, &render))?
        }
        Some("pdf") => {
            let pdf: PdfExportOptions = options(opts, "export", ctx)?;
            let request = ExportRequest::Pdf {
                settings: PdfSettings::Options(Box::new(pdf)),
                pages: PageRange::All,
                to,
            };
            on_host("exporting a document", ctx, |h| h.export(doc, &request))?
        }
        Some("xml") => {
            let xml: paged_host_api::XmlExportOptions = options(opts, "export", ctx)?;
            let request = ExportRequest::Xml { options: xml, to };
            on_host("exporting a document", ctx, |h| h.export(doc, &request))?
        }
        _ if let Some(format) = file => {
            let given: serde_json::Map<String, Value> = options(opts, "export", ctx)?;
            if !given.is_empty() {
                return Err(throw(
                    "invalidOptions",
                    format!("a .{format} export takes no options"),
                    ctx,
                ));
            }
            let request = ExportRequest::File { format, to };
            on_host("exporting a document", ctx, |h| h.export(doc, &request))?
        }
        _ => {
            return Err(throw(
                "invalidPath",
                format!(
                    "cannot tell the format of {to} — name it {}, .xml or an image ({})",
                    ExportFormat::file_names(),
                    ImageFormat::file_names()
                ),
                ctx,
            ))
        }
    };
    json_value(&serde_json::to_value(report).unwrap_or_default(), ctx)
}

/// `paged.renderDocument(handle, path, options?)` → the render's report.
pub(crate) fn render(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let doc = doc_arg(args.get_or_undefined(0), ctx)?;
    let to = path_arg(args.get_or_undefined(1), ctx)?;
    let opts: RenderOptions = options(args.get_or_undefined(2), "render", ctx)?;
    let report = on_host("rendering a document", ctx, |h| h.render(doc, &to, &opts))?;
    json_value(&serde_json::to_value(report).unwrap_or_default(), ctx)
}

/// `paged.packageDocument(handle, folder, options?)` → the package's report.
pub(crate) fn package(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let doc = doc_arg(args.get_or_undefined(0), ctx)?;
    let to = path_arg(args.get_or_undefined(1), ctx)?;
    let opts: PackageOptions = options(args.get_or_undefined(2), "package", ctx)?;
    let report = on_host("packaging a document", ctx, |h| h.package(doc, &to, &opts))?;
    json_value(&report, ctx)
}

/// `paged.placeFile(frame, path, options?)` → what was placed, in the
/// document the call acts on.
pub(crate) fn place_file(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let frame = args
        .get_or_undefined(0)
        .to_string(ctx)?
        .to_std_string_escaped();
    let file = path_arg(args.get_or_undefined(1), ctx)?;
    let opts: PlaceOptions = options(args.get_or_undefined(2), "placeFile", ctx)?;
    let doc = doc_arg(&JsValue::undefined(), ctx)?;
    host::touch_doc(doc);
    let report = on_host("placing a file", ctx, |h| {
        h.place(doc, &frame, &file, &opts)
    })?;
    json_value(&report, ctx)
}

/// `paged.bakeWebFrame(frame)` → `{items, leftOut}`, in the document the call
/// acts on.
pub(crate) fn bake_web_frame(
    _: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    let frame = args
        .get_or_undefined(0)
        .to_string(ctx)?
        .to_std_string_escaped();
    let doc = doc_arg(&JsValue::undefined(), ctx)?;
    host::touch_doc(doc);
    let report = on_host("baking a web frame", ctx, |h| h.bake_web_frame(doc, &frame))?;
    json_value(&report, ctx)
}

/// `paged.fillTemplate(values)` → `true`, in the document the call acts on.
pub(crate) fn fill_template(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let json =
        paged_action::js::value_to_json(args.get_or_undefined(0), ctx)?.unwrap_or(Value::Null);
    let values = paged_host_api::options::template_values(json)
        .map_err(|e| throw("invalidValues", e, ctx))?;
    let doc = doc_arg(&JsValue::undefined(), ctx)?;
    host::touch_doc(doc);
    on_host("filling a template", ctx, |h| h.fill_template(doc, &values))?;
    Ok(JsValue::from(true))
}

/// `paged.dataMerge(input, options?)` → the merge's report (engine ADR
/// 1350), in the document the call acts on. `input` is a data source's path
/// (the host reads it by InDesign's rules and embeds the image fields'
/// pictures, read beside it), or `{ records }`: records given whole (a
/// paged.data record set or `{ fields, rows }`), merged on the document's
/// model with no host — how a plug-in merges what it queried. Options are
/// `DataMergeOptions`.
pub(crate) fn data_merge(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let input = args.get_or_undefined(0).clone();
    let opts: paged_host_api::DataMergeOptions =
        options(args.get_or_undefined(1), "dataMerge", ctx)?;
    if input.is_string() {
        let source = path_arg(&input, ctx)?;
        let doc = doc_arg(&JsValue::undefined(), ctx)?;
        host::touch_doc(doc);
        let report = on_host("merging a data source", ctx, |h| {
            h.data_merge(doc, &source, &opts)
        })?;
        return json_value(&report, ctx);
    }
    let json = paged_action::js::value_to_json(&input, ctx)?.unwrap_or(Value::Null);
    let Some(records) = json.get("records").cloned() else {
        return Err(throw(
            "invalidValue",
            "dataMerge(input): a data source's path, or { records }",
            ctx,
        ));
    };
    let records =
        paged_merge::records_from_json(records).map_err(|e| throw("invalidValue", e, ctx))?;
    let report =
        crate::with_model(|m| paged_merge::merge(m, paged_merge::Records::Set(&records), &opts));
    if !report.ok {
        return Err(throw("mergeFailed", report.diagnostics.join("; "), ctx));
    }
    json_value(&serde_json::to_value(report).unwrap_or_default(), ctx)
}

type Native = fn(&JsValue, &[JsValue], &mut Context) -> JsResult<JsValue>;

/// Install the production-job functions on `paged`: the data functions
/// (engine ADR 1350) — `dataMerge`, `dataBindings` and `dataApply` on the
/// document the call acts on (`on_document`'s guard), `dataBatch` on none
/// (`anywhere`'s) — `preflight` (engine ADR 1352), the snippets
/// `exportSnippet` and `placeSnippet` (engine ADR 1351), and
/// `bakeWebFrame` (engine ADR 1545).
pub(crate) fn install_jobs(
    paged: &boa_engine::JsObject,
    on_document: fn(Native) -> boa_engine::NativeFunction,
    anywhere: fn(Native) -> boa_engine::NativeFunction,
    ctx: &mut Context,
) -> JsResult<()> {
    use boa_engine::object::FunctionObjectBuilder;
    use boa_engine::property::PropertyDescriptor;
    let functions: [(&str, boa_engine::NativeFunction, usize); 16] = [
        ("dataMerge", on_document(data_merge), 2),
        ("dataBindings", on_document(data_bindings), 0),
        ("dataApply", on_document(data_apply), 1),
        ("dataCandidate", on_document(data_candidate), 1),
        ("dataPublish", on_document(data_publish), 1),
        ("dataOverride", on_document(data_override), 1),
        ("dataCompose", on_document(data_compose), 1),
        ("dataBatch", anywhere(data_batch), 1),
        ("preflight", on_document(preflight), 1),
        ("signOff", on_document(sign_off), 1),
        ("exportSnippet", on_document(export_snippet), 2),
        ("placeSnippet", on_document(place_snippet), 2),
        ("inkAt", on_document(ink_at), 3),
        ("bakeWebFrame", on_document(bake_web_frame), 1),
        ("writePart", on_document(crate::labels::write_part), 2),
        ("deletePart", on_document(crate::labels::delete_part), 1),
    ];
    for (name, native, length) in functions {
        let f = FunctionObjectBuilder::new(ctx.realm(), native)
            .name(js_string!(name))
            .length(length)
            .constructor(false)
            .build();
        paged.define_property_or_throw(
            js_string!(name),
            PropertyDescriptor::builder()
                .value(f)
                .writable(true)
                .enumerable(false)
                .configurable(true),
            ctx,
        )?;
    }
    Ok(())
}

/// `paged.preflight(options?)` → the document checked against a preflight
/// profile (engine ADR 1352): `{profile, ok, errors, warnings, findings,
/// rules}`, its links and fonts as the host reports them (engine ADRs
/// 1330, 1331). Inside one document (no host) on the model's own reports.
pub(crate) fn preflight(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let opts: paged_host_api::PreflightOptions =
        options(args.get_or_undefined(0), "preflight", ctx)?;
    let doc = doc_arg(&JsValue::undefined(), ctx)?;
    let report = match with_host(|h| paged_preflight::on_host(h, doc, &opts)) {
        Some(Ok(report)) => report,
        Some(Err(e)) if e.kind == paged_host_api::HostErrorKind::Invalid => {
            return Err(throw("invalidValue", e.message, ctx))
        }
        Some(Err(e)) => return Err(host_error(e, ctx)),
        None => crate::with_model(|m| {
            paged_preflight::preflight(m, &opts, &paged_preflight::Reports::of_model(m))
        })
        .map_err(|e| throw("invalidValue", e, ctx))?,
    };
    json_value(&serde_json::to_value(report).unwrap_or_default(), ctx)
}

/// `paged.signOff(options)` → the document's publication contract approved
/// (engine ADR 1388): `{status, by, reasons, unchecked, otherErrors,
/// digest, signatures?}`, its approval written, one undo step, unless the status is
/// `blocked`. Inside one document (no host) the options say when (`at`).
pub(crate) fn sign_off(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let opts: paged_host_api::SignOffOptions = options(args.get_or_undefined(0), "signOff", ctx)?;
    // A person signs: a plug-in's run asks its host, which asks them.
    if let Some(caller) = crate::segment::run_caller() {
        return Err(throw(
            "refused",
            format!(
                "{} does not sign a publication off: a plug-in asks its host to",
                caller.plugin
            ),
            ctx,
        ));
    }
    let doc = doc_arg(&JsValue::undefined(), ctx)?;
    host::touch_doc(doc);
    let report = match with_host(|h| paged_preflight::sign_off_on_host(h, doc, &opts)) {
        Some(Ok(report)) => report,
        Some(Err(e)) if e.kind == paged_host_api::HostErrorKind::Invalid => {
            return Err(throw("refused", e.message, ctx))
        }
        Some(Err(e)) => return Err(host_error(e, ctx)),
        None => crate::with_model(|m| {
            let reports = paged_preflight::Reports::of_model(m);
            paged_preflight::sign_off::sign(m, &opts, &reports, None)
        })
        .map_err(|e| throw("refused", e, ctx))?,
    };
    json_value(&report, ctx)
}

/// `paged.exportSnippet(items, path?)` → page items of the document the
/// call acts on as an IDML snippet (engine ADR 1351): `items` is an array of
/// addresses (`textFrame:u12`) or objects; with `path` the `.idms` is
/// written through the host and the call answers `{ path, bytes }`, without
/// it the call answers the snippet's text.
pub(crate) fn export_snippet(
    _: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    let json =
        paged_action::js::value_to_json(args.get_or_undefined(0), ctx)?.unwrap_or(Value::Null);
    let addresses: Vec<String> = match &json {
        Value::Array(list) => list
            .iter()
            .map(|v| match v {
                Value::String(s) => Some(s.clone()),
                Value::Object(o) => o.get("address").and_then(Value::as_str).map(str::to_string),
                _ => None,
            })
            .collect::<Option<Vec<_>>>()
            .ok_or_else(|| {
                throw(
                    "invalidValue",
                    "exportSnippet(items): an array of addresses or objects",
                    ctx,
                )
            })?,
        Value::String(s) => vec![s.clone()],
        _ => {
            return Err(throw(
                "invalidValue",
                "exportSnippet(items): an array of addresses or objects",
                ctx,
            ))
        }
    };
    let mut items = Vec::with_capacity(addresses.len());
    for a in &addresses {
        let id = paged_wire::Address::parse(a)
            .ok()
            .and_then(|addr| addr.to_element_id())
            .ok_or_else(|| {
                throw(
                    "invalidValue",
                    format!("{a:?} is not a page item's address"),
                    ctx,
                )
            })?;
        items.push(id);
    }
    let text = crate::with_model(|m| paged_snippet::export_snippet(m, &items))
        .map_err(|e| throw("refused", e, ctx))?;
    let path = args.get_or_undefined(1);
    if path.is_undefined() || path.is_null() {
        return Ok(js_string!(text).into());
    }
    let to = path_arg(path, ctx)?;
    let bytes = text.len();
    on_host("writing a snippet", ctx, |h| {
        h.fs().write(&to, text.as_bytes())
    })?;
    json_value(
        &serde_json::json!({ "path": to.as_str(), "bytes": bytes }),
        ctx,
    )
}

/// `paged.placeSnippet(source, options?)` → the items an IDML snippet placed
/// in the document the call acts on (engine ADR 1351), one undo step:
/// `source` is an `.idms` path (read through the host) or `{ snippet }`
/// (its text); options are `{ page, at }` (`at`: the snippet's top-left on
/// the page, pt; absent, the items keep their place relative to the page).
pub(crate) fn place_snippet(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let source = args.get_or_undefined(0).clone();
    let opts: paged_snippet::PlaceSnippetOptions =
        options(args.get_or_undefined(1), "placeSnippet", ctx)?;
    let text = if source.is_string() {
        let path = path_arg(&source, ctx)?;
        let bytes = on_host("reading a snippet", ctx, |h| h.fs().read(&path))?;
        String::from_utf8(bytes)
            .map_err(|_| throw("invalidValue", "the snippet is not UTF-8 text", ctx))?
    } else {
        let json = paged_action::js::value_to_json(&source, ctx)?.unwrap_or(Value::Null);
        json.get("snippet")
            .and_then(Value::as_str)
            .map(str::to_string)
            .ok_or_else(|| {
                throw(
                    "invalidValue",
                    "placeSnippet(source): a path, or { snippet }",
                    ctx,
                )
            })?
    };
    let placed = crate::with_model(|m| paged_snippet::place_snippet(m, &text, &opts))
        .map_err(|e| throw("refused", e, ctx))?;
    json_value(&serde_json::to_value(placed).unwrap_or_default(), ctx)
}

/// `paged.dataBindings()` → the data bindings the document's labels carry
/// (core ADR 1014): `{bindings, sources, queries, fromElements}`.
pub(crate) fn data_bindings(_: &JsValue, _: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let doc = doc_arg(&JsValue::undefined(), ctx)?;
    let out = on_host("reading data bindings", ctx, |h| h.data_bindings(doc))?;
    json_value(&out, ctx)
}

/// `paged.dataApply(options?)` → the report of resolving the document's
/// data bindings at one record and writing their values
/// (`DataApplyOptions`: sources, record, allowOrigins). With `lowered` (a
/// binding's content as a data engine lowered it) the engine's writer for
/// its kind writes it on the document's model, with no host (PM-0023 D9);
/// with `preview` too, on a copy, and what it would leave is the answer
/// (engine ADR 1382).
pub(crate) fn data_apply(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let opts: paged_host_api::DataApplyOptions =
        options(args.get_or_undefined(0), "dataApply", ctx)?;
    if let Some(lowered) = &opts.lowered {
        let report = crate::with_model(|m| match &opts.preview {
            Some(p) => {
                let page = p.page.as_deref().map(|id| (id, p.width_px.unwrap_or(480)));
                paged_merge::preview_lowered(m, lowered, page)
            }
            None => paged_merge::write_lowered(m, lowered),
        })
        .map_err(|e| throw("refused", e, ctx))?;
        return json_value(&report, ctx);
    }
    if opts.preview.is_some() {
        let why = "preview goes with lowered: what the document's own recipe would make is \
                   dataCandidate's answer";
        return Err(throw("invalidValue", why.to_string(), ctx));
    }
    let doc = doc_arg(&JsValue::undefined(), ctx)?;
    host::touch_doc(doc);
    let out = on_host("applying data bindings", ctx, |h| h.data_apply(doc, &opts))?;
    json_value(&out, ctx)
}

/// `paged.dataCandidate(options?)` → what `dataApply` with the same options
/// would make, made on a copy of the document (engine ADR 1382): the apply's
/// report, the copy's pages, overset stories, preflight and digest. The
/// document is untouched.
pub(crate) fn data_candidate(
    _: &JsValue,
    args: &[JsValue],
    ctx: &mut Context,
) -> JsResult<JsValue> {
    let opts: paged_host_api::DataApplyOptions =
        options(args.get_or_undefined(0), "dataCandidate", ctx)?;
    let doc = doc_arg(&JsValue::undefined(), ctx)?;
    host::touch_doc(doc);
    let out = on_host("making a data candidate", ctx, |h| {
        h.data_candidate(doc, &opts)
    })?;
    json_value(&out, ctx)
}

/// `paged.dataPublish(options?)` → the production run's report (engine ADR
/// 1386): the candidate checked and, with `proof` or `approved`, compared
/// with the approved proof or the signed pages; released, applied to the document (one undo step), which
/// the script then saves.
pub(crate) fn data_publish(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let opts: paged_host_api::DataApplyOptions =
        options(args.get_or_undefined(0), "dataPublish", ctx)?;
    let doc = doc_arg(&JsValue::undefined(), ctx)?;
    host::touch_doc(doc);
    let out = on_host("publishing data", ctx, |h| h.data_publish(doc, &opts))?;
    json_value(&out, ctx)
}

/// `paged.dataOverride(options)` → keep a binding's text instead of the
/// data's, or stop keeping it (engine ADR 1387), saved in the document's
/// recipe: one undo step.
pub(crate) fn data_override(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let opts: paged_host_api::DataOverrideOptions =
        options(args.get_or_undefined(0), "dataOverride", ctx)?;
    let doc = doc_arg(&JsValue::undefined(), ctx)?;
    host::touch_doc(doc);
    let out = on_host("keeping a binding's text", ctx, |h| {
        h.data_override(doc, &opts)
    })?;
    json_value(&out, ctx)
}

/// `paged.dataCompose(options)` → repeat a group once per record of a query
/// (engine ADR 1385): each copy filled, measured and set in columns and rows
/// onto the pages it takes; one undo step. With `options.records` (records
/// given whole, and `key`, the fields naming one) it composes on the
/// document's model with no host, how a plug-in repeats what it queried;
/// with `page`, a catalogue (data ADR 560), and with `page` and `plan` (a
/// data engine's catalogue plan) one written on the model with no host; with
/// `binding`, `page` and `flow` (a data engine's paginated record flow) the
/// flow written from that page on, with no host (PM-0023 D9). A write on the
/// model sets the caller's `docLabel` in its undo step.
pub(crate) fn data_compose(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let opts: paged_host_api::DataComposeOptions =
        options(args.get_or_undefined(0), "dataCompose", ctx)?;
    if let Some(flow) = &opts.flow {
        // A record flow, as a data engine paginated it: written on the
        // document's model from its start page on, no host.
        if opts.binding.is_empty() || opts.page.is_empty() {
            return Err(throw(
                "invalidOptions",
                "name the flow's binding and the page it starts on",
                ctx,
            ));
        }
        let report = crate::with_model(|m| {
            paged_merge::with_doc_label(m, opts.doc_label.as_ref(), |m| {
                paged_merge::record_flow(m, &opts.binding, &opts.page, flow, opts.preview)
            })
        })
        .map_err(|e| throw("composeFailed", e, ctx))?;
        return json_value(&report, ctx);
    }
    if let Some(plan) = &opts.plan {
        // A catalogue's plan, as a data engine made it: written on the
        // document's model, no host (data ADR 560).
        if opts.page.is_empty() {
            return Err(throw(
                "invalidOptions",
                "name the catalogue's template page",
                ctx,
            ));
        }
        let copies = paged_merge::copies_from_plan(plan).map_err(|e| throw("refused", e, ctx))?;
        let report = crate::with_model(|m| {
            paged_merge::with_doc_label(m, opts.doc_label.as_ref(), |m| {
                paged_merge::catalogue(m, &opts.page, &copies, opts.preview)
            })
        })
        .map_err(|e| throw("composeFailed", e, ctx))?;
        return json_value(&report, ctx);
    }
    if let Some(records) = opts.records.clone() {
        // Records given whole: composed on the document's model, no host.
        let spec = opts.spec().map_err(|e| throw("invalidOptions", e, ctx))?;
        if spec.query.is_empty() {
            return Err(throw(
                "invalidOptions",
                "name the query the records are of",
                ctx,
            ));
        }
        let records =
            paged_merge::records_from_json(records).map_err(|e| throw("invalidValue", e, ctx))?;
        let report = crate::with_model(|m| {
            paged_merge::with_doc_label(m, opts.doc_label.as_ref(), |m| {
                paged_merge::compose(m, &records, &spec, &opts.key)
            })
        })
        .map_err(|e| throw("composeFailed", e, ctx))?;
        return json_value(&report, ctx);
    }
    let doc = doc_arg(&JsValue::undefined(), ctx)?;
    host::touch_doc(doc);
    let out = on_host("repeating a group with data", ctx, |h| {
        h.data_compose(doc, &opts)
    })?;
    json_value(&out, ctx)
}

/// `paged.dataBatch(job)` → a headless data batch job's lowered IR.
pub(crate) fn data_batch(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let job =
        paged_action::js::value_to_json(args.get_or_undefined(0), ctx)?.unwrap_or(Value::Null);
    let out = on_host("running a data batch", ctx, |h| h.data_batch(&job))?;
    json_value(&out, ctx)
}

/// `paged.exportProfiles(kind)` → `[{ name, kind, description }]`.
pub(crate) fn profiles(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let kind = args
        .get_or_undefined(0)
        .to_string(ctx)?
        .to_std_string_escaped();
    let kind: paged_host_api::ProfileKind = serde_json::from_value(Value::String(kind.clone()))
        .map_err(|_| {
            throw(
                "invalidValue",
                format!("{kind:?}: pdf | image | newDocument"),
                ctx,
            )
        })?;
    let list = with_host(|h| h.export_profiles(kind)).unwrap_or_default();
    json_value(&serde_json::to_value(list).unwrap_or_default(), ctx)
}

/// `paged.read(request)` → the reply's JSON: one of the engine's
/// diagnostic reads (`paged read`'s requests, `{ kind, payload }` as the
/// wire spells them), asked of the document the call acts on through the
/// host. The same text `paged read --compact` prints.
pub(crate) fn read(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    // The request and the reply stay JSON here: the host (de)serializes the
    // wire's types, so the engine's wasm, where the dispatcher already
    // does, carries no second copy of that code.
    let request =
        paged_action::js::value_to_json(args.get_or_undefined(0), ctx)?.unwrap_or(Value::Null);
    let doc = doc_arg(&JsValue::undefined(), ctx)?;
    match with_host(|h| h.read(doc, &request)) {
        Some(Ok(reply)) => Ok(js_string!(reply).into()),
        Some(Err(e)) if e.kind == paged_host_api::HostErrorKind::Engine => {
            Err(throw("refused", e.message, ctx))
        }
        Some(Err(e)) => Err(host_error(e, ctx)),
        None => Err(no_host("the engine's reads", ctx)),
    }
}

/// `paged.digest()` → the verification oracle's JSON (`paged digest`'s):
/// every page's display-list digest, their fold, the state hash.
pub(crate) fn digest(_: &JsValue, _: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let doc = doc_arg(&JsValue::undefined(), ctx)?;
    if let Some(Err(e)) = with_host(|h| h.show_module_content(doc)) {
        return Err(host_error(e, ctx));
    }
    let report = crate::with_model(|m| m.digest_report());
    Ok(js_string!(serde_json::to_string(&report).unwrap_or_default()).into())
}

/// `paged.inkAt(pageId, x, y)` → the inks the press puts down at that
/// point (page pt) of the page, read off the separations plate view
/// (`InkAtReading` JSON, engine ADR 1391), or `null` for a page the
/// document does not have.
pub(crate) fn ink_at(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let page = args
        .get_or_undefined(0)
        .to_string(ctx)?
        .to_std_string_escaped();
    let x = args.get_or_undefined(1).to_number(ctx)? as f32;
    let y = args.get_or_undefined(2).to_number(ctx)? as f32;
    if !(x.is_finite() && y.is_finite()) {
        return Err(throw(
            "invalid",
            "inkAt: x and y are numbers (page pt)",
            ctx,
        ));
    }
    let reading = crate::with_model(|m| m.ink_at(&paged_canvas::PageId(page), (x, y)));
    Ok(js_string!(serde_json::to_string(&reading).unwrap_or_default()).into())
}

/// `paged.templateFields()` → the template's fields, their kinds and values
/// (`TemplateFieldSummary[]` JSON): what `paged template fields --json`
/// lists. A module's field has its module's value where the host reads it
/// (engine ADR 1548), else none.
pub(crate) fn template_fields(_: &JsValue, _: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let read = host::current().and_then(|doc| with_host(|h| h.template_fields(doc)));
    let rows = read.transpose().map_err(|e| host_error(e, ctx))?.flatten();
    let rows = rows.map_or_else(
        || serde_json::to_string(&crate::with_model(|m| m.template_fields())),
        |rows| serde_json::to_string(&rows),
    );
    Ok(js_string!(rows.unwrap_or_default()).into())
}

/// `paged.templateFieldKinds()` → the kinds of field the host's modules
/// offer a template: what `paged template kinds --json` lists.
fn template_field_kinds(_: &JsValue, _: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let kinds = with_host(|h| h.template_field_kinds()).unwrap_or_default();
    json_value(&Value::Array(kinds), ctx)
}

/// `paged.openAsTemplate(options?)` → `{ fields, skipped }`: what the
/// document's XML tags describe written as a template's fields, one undo
/// step (engine ADR 1002). What `paged template ingest` does.
fn open_as_template(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let options: paged_host_api::OpenAsTemplateOptions =
        options(args.get_or_undefined(0), "openAsTemplate", ctx)?;
    let done = crate::with_model(|m| {
        let derived = m.derived_template_fields(options.into());
        let lowered = m.lower_open_as_template(options.into(), None);
        let lowered = lowered.map_err(|problems| {
            let said = problems.into_iter().map(|p| p.problem);
            ("noFields", said.collect::<Vec<_>>().join("; "))
        })?;
        m.apply_mutation(&lowered)
            .map_err(|e| ("refused", e.to_string()))?;
        Ok(serde_json::json!({ "fields": m.template_fields(), "skipped": derived.skipped }))
    });
    let done = done.map_err(|(code, reason)| throw(code, reason, ctx))?;
    json_value(&done, ctx)
}

// ------------------------------------ links and fonts (engine ADRs 1330, 1331)

/// The functions below, installed on `paged` beside the lifecycle.
pub(crate) fn install(paged: &boa_engine::JsObject, ctx: &mut Context) -> JsResult<()> {
    type Native = fn(&JsValue, &[JsValue], &mut Context) -> JsResult<JsValue>;
    let functions: [(&str, Native, usize); 7] = [
        ("templateFieldKinds", template_field_kinds, 0),
        ("openAsTemplate", open_as_template, 1),
        ("documentLinks", links, 1),
        ("relinkLink", relink, 3),
        ("updateLink", update_link, 2),
        ("embedLink", embed_link, 2),
        ("documentFonts", fonts, 1),
    ];
    for (name, f, length) in functions {
        let function =
            boa_engine::object::FunctionObjectBuilder::new(ctx.realm(), crate::budget::guarded(f))
                .name(js_string!(name))
                .length(length)
                .build();
        paged.set(js_string!(name), function, false, ctx)?;
    }
    Ok(())
}

/// SDK Phase 5 (v1 sweep) — `paged.links()`, the legacy-shape alias for
/// `paged.collection("links")`: the model's placed-asset list, as JSON
/// text. `paged.documentLinks()` is the host's report.
pub(crate) fn model_links(_: &JsValue, _: &[JsValue], _: &mut Context) -> JsResult<JsValue> {
    let s = crate::with_model(|m| serde_json::to_string(&m.links()).unwrap_or_default());
    Ok(JsValue::from(js_string!(s)))
}

/// A link a script names: its id (`rectangle:u1f`), or a link object of
/// `doc.links` (its `id`).
fn link_arg(v: &JsValue, ctx: &mut Context) -> JsResult<String> {
    let v = match v.as_object() {
        Some(o) => o.get(js_string!("id"), ctx)?,
        None => v.clone(),
    };
    match v.as_string() {
        Some(s) => Ok(s.to_std_string_escaped()),
        None => Err(throw("invalidLink", "a link is its id, a string", ctx)),
    }
}

fn to_js<T: serde::Serialize>(v: &T, ctx: &mut Context) -> JsResult<JsValue> {
    json_value(&serde_json::to_value(v).unwrap_or_default(), ctx)
}

/// `paged.documentLinks(handle?)` → the document's links: `{ id, name, uri,
/// path, status, size, modified, format, drawn }` each. Inside one document
/// (no host) the model's own: a status of `normal`, `missing` or `embedded`,
/// no path.
pub(crate) fn links(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let doc = doc_arg(args.get_or_undefined(0), ctx)?;
    let rows = match with_host(|h| h.links(doc)) {
        Some(r) => serde_json::to_value(r.map_err(|e| host_error(e, ctx))?).unwrap_or_default(),
        None => serde_json::to_value(crate::with_model(|m| {
            paged_host_api::reports::model_links(m)
        }))
        .unwrap_or_default(),
    };
    json_value(&rows, ctx)
}

/// `paged.relinkLink(handle, link, path)` → the link: pointed at the file
/// at the sandbox path, one undo step that keeps the frame and the
/// picture's size in it.
pub(crate) fn relink(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let doc = doc_arg(args.get_or_undefined(0), ctx)?;
    let link = link_arg(args.get_or_undefined(1), ctx)?;
    let file = path_arg(args.get_or_undefined(2), ctx)?;
    host::touch_doc(doc);
    let row = on_host("relinking", ctx, |h| h.relink(doc, &link, &file))?;
    to_js(&row, ctx)
}

/// `paged.updateLink(handle, link)` → the link, its file read again.
pub(crate) fn update_link(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let doc = doc_arg(args.get_or_undefined(0), ctx)?;
    let link = link_arg(args.get_or_undefined(1), ctx)?;
    let row = on_host("updating a link", ctx, |h| h.update_link(doc, &link))?;
    to_js(&row, ctx)
}

/// `paged.embedLink(handle, link)` → the link, its file's bytes now in the
/// document: one undo step.
pub(crate) fn embed_link(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let doc = doc_arg(args.get_or_undefined(0), ctx)?;
    let link = link_arg(args.get_or_undefined(1), ctx)?;
    host::touch_doc(doc);
    let row = on_host("embedding a link", ctx, |h| h.embed_link(doc, &link))?;
    to_js(&row, ctx)
}

/// `paged.documentFonts(handle?)` → the fonts the document's text is set
/// in: `{ family, style, status, origin, path, postscriptName, runs }`
/// each. Inside one document (no host) the model's own: `installed` or
/// `substituted` by family, no origin or path.
pub(crate) fn fonts(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let doc = doc_arg(args.get_or_undefined(0), ctx)?;
    let rows = match with_host(|h| h.document_fonts(doc)) {
        Some(r) => serde_json::to_value(r.map_err(|e| host_error(e, ctx))?).unwrap_or_default(),
        None => serde_json::to_value(crate::with_model(|m| {
            paged_host_api::reports::model_fonts(m)
        }))
        .unwrap_or_default(),
    };
    json_value(&rows, ctx)
}
