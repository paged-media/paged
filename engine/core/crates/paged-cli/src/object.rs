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

//! `paged set` / `paged get` — one property of any object (ADR 132).
//!
//! The CLI's first typed setter. A target is any ADR 131 address
//! (`doc`, `rectangle:<id>`, `frame:<id>`, `storyRange:<story>@0..5`,
//! `swatch:Color/Red`, `layer:ua`, `style:object/ObjectStyle/x`,
//! `cell:<table>/0,1`, `page:#2`, `textVariable:<id>`), or — deprecated —
//! the protocol-70 target JSON (`{"kind":"layer","layerId":"ua"}`). A
//! selector is not a target: `paged query` lists the addresses it
//! matches. An object of a built-in module (`plugin:media.paged.sheet/cell/…`)
//! is read and written the same way, by that module (engine ADR 1539). The path is any row of the catalog's `propertySchemas` for
//! that kind; the value is JSON when it parses as JSON (`12`, `true`,
//! `null`, `[0,0,100,100]`) and a string otherwise (`3mm`, `CenterAlign`,
//! `Color/Red`), coerced by the path's schema.
//! The write is `Mutation::Set` over the wire — the same door the editor
//! and a script use.

use std::path::{Path, PathBuf};

use anyhow::{anyhow, bail, Context, Result};
use paged_canvas::channel::{HostObjectCall, MainToWorkerKind, Mutation, WorkerToMainKind};
use paged_wire::{Address, VirtualTarget};

use crate::engine::Session;
use crate::export::PdfOptions;
use crate::options::DocumentOptions;

/// Ask the document's registry, where a target or a command is a module's
/// (engine ADR 1539).
pub(crate) fn call(session: &mut Session, call: &HostObjectCall) -> Result<serde_json::Value> {
    let answer = session.object_call(call);
    match answer.error {
        None => Ok(answer.value),
        Some(e) => Err(anyhow!("{} ({})", e.reason, e.code)),
    }
}

fn is_of_a_module(target: &str) -> bool {
    target.trim().starts_with("plugin:")
}

/// Parse a target argument: an address string, or the deprecated
/// target object.
pub fn parse_target(spec: &str) -> Result<Address> {
    let spec = spec.trim();
    if spec.starts_with('{') {
        let legacy: VirtualTarget = serde_json::from_str(spec)
            .with_context(|| format!("{spec:?} is not a target object"))?;
        return Ok(legacy.into());
    }
    Address::parse(spec).map_err(|e| {
        anyhow!(
            "{spec:?} is not an address ({e}) — use doc, rectangle:<id>, swatch:<id>, \
             layer:<id>, style:<family>/<id>, cell:<table>/<row>,<col>, … (see `paged describe`, \
             idGrammar)"
        )
    })
}

/// The value argument as JSON: parsed when it is JSON, a string otherwise.
pub fn parse_value_json(text: &str) -> serde_json::Value {
    serde_json::from_str(text).unwrap_or_else(|_| serde_json::Value::String(text.to_string()))
}

pub(crate) fn schema_of(
    target: &VirtualTarget,
    path: &str,
) -> Result<paged_introspect::schema::PropertySchema> {
    let family = match target {
        VirtualTarget::Style { family, .. } => Some(family.as_str()),
        _ => None,
    };
    paged_introspect::virtual_paths::schema_for(target.address_kind(), family, path).ok_or_else(
        || {
            anyhow!(
                "{path:?} is not a property of a {} (see `paged describe`, propertySchemas)",
                target.address_kind()
            )
        },
    )
}

#[allow(clippy::too_many_arguments)]
pub fn set(
    doc: &Path,
    assets: &DocumentOptions,
    target: &str,
    path: &str,
    value: &str,
    out: Option<&PathBuf>,
    pdf: &PdfOptions,
) -> Result<()> {
    if is_of_a_module(target) {
        let mut session = Session::new();
        assets.open(&mut session, doc)?;
        let (address, path) = (target.trim().to_string(), path.to_string());
        let op = serde_json::json!({
            "op": "set", "address": address, "path": path, "value": parse_value_json(value),
        });
        call(&mut session, &HostObjectCall::Batch { ops: vec![op] })
            .with_context(|| format!("set {path}"))?;
        let read = call(&mut session, &HostObjectCall::Get { address, path }).ok();
        return written(&mut session, "property set", out, pdf, read.map(value_of));
    }
    let address = parse_target(target)?;
    let mut session = Session::new();
    assets.open(&mut session, doc)?;
    // The schema is the resolved target's: `frame:`, `page:#n` and a style
    // named by display name need the document to say what they are.
    let resolved = session
        .model()?
        .target_of(&address)
        .map_err(|e| anyhow!(e))?;
    let schema = schema_of(&resolved, path)?;
    let value = paged_introspect::schema::from_json(&schema, &parse_value_json(value))
        .map_err(|e| anyhow!("{path}: {e}"))?;
    let reply = session.send(MainToWorkerKind::Mutate(Mutation::Set {
        address: address.clone(),
        path: path.to_string(),
        value,
    }))?;
    match reply {
        WorkerToMainKind::MutationApplied { .. } => {}
        WorkerToMainKind::MutationFailed { error } => bail!("set {path}: {error}"),
        other => bail!("set {path}: the engine answered {other:?}"),
    }
    let read = read(&mut session, &address, path).ok();
    written(&mut session, &format!("{path} set"), out, pdf, read)
}

/// Write the changed document where it was asked for, and print `read`.
pub(crate) fn written(
    session: &mut Session,
    done: &str,
    out: Option<&PathBuf>,
    pdf: &PdfOptions,
    read: Option<serde_json::Value>,
) -> Result<()> {
    match out {
        None => {
            eprintln!(
                "{done} in the loaded document. Nothing saved — pass -o to write the result."
            );
        }
        Some(dest) => {
            let format = crate::export::format_for(dest)?;
            let bytes = crate::export::export_bytes(session, format, pdf)?;
            paged_host::write_whole(dest, &bytes)?;
        }
    }
    if let Some(v) = read {
        println!("{}", serde_json::to_string(&v)?);
    }
    Ok(())
}

/// A read's answer as `paged get` prints it.
fn value_of(answer: serde_json::Value) -> serde_json::Value {
    match answer["kind"].as_str() {
        Some("mixed") => serde_json::json!({ "mixed": true }),
        _ => answer["value"].clone(),
    }
}

/// `RequestGet` — the same read the editor and `paged.get` make. A mixed
/// value (a range whose runs disagree) prints as `{"mixed":true}`; a
/// refusal names its code.
fn read(session: &mut Session, address: &Address, path: &str) -> Result<serde_json::Value> {
    match session.send(MainToWorkerKind::RequestGet {
        address: address.to_string(),
        path: path.to_string(),
    })? {
        WorkerToMainKind::PropertyValue { value: Some(v), .. } => Ok(serde_json::to_value(v)?),
        WorkerToMainKind::PropertyValue { mixed: true, .. } => {
            Ok(serde_json::json!({ "mixed": true }))
        }
        WorkerToMainKind::PropertyValue { error, code, .. } => Err(anyhow!(
            "{address}.{path}: {}{}",
            error.unwrap_or_else(|| "no value".to_string()),
            code.map(|c| format!(" ({c})")).unwrap_or_default()
        )),
        other => bail!("get {path}: the engine answered {other:?}"),
    }
}

pub fn get(doc: &Path, assets: &DocumentOptions, target: &str, path: &str) -> Result<()> {
    if is_of_a_module(target) {
        let mut session = Session::new();
        assets.open(&mut session, doc)?;
        let (address, path) = (target.trim().to_string(), path.to_string());
        let answer = call(&mut session, &HostObjectCall::Get { address, path })?;
        println!("{}", serde_json::to_string(&value_of(answer))?);
        return Ok(());
    }
    let address = parse_target(target)?;
    let mut session = Session::new();
    assets.open(&mut session, doc)?;
    let value = read(&mut session, &address, path)?;
    println!("{}", serde_json::to_string(&value)?);
    Ok(())
}
