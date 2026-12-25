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

//! The `.paged` container for a document with an IDML source
//! (file-format.md).
//!
//! The FORMAT is paged-store's (`paged_store::package`, the one writer):
//! the names, the `manifest.json` merge and its `parts` index, the
//! IDML-parts hash, which parts are stored and the order the container's
//! parts are written in. This module writes the IDML half: the canonical
//! IDML parts through the carry-through writer ([`crate::write_idml`]'s),
//! keeping the source's `paged/` parts and manifest, which a pure `.idml`
//! drops. [`write_paged`] then hands the rest to
//! [`paged_store::package::write_container_parts`]:
//!   1. the model-held `paged/` parts the source archive does not already
//!      carry (existing `paged/` parts round-trip untouched via the
//!      carry-through writer — see the `paged_namespace_*` test),
//!   2. the (re)written top-level `manifest.json` — Paged self-identity,
//!      the wire-protocol version, and a CONTENT HASH of the IDML parts
//!      (the §3.1 data-loss guard: on reopen, if the IDML parts changed
//!      but the `paged/` parts vanished, the file went through InDesign),
//!      plus the `parts` index of every `paged/` part the container holds.

use std::collections::BTreeMap;
use std::io::Cursor;

use idml_import::zip_budget::{check_reopens, ReadBudget, ReadLimits};
use paged_scene::Document;
use paged_store::package::ManifestFields;

use crate::WriteError;

pub use paged_store::package::{is_container_part, MANIFEST_NAME, PAGED_PREFIX};

/// Content hash of the IDML parts of a package — every entry that is NOT a
/// `paged/` part, NOT the `manifest.json`, and NOT the `mimetype` magic
/// ([`paged_store::package::hash_idml_parts`] over the package's entries,
/// each read within the zip-bomb budget).
pub fn idml_parts_hash(package: &[u8]) -> Result<String, WriteError> {
    let mut zip = zip::ZipArchive::new(Cursor::new(package))?;
    let mut budget = ReadBudget::open(&zip, package.len() as u64, ReadLimits::default())?;
    let mut parts: BTreeMap<String, Vec<u8>> = BTreeMap::new();
    for i in 0..zip.len() {
        let mut e = zip.by_index(i)?;
        if e.is_dir() {
            continue;
        }
        let name = e.name()?.into_owned();
        if !paged_store::package::is_idml_part(&name) {
            continue;
        }
        let declared = e.size();
        let buf = budget.read::<WriteError>(&name, declared, &mut e)?;
        parts.insert(name, buf);
    }
    Ok(paged_store::package::hash_idml_parts(
        parts
            .iter()
            .map(|(name, body)| (name.as_str(), body.as_slice())),
    ))
}

/// Parts by name, borrowed, as the container writer takes them.
fn as_parts(parts: &BTreeMap<String, Vec<u8>>) -> BTreeMap<&str, &[u8]> {
    parts
        .iter()
        .map(|(name, body)| (name.as_str(), body.as_slice()))
        .collect()
}

/// Read one entry's decompressed bytes from a package, or `None` if absent.
fn read_entry(package: &[u8], name: &str) -> Result<Option<Vec<u8>>, WriteError> {
    let mut zip = zip::ZipArchive::new(Cursor::new(package))?;
    let present = zip.file_names().any(|n| n.is_ok_and(|n| n == name));
    if !present {
        return Ok(None);
    }
    let mut e = zip.by_name(name)?;
    let declared = e.size();
    crate::read_bounded(name, declared, &mut e).map(Some)
}

/// Write `doc` as a `.paged` container: a valid IDML package (via
/// [`crate::write_idml`]'s carry-through writer) plus the model-held
/// `paged/` parts and a refreshed `manifest.json`.
///
/// `new_parts` are `paged/<…>` entries the model holds that the source
/// archive does not already carry; they are appended. Any entry whose name
/// collides with a `new_parts` key OR with `manifest.json` is REPLACED (so
/// a re-save overwrites a stale manifest / updated part rather than
/// duplicating it). The `mimetype` entry stays first + stored.
pub fn write_paged(
    doc: &Document,
    original: &[u8],
    new_parts: &BTreeMap<String, Vec<u8>>,
    paged_protocol: u32,
) -> Result<Vec<u8>, WriteError> {
    // 1. The canonical IDML write (carry-through + patch). Existing `paged/`
    //    parts + the manifest in `original` survive here untouched — the
    //    container lane keeps them, unlike the pure-IDML `write_idml`.
    let idml = crate::write_package(doc, original, true, &crate::ExportOptions::default())?.bytes;

    // 2. The data-loss-guard hash over the IDML parts only, merged into the
    //    EXISTING manifest (carried through `write_idml` from `original`) so
    //    unknown fields + other plugins' metadata survive the rewrite.
    let idml_hash = idml_parts_hash(&idml)?;
    let dom_version = doc
        .designmap
        .dom_version
        .clone()
        .unwrap_or_else(|| "20.0".to_string());

    // The `paged/` parts carried through `idml` (minus those `new_parts`
    // replaces), which the manifest's index covers beside the new ones.
    let mut carried: BTreeMap<String, Vec<u8>> = BTreeMap::new();
    {
        let mut zip = zip::ZipArchive::new(Cursor::new(&idml))?;
        let mut budget = ReadBudget::open(&zip, idml.len() as u64, ReadLimits::default())?;
        for i in 0..zip.len() {
            let mut e = zip.by_index(i)?;
            if e.is_dir() {
                continue;
            }
            let name = e.name()?.into_owned();
            if !name.starts_with(PAGED_PREFIX) || new_parts.contains_key(&name) {
                continue; // not a plugin part, or about to be replaced by a new one
            }
            let declared = e.size();
            let buf = budget.read::<WriteError>(&name, declared, &mut e)?;
            carried.insert(name, buf);
        }
    }
    let existing_manifest = read_entry(&idml, MANIFEST_NAME)?;

    // 3. Re-zip: copy every entry except those we are (re)writing, then
    //    the container's own parts, written by the format's owner.
    let mut replace: std::collections::HashSet<&str> =
        new_parts.keys().map(|s| s.as_str()).collect();
    replace.insert(MANIFEST_NAME);

    let mut src = zip::ZipArchive::new(Cursor::new(&idml))?;
    let out = Cursor::new(Vec::<u8>::new());
    let mut zip = zip::write::ZipWriter::new(out);
    for i in 0..src.len() {
        let raw = src.by_index_raw(i)?;
        if raw.is_dir() || replace.contains(raw.name()?.as_ref()) {
            continue;
        }
        crate::zip_layout::copy_entry(&mut zip, raw)?;
    }
    let fields = ManifestFields {
        paged_protocol: Some(paged_protocol),
        idml_parts_hash: &idml_hash,
        dom_version: &dom_version,
    };
    paged_store::package::write_container_parts(
        &mut zip,
        existing_manifest.as_deref(),
        &fields,
        &as_parts(&carried),
        &as_parts(new_parts),
    )?;
    let written = crate::zip_layout::finish(zip)?;
    // A movie or picture may be larger than a read takes: say so now, not
    // when the file is opened again.
    let mut archive = zip::ZipArchive::new(Cursor::new(&written))?;
    check_reopens(&mut archive, written.len() as u64, ReadLimits::default())?
        .map_err(WriteError::TooLarge)?;
    Ok(written)
}
