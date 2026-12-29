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

//! The `.paged` container: the one writer of the format
//! (`docs/reference/paged-file-format.md`, engine ADR 118).
//!
//! A `.paged` file is a ZIP that stays a valid IDML package: `mimetype`
//! first and stored, the IDML parts, then the container's own parts,
//! `manifest.json` and everything under `paged/`, which `designmap.xml`
//! never references. What the format decides lives here: the names
//! ([`MIMETYPE`], [`MANIFEST_NAME`], [`PAGED_PREFIX`]), the manifest and its
//! parts index, the IDML-parts hash, which parts are stored and the order
//! the container's parts are written in ([`write_container_parts`]).
//!
//! Two products write through it:
//!
//! * [`wrap_document`] — a native [`Document`] with no IDML source
//!   (`host.nativeDocument.open`): its IDML half is a one-page FALLBACK
//!   skeleton, parsed only if the native part ever fails to decode, so a
//!   drift-degraded open is at least the right paper size. The load path
//!   reads the [`DOCUMENT_PGM_PATH`](crate::DOCUMENT_PGM_PATH) part. Shared by
//!   every plugin that produces documents natively (paged.pdf's mapper,
//!   paged.doc's section skeleton, paged.slide's decks).
//! * `idml_export::write_paged` — a document with an IDML source: its IDML
//!   half is the carry-through write of that source, and the rest is
//!   written by [`write_container_parts`].

use std::collections::BTreeMap;
use std::io::{Cursor, Seek, Write};

use paged_pixel::{fnv1a_64_update as fnv1a, FNV1A_64_OFFSET as FNV_OFFSET};
use paged_scene::Document;
use zip::result::{ZipError, ZipResult};

/// IDML/OCF package mimetype. MUST be the first ZIP entry and STORED: it
/// stays the Adobe IDML magic so InDesign opens the file, and Paged knows
/// its own files by [`MANIFEST_NAME`] and the [`PAGED_PREFIX`] namespace.
pub const MIMETYPE: &str = "application/vnd.adobe.indesign-idml-package";
/// The top-level container metadata entry name.
pub const MANIFEST_NAME: &str = "manifest.json";
/// The plugin-parts namespace prefix.
pub const PAGED_PREFIX: &str = "paged/";

/// The DOMVersion the fallback skeleton's parts declare.
const SKELETON_DOM_VERSION: &str = "20.0";
const NS: &str = "http://ns.adobe.com/AdobeInDesign/idml/1.0/packaging";

/// Whether a package entry is a `.paged` CONTAINER part rather than an
/// IDML part: the `manifest.json` identity entry or anything under the
/// `paged/` namespace (plugin parts, the native `document.pgm`). A pure
/// `.idml` export drops exactly these, so it never smuggles the container
/// along.
pub fn is_container_part(name: &str) -> bool {
    name == MANIFEST_NAME || name.starts_with(PAGED_PREFIX)
}

/// Whether a package entry is one of the IDML parts [`hash_idml_parts`]
/// covers: neither a container part nor the `mimetype` magic.
pub fn is_idml_part(name: &str) -> bool {
    name != "mimetype" && !is_container_part(name)
}

/// Whether a container part is written STORED: the model's image blobs and
/// the media parts are already compressed (a JPEG, PNG, WebP or movie), and
/// deflating them again costs time for nothing. Every other part is
/// deflated. The rule is `paged_ocf::is_stored_paged_part`, which a
/// repository's projection of a tree follows too.
pub fn is_stored_part(path: &str) -> bool {
    paged_ocf::is_stored_paged_part(path)
}

/// The content hash of a package's IDML parts, given as `(name, bytes)`:
/// the data-loss guard's record (file-format.md §3.1). Entries that are not
/// [`is_idml_part`] are left out. Order-independent: the parts are folded in
/// name order, each prefixed by its name and length, so a re-zip that
/// reorders entries hashes the same. FNV-1a 64, a change detector, not a
/// cryptographic or cross-version hash.
pub fn hash_idml_parts<'a>(parts: impl IntoIterator<Item = (&'a str, &'a [u8])>) -> String {
    let parts: BTreeMap<&str, &[u8]> = parts
        .into_iter()
        .filter(|(name, _)| is_idml_part(name))
        .collect();
    let mut h = FNV_OFFSET;
    for (name, body) in &parts {
        h = fnv1a(h, name.as_bytes());
        h = fnv1a(h, &(body.len() as u64).to_le_bytes());
        h = fnv1a(h, body);
    }
    format!("fnv1a64:{h:016x}")
}

/// The owning plugin of a `paged/<plugin>/…` part path — the first namespace
/// segment after the `paged/` prefix. `""` for a malformed/prefix-less path
/// (defensive; callers only pass `paged/` entries here).
fn plugin_of(path: &str) -> &str {
    path.strip_prefix(PAGED_PREFIX)
        .and_then(|rest| rest.split('/').next())
        .unwrap_or("")
}

/// Build the manifest's `parts` index: one entry per `paged/` part, sorted by
/// path (the `BTreeMap` order), each carrying its owning plugin, byte length,
/// and content hash. A pure description of data that is definitely in the
/// container — the integrity/staleness record, NOT a new write surface.
fn parts_index(final_parts: &BTreeMap<&str, &[u8]>) -> serde_json::Value {
    let arr: Vec<serde_json::Value> = final_parts
        .iter()
        .map(|(path, body)| {
            serde_json::json!({
                "path": path,
                "plugin": plugin_of(path),
                "bytes": body.len(),
                "hash": format!("fnv1a64:{:016x}", fnv1a(FNV_OFFSET, body)),
            })
        })
        .collect();
    serde_json::Value::Array(arr)
}

/// What a container's `manifest.json` says about the save that wrote it.
#[derive(Debug, Clone, Copy)]
pub struct ManifestFields<'a> {
    /// The wire protocol of the session that saved; `None` for a document
    /// written outside one (a module's native producer), which names none.
    pub paged_protocol: Option<u32>,
    /// [`hash_idml_parts`] of the container's IDML half.
    pub idml_parts_hash: &'a str,
    /// The IDML half's DOMVersion.
    pub dom_version: &'a str,
}

/// Build the `manifest.json` body by MERGING the core-owned fields into the
/// EXISTING manifest (when present), so unknown top-level keys and unknown
/// third-party plugin metadata round-trip untouched — the same preserve-
/// unknown principle the carry-through writer applies to the IDML parts.
/// Only the fields THIS build owns (identity + protocol + the data-loss
/// hash + dom version + the parts index) are (re)written; everything else
/// (e.g. a `plugins` map keyed by other plugins, or a future schema field)
/// is preserved.
///
/// `manifest.json` is the file's "this is also a Paged document" marker:
/// Paged detects its own identity by this part + the `paged/` namespace,
/// never by the mimetype (which stays the Adobe IDML magic so InDesign
/// opens the file). Objects serialise with sorted keys (serde_json's
/// default), so a re-save with the same inputs is byte-stable.
fn build_manifest(
    existing: Option<&[u8]>,
    fields: &ManifestFields<'_>,
    parts: serde_json::Value,
) -> Vec<u8> {
    let mut obj: serde_json::Map<String, serde_json::Value> = existing
        .and_then(|b| serde_json::from_slice::<serde_json::Value>(b).ok())
        .and_then(|v| match v {
            serde_json::Value::Object(m) => Some(m),
            _ => None,
        })
        .unwrap_or_default();
    obj.insert("v".to_string(), serde_json::json!(1));
    obj.insert("format".to_string(), serde_json::json!("paged-container"));
    if let Some(protocol) = fields.paged_protocol {
        obj.insert("pagedProtocol".to_string(), serde_json::json!(protocol));
    }
    obj.insert(
        "idmlPartsHash".to_string(),
        serde_json::json!(fields.idml_parts_hash),
    );
    obj.insert(
        "domVersion".to_string(),
        serde_json::json!(fields.dom_version),
    );
    // The `parts` index is core-owned and recomputed each save (it must mirror
    // the actual container contents), so it is REPLACED, not merged — unlike a
    // third party's own `plugins`/`x-*` keys, which round-trip untouched.
    obj.insert("parts".to_string(), parts);
    // Serialising a plain object Value is infallible.
    serde_json::to_vec_pretty(&serde_json::Value::Object(obj)).unwrap_or_else(|_| b"{}".to_vec())
}

/// Where a container's parts are written: an [`paged_ocf::OcfZip`] a writer
/// fills from scratch, or a `ZipWriter` a rewrite raw-copied its source
/// into.
pub trait PartSink {
    /// Add a part, stored when `stored` and deflated otherwise.
    fn put_part(&mut self, name: &str, bytes: &[u8], stored: bool) -> ZipResult<()>;
}

impl PartSink for paged_ocf::OcfZip {
    fn put_part(&mut self, name: &str, bytes: &[u8], stored: bool) -> ZipResult<()> {
        self.put(name, bytes, stored)
    }
}

impl<W: Write + Seek> PartSink for zip::ZipWriter<W> {
    fn put_part(&mut self, name: &str, bytes: &[u8], stored: bool) -> ZipResult<()> {
        let method = if stored {
            zip::CompressionMethod::Stored
        } else {
            zip::CompressionMethod::Deflated
        };
        // The zip epoch, as paged-ocf writes: equal parts give equal bytes.
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(method)
            .last_modified_time(zip::DateTime::default());
        self.start_file(name, options)?;
        self.write_all(bytes)?;
        Ok(())
    }
}

/// Write a container's own parts after its IDML half: `manifest.json`
/// (merged into `existing_manifest`, the one the source carried), then
/// every `new_parts` entry in path order, stored when [`is_stored_part`].
///
/// `carried` are the `paged/` parts the IDML half already holds (a rewrite
/// copies its source's through); the manifest's parts index covers them
/// and `new_parts` alike. The caller leaves out of the IDML half the
/// source's manifest and every part `new_parts` replaces, so no name is
/// written twice.
pub fn write_container_parts<S: PartSink + ?Sized>(
    sink: &mut S,
    existing_manifest: Option<&[u8]>,
    fields: &ManifestFields<'_>,
    carried: &BTreeMap<&str, &[u8]>,
    new_parts: &BTreeMap<&str, &[u8]>,
) -> ZipResult<()> {
    let mut held = carried.clone();
    held.extend(new_parts.iter().map(|(path, body)| (*path, *body)));
    let manifest = build_manifest(existing_manifest, fields, parts_index(&held));
    sink.put_part(MANIFEST_NAME, &manifest, false)?;
    for (path, body) in new_parts {
        sink.put_part(path, body, is_stored_part(path))?;
    }
    Ok(())
}

fn xml(body: &str) -> String {
    format!("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n{body}")
}

fn empty_pkg(tag: &str) -> String {
    xml(&format!(
        "<idPkg:{tag} xmlns:idPkg=\"{NS}\" DOMVersion=\"20.0\"/>"
    ))
}

fn container() -> String {
    xml(
        "<container xmlns=\"urn:oasis:names:tc:opendocument:xmlns:container\" version=\"1.0\">\
<rootfiles><rootfile full-path=\"designmap.xml\" media-type=\"text/xml\"/></rootfiles></container>",
    )
}

fn graphic() -> String {
    xml(&format!(
        "<idPkg:Graphic xmlns:idPkg=\"{NS}\" DOMVersion=\"20.0\">\
<Color Self=\"Color/Black\" Model=\"Process\" Space=\"CMYK\" ColorValue=\"0 0 0 100\" Name=\"Black\"/>\
<Swatch Self=\"Swatch/None\" Name=\"None\"/></idPkg:Graphic>"
    ))
}

fn styles() -> String {
    xml(&format!(
        "<idPkg:Styles xmlns:idPkg=\"{NS}\" DOMVersion=\"20.0\">\
<RootCharacterStyleGroup Self=\"rcs\">\
<CharacterStyle Self=\"CharacterStyle/$ID/[No character style]\" Name=\"$ID/[No character style]\"/>\
</RootCharacterStyleGroup>\
<RootParagraphStyleGroup Self=\"rps\">\
<ParagraphStyle Self=\"ParagraphStyle/$ID/[No paragraph style]\" Name=\"$ID/[No paragraph style]\"/>\
</RootParagraphStyleGroup></idPkg:Styles>"
    ))
}

fn backing() -> String {
    xml(&format!(
        "<idPkg:BackingStory xmlns:idPkg=\"{NS}\" DOMVersion=\"20.0\">\
<XmlStory Self=\"backing\"/></idPkg:BackingStory>"
    ))
}

use paged_fmt::xml::escape_attr;
fn designmap(name: &str) -> String {
    xml(&format!(
        "<?aid style=\"50\" type=\"document\" readerVersion=\"6.0\" featureSet=\"257\" product=\"20.0(32)\"?>\n\
<Document xmlns:idPkg=\"{NS}\" DOMVersion=\"20.0\" Self=\"d\" StoryList=\"\" Name=\"{}\">\n\
<idPkg:Graphic src=\"Resources/Graphic.xml\"/>\n\
<idPkg:Fonts src=\"Resources/Fonts.xml\"/>\n\
<idPkg:Styles src=\"Resources/Styles.xml\"/>\n\
<idPkg:Preferences src=\"Resources/Preferences.xml\"/>\n\
<idPkg:MasterSpread src=\"MasterSpreads/MasterSpread_um.xml\"/>\n\
<idPkg:Spread src=\"Spreads/Spread_us.xml\"/>\n\
<idPkg:BackingStory src=\"XML/BackingStory.xml\"/>\n\
</Document>",
        escape_attr(name)
    ))
}

fn master_spread(bounds: &str) -> String {
    xml(&format!(
        "<idPkg:MasterSpread xmlns:idPkg=\"{NS}\" DOMVersion=\"20.0\">\
<MasterSpread Self=\"um\" Name=\"A\">\
<Page Self=\"ump\" Name=\"A\" GeometricBounds=\"{bounds}\" ItemTransform=\"1 0 0 1 0 0\"/>\
</MasterSpread></idPkg:MasterSpread>"
    ))
}

fn spread(bounds: &str) -> String {
    xml(&format!(
        "<idPkg:Spread xmlns:idPkg=\"{NS}\" DOMVersion=\"20.0\">\n\
<Spread Self=\"us\" PageCount=\"1\" BindingLocation=\"0\" ItemTransform=\"1 0 0 1 0 0\">\n\
<Page Self=\"usp\" Name=\"1\" GeometricBounds=\"{bounds}\" ItemTransform=\"1 0 0 1 0 0\" AppliedMaster=\"um\"/>\n\
</Spread></idPkg:Spread>"
    ))
}

/// The most a container entry may unpack to: a bound against a zip bomb.
const MAX_ENTRY_BYTES: u64 = 2 << 30;

/// Read a `.paged` container's native document: the model part and the image
/// parts it names. The reverse of [`wrap_document`]; the one reader, so a
/// module that needs the model (an exporter that diffs against it) does not
/// spell the part paths out. `Err` says why the container does not read.
pub fn read_document(paged: &[u8]) -> Result<Document, String> {
    let wanted =
        |name: &str| name == crate::DOCUMENT_PGM_PATH || crate::blob_name_of(name).is_some();
    let mut model = None;
    let mut blobs = std::collections::HashMap::new();
    for (name, bytes) in read_entries(paged, wanted)? {
        match crate::blob_name_of(&name) {
            _ if name == crate::DOCUMENT_PGM_PATH => model = Some(bytes),
            Some(blob) => {
                blobs.insert(blob.to_string(), bytes.into());
            }
            None => {}
        }
    }
    let model = model.ok_or("the document has no native model part")?;
    crate::from_parts(&model, blobs).map_err(|e| e.to_string())
}

/// A `.paged` container's parts whose path starts with `prefix` (a module's
/// namespace), by path; empty when the container does not read.
pub fn parts_below(paged: &[u8], prefix: &str) -> crate::BlobParts {
    read_entries(paged, |name| name.starts_with(prefix))
        .unwrap_or_default()
        .into_iter()
        .map(|(name, bytes)| (name, bytes.into()))
        .collect()
}

/// The container's entries `wanted` takes, in its order.
fn read_entries(
    paged: &[u8],
    wanted: impl Fn(&str) -> bool,
) -> Result<Vec<(String, Vec<u8>)>, String> {
    use std::io::Read;

    let mut archive = zip::ZipArchive::new(Cursor::new(paged)).map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    for i in 0..archive.len() {
        let entry = archive.by_index(i).map_err(|e| e.to_string())?;
        if entry.is_dir() {
            continue;
        }
        let name = entry.name().map_err(|e| e.to_string())?.into_owned();
        if !wanted(&name) {
            continue;
        }
        let mut bytes = Vec::new();
        entry
            .take(MAX_ENTRY_BYTES + 1)
            .read_to_end(&mut bytes)
            .map_err(|e| e.to_string())?;
        if bytes.len() as u64 > MAX_ENTRY_BYTES {
            return Err(format!(
                "the part {name} holds more than the {MAX_ENTRY_BYTES} bytes one part may"
            ));
        }
        out.push((name, bytes));
    }
    Ok(out)
}

/// Wrap `doc` in the `.paged` container. `name` is the document name the
/// fallback designmap carries; `fallback_width_pt` x `fallback_height_pt`
/// size its one fallback page.
pub fn wrap_document(
    doc: &Document,
    name: &str,
    fallback_width_pt: f32,
    fallback_height_pt: f32,
) -> Result<Vec<u8>, serde_json::Error> {
    wrap_document_with_parts(
        doc,
        name,
        fallback_width_pt,
        fallback_height_pt,
        &crate::BlobParts::new(),
    )
}

/// [`wrap_document`] with more container parts: `parts` by full path, each
/// under `paged/` (engine ADR 1027 — the media a movie or sound frame
/// names, under `paged/core/media/`). A path outside `paged/` is left out,
/// and the model part and its image blobs win over a part of the same
/// path.
///
/// The container is the format's like any other: `mimetype` first and
/// stored, the fallback skeleton, then [`write_container_parts`] — the
/// manifest (with no protocol: no session saved it), the model part, its
/// blobs and `parts`.
pub fn wrap_document_with_parts(
    doc: &Document,
    name: &str,
    fallback_width_pt: f32,
    fallback_height_pt: f32,
    parts: &crate::BlobParts,
) -> Result<Vec<u8>, serde_json::Error> {
    let (pgm, blobs) = crate::to_parts(doc)?;
    // InDesign's GeometricBounds order is "y0 x0 y1 x1".
    let bounds = format!("0 0 {fallback_height_pt} {fallback_width_pt}");
    let skeleton = [
        ("designmap.xml", designmap(name)),
        ("META-INF/container.xml", container()),
        ("Resources/Graphic.xml", graphic()),
        ("Resources/Fonts.xml", empty_pkg("Fonts")),
        ("Resources/Styles.xml", styles()),
        ("Resources/Preferences.xml", empty_pkg("Preferences")),
        ("MasterSpreads/MasterSpread_um.xml", master_spread(&bounds)),
        ("Spreads/Spread_us.xml", spread(&bounds)),
        ("XML/BackingStory.xml", backing()),
    ];

    // mimetype first + STORED (OCF convention): the sniff keys on it.
    let mut zip = paged_ocf::OcfZip::new(MIMETYPE.as_bytes()).map_err(zip_error)?;
    for (path, body) in &skeleton {
        zip.deflated(path, body.as_bytes()).map_err(zip_error)?;
    }
    let mut own: BTreeMap<&str, &[u8]> = parts
        .iter()
        .filter(|(path, _)| path.starts_with(PAGED_PREFIX))
        .map(|(path, bytes)| (path.as_str(), &bytes[..]))
        .collect();
    own.extend(
        blobs
            .iter()
            .map(|(path, bytes)| (path.as_str(), &bytes[..])),
    );
    // The native model part: what the load path actually uses.
    own.insert(crate::DOCUMENT_PGM_PATH, &pgm);
    let idml_parts_hash =
        hash_idml_parts(skeleton.iter().map(|(path, body)| (*path, body.as_bytes())));
    let fields = ManifestFields {
        paged_protocol: None,
        idml_parts_hash: &idml_parts_hash,
        dom_version: SKELETON_DOM_VERSION,
    };
    write_container_parts(&mut zip, None, &fields, &BTreeMap::new(), &own).map_err(zip_error)?;
    zip.finish().map_err(zip_error)
}

/// An in-memory ZIP write that failed, in the error type the wrappers
/// return (it does not happen: nothing is read and the sink is a vector).
fn zip_error(e: ZipError) -> serde_json::Error {
    serde::ser::Error::custom(e)
}
