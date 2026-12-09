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

//! The native half of `File` and `Folder`: paths, the sandbox's file
//! system, open files and their encodings. The classes themselves are
//! JavaScript (`prelude.js`), built on the functions here, which the
//! prelude receives as one object and keeps to itself.
//!
//! An open file is a buffer: `open` reads the file, writes change the
//! buffer, and the buffer reaches the sandbox when the file is closed, when
//! anything else looks at the file system (every native here and
//! `$.evalFile` first write what is pending), and when the run ends.

use std::collections::BTreeMap;

use boa_engine::object::ObjectInitializer;
use boa_engine::{js_string, Context, JsArgs, JsResult, JsString, JsValue, NativeFunction};
use paged_host_api::{EntryKind, VPath};

use super::codec::{self, Codec};
use super::path;
use crate::error::throw;
use crate::host::with_host;
use crate::with_state;

/// A file a script has open.
#[derive(Debug, Clone)]
pub(crate) struct OpenFile {
    pub path: VPath,
    pub buf: Vec<u8>,
    pub pos: usize,
    pub dirty: bool,
    /// Opened with `a`: every write goes to the end.
    pub append: bool,
    /// The codec a byte-order mark named when the file was opened.
    pub bom: Option<Codec>,
}

/// The files open in a run, by handle.
#[derive(Debug, Default)]
pub(crate) struct OpenFiles {
    pub files: BTreeMap<u32, OpenFile>,
    pub next: u32,
    pub temp: u32,
}

/// Write every pending buffer to the sandbox.
pub(crate) fn flush_all(ctx: &Context) {
    let pending: Vec<(VPath, Vec<u8>)> = with_state(ctx, |s| {
        s.es.open
            .files
            .values_mut()
            .filter(|f| f.dirty)
            .map(|f| {
                f.dirty = false;
                (f.path.clone(), f.buf.clone())
            })
            .collect()
    });
    if pending.is_empty() {
        return;
    }
    with_host(ctx, |h| {
        for (path, bytes) in pending {
            let _ = h.fs().write(&path, &bytes);
        }
    });
}

fn arg_string(args: &[JsValue], i: usize, ctx: &mut Context) -> JsResult<String> {
    Ok(args
        .get_or_undefined(i)
        .to_string(ctx)?
        .to_std_string_escaped())
}

fn arg_path(args: &[JsValue], i: usize, ctx: &mut Context) -> JsResult<VPath> {
    let s = arg_string(args, i, ctx)?;
    VPath::parse(&s).map_err(|_| throw(ctx, "sandbox", "", "", &s))
}

fn arg_handle(args: &[JsValue], i: usize) -> u32 {
    args.get_or_undefined(i).as_number().unwrap_or(-1.0) as u32
}

fn units(value: &JsValue, ctx: &mut Context) -> JsResult<Vec<u16>> {
    Ok(value.to_string(ctx)?.iter().collect())
}

fn text(units: &[u16]) -> JsValue {
    JsString::from(units).into()
}

/// `resolve(input, current)`: the sandbox path a spelling names.
fn resolve(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let input = arg_string(args, 0, ctx)?;
    let current = arg_path(args, 1, ctx)?;
    let folders = with_state(ctx, |s| s.es.folders.clone());
    match path::resolve(&input, &current, &folders) {
        Ok(p) => Ok(JsString::from(p.as_str()).into()),
        Err(_) => Err(throw(ctx, "sandbox", "", "", &input)),
    }
}

/// `names(path)`: `[fullName, fsName, absoluteURI, name, displayName,
/// path, relativeURI]`.
fn names(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let p = arg_path(args, 0, ctx)?;
    let (folders, current) = with_state(ctx, |s| (s.es.folders.clone(), s.es.current.clone()));
    let n = path::names(&p, &folders);
    let rel = path::relative_uri(&p, &current, &folders);
    let list = [
        n.full_name,
        n.fs_name,
        n.absolute_uri,
        n.name,
        n.display_name,
        n.path,
        rel,
    ]
    .map(|s| JsValue::from(JsString::from(s)));
    Ok(boa_engine::object::builtins::JsArray::from_iter(list, ctx).into())
}

fn relative(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let p = arg_path(args, 0, ctx)?;
    let base = arg_path(args, 1, ctx)?;
    Ok(JsString::from(path::relative(&p, &base)).into())
}

fn current(_: &JsValue, _: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    Ok(JsString::from(with_state(ctx, |s| s.es.current.to_string())).into())
}

fn set_current(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let p = arg_path(args, 0, ctx)?;
    with_state(ctx, |s| s.es.current = p);
    Ok(JsValue::undefined())
}

/// `folder(which)`: a folder ExtendScript names.
fn folder(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let which = arg_string(args, 0, ctx)?;
    let p = with_state(ctx, |s| {
        let f = &s.es.folders;
        match which.as_str() {
            "temp" => Some(f.temp.clone()),
            "home" => Some(f.home.clone()),
            "desktop" => Some(f.desktop.clone()),
            "documents" => Some(f.documents.clone()),
            "userData" => Some(f.user_data.clone()),
            "appData" => Some(f.app_data.clone()),
            _ => None,
        }
    });
    Ok(p.map_or(JsValue::null(), |p| JsString::from(p.as_str()).into()))
}

/// `temp()`: a new file name in the temporary folder (`new File()`).
fn temp(_: &JsValue, _: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let p = with_state(ctx, |s| {
        s.es.open.temp += 1;
        format!("{}/tmp{:08}", s.es.folders.temp, s.es.open.temp)
    });
    Ok(JsString::from(p).into())
}

/// `stat(path)`: `null`, or `[isFolder, size, modifiedMs | null]`.
fn stat(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let p = arg_path(args, 0, ctx)?;
    flush_all(ctx);
    let st = with_host(ctx, |h| h.fs().stat(&p).ok());
    let Some(st) = st else {
        return Ok(JsValue::null());
    };
    let modified = st
        .modified_ms
        .map_or(JsValue::null(), |m| JsValue::from(m as f64));
    let list = [
        JsValue::from(st.kind == EntryKind::Dir),
        JsValue::from(st.size as f64),
        modified,
    ];
    Ok(boa_engine::object::builtins::JsArray::from_iter(list, ctx).into())
}

fn exists_dir(ctx: &Context, p: &VPath) -> bool {
    with_host(ctx, |h| {
        h.fs().stat(p).is_ok_and(|s| s.kind == EntryKind::Dir)
    })
}

fn mkdir(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let p = arg_path(args, 0, ctx)?;
    flush_all(ctx);
    Ok(with_host(ctx, |h| h.fs().mkdir(&p).is_ok()).into())
}

fn remove(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let p = arg_path(args, 0, ctx)?;
    flush_all(ctx);
    Ok(with_host(ctx, |h| h.fs().remove(&p).is_ok()).into())
}

/// `rename(from, to)`: refused onto an existing path.
fn rename(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let from = arg_path(args, 0, ctx)?;
    let to = arg_path(args, 1, ctx)?;
    flush_all(ctx);
    Ok(with_host(ctx, |h| {
        let fs = h.fs();
        fs.exists(&from) && !fs.exists(&to) && fs.rename(&from, &to).is_ok()
    })
    .into())
}

/// `copy(from, to)`: into an existing folder, over an existing file.
fn copy(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let from = arg_path(args, 0, ctx)?;
    let to = arg_path(args, 1, ctx)?;
    flush_all(ctx);
    let parent_ok = to.parent().is_some_and(|d| exists_dir(ctx, &d));
    Ok((parent_ok
        && with_host(ctx, |h| {
            let fs = h.fs();
            match fs.read(&from) {
                Ok(bytes) => fs.write(&to, &bytes).is_ok(),
                Err(_) => false,
            }
        }))
    .into())
}

/// Whether `name` matches the mask (`*` and `?`, case-insensitive; `;`
/// separates masks).
pub(crate) fn mask_matches(mask: &str, name: &str) -> bool {
    fn one(m: &[char], n: &[char]) -> bool {
        match (m.first(), n.first()) {
            (None, None) => true,
            (Some('*'), _) => one(&m[1..], n) || (!n.is_empty() && one(m, &n[1..])),
            (Some('?'), Some(_)) => one(&m[1..], &n[1..]),
            (Some(a), Some(b)) => a == b && one(&m[1..], &n[1..]),
            _ => false,
        }
    }
    let name: Vec<char> = name.to_lowercase().chars().collect();
    mask.split(';').any(|m| {
        let m: Vec<char> = m.trim().to_lowercase().chars().collect();
        !m.is_empty() && one(&m, &name)
    })
}

/// `list(path, mask)`: the entries of a folder, by name, as `[path,
/// isFolder]`; an empty list for a folder that does not exist.
fn list(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let p = arg_path(args, 0, ctx)?;
    let mask = match args.get_or_undefined(1) {
        v if v.is_string() => Some(v.to_string(ctx)?.to_std_string_escaped()),
        _ => None,
    };
    flush_all(ctx);
    let entries = with_host(ctx, |h| h.fs().list(&p).unwrap_or_default());
    let mut out = Vec::new();
    for e in entries {
        if mask.as_deref().is_some_and(|m| !mask_matches(m, &e.name)) {
            continue;
        }
        let Ok(child) = p.join(&e.name) else { continue };
        let pair = [
            JsValue::from(JsString::from(child.as_str())),
            JsValue::from(e.kind == EntryKind::Dir),
        ];
        out.push(JsValue::from(
            boa_engine::object::builtins::JsArray::from_iter(pair, ctx),
        ));
    }
    Ok(boa_engine::object::builtins::JsArray::from_iter(out, ctx).into())
}

/// `open(path, mode)`: a handle, or the error text.
fn open(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let p = arg_path(args, 0, ctx)?;
    let mode = arg_string(args, 1, ctx)?.to_ascii_lowercase();
    flush_all(ctx);
    let existing = with_host(ctx, |h| match h.fs().stat(&p) {
        Ok(s) if s.kind == EntryKind::File => Some(h.fs().read(&p).unwrap_or_default()),
        _ => None,
    });
    let parent_ok = p.parent().is_some_and(|d| exists_dir(ctx, &d));
    let not_found = || Ok(JsValue::from(js_string!("File or folder does not exist")));
    let (buf, pos, append, create) = match mode.chars().next() {
        Some('r') => match existing {
            Some(b) => (b, 0, false, false),
            None => return not_found(),
        },
        Some('w') => (Vec::new(), 0, false, true),
        Some('a') => {
            let b = existing.unwrap_or_default();
            let end = b.len();
            (b, end, true, true)
        }
        Some('e') => (existing.unwrap_or_default(), 0, false, true),
        _ => return Ok(JsValue::from(js_string!("Invalid open mode"))),
    };
    if create && !parent_ok {
        return not_found();
    }
    let (_, bom_len) = codec::detect(&buf);
    let bom = match bom_len {
        3 => Some(Codec::Utf8),
        2 if buf[0] == 0xFF => Some(Codec::Utf16Le),
        2 => Some(Codec::Utf16Be),
        _ => None,
    };
    let pos = if pos == 0 && !append { bom_len } else { pos };
    let handle = with_state(ctx, |s| {
        s.es.open.next += 1;
        let h = s.es.open.next;
        s.es.open.files.insert(
            h,
            OpenFile {
                path: p,
                buf,
                pos,
                dirty: create,
                append,
                bom,
            },
        );
        h
    });
    flush_all(ctx);
    Ok(JsValue::from(handle))
}

fn close(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let h = arg_handle(args, 0);
    flush_all(ctx);
    with_state(ctx, |s| s.es.open.files.remove(&h));
    Ok(JsValue::undefined())
}

/// The codec a read or write of an open file uses.
fn file_codec(file: &OpenFile, encoding: &str) -> Codec {
    let named = codec::codec(encoding).unwrap_or(Codec::Single(encoding_rs::MACINTOSH));
    match (file.bom, named) {
        (_, Codec::Binary) | (None, _) => named,
        (Some(bom), _) => bom,
    }
}

/// `write(handle, text, encoding, lineFeed)`: `""`, or the error text.
fn write(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let h = arg_handle(args, 0);
    let text = units(args.get_or_undefined(1), ctx)?;
    let encoding = arg_string(args, 2, ctx)?;
    let line_feed = arg_string(args, 3, ctx)?;
    let err = with_state(ctx, |s| {
        let Some(f) = s.es.open.files.get_mut(&h) else {
            return "I/O device is not open";
        };
        let Some(bytes) = codec::encode(file_codec(f, &encoding), &text, &line_feed) else {
            return "Encoding error";
        };
        if f.append {
            f.pos = f.buf.len();
        }
        let end = f.pos + bytes.len();
        if end > f.buf.len() {
            f.buf.resize(end, 0);
        }
        f.buf[f.pos..end].copy_from_slice(&bytes);
        f.pos = end;
        f.dirty = true;
        ""
    });
    Ok(JsString::from(err).into())
}

/// `read(handle, count, encoding, line)`: `count` characters (`-1`: all),
/// or one line; `null` when the file is not open.
fn read(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let h = arg_handle(args, 0);
    let count = args.get_or_undefined(1).as_number().unwrap_or(-1.0);
    let encoding = arg_string(args, 2, ctx)?;
    let line = args.get_or_undefined(3).to_boolean();
    let out = with_state(ctx, |s| {
        let f = s.es.open.files.get_mut(&h)?;
        let max = (count >= 0.0).then_some(count as usize);
        let (out, pos) = codec::read(file_codec(f, &encoding), &f.buf, f.pos, max, line);
        f.pos = pos;
        Some(out)
    });
    Ok(out.map_or(JsValue::null(), |u| text(&u)))
}

/// `state(handle)`: `[position, length, eof]`, or `null`.
fn state(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let h = arg_handle(args, 0);
    let st = with_state(ctx, |s| {
        s.es.open
            .files
            .get(&h)
            .map(|f| (f.pos as f64, f.buf.len() as f64, f.pos >= f.buf.len()))
    });
    let Some((pos, len, eof)) = st else {
        return Ok(JsValue::null());
    };
    let list = [JsValue::from(pos), JsValue::from(len), JsValue::from(eof)];
    Ok(boa_engine::object::builtins::JsArray::from_iter(list, ctx).into())
}

/// `seek(handle, offset, mode)`: whether the position is in the file.
fn seek(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let h = arg_handle(args, 0);
    let offset = args.get_or_undefined(1).as_number().unwrap_or(0.0);
    let mode = args.get_or_undefined(2).as_number().unwrap_or(0.0) as i32;
    let ok = with_state(ctx, |s| {
        let Some(f) = s.es.open.files.get_mut(&h) else {
            return false;
        };
        let base = match mode {
            1 => f.pos as f64,
            2 => f.buf.len() as f64,
            _ => 0.0,
        };
        let target = base + offset.trunc();
        if !(0.0..=f.buf.len() as f64).contains(&target) {
            return false;
        }
        f.pos = target as usize;
        true
    });
    Ok(ok.into())
}

/// `truncate(handle, path, length)`: set a file's length, open or not.
fn truncate(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let h = arg_handle(args, 0);
    let p = arg_path(args, 1, ctx)?;
    let len = args.get_or_undefined(2).as_number().unwrap_or(0.0).max(0.0) as usize;
    let open = with_state(ctx, |s| match s.es.open.files.get_mut(&h) {
        Some(f) => {
            f.buf.resize(len, 0);
            f.pos = f.pos.min(len);
            f.dirty = true;
            true
        }
        None => false,
    });
    if open {
        flush_all(ctx);
        return Ok(true.into());
    }
    flush_all(ctx);
    let ok = with_host(ctx, |host| {
        let fs = host.fs();
        match fs.read(&p) {
            Ok(mut b) => {
                b.resize(len, 0);
                fs.write(&p, &b).is_ok()
            }
            Err(_) => false,
        }
    });
    Ok(ok.into())
}

/// `detect(handle)`: the encoding a file opened without one reads in.
fn detect(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let h = arg_handle(args, 0);
    let name = with_state(ctx, |s| {
        s.es.open
            .files
            .get(&h)
            .map_or(codec::FALLBACK, |f| codec::detect(&f.buf).0)
    });
    Ok(js_string!(name).into())
}

/// `encoding(name)`: the name `encoding` keeps.
fn encoding(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let name = arg_string(args, 0, ctx)?;
    Ok(match codec::codec(&name) {
        Some(_) => JsString::from(name).into(),
        // Empty: detected when the file is opened.
        None if name.trim().is_empty() => js_string!("").into(),
        None => js_string!(codec::FALLBACK).into(),
    })
}

fn encode(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    Ok(JsString::from(path::encode(&arg_string(args, 0, ctx)?)).into())
}

fn decode(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    Ok(JsString::from(path::decode(&arg_string(args, 0, ctx)?)).into())
}

/// `unsupported("File.execute", reason)`: throws, counted.
fn unsupported(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let member = arg_string(args, 0, ctx)?;
    let reason = arg_string(args, 1, ctx)?;
    Err(super::unsupported(ctx, &member, &reason))
}

/// `readOnly(name)`: ExtendScript's error 46.
fn read_only(_: &JsValue, args: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    let name = arg_string(args, 0, ctx)?;
    Err(throw(ctx, "readOnlyProperty", "", &name, ""))
}

/// `cannotConvert()`: ExtendScript's error 44, a UnitValue asked for a unit
/// it does not know (engine ADR 1371).
fn cannot_convert(_: &JsValue, _: &[JsValue], ctx: &mut Context) -> JsResult<JsValue> {
    Err(throw(ctx, "cannotConvert", "", "", ""))
}

/// The natives the prelude builds `File` and `Folder` on.
pub(crate) fn natives(ctx: &mut Context) -> boa_engine::JsObject {
    let fns: [(&str, boa_engine::native_function::NativeFunctionPointer); 27] = [
        ("resolve", resolve),
        ("names", names),
        ("relative", relative),
        ("current", current),
        ("setCurrent", set_current),
        ("folder", folder),
        ("temp", temp),
        ("stat", stat),
        ("mkdir", mkdir),
        ("remove", remove),
        ("rename", rename),
        ("copy", copy),
        ("list", list),
        ("open", open),
        ("close", close),
        ("write", write),
        ("read", read),
        ("state", state),
        ("seek", seek),
        ("truncate", truncate),
        ("detect", detect),
        ("encoding", encoding),
        ("encode", encode),
        ("decode", decode),
        ("unsupported", unsupported),
        ("readOnly", read_only),
        ("cannotConvert", cannot_convert),
    ];
    let mut init = ObjectInitializer::new(ctx);
    for (name, f) in fns {
        init.function(NativeFunction::from_fn_ptr(f), JsString::from(name), 0);
    }
    init.build()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn masks_match_as_extendscripts_do() {
        assert!(mask_matches("*.txt", "a.txt"));
        assert!(mask_matches("*.TXT", "a.txt"));
        assert!(mask_matches("?.txt", "b.txt"));
        assert!(!mask_matches("?.txt", "bb.txt"));
        assert!(mask_matches("*.txt;*.gz", "a.tar.gz"));
        assert!(mask_matches(".*", ".hidden"));
        assert!(!mask_matches("*.jsx", "a.txt"));
    }
}
