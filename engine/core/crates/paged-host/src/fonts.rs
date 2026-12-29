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

//! One lazy, shared font registry (engine ADR 1331).
//!
//! A document asks for faces by family and style; the registry answers from
//! its sources, in order: the document's own `Document fonts/` folder, the
//! folders the options name (a configuration home's `fonts/` among them),
//! then the system's font folders. Nothing is read until a document asks:
//! a folder is indexed (each face's names, weight and slant, read from its
//! `name`, `OS/2` and `fvar` tables alone) the first time a lookup reaches
//! it, and a face's file is read the first time a document is set in it.
//!
//! **Shared.** One registry serves the process ([`shared`]): every document
//! of every application host reads a face through it, so a face is one
//! buffer however many documents use it (engine ADR 1318), and a folder is
//! indexed once. An index is kept while its folder's modification time
//! holds (the system's folders are indexed once a process); a face's bytes
//! while its file's.
//!
//! The faces the open's options register (`fonts`, `fontFamily`, `font`)
//! stay registered eagerly, as before; their bytes go through the same
//! shared buffers ([`FontRegistry::intern`]).
//!
//! **Kept between processes** (engine ADR 1365). The system's index is
//! written to a cache file ([`default_index_cache`]) keyed by each font
//! file's path, modification time and size. A process that starts walks
//! the system's folders (names and file metadata only) and reads the
//! naming tables of only the files that are new or changed since; a file
//! gone is gone from the index. The faces, and their order, are those a
//! scan without the cache finds, so what a document reports missing does
//! not change. A cache that does not read is ignored and written anew.

use std::collections::HashMap;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

use bytes::Bytes;
pub use paged_host_api::{DocumentFont, FontOrigin, FontStatus};
use serde::{Deserialize, Serialize};

/// The folder beside a document whose faces serve that document alone, as
/// a package writes it ([`crate::package::FONTS_DIR`]).
pub const DOCUMENT_FONTS: &str = crate::package::FONTS_DIR;

/// One face of a font file, as the index knows it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct IndexedFace {
    pub path: PathBuf,
    /// The face's index in a collection (`0` in a single-face file).
    pub index: u32,
    /// Its family names: typographic and legacy, every language.
    pub families: Vec<String>,
    /// Its style names (typographic and legacy subfamily).
    pub styles: Vec<String>,
    pub postscript_name: Option<String>,
    /// The weights it sets: its `wght` axis, or its one weight.
    pub weight: (f32, f32),
    pub italic: bool,
}

impl IndexedFace {
    /// Whether the face is of `family` (case-insensitive).
    pub fn is_family(&self, family: &str) -> bool {
        let family = family.trim().to_lowercase();
        self.families.iter().any(|f| f.to_lowercase() == family)
    }

    /// Whether the face sets `style` as asked: by its own style name, or a
    /// weight it covers with the slant it has.
    pub fn supplies(&self, style: Option<&str>) -> bool {
        let style = style.map(str::trim).filter(|s| !s.is_empty());
        if let Some(s) = style {
            if self.styles.iter().any(|n| n.eq_ignore_ascii_case(s)) {
                return true;
            }
        }
        let w = paged_renderer::asset::style_weight(style);
        wants_italic(style) == self.italic && w >= self.weight.0 - 0.5 && w <= self.weight.1 + 0.5
    }
}

fn wants_italic(style: Option<&str>) -> bool {
    style.is_some_and(|s| {
        let lower = s.to_ascii_lowercase();
        lower.contains("italic") || lower.contains("oblique")
    })
}

/// The face of `family` that best sets `style` among `faces`: the one that
/// supplies it, else the nearest weight with the asked slant, else the
/// nearest weight.
pub fn pick<'a>(
    faces: impl IntoIterator<Item = &'a IndexedFace>,
    family: &str,
    style: Option<&str>,
) -> Option<&'a IndexedFace> {
    let of: Vec<&IndexedFace> = faces.into_iter().filter(|f| f.is_family(family)).collect();
    if of.is_empty() {
        return None;
    }
    if let Some(f) = of.iter().find(|f| f.supplies(style)) {
        return Some(f);
    }
    let w = paged_renderer::asset::style_weight(style.map(str::trim).filter(|s| !s.is_empty()));
    let distance = |f: &&IndexedFace| {
        let (lo, hi) = f.weight;
        if w < lo {
            lo - w
        } else if w > hi {
            w - hi
        } else {
            0.0
        }
    };
    let italic = wants_italic(style);
    let nearest = |list: &[&'a IndexedFace]| {
        list.iter()
            .copied()
            .min_by(|a, b| distance(a).total_cmp(&distance(b)))
    };
    let slanted: Vec<&IndexedFace> = of.iter().copied().filter(|f| f.italic == italic).collect();
    nearest(&slanted).or_else(|| nearest(&of))
}

/// The system's font folders on this platform, those that exist.
pub fn system_font_folders() -> Vec<PathBuf> {
    let home = std::env::var_os("HOME").map(PathBuf::from);
    let mut out: Vec<PathBuf> = Vec::new();
    if cfg!(target_os = "macos") {
        out.extend(
            [
                "/System/Library/Fonts",
                "/System/Library/Fonts/Supplemental",
                "/Library/Fonts",
            ]
            .map(PathBuf::from),
        );
        out.extend(home.map(|h| h.join("Library/Fonts")));
    } else if cfg!(windows) {
        if let Some(windir) = std::env::var_os("WINDIR") {
            out.push(PathBuf::from(windir).join("Fonts"));
        }
        if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            out.push(PathBuf::from(local).join("Microsoft/Windows/Fonts"));
        }
    } else {
        out.extend(["/usr/share/fonts", "/usr/local/share/fonts"].map(PathBuf::from));
        match std::env::var_os("XDG_DATA_HOME") {
            Some(data) => out.push(PathBuf::from(data).join("fonts")),
            None => out.extend(home.as_ref().map(|h| h.join(".local/share/fonts"))),
        }
        out.extend(home.map(|h| h.join(".fonts")));
    }
    out.retain(|p| p.is_dir());
    out
}

/// The environment variable that names the system index's cache file;
/// `off` keeps no cache.
pub const FONT_INDEX_CACHE_ENV: &str = "PAGED_FONT_INDEX_CACHE";

/// Where the system's font index is kept between processes:
/// `$PAGED_FONT_INDEX_CACHE`, else `paged/font-index-v1.json` in the
/// platform's cache folder (`~/Library/Caches` on macOS, `%LOCALAPPDATA%`
/// on Windows, `$XDG_CACHE_HOME` or `~/.cache` elsewhere). None when the
/// variable says `off` or no cache folder is known.
pub fn default_index_cache() -> Option<PathBuf> {
    match std::env::var_os(FONT_INDEX_CACHE_ENV) {
        Some(v) if v == "off" => return None,
        Some(v) if !v.is_empty() => return Some(PathBuf::from(v)),
        _ => {}
    }
    let home = std::env::var_os("HOME").map(PathBuf::from);
    let base = if cfg!(target_os = "macos") {
        home.map(|h| h.join("Library/Caches"))
    } else if cfg!(windows) {
        std::env::var_os("LOCALAPPDATA").map(PathBuf::from)
    } else {
        std::env::var_os("XDG_CACHE_HOME")
            .map(PathBuf::from)
            .or_else(|| home.map(|h| h.join(".cache")))
    };
    base.map(|b| b.join("paged").join("font-index-v1.json"))
}

/// What the cache file holds: each font file's faces, as of its
/// modification time and size.
#[derive(Debug, Default, Serialize, Deserialize)]
struct IndexCache {
    version: u32,
    files: Vec<CachedFile>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct CachedFile {
    path: PathBuf,
    /// Nanoseconds since the Unix epoch.
    modified: u128,
    size: u64,
    faces: Vec<IndexedFace>,
}

const INDEX_CACHE_VERSION: u32 = 1;

/// A file's modification time (nanoseconds since the Unix epoch) and size.
fn file_stamp(path: &Path) -> Option<FileStamp> {
    let meta = std::fs::metadata(path).ok()?;
    let modified = meta.modified().ok()?.duration_since(UNIX_EPOCH).ok()?;
    Some((modified.as_nanos(), meta.len()))
}

fn read_index_cache(path: &Path) -> HashMap<PathBuf, CachedFile> {
    let Ok(bytes) = std::fs::read(path) else {
        return HashMap::new();
    };
    match serde_json::from_slice::<IndexCache>(&bytes) {
        Ok(cache) if cache.version == INDEX_CACHE_VERSION => cache
            .files
            .into_iter()
            .map(|f| (f.path.clone(), f))
            .collect(),
        _ => HashMap::new(),
    }
}

/// Write the cache whole, through a file of this process's own that is
/// renamed over it: a reader sees the old cache or the new, never half.
fn write_index_cache(path: &Path, files: Vec<CachedFile>) {
    let cache = IndexCache {
        version: INDEX_CACHE_VERSION,
        files,
    };
    let Ok(json) = serde_json::to_vec(&cache) else {
        return;
    };
    if let Some(dir) = path.parent() {
        if std::fs::create_dir_all(dir).is_err() {
            return;
        }
    }
    let mut tmp = path.as_os_str().to_owned();
    tmp.push(format!(".{}.tmp", std::process::id()));
    let tmp = PathBuf::from(tmp);
    if std::fs::write(&tmp, json).is_ok() && std::fs::rename(&tmp, path).is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
}

/// Where one document's faces come from, in the order they are asked.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct FontSources {
    /// The document's own `Document fonts/` folder.
    pub document: Option<PathBuf>,
    /// The folders the options name.
    pub folders: Vec<PathBuf>,
    /// The system's font folders after them.
    pub system: bool,
}

impl FontSources {
    /// The sources of the document at `doc` (none for a document with no
    /// file) opened with `opts`.
    pub fn for_document(doc: Option<&Path>, opts: &crate::OpenOptions) -> FontSources {
        let document = doc
            .and_then(Path::parent)
            .map(|dir| {
                if dir.as_os_str().is_empty() {
                    Path::new(".")
                } else {
                    dir
                }
            })
            .map(|dir| dir.join(DOCUMENT_FONTS))
            .filter(|d| d.is_dir());
        FontSources {
            document,
            folders: opts.font_folders.clone(),
            system: !opts.no_system_fonts,
        }
    }
}

/// A face a lookup found, and where.
#[derive(Debug, Clone, PartialEq)]
pub struct Found {
    pub face: IndexedFace,
    pub origin: FontOrigin,
}

/// An index of one folder's faces, as of the folder's modification time.
#[derive(Debug)]
struct FolderIndex {
    modified: Option<SystemTime>,
    faces: Arc<Vec<IndexedFace>>,
}

/// See the module documentation.
#[derive(Debug, Default)]
pub struct FontRegistry {
    folders: Mutex<HashMap<PathBuf, FolderIndex>>,
    system: OnceLock<Arc<Vec<IndexedFace>>>,
    /// The system's folders, when not the platform's (a test's).
    system_folders: Option<Vec<PathBuf>>,
    /// Where the system's index is kept between processes.
    index_cache: Option<PathBuf>,
    /// Font files whose naming tables this registry has read.
    files_read: AtomicUsize,
    faces: Mutex<HashMap<PathBuf, (Option<SystemTime>, Bytes)>>,
    /// Who each file the options register (`fonts`) says it is, with the
    /// file's stamp then; `None`, no font.
    named: Mutex<HashMap<PathBuf, (FileStamp, Option<FaceName>)>>,
}

/// A file's modification time, in nanoseconds, and its size.
type FileStamp = (u128, u64);
/// A face's family and, when it is not the upright one, its style.
type FaceName = (String, Option<String>);

/// The registry every document of this process reads its faces through.
pub fn shared() -> &'static FontRegistry {
    static SHARED: OnceLock<FontRegistry> = OnceLock::new();
    SHARED.get_or_init(|| FontRegistry {
        index_cache: default_index_cache(),
        ..FontRegistry::default()
    })
}

fn modified(path: &Path) -> Option<SystemTime> {
    std::fs::metadata(path).and_then(|m| m.modified()).ok()
}

impl FontRegistry {
    /// A registry of its own whose system folders are `folders` (a test's
    /// stand-in for the platform's).
    pub fn with_system_folders(folders: Vec<PathBuf>) -> FontRegistry {
        FontRegistry {
            system_folders: Some(folders),
            ..FontRegistry::default()
        }
    }

    /// The registry, its system index kept in the cache file `path`.
    pub fn with_index_cache(self, path: PathBuf) -> FontRegistry {
        FontRegistry {
            index_cache: Some(path),
            ..self
        }
    }

    /// How many font files' naming tables this registry has read.
    pub fn files_read(&self) -> usize {
        self.files_read.load(Ordering::Relaxed)
    }

    fn index_counted(&self, path: &Path) -> Vec<IndexedFace> {
        self.files_read.fetch_add(1, Ordering::Relaxed);
        index_file(path)
    }

    /// The faces of the folder `dir` (one level deep), indexed now or
    /// earlier while the folder has not changed since.
    pub fn folder(&self, dir: &Path) -> Arc<Vec<IndexedFace>> {
        let stamp = modified(dir);
        let mut folders = self.folders.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(index) = folders.get(dir) {
            if index.modified == stamp {
                return index.faces.clone();
            }
        }
        let faces: Arc<Vec<IndexedFace>> = Arc::new(
            font_files(dir, 1)
                .iter()
                .flat_map(|f| self.index_counted(f))
                .collect(),
        );
        folders.insert(
            dir.to_path_buf(),
            FolderIndex {
                modified: stamp,
                faces: faces.clone(),
            },
        );
        faces
    }

    /// The faces of the system's font folders (their subfolders included),
    /// indexed once a process, through the cache file when there is one.
    pub fn system(&self) -> Arc<Vec<IndexedFace>> {
        self.system
            .get_or_init(|| {
                let folders = self
                    .system_folders
                    .clone()
                    .unwrap_or_else(system_font_folders);
                let files: Vec<PathBuf> =
                    folders.iter().flat_map(|dir| font_files(dir, 4)).collect();
                Arc::new(self.index_system(&files))
            })
            .clone()
    }

    /// The faces of `files`, in order: a file the cache holds at its
    /// modification time and size from the cache, any other read now; the
    /// cache is written again when it changed.
    fn index_system(&self, files: &[PathBuf]) -> Vec<IndexedFace> {
        let Some(cache) = &self.index_cache else {
            return files.iter().flat_map(|f| self.index_counted(f)).collect();
        };
        let mut held = read_index_cache(cache);
        let before = held.len();
        let mut kept = Vec::with_capacity(files.len());
        let mut out = Vec::new();
        let mut changed = false;
        for path in files {
            let stamp = file_stamp(path);
            let entry = match (held.remove(path), stamp) {
                (Some(c), Some((modified, size))) if c.modified == modified && c.size == size => c,
                _ => {
                    changed = true;
                    let (modified, size) = stamp.unwrap_or_default();
                    CachedFile {
                        path: path.clone(),
                        modified,
                        size,
                        faces: self.index_counted(path),
                    }
                }
            };
            // A face's file is the one walked, whatever the cache says.
            out.extend(entry.faces.iter().cloned().map(|mut f| {
                f.path = path.clone();
                f
            }));
            kept.push(entry);
        }
        if changed || kept.len() != before {
            write_index_cache(cache, kept);
        }
        out
    }

    /// The face that sets `(family, style)` from `sources`, in their order.
    pub fn find(&self, sources: &FontSources, family: &str, style: Option<&str>) -> Option<Found> {
        let hit = |faces: &[IndexedFace], origin| {
            pick(faces, family, style).map(|face| Found {
                face: face.clone(),
                origin,
            })
        };
        if let Some(dir) = &sources.document {
            if let Some(found) = hit(&self.folder(dir), FontOrigin::Document) {
                return Some(found);
            }
        }
        for dir in &sources.folders {
            if let Some(found) = hit(&self.folder(dir), FontOrigin::Folder) {
                return Some(found);
            }
        }
        if sources.system {
            return hit(&self.system(), FontOrigin::System);
        }
        None
    }

    /// The bytes of the face file `path`: one buffer while the file holds.
    pub fn face_bytes(&self, path: &Path) -> Option<Bytes> {
        let stamp = modified(path);
        if let Some((at, bytes)) = self
            .faces
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(path)
        {
            if *at == stamp {
                return Some(bytes.clone());
            }
        }
        let bytes = Bytes::from(std::fs::read(path).ok()?);
        Some(self.keep(path, stamp, bytes))
    }

    /// The face in the file `path` as [`paged_canvas::font_files_from_paths`]
    /// names it, and its bytes; `None` when it is no font. The file is read
    /// and parsed once while its time and size hold.
    pub fn named_face(&self, path: &Path) -> Option<(String, Option<String>, Bytes)> {
        let stamp = file_stamp(path);
        let known = {
            let named = self.named.lock().unwrap_or_else(|e| e.into_inner());
            named
                .get(path)
                .filter(|(at, _)| Some(*at) == stamp)
                .map(|(_, name)| name.clone())
        };
        if let Some(name) = known {
            let (family, style) = name?;
            return Some((family, style, self.face_bytes(path)?));
        }
        let file = paged_canvas::font_files_from_paths(&[path.to_path_buf()]).pop();
        if let Some(stamp) = stamp {
            let name = file.as_ref().map(|f| (f.family.clone(), f.style.clone()));
            self.named
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .insert(path.to_path_buf(), (stamp, name));
        }
        let file = file?;
        let bytes = self.intern(path, file.bytes.into());
        Some((file.family, file.style, bytes))
    }

    /// The file `bytes` were read from, when they are one of the
    /// registry's buffers.
    pub fn file_of(&self, bytes: &Bytes) -> Option<PathBuf> {
        self.faces
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .iter()
            .find(|(_, (_, b))| b.as_ptr() == bytes.as_ptr() && b.len() == bytes.len())
            .map(|(path, _)| path.clone())
    }

    /// `bytes`, read from `path`, as the registry's one buffer of that
    /// file: the one it holds when the file has not changed, else these.
    pub fn intern(&self, path: &Path, bytes: Bytes) -> Bytes {
        let stamp = modified(path);
        if let Some((at, held)) = self
            .faces
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(path)
        {
            if *at == stamp && *held == bytes {
                return held.clone();
            }
        }
        self.keep(path, stamp, bytes)
    }

    fn keep(&self, path: &Path, stamp: Option<SystemTime>, bytes: Bytes) -> Bytes {
        self.faces
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(path.to_path_buf(), (stamp, bytes.clone()));
        bytes
    }

    /// How many face files the registry holds, and their bytes.
    pub fn held(&self) -> (usize, usize) {
        let faces = self.faces.lock().unwrap_or_else(|e| e.into_inner());
        (faces.len(), faces.values().map(|(_, b)| b.len()).sum())
    }
}

/// Every face of the font files under `dir`, `depth` levels deep, in name
/// order.
#[cfg(test)]
fn index_folder(dir: &Path, depth: u32) -> Vec<IndexedFace> {
    font_files(dir, depth)
        .iter()
        .flat_map(|f| index_file(f))
        .collect()
}

/// The font files under `dir`, `depth` levels deep, in name order: the
/// order the index lists their faces in.
fn font_files(dir: &Path, depth: u32) -> Vec<PathBuf> {
    let Ok(read) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut entries: Vec<PathBuf> = read.filter_map(|e| e.ok().map(|e| e.path())).collect();
    entries.sort();
    let mut out = Vec::new();
    for path in entries {
        if path.is_dir() {
            if depth > 1 {
                out.extend(font_files(&path, depth - 1));
            }
        } else if is_font_file(&path) {
            out.push(path);
        }
    }
    out
}

fn is_font_file(path: &Path) -> bool {
    let ext = crate::link::extension(path);
    matches!(ext.as_str(), "ttf" | "otf" | "ttc" | "otc")
}

/// The faces of one font file, read from the tables that name them alone:
/// a collection's every face, a single face's one. Empty for a file that is
/// not an sfnt font.
pub fn index_file(path: &Path) -> Vec<IndexedFace> {
    let Ok(mut file) = std::fs::File::open(path) else {
        return Vec::new();
    };
    let mut head = [0u8; 12];
    if file.read_exact(&mut head).is_err() {
        return Vec::new();
    }
    let offsets: Vec<u32> = match &head[0..4] {
        b"ttcf" => {
            let n = u32::from_be_bytes([head[8], head[9], head[10], head[11]]).min(256);
            let mut raw = vec![0u8; 4 * n as usize];
            if file.read_exact(&mut raw).is_err() {
                return Vec::new();
            }
            raw.chunks(4)
                .map(|c| u32::from_be_bytes([c[0], c[1], c[2], c[3]]))
                .collect()
        }
        [0, 1, 0, 0] | b"OTTO" | b"true" => vec![0],
        _ => return Vec::new(),
    };
    offsets
        .into_iter()
        .enumerate()
        .filter_map(|(i, at)| read_face(&mut file, path, i as u32, at))
        .collect()
}

/// The table `tag` of the face whose directory starts at `at`, read alone.
fn read_tables(file: &mut std::fs::File, at: u32, tags: &[&[u8; 4]]) -> Vec<Option<Vec<u8>>> {
    let mut out = vec![None; tags.len()];
    let mut dir = [0u8; 12];
    if file.seek(SeekFrom::Start(u64::from(at))).is_err() || file.read_exact(&mut dir).is_err() {
        return out;
    }
    let n = u16::from_be_bytes([dir[4], dir[5]]).min(512) as usize;
    let mut records = vec![0u8; 16 * n];
    if file.read_exact(&mut records).is_err() {
        return out;
    }
    for record in records.chunks(16) {
        let Some(slot) = tags.iter().position(|t| &record[0..4] == *t) else {
            continue;
        };
        let offset = u32::from_be_bytes([record[8], record[9], record[10], record[11]]);
        let len = u32::from_be_bytes([record[12], record[13], record[14], record[15]]);
        // A name table is a few kilobytes; anything past a megabyte is not
        // one worth trusting.
        if len > 1 << 20 {
            continue;
        }
        let mut data = vec![0u8; len as usize];
        if file.seek(SeekFrom::Start(u64::from(offset))).is_ok()
            && file.read_exact(&mut data).is_ok()
        {
            out[slot] = Some(data);
        }
    }
    out
}

fn read_face(file: &mut std::fs::File, path: &Path, index: u32, at: u32) -> Option<IndexedFace> {
    let tables = read_tables(file, at, &[b"name", b"OS/2", b"fvar"]);
    let name = ttf_parser::name::Table::parse(tables[0].as_deref()?)?;
    let names_of = |id: u16| -> Vec<String> {
        let mut out: Vec<String> = Vec::new();
        for n in name.names {
            if n.name_id != id {
                continue;
            }
            if let Some(s) = n.to_string().map(|s| s.trim().to_string()) {
                if !s.is_empty() && !out.contains(&s) {
                    out.push(s);
                }
            }
        }
        out
    };
    let mut families = names_of(ttf_parser::name_id::TYPOGRAPHIC_FAMILY);
    for f in names_of(ttf_parser::name_id::FAMILY) {
        if !families.contains(&f) {
            families.push(f);
        }
    }
    if families.is_empty() {
        return None;
    }
    let mut styles = names_of(ttf_parser::name_id::TYPOGRAPHIC_SUBFAMILY);
    for s in names_of(ttf_parser::name_id::SUBFAMILY) {
        if !styles.contains(&s) {
            styles.push(s);
        }
    }
    let os2 = tables[1].as_deref().and_then(ttf_parser::os2::Table::parse);
    let static_weight = os2
        .as_ref()
        .map(|t| f32::from(t.weight().to_number()))
        .unwrap_or(400.0);
    let italic = os2.as_ref().is_some_and(|t| {
        matches!(
            t.style(),
            ttf_parser::Style::Italic | ttf_parser::Style::Oblique
        )
    }) || styles.iter().any(|s| wants_italic(Some(s)));
    let wght = ttf_parser::Tag::from_bytes(b"wght");
    let weight = tables[2]
        .as_deref()
        .and_then(ttf_parser::fvar::Table::parse)
        .and_then(|t| t.axes.into_iter().find(|a| a.tag == wght))
        .map(|a| (a.min_value, a.max_value))
        .unwrap_or((static_weight, static_weight));
    Some(IndexedFace {
        path: path.to_path_buf(),
        index,
        families,
        styles,
        postscript_name: names_of(ttf_parser::name_id::POST_SCRIPT_NAME)
            .into_iter()
            .next(),
        weight,
        italic,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn corpus_fonts() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../corpus/fonts")
    }

    #[test]
    fn a_file_is_indexed_from_its_naming_tables() {
        let faces = index_file(&corpus_fonts().join("Roboto-Bold.ttf"));
        assert_eq!(faces.len(), 1);
        let bold = &faces[0];
        assert!(bold.is_family("roboto"));
        assert_eq!(bold.weight, (700.0, 700.0));
        assert!(!bold.italic);
        assert!(bold.supplies(Some("Bold")));
        assert!(!bold.supplies(None));
        let inter = &index_file(&corpus_fonts().join("Inter.ttf"))[0];
        assert!(
            inter.weight.0 <= 100.0 && inter.weight.1 >= 900.0,
            "{inter:?}"
        );
        assert!(inter.supplies(Some("Semibold")));
        assert!(index_file(&corpus_fonts().join("OFL-inter.txt")).is_empty());
    }

    #[test]
    fn a_style_picks_its_face_then_the_nearest() {
        let faces = index_folder(&corpus_fonts(), 1);
        let face = |family, style| pick(&faces, family, style).map(|f| f.path.clone());
        let name = |p: Option<PathBuf>| {
            p.and_then(|p| p.file_name().map(|n| n.to_string_lossy().into_owned()))
        };
        assert_eq!(
            name(face("Roboto", Some("Bold"))).as_deref(),
            Some("Roboto-Bold.ttf")
        );
        assert_eq!(
            name(face("Roboto", None)).as_deref(),
            Some("Roboto-Regular.ttf")
        );
        assert_eq!(
            name(face("Roboto", Some("Italic"))).as_deref(),
            Some("Roboto-Italic.ttf")
        );
        // No Black in the folder: the nearest weight, upright.
        assert_eq!(
            name(face("Roboto", Some("Black"))).as_deref(),
            Some("Roboto-Bold.ttf")
        );
        assert_eq!(face("No Such Family", None), None);
    }

    /// Engine ADR 1365: the system's index kept in a cache file is the
    /// index a scan finds, face for face and in order; a second process
    /// reads no naming table; a changed, added or removed file is found as
    /// such; a cache that does not read is written anew.
    #[test]
    fn the_system_index_is_kept_between_processes_and_stays_true() {
        let system = tempfile::tempdir().unwrap();
        let nested = system.path().join("Supplemental");
        std::fs::create_dir(&nested).unwrap();
        for (from, to) in [
            (
                "Roboto-Regular.ttf",
                system.path().join("Roboto-Regular.ttf"),
            ),
            ("Roboto-Bold.ttf", system.path().join("Roboto-Bold.ttf")),
            ("Lora.ttf", nested.join("Lora.ttf")),
        ] {
            std::fs::copy(corpus_fonts().join(from), to).unwrap();
        }
        let cache_dir = tempfile::tempdir().unwrap();
        let cache = cache_dir.path().join("paged/font-index-v1.json");
        let fresh = || {
            FontRegistry::with_system_folders(vec![system.path().to_path_buf()])
                .with_index_cache(cache.clone())
        };
        let scan = FontRegistry::with_system_folders(vec![system.path().to_path_buf()]);
        let truth = scan.system();
        assert_eq!(truth.len(), 3);

        let first = fresh();
        assert_eq!(*first.system(), *truth, "the first process scans");
        assert_eq!(first.files_read(), 3);
        assert!(cache.is_file(), "and keeps the index");

        let second = fresh();
        assert_eq!(*second.system(), *truth, "the second reads it back");
        assert_eq!(second.files_read(), 0, "no naming table read");

        // A file changed (its size), one added, one removed.
        std::fs::copy(
            corpus_fonts().join("Roboto-Italic.ttf"),
            system.path().join("Roboto-Bold.ttf"),
        )
        .unwrap();
        std::fs::copy(corpus_fonts().join("Inter.ttf"), nested.join("Inter.ttf")).unwrap();
        std::fs::remove_file(system.path().join("Roboto-Regular.ttf")).unwrap();
        let third = fresh();
        let now = FontRegistry::with_system_folders(vec![system.path().to_path_buf()]).system();
        assert_eq!(*third.system(), *now, "what a scan finds now");
        assert_eq!(third.files_read(), 2, "the changed file and the new one");
        assert!(third
            .system()
            .iter()
            .all(|f| !f.path.ends_with("Roboto-Regular.ttf")));
        assert!(third
            .system()
            .iter()
            .any(|f| f.italic && f.is_family("Roboto")));

        // A cache that does not read is ignored, then written anew.
        std::fs::write(&cache, b"{ not json").unwrap();
        let fourth = fresh();
        assert_eq!(*fourth.system(), *now);
        assert_eq!(fourth.files_read(), 3);
        let fifth = fresh();
        assert_eq!(*fifth.system(), *now);
        assert_eq!(fifth.files_read(), 0);
    }

    #[test]
    fn sources_are_asked_in_order_and_a_face_is_one_buffer() {
        let dir = tempfile::tempdir().unwrap();
        let doc_fonts = dir.path().join(DOCUMENT_FONTS);
        std::fs::create_dir(&doc_fonts).unwrap();
        std::fs::copy(corpus_fonts().join("Lora.ttf"), doc_fonts.join("Lora.ttf")).unwrap();
        let system = tempfile::tempdir().unwrap();
        std::fs::copy(
            corpus_fonts().join("Lora.ttf"),
            system.path().join("Lora.ttf"),
        )
        .unwrap();
        std::fs::copy(
            corpus_fonts().join("Roboto-Regular.ttf"),
            system.path().join("Roboto-Regular.ttf"),
        )
        .unwrap();
        let registry = FontRegistry::with_system_folders(vec![system.path().to_path_buf()]);
        let opts = crate::OpenOptions::default();
        let sources = FontSources::for_document(Some(&dir.path().join("doc.idml")), &opts);
        assert_eq!(sources.document.as_deref(), Some(doc_fonts.as_path()));
        let lora = registry.find(&sources, "Lora", None).unwrap();
        assert_eq!(lora.origin, FontOrigin::Document);
        let roboto = registry.find(&sources, "Roboto", None).unwrap();
        assert_eq!(roboto.origin, FontOrigin::System);
        let without = FontSources {
            system: false,
            ..sources.clone()
        };
        assert_eq!(registry.find(&without, "Roboto", None), None);
        let a = registry.face_bytes(&lora.face.path).unwrap();
        let b = registry.face_bytes(&lora.face.path).unwrap();
        assert_eq!(a.as_ptr(), b.as_ptr(), "one buffer");
        let c = registry.intern(
            &lora.face.path,
            Bytes::from(std::fs::read(&lora.face.path).unwrap()),
        );
        assert_eq!(a.as_ptr(), c.as_ptr(), "an equal read is the held buffer");
        assert_eq!(registry.held().0, 1);
    }
}
