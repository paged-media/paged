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

//! The sandbox of an [`App`](super::App): native folders mounted at sandbox
//! paths, each read-only or read-write.

use std::path::{Path, PathBuf};

use paged_host_api::{
    DirEntry, DirFs, EntryKind, FileStat, HostError, HostErrorKind, SandboxFs, VPath,
};
use serde::{Deserialize, Serialize};

/// One native folder at a sandbox path.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Mount {
    /// Where the folder appears in the sandbox.
    pub at: VPath,
    /// The native folder.
    pub dir: PathBuf,
    /// Whether scripts may write below it.
    #[serde(default)]
    pub writable: bool,
}

impl Mount {
    /// `VPATH=DIR`, the command line's spelling (`--mount`, `--mount-read-only`).
    pub fn parse(spec: &str, writable: bool) -> Result<Mount, HostError> {
        let (at, dir) = spec.split_once('=').ok_or_else(|| {
            HostError::new(
                HostErrorKind::Invalid,
                format!("a mount is VPATH=DIR (a sandbox path, a folder), got {spec:?}"),
            )
        })?;
        Ok(Mount {
            at: VPath::parse(at.trim())?,
            dir: PathBuf::from(dir.trim()),
            writable,
        })
    }
}

/// A [`SandboxFs`] over mounts: the longest mount above a path serves it; a
/// path no mount holds does not exist, and a write below a read-only mount
/// is denied. The mount points themselves list as folders.
#[derive(Debug, Clone, Default)]
pub struct MountFs {
    mounts: Vec<(Mount, DirFs)>,
}

impl MountFs {
    pub fn new(mounts: Vec<Mount>) -> MountFs {
        let mut mounts: Vec<(Mount, DirFs)> = mounts
            .into_iter()
            .map(|m| {
                let fs = DirFs::new(m.dir.clone());
                (m, fs)
            })
            .collect();
        // Longest first, so the first match is the deepest mount.
        mounts.sort_by_key(|(m, _)| std::cmp::Reverse(m.at.segments().count()));
        MountFs { mounts }
    }

    /// The mounts, deepest first.
    pub fn mounts(&self) -> impl Iterator<Item = &Mount> {
        self.mounts.iter().map(|(m, _)| m)
    }

    /// The mount that serves `path` and the path below it.
    fn serve(&self, path: &VPath) -> Option<(&Mount, &DirFs, VPath)> {
        self.mounts.iter().find_map(|(m, fs)| {
            let below = below(&m.at, path)?;
            Some((m, fs, below))
        })
    }

    fn no_mount(path: &VPath) -> HostError {
        HostError::new(
            HostErrorKind::NotFound,
            format!("{path} is outside every folder the sandbox mounts"),
        )
    }

    fn writable_serve(&self, path: &VPath) -> Result<(&DirFs, VPath), HostError> {
        let (mount, fs, below) = self.serve(path).ok_or_else(|| MountFs::no_mount(path))?;
        if !mount.writable {
            return Err(HostError::new(
                HostErrorKind::Denied,
                format!("{path} is in the read-only mount {}", mount.at),
            ));
        }
        Ok((fs, below))
    }

    /// The native path of `path`, to read: refused when a link takes it
    /// out of its mount's folder (engine ADR 1366).
    pub fn native(&self, path: &VPath) -> Result<PathBuf, HostError> {
        let (_, fs, below) = self.serve(path).ok_or_else(|| MountFs::no_mount(path))?;
        fs.confined(&below)
    }

    /// The native path of `path`, to write: refused below a read-only mount,
    /// and when a link takes it out of its mount's folder.
    pub fn native_writable(&self, path: &VPath) -> Result<PathBuf, HostError> {
        let (fs, below) = self.writable_serve(path)?;
        fs.confined(&below)
    }

    /// The sandbox path of a native one, when a mount holds it.
    pub fn virtual_path(&self, native: &Path) -> Option<VPath> {
        let native = absolute(native);
        self.mounts.iter().find_map(|(m, _)| {
            // A folder reached through a symbolic link holds the files the
            // link leads to (macOS's `/var` is `/private/var`).
            let rest = native
                .strip_prefix(absolute(&m.dir))
                .ok()
                .map(Path::to_path_buf)
                .or_else(|| {
                    let real = m.dir.canonicalize().ok()?;
                    native.strip_prefix(real).ok().map(Path::to_path_buf)
                })?;
            let mut out = m.at.clone();
            for part in rest.components() {
                out = out.join(&part.as_os_str().to_string_lossy()).ok()?;
            }
            Some(out)
        })
    }

    /// The mount points directly below `dir`, as folders.
    fn mount_points_in(&self, dir: &VPath) -> Vec<DirEntry> {
        self.mounts
            .iter()
            .filter_map(|(m, _)| {
                let below = below(dir, &m.at)?;
                let first = below.segments().next()?.to_string();
                Some(DirEntry {
                    name: first,
                    kind: EntryKind::Dir,
                })
            })
            .collect()
    }
}

/// `path` relative to `root` (as an absolute sandbox path), when `root` holds
/// it.
fn below(root: &VPath, path: &VPath) -> Option<VPath> {
    let mut rest = path.segments();
    for segment in root.segments() {
        if rest.next() != Some(segment) {
            return None;
        }
    }
    let tail: Vec<&str> = rest.collect();
    VPath::parse(&format!("/{}", tail.join("/"))).ok()
}

fn absolute(path: &Path) -> PathBuf {
    std::path::absolute(path).unwrap_or_else(|_| path.to_path_buf())
}

impl SandboxFs for MountFs {
    fn read(&self, path: &VPath) -> Result<Vec<u8>, HostError> {
        let (_, fs, below) = self.serve(path).ok_or_else(|| MountFs::no_mount(path))?;
        fs.read(&below)
    }

    fn write(&mut self, path: &VPath, bytes: &[u8]) -> Result<(), HostError> {
        let (fs, below) = self.writable_serve(path)?;
        fs.clone().write(&below, bytes)
    }

    fn list(&self, dir: &VPath) -> Result<Vec<DirEntry>, HostError> {
        let mut out = match self.serve(dir) {
            Some((_, fs, below)) => fs.list(&below)?,
            None => Vec::new(),
        };
        let points = self.mount_points_in(dir);
        if out.is_empty() && points.is_empty() && self.serve(dir).is_none() {
            return Err(MountFs::no_mount(dir));
        }
        for p in points {
            if !out.iter().any(|e| e.name == p.name) {
                out.push(p);
            }
        }
        out.sort_by(|a, b| a.name.cmp(&b.name));
        Ok(out)
    }

    fn exists(&self, path: &VPath) -> bool {
        match self.serve(path) {
            Some((_, fs, below)) => fs.exists(&below),
            None => !self.mount_points_in(path).is_empty(),
        }
    }

    fn remove(&mut self, path: &VPath) -> Result<(), HostError> {
        let (fs, below) = self.writable_serve(path)?;
        fs.clone().remove(&below)
    }

    fn rename(&mut self, from: &VPath, to: &VPath) -> Result<(), HostError> {
        let source = self.native_writable(from)?;
        let target = self.native_writable(to)?;
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| HostError::new(HostErrorKind::Io, format!("{to}: {e}")))?;
        }
        std::fs::rename(source, target)
            .map_err(|e| HostError::new(HostErrorKind::Io, format!("{from}: {e}")))
    }

    fn mkdir(&mut self, path: &VPath) -> Result<(), HostError> {
        let (fs, below) = self.writable_serve(path)?;
        fs.clone().mkdir(&below)
    }

    fn stat(&self, path: &VPath) -> Result<FileStat, HostError> {
        match self.serve(path) {
            Some((_, fs, below)) => fs.stat(&below),
            None if !self.mount_points_in(path).is_empty() => Ok(FileStat {
                kind: EntryKind::Dir,
                size: 0,
                modified_ms: None,
            }),
            None => Err(MountFs::no_mount(path)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn p(s: &str) -> VPath {
        VPath::parse(s).unwrap()
    }

    #[test]
    fn mounts_map_paths_and_guard_writes() {
        let templates = tempfile::tempdir().unwrap();
        let out = tempfile::tempdir().unwrap();
        std::fs::write(templates.path().join("a.idml"), b"idml").unwrap();
        let mut fs = MountFs::new(vec![
            Mount::parse(&format!("/templates={}", templates.path().display()), false).unwrap(),
            Mount::parse(&format!("/out={}", out.path().display()), true).unwrap(),
        ]);
        assert_eq!(fs.read(&p("/templates/a.idml")).unwrap(), b"idml");
        assert_eq!(
            fs.write(&p("/templates/b.idml"), b"x").unwrap_err().kind,
            HostErrorKind::Denied
        );
        fs.write(&p("/out/sub/b.pdf"), b"pdf").unwrap();
        assert_eq!(std::fs::read(out.path().join("sub/b.pdf")).unwrap(), b"pdf");
        assert_eq!(
            fs.read(&p("/elsewhere/c")).unwrap_err().kind,
            HostErrorKind::NotFound
        );
        let root: Vec<String> = fs
            .list(&VPath::root())
            .unwrap()
            .into_iter()
            .map(|e| e.name)
            .collect();
        assert_eq!(root, vec!["out", "templates"]);
        assert_eq!(
            fs.virtual_path(&out.path().join("sub/b.pdf")),
            Some(p("/out/sub/b.pdf"))
        );
        assert_eq!(fs.virtual_path(Path::new("/nowhere/x")), None);
        assert!(Mount::parse("templates", false).is_err());
        assert!(Mount::parse("relative=x", false).is_err());
    }

    #[test]
    fn the_deepest_mount_serves() {
        let a = tempfile::tempdir().unwrap();
        let b = tempfile::tempdir().unwrap();
        std::fs::write(b.path().join("f"), b"deep").unwrap();
        let fs = MountFs::new(vec![
            Mount {
                at: p("/"),
                dir: a.path().into(),
                writable: true,
            },
            Mount {
                at: p("/deep"),
                dir: b.path().into(),
                writable: false,
            },
        ]);
        assert_eq!(fs.read(&p("/deep/f")).unwrap(), b"deep");
        assert_eq!(
            fs.native_writable(&p("/deep/g")).unwrap_err().kind,
            HostErrorKind::Denied
        );
        assert_eq!(fs.native(&p("/x")).unwrap(), a.path().join("x"));
    }
}
