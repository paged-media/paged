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

//! `app.packageUCF(folder, file, mimeType)` and `app.unpackageUCF(file,
//! folder)` (engine ADR 1370): a folder of the sandbox packed as a UCF
//! container and a container unpacked into one, by the engine's
//! `paged_host_api::ucf`. Both answer nothing, as InDesign 20.0.1's do; a
//! container that is not there, or not one, is its error 1, and the folder
//! is not made.

use boa_engine::{Context, JsArgs, JsResult, JsValue};
use paged_host_api::{ucf, EntryKind, SandboxFs, VPath};

use super::doc::path_of;
use crate::description::{ClassDef, MemberDef};
use crate::error::throw;
use crate::host::with_host;

pub(crate) fn call(
    ctx: &mut Context,
    class: &ClassDef,
    member: &MemberDef,
    resolver: &str,
    args: &[JsValue],
) -> JsResult<JsValue> {
    let fail =
        |ctx: &mut Context, detail: &str| throw(ctx, "error", class.name, member.name, detail);
    let path = |ctx: &mut Context, i: usize| -> JsResult<VPath> {
        match path_of(ctx, args.get_or_undefined(i))? {
            Some(p) => Ok(p),
            None => Err(throw(
                ctx,
                "invalidParameter",
                class.name,
                member.name,
                "a File or a path",
            )),
        }
    };
    if resolver == "package-ucf" {
        let (folder, file) = (path(ctx, 0)?, path(ctx, 1)?);
        let mime = args
            .get_or_undefined(2)
            .to_string(ctx)?
            .to_std_string_escaped();
        let packed = with_host(ctx, |h| {
            let fs = h.fs();
            let mut files = Vec::new();
            collect(&*fs, &folder, "", &mut files)?;
            let bytes = ucf::pack(&mime, &files)?;
            fs.write(&file, &bytes).map_err(|e| e.to_string())
        });
        return packed
            .map(|()| JsValue::undefined())
            .map_err(|e| fail(ctx, &e));
    }
    let (file, folder) = (path(ctx, 0)?, path(ctx, 1)?);
    let unpacked = with_host(ctx, |h| {
        let fs = h.fs();
        let bytes = fs.read(&file).map_err(|e| e.to_string())?;
        let files = ucf::unpack(&bytes)?;
        fs.mkdir(&folder).map_err(|e| e.to_string())?;
        for (name, data) in files {
            let to = folder.join(&name).map_err(|e| e.to_string())?;
            if let Some(parent) = to.parent() {
                fs.mkdir(&parent).map_err(|e| e.to_string())?;
            }
            fs.write(&to, &data).map_err(|e| e.to_string())?;
        }
        Ok::<(), String>(())
    });
    unpacked
        .map(|()| JsValue::undefined())
        .map_err(|e| fail(ctx, &e))
}

/// The files under `dir`, by their path below it, in name order.
fn collect(
    fs: &dyn SandboxFs,
    dir: &VPath,
    prefix: &str,
    out: &mut Vec<(String, Vec<u8>)>,
) -> Result<(), String> {
    let mut entries = fs.list(dir).map_err(|e| e.to_string())?;
    entries.sort_by(|a, b| a.name.cmp(&b.name));
    for e in entries {
        let at = dir.join(&e.name).map_err(|e| e.to_string())?;
        let rel = format!("{prefix}{}", e.name);
        if e.kind == EntryKind::Dir {
            collect(fs, &at, &format!("{rel}/"), out)?;
        } else {
            out.push((rel, fs.read(&at).map_err(|e| e.to_string())?));
        }
    }
    Ok(())
}
