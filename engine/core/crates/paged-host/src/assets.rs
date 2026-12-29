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

//! What a document reads from disk while it builds (engine ADRs 1330,
//! 1331): [`HostAssets`] is the engine's [`AssetSource`] for one document —
//! its links found by the document's [`LinkResolution`] and read through
//! the process's link cache, its faces found by its [`FontSources`] in the
//! shared font registry.
//!
//! A link is read when a build first asks for it, which is when the
//! document is drawn (opened, rendered, exported), and the document keeps
//! its link: nothing is embedded unless asked ([`crate::links::embed`]).
//! What was read is remembered per link (the file and its modification
//! time and size), which is how a link is known to be out of date.

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::SystemTime;

use bytes::Bytes;
use paged_canvas::AssetSource;

use crate::fonts::{self, FontSources};
use crate::link::LinkResolution;

/// What identifies one state of a file: its modification time and size.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Stamp {
    pub modified: Option<SystemTime>,
    pub len: u64,
}

impl Stamp {
    /// The stamp of the file at `path`, `None` when there is none.
    pub fn of(path: &Path) -> Option<Stamp> {
        let meta = std::fs::metadata(path).ok().filter(|m| m.is_file())?;
        Some(Stamp {
            modified: meta.modified().ok(),
            len: meta.len(),
        })
    }

    /// The modification time in milliseconds since 1970.
    pub fn modified_ms(&self) -> Option<f64> {
        let since = self.modified?.duration_since(SystemTime::UNIX_EPOCH).ok()?;
        Some(since.as_millis() as f64)
    }
}

/// What a document read for a link: the file and its state then.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Served {
    pub path: PathBuf,
    pub stamp: Stamp,
}

/// The bytes of linked files this process read, by file, while the file's
/// stamp holds: a template's pictures are read once however many documents
/// draw them. Bounded: past [`LinkCache::BUDGET`] bytes the least recently
/// read files go first.
#[derive(Debug, Default)]
pub struct LinkCache {
    files: Mutex<LinkFiles>,
}

#[derive(Debug, Default)]
struct LinkFiles {
    by_path: HashMap<PathBuf, (Stamp, Bytes, u64)>,
    clock: u64,
    bytes: usize,
}

/// The link cache every document of this process reads through.
pub fn link_cache() -> &'static LinkCache {
    static SHARED: OnceLock<LinkCache> = OnceLock::new();
    SHARED.get_or_init(LinkCache::default)
}

impl LinkCache {
    /// The bytes the cache keeps at most.
    pub const BUDGET: usize = 512 << 20;

    /// The file at `path` and its stamp, from the cache while the file has
    /// not changed, else read now.
    pub fn read(&self, path: &Path) -> Option<(Bytes, Stamp)> {
        let stamp = Stamp::of(path)?;
        let mut files = self.files.lock().unwrap_or_else(|e| e.into_inner());
        files.clock += 1;
        let now = files.clock;
        if let Some((held, bytes, used)) = files.by_path.get_mut(path) {
            if *held == stamp {
                *used = now;
                return Some((bytes.clone(), stamp));
            }
        }
        drop(files);
        let bytes = Bytes::from(std::fs::read(path).ok()?);
        let mut files = self.files.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((_, old, _)) = files.by_path.remove(path) {
            files.bytes -= old.len();
        }
        files.bytes += bytes.len();
        files
            .by_path
            .insert(path.to_path_buf(), (stamp, bytes.clone(), now));
        while files.bytes > Self::BUDGET && files.by_path.len() > 1 {
            let oldest = files
                .by_path
                .iter()
                .filter(|(p, _)| p.as_path() != path)
                .min_by_key(|(_, (_, _, used))| *used)
                .map(|(p, _)| p.clone());
            let Some(oldest) = oldest else { break };
            if let Some((_, old, _)) = files.by_path.remove(&oldest) {
                files.bytes -= old.len();
            }
        }
        Some((bytes, stamp))
    }

    /// Drop the file at `path`: the next read reads it again.
    pub fn forget(&self, path: &Path) {
        let mut files = self.files.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((_, old, _)) = files.by_path.remove(path) {
            files.bytes -= old.len();
        }
    }

    /// How many files the cache holds, and their bytes.
    pub fn held(&self) -> (usize, usize) {
        let files = self.files.lock().unwrap_or_else(|e| e.into_inner());
        (files.by_path.len(), files.bytes)
    }
}

/// One document's source of links and faces. See the module documentation.
#[derive(Debug)]
pub struct HostAssets {
    links: LinkResolution,
    fonts: FontSources,
    served: Mutex<BTreeMap<String, Served>>,
}

impl HostAssets {
    pub fn new(links: LinkResolution, fonts: FontSources) -> HostAssets {
        HostAssets {
            links,
            fonts,
            served: Mutex::new(BTreeMap::new()),
        }
    }

    /// The assets of the document at `doc` (none for one with no file)
    /// opened with `opts`.
    pub fn for_document(doc: Option<&Path>, opts: &crate::OpenOptions) -> crate::Result<Self> {
        Ok(HostAssets::new(
            LinkResolution::for_document(doc, opts)?,
            FontSources::for_document(doc, opts),
        ))
    }

    /// Where links are looked for.
    pub fn links(&self) -> &LinkResolution {
        &self.links
    }

    /// Where faces are looked for.
    pub fn fonts(&self) -> &FontSources {
        &self.fonts
    }

    /// What the document read for the link `uri`, if it read it.
    pub fn served(&self, uri: &str) -> Option<Served> {
        self.served
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(uri)
            .cloned()
    }

    /// Forget what was read for the link `uri` and the cached file: the
    /// next build reads it again.
    pub fn forget(&self, uri: &str) {
        let served = self
            .served
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(uri);
        if let Some(path) = served.map(|s| s.path).or_else(|| self.links.resolve(uri)) {
            link_cache().forget(&path);
        }
    }
}

impl AssetSource for HostAssets {
    fn link(&self, uri: &str) -> Option<Bytes> {
        let path = self.links.resolve(uri)?;
        let (bytes, stamp) = link_cache().read(&path)?;
        self.served
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(uri.to_string(), Served { path, stamp });
        Some(bytes)
    }

    fn font(&self, family: &str, style: Option<&str>) -> Option<Bytes> {
        let registry = fonts::shared();
        let found = registry.find(&self.fonts, family, style)?;
        registry.face_bytes(&found.face.path)
    }

    fn cmyk_profile(&self, name: &str) -> Option<Bytes> {
        let bytes = paged_color::profiles::resolve_by_name(name)?;
        crate::open::check_cmyk_icc(&bytes).ok()?;
        Some(bytes.into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_link_is_read_once_while_its_file_holds() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a.bin");
        std::fs::write(&file, b"one").unwrap();
        let cache = LinkCache::default();
        let (a, stamp) = cache.read(&file).unwrap();
        let (b, _) = cache.read(&file).unwrap();
        assert_eq!(a.as_ptr(), b.as_ptr());
        assert_eq!(stamp.len, 3);
        std::fs::write(&file, b"three").unwrap();
        let (c, changed) = cache.read(&file).unwrap();
        assert_eq!(&c[..], b"three");
        assert_ne!(changed, stamp);
        assert_eq!(cache.held(), (1, 5));
        cache.forget(&file);
        assert_eq!(cache.held(), (0, 0));
        assert!(cache.read(&dir.path().join("none")).is_none());
    }

    #[test]
    fn the_source_reads_links_beside_the_document_and_remembers_them() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join("Links")).unwrap();
        std::fs::write(dir.path().join("Links/photo.png"), b"png").unwrap();
        let doc = dir.path().join("doc.idml");
        let assets = HostAssets::for_document(Some(&doc), &crate::OpenOptions::default()).unwrap();
        // A link of another machine: its name in the document's Links/.
        let uri = "file:/mnt/fileserver/Jobs/photo.png";
        assert_eq!(&assets.link(uri).unwrap()[..], b"png");
        let served = assets.served(uri).unwrap();
        assert_eq!(served.path, dir.path().join("Links/photo.png"));
        assert!(assets.link("file:/nowhere/absent.png").is_none());
        assert!(assets.served("file:/nowhere/absent.png").is_none());
    }
}
