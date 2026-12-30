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

//! The sandboxed file system a script sees.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::{HostError, HostErrorKind, VPath};

/// A file or a directory.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum EntryKind {
    File,
    Dir,
}

/// One entry of a directory listing.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DirEntry {
    pub name: String,
    pub kind: EntryKind,
}

/// What a path is.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileStat {
    pub kind: EntryKind,
    /// Bytes; 0 for a directory.
    pub size: u64,
    /// Milliseconds since the Unix epoch, when the storage keeps it.
    pub modified_ms: Option<i64>,
}

/// The file system of a sandbox: every path is a [`VPath`], so nothing
/// outside the sandbox's root can be named. Writes create missing parent
/// directories.
pub trait SandboxFs {
    fn read(&self, path: &VPath) -> Result<Vec<u8>, HostError>;
    fn write(&mut self, path: &VPath, bytes: &[u8]) -> Result<(), HostError>;
    /// A directory's entries, by name.
    fn list(&self, dir: &VPath) -> Result<Vec<DirEntry>, HostError>;
    fn exists(&self, path: &VPath) -> bool;
    /// Remove a file or an empty directory.
    fn remove(&mut self, path: &VPath) -> Result<(), HostError>;
    fn rename(&mut self, from: &VPath, to: &VPath) -> Result<(), HostError>;
    /// Create a directory and its missing parents.
    fn mkdir(&mut self, path: &VPath) -> Result<(), HostError>;
    fn stat(&self, path: &VPath) -> Result<FileStat, HostError>;
}

fn not_found(path: &VPath) -> HostError {
    HostError::new(HostErrorKind::NotFound, format!("{path} does not exist"))
}

/// A file system in memory: what a wasm host or a test hands a script.
#[derive(Debug, Clone, Default)]
pub struct MemFs {
    files: BTreeMap<VPath, Vec<u8>>,
    dirs: std::collections::BTreeSet<VPath>,
}

impl MemFs {
    pub fn new() -> MemFs {
        MemFs::default()
    }

    fn is_dir(&self, path: &VPath) -> bool {
        path.is_root() || self.dirs.contains(path)
    }

    fn make_parents(&mut self, path: &VPath) -> Result<(), HostError> {
        let mut parent = path.parent();
        while let Some(dir) = parent {
            if self.files.contains_key(&dir) {
                return Err(HostError::new(
                    HostErrorKind::Invalid,
                    format!("{dir} is a file"),
                ));
            }
            parent = dir.parent();
            if !dir.is_root() {
                self.dirs.insert(dir);
            }
        }
        Ok(())
    }
}

impl SandboxFs for MemFs {
    fn read(&self, path: &VPath) -> Result<Vec<u8>, HostError> {
        self.files.get(path).cloned().ok_or_else(|| not_found(path))
    }

    fn write(&mut self, path: &VPath, bytes: &[u8]) -> Result<(), HostError> {
        if self.is_dir(path) {
            return Err(HostError::new(
                HostErrorKind::Invalid,
                format!("{path} is a directory"),
            ));
        }
        self.make_parents(path)?;
        self.files.insert(path.clone(), bytes.to_vec());
        Ok(())
    }

    fn list(&self, dir: &VPath) -> Result<Vec<DirEntry>, HostError> {
        if !self.is_dir(dir) {
            return Err(not_found(dir));
        }
        let child = |p: &VPath| p.parent().as_ref() == Some(dir);
        let mut out: Vec<DirEntry> = self
            .dirs
            .iter()
            .filter(|p| child(p))
            .map(|p| DirEntry {
                name: p.file_name().unwrap_or_default().to_string(),
                kind: EntryKind::Dir,
            })
            .chain(self.files.keys().filter(|p| child(p)).map(|p| DirEntry {
                name: p.file_name().unwrap_or_default().to_string(),
                kind: EntryKind::File,
            }))
            .collect();
        out.sort_by(|a, b| a.name.cmp(&b.name));
        Ok(out)
    }

    fn exists(&self, path: &VPath) -> bool {
        self.is_dir(path) || self.files.contains_key(path)
    }

    fn remove(&mut self, path: &VPath) -> Result<(), HostError> {
        if self.files.remove(path).is_some() {
            return Ok(());
        }
        if !self.dirs.contains(path) {
            return Err(not_found(path));
        }
        if !self.list(path)?.is_empty() {
            return Err(HostError::new(
                HostErrorKind::Invalid,
                format!("{path} is not empty"),
            ));
        }
        self.dirs.remove(path);
        Ok(())
    }

    fn rename(&mut self, from: &VPath, to: &VPath) -> Result<(), HostError> {
        let Some(bytes) = self.files.remove(from) else {
            return Err(if self.dirs.contains(from) {
                HostError::new(
                    HostErrorKind::Unsupported,
                    "renaming a directory is not supported in memory",
                )
            } else {
                not_found(from)
            });
        };
        self.write(to, &bytes)
    }

    fn mkdir(&mut self, path: &VPath) -> Result<(), HostError> {
        if self.files.contains_key(path) {
            return Err(HostError::new(
                HostErrorKind::Invalid,
                format!("{path} is a file"),
            ));
        }
        self.make_parents(path)?;
        if !path.is_root() {
            self.dirs.insert(path.clone());
        }
        Ok(())
    }

    fn stat(&self, path: &VPath) -> Result<FileStat, HostError> {
        if self.is_dir(path) {
            return Ok(FileStat {
                kind: EntryKind::Dir,
                size: 0,
                modified_ms: None,
            });
        }
        let bytes = self.files.get(path).ok_or_else(|| not_found(path))?;
        Ok(FileStat {
            kind: EntryKind::File,
            size: bytes.len() as u64,
            modified_ms: None,
        })
    }
}

/// A sandbox over a directory of the native file system: a [`VPath`] names
/// the file at the same relative path below the root. A symbolic link below
/// the root is followed only while it stays below the root (engine ADR
/// 1366): a path that reaches outside through one, or through a link that
/// leads nowhere, is refused ([`DirFs::confined`]).
#[cfg(feature = "dir-fs")]
#[derive(Debug, Clone)]
pub struct DirFs {
    root: std::path::PathBuf,
}

#[cfg(feature = "dir-fs")]
impl DirFs {
    pub fn new(root: impl Into<std::path::PathBuf>) -> DirFs {
        DirFs { root: root.into() }
    }

    /// The native path of `path`, as spelled (no link followed).
    pub fn native(&self, path: &VPath) -> std::path::PathBuf {
        let mut out = self.root.clone();
        for segment in path.segments() {
            out.push(segment);
        }
        out
    }

    /// The native path of `path` when what it reaches is below the root:
    /// its deepest part that exists, every link in it followed, is below
    /// the root's own real path. A link out of the root, or one that leads
    /// nowhere (a write would create its target, wherever it points), is
    /// refused. A link swapped between this check and the use is outside
    /// what it sees: the folder's owner is trusted with its links. A root
    /// that is not there yet holds no link: a write makes it.
    pub fn confined(&self, path: &VPath) -> Result<std::path::PathBuf, HostError> {
        let native = self.native(path);
        if std::fs::symlink_metadata(&self.root).is_err() {
            return Ok(native);
        }
        let root = self
            .root
            .canonicalize()
            .unwrap_or_else(|_| self.root.clone());
        let mut existing = native.as_path();
        while std::fs::symlink_metadata(existing).is_err() {
            match existing.parent() {
                Some(parent) => existing = parent,
                None => return Ok(native),
            }
        }
        let denied = || {
            HostError::new(
                HostErrorKind::Denied,
                format!("{path} leads out of the sandbox's folder through a link"),
            )
        };
        let real = existing.canonicalize().map_err(|_| denied())?;
        if real.starts_with(&root) {
            Ok(native)
        } else {
            Err(denied())
        }
    }

    fn io(path: &VPath, e: std::io::Error) -> HostError {
        let kind = match e.kind() {
            std::io::ErrorKind::NotFound => HostErrorKind::NotFound,
            std::io::ErrorKind::PermissionDenied => HostErrorKind::Denied,
            _ => HostErrorKind::Io,
        };
        HostError::new(kind, format!("{path}: {e}"))
    }
}

#[cfg(feature = "dir-fs")]
impl SandboxFs for DirFs {
    fn read(&self, path: &VPath) -> Result<Vec<u8>, HostError> {
        std::fs::read(self.confined(path)?).map_err(|e| DirFs::io(path, e))
    }

    fn write(&mut self, path: &VPath, bytes: &[u8]) -> Result<(), HostError> {
        let native = self.confined(path)?;
        if let Some(parent) = native.parent() {
            std::fs::create_dir_all(parent).map_err(|e| DirFs::io(path, e))?;
        }
        std::fs::write(native, bytes).map_err(|e| DirFs::io(path, e))
    }

    fn list(&self, dir: &VPath) -> Result<Vec<DirEntry>, HostError> {
        let mut out = Vec::new();
        for entry in std::fs::read_dir(self.confined(dir)?).map_err(|e| DirFs::io(dir, e))? {
            let entry = entry.map_err(|e| DirFs::io(dir, e))?;
            let kind = if entry.file_type().map_err(|e| DirFs::io(dir, e))?.is_dir() {
                EntryKind::Dir
            } else {
                EntryKind::File
            };
            out.push(DirEntry {
                name: entry.file_name().to_string_lossy().into_owned(),
                kind,
            });
        }
        out.sort_by(|a, b| a.name.cmp(&b.name));
        Ok(out)
    }

    fn exists(&self, path: &VPath) -> bool {
        self.confined(path).is_ok_and(|n| n.exists())
    }

    fn remove(&mut self, path: &VPath) -> Result<(), HostError> {
        let native = self.confined(path)?;
        if native.is_dir() {
            std::fs::remove_dir(native)
        } else {
            std::fs::remove_file(native)
        }
        .map_err(|e| DirFs::io(path, e))
    }

    fn rename(&mut self, from: &VPath, to: &VPath) -> Result<(), HostError> {
        let target = self.confined(to)?;
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent).map_err(|e| DirFs::io(to, e))?;
        }
        std::fs::rename(self.confined(from)?, target).map_err(|e| DirFs::io(from, e))
    }

    fn mkdir(&mut self, path: &VPath) -> Result<(), HostError> {
        std::fs::create_dir_all(self.confined(path)?).map_err(|e| DirFs::io(path, e))
    }

    fn stat(&self, path: &VPath) -> Result<FileStat, HostError> {
        let meta = std::fs::metadata(self.confined(path)?).map_err(|e| DirFs::io(path, e))?;
        let modified_ms = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as i64);
        Ok(FileStat {
            kind: if meta.is_dir() {
                EntryKind::Dir
            } else {
                EntryKind::File
            },
            size: if meta.is_dir() { 0 } else { meta.len() },
            modified_ms,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn p(s: &str) -> VPath {
        VPath::parse(s).unwrap()
    }

    fn exercise(fs: &mut dyn SandboxFs) {
        fs.write(&p("/in/a.txt"), b"one").unwrap();
        fs.mkdir(&p("/out/sub")).unwrap();
        assert_eq!(fs.read(&p("/in/a.txt")).unwrap(), b"one");
        assert!(fs.exists(&p("/in")));
        assert_eq!(fs.stat(&p("/in/a.txt")).unwrap().size, 3);
        assert_eq!(fs.stat(&p("/out")).unwrap().kind, EntryKind::Dir);
        let names: Vec<_> = fs
            .list(&VPath::root())
            .unwrap()
            .into_iter()
            .map(|e| (e.name, e.kind))
            .collect();
        assert_eq!(
            names,
            vec![
                ("in".to_string(), EntryKind::Dir),
                ("out".to_string(), EntryKind::Dir)
            ]
        );
        fs.rename(&p("/in/a.txt"), &p("/out/b.txt")).unwrap();
        assert!(!fs.exists(&p("/in/a.txt")));
        assert_eq!(fs.read(&p("/out/b.txt")).unwrap(), b"one");
        assert_eq!(
            fs.read(&p("/nope")).unwrap_err().kind,
            HostErrorKind::NotFound
        );
        fs.remove(&p("/out/b.txt")).unwrap();
        fs.remove(&p("/out/sub")).unwrap();
        assert!(!fs.exists(&p("/out/sub")));
    }

    #[test]
    fn memory_file_system() {
        exercise(&mut MemFs::new());
        let mut fs = MemFs::new();
        fs.write(&p("/d/f"), b"x").unwrap();
        assert_eq!(
            fs.remove(&p("/d")).unwrap_err().kind,
            HostErrorKind::Invalid
        );
        assert_eq!(
            fs.write(&p("/d/f/g"), b"x").unwrap_err().kind,
            HostErrorKind::Invalid
        );
    }

    #[cfg(feature = "dir-fs")]
    #[test]
    fn directory_file_system() {
        let dir = tempfile::tempdir().unwrap();
        exercise(&mut DirFs::new(dir.path()));
    }

    /// Engine ADR 1366: a link below the root is followed while it stays
    /// below it; one that leads out (to a file, to a folder, or nowhere) is
    /// refused for every operation.
    #[cfg(all(feature = "dir-fs", unix))]
    #[test]
    fn a_link_out_of_the_folder_is_refused() {
        use std::os::unix::fs::symlink;
        let root = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        std::fs::write(outside.path().join("secret.txt"), b"secret").unwrap();
        std::fs::write(root.path().join("inside.txt"), b"inside").unwrap();
        symlink(
            outside.path().join("secret.txt"),
            root.path().join("to-file"),
        )
        .unwrap();
        symlink(outside.path(), root.path().join("to-dir")).unwrap();
        symlink(
            outside.path().join("not-yet.txt"),
            root.path().join("dangling"),
        )
        .unwrap();
        symlink(root.path().join("inside.txt"), root.path().join("in-link")).unwrap();
        let mut fs = DirFs::new(root.path());
        let denied = |r: Result<(), HostError>| {
            assert_eq!(r.unwrap_err().kind, HostErrorKind::Denied);
        };
        assert_eq!(fs.read(&p("/in-link")).unwrap(), b"inside", "a link inside");
        denied(fs.read(&p("/to-file")).map(|_| ()));
        denied(fs.read(&p("/to-dir/secret.txt")).map(|_| ()));
        denied(fs.list(&p("/to-dir")).map(|_| ()));
        denied(fs.stat(&p("/to-dir/secret.txt")).map(|_| ()));
        denied(fs.write(&p("/to-dir/new.txt"), b"x"));
        denied(fs.write(&p("/dangling"), b"x"));
        denied(fs.mkdir(&p("/to-dir/sub")));
        denied(fs.remove(&p("/to-dir/secret.txt")));
        denied(fs.rename(&p("/inside.txt"), &p("/to-dir/moved.txt")));
        assert!(!fs.exists(&p("/to-dir/secret.txt")));
        assert!(!outside.path().join("not-yet.txt").exists());
        assert!(!outside.path().join("new.txt").exists());
        assert_eq!(
            std::fs::read(outside.path().join("secret.txt")).unwrap(),
            b"secret"
        );
        // A root that is itself reached through a link is still the root.
        let linked_root = outside.path().join("root-link");
        symlink(root.path(), &linked_root).unwrap();
        let fs = DirFs::new(&linked_root);
        assert_eq!(fs.read(&p("/inside.txt")).unwrap(), b"inside");
    }

    /// A mount's folder need not be there: its first write makes it.
    #[cfg(feature = "dir-fs")]
    #[test]
    fn a_folder_that_is_not_there_yet_is_made_by_a_write() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("new/folder");
        let mut fs = DirFs::new(&root);
        assert_eq!(
            fs.read(&p("/a.txt")).unwrap_err().kind,
            HostErrorKind::NotFound
        );
        assert!(!root.exists());
        fs.write(&p("/a.txt"), b"a").unwrap();
        assert_eq!(std::fs::read(root.join("a.txt")).unwrap(), b"a");
    }
}
