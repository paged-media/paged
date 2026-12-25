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

//! The one way a file the host answers with reaches the disk: whole or not
//! at all (engine ADR 1383). The bytes go to a temporary file beside the
//! destination, which is then renamed over it, so a reader never sees part
//! of a file and a failed write leaves what was there.
//!
//! What a plain write kept, this keeps: a symbolic link's target is written
//! and the link stays; an existing file keeps its permissions (and refuses
//! the write when they do); a destination that is no regular file (a pipe,
//! `/dev/stdout`) is written straight. So is a file in a folder that takes
//! no new files, or one mounted by itself: nothing can be renamed there.

use std::fs::{File, Metadata, OpenOptions};
use std::io::{self, ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use crate::error::{IoContext, Result};

/// How many links a destination is followed through.
const MAX_LINKS: usize = 40;

/// Write `bytes` to `dest` whole or not at all.
pub fn write_whole(dest: impl AsRef<Path>, bytes: impl AsRef<[u8]>) -> Result<()> {
    let dest = dest.as_ref();
    write_whole_with(dest, |file| file.write_all(bytes.as_ref()))
        .io_context(|| format!("write {}", dest.display()))
}

/// Write what `fill` writes to `dest`, whole or not at all: when `fill`
/// fails, `dest` is as it was. `fill` runs once.
pub fn write_whole_with<T>(
    dest: &Path,
    fill: impl FnOnce(&mut File) -> io::Result<T>,
) -> io::Result<T> {
    let straight = |to: &Path, fill: &mut dyn FnMut(&mut File) -> io::Result<T>| {
        let mut file = File::create(to)?;
        fill(&mut file)
    };
    let mut fill = Some(fill);
    let mut fill = move |file: &mut File| (fill.take().expect("filled once"))(file);

    let Some(target) = followed(dest)? else {
        return straight(dest, &mut fill);
    };
    let existing = match std::fs::metadata(&target) {
        Ok(meta) if !meta.is_file() => return straight(dest, &mut fill),
        Ok(meta) => {
            // A file that may not be written is refused, as a plain write
            // refuses it: a rename would replace it.
            OpenOptions::new().write(true).open(&target)?;
            Some(meta)
        }
        Err(e) if e.kind() == ErrorKind::NotFound => None,
        Err(e) => return Err(e),
    };
    let (temp, mut file) = match beside(&target) {
        Ok(made) => made,
        Err(e) if existing.is_some() && takes_no_files(&e) => return straight(&target, &mut fill),
        Err(e) => return Err(e),
    };
    let written = (|| {
        if let Some(meta) = &existing {
            keep(meta, &temp, &file)?;
        }
        let out = fill(&mut file)?;
        file.flush()?;
        drop(file);
        match std::fs::rename(&temp, &target) {
            // A file mounted by itself (into a container), or another
            // user's in a shared folder, cannot be replaced, only written.
            Err(e)
                if existing.is_some()
                    && matches!(
                        e.kind(),
                        ErrorKind::ResourceBusy | ErrorKind::PermissionDenied
                    ) =>
            {
                std::fs::copy(&temp, &target)?;
                std::fs::remove_file(&temp)?;
            }
            renamed => renamed?,
        }
        Ok(out)
    })();
    if written.is_err() {
        let _ = std::fs::remove_file(&temp);
    }
    written
}

/// The file `dest` names once its links are followed, there or not; `None`
/// when it is a device or a descriptor (`/dev/stdout`, `/proc/self/fd/1`),
/// whose links lead to what the shell opened.
fn followed(dest: &Path) -> io::Result<Option<PathBuf>> {
    let mut at = dest.to_path_buf();
    for _ in 0..MAX_LINKS {
        let opened = ["/dev/stdout", "/dev/stderr", "/dev/fd", "/proc"];
        if cfg!(unix) && opened.iter().any(|p| at.starts_with(p)) {
            return Ok(None);
        }
        match std::fs::symlink_metadata(&at) {
            Ok(meta) if meta.file_type().is_symlink() => {
                let to = std::fs::read_link(&at)?;
                // A relative link starts at its own folder.
                at = at.parent().map(|dir| dir.join(&to)).unwrap_or(to);
            }
            _ => return Ok(Some(at)),
        }
    }
    // A loop of links: the plain write says so.
    Ok(None)
}

/// A new, empty file beside `target`, hidden, its name no other write's.
fn beside(target: &Path) -> io::Result<(PathBuf, File)> {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    loop {
        let temp = target.with_file_name(format!(
            ".paged-{}-{}.partial",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        match OpenOptions::new().write(true).create_new(true).open(&temp) {
            Ok(file) => return Ok((temp, file)),
            // Left by an earlier process of this id.
            Err(e) if e.kind() == ErrorKind::AlreadyExists => {}
            Err(e) => return Err(e),
        }
    }
}

/// Whether the folder refused a new file, which says nothing of the files
/// it holds.
fn takes_no_files(e: &io::Error) -> bool {
    matches!(
        e.kind(),
        ErrorKind::PermissionDenied | ErrorKind::ReadOnlyFilesystem
    )
}

/// Give the new file the replaced one's permissions, and its owner where
/// this user may.
fn keep(meta: &Metadata, temp: &Path, file: &File) -> io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::{fchown, MetadataExt};
        let made = file.metadata()?;
        if (made.uid(), made.gid()) != (meta.uid(), meta.gid()) {
            let _ = fchown(file, Some(meta.uid()), Some(meta.gid()));
        }
    }
    #[cfg(not(unix))]
    let _ = file;
    std::fs::set_permissions(temp, meta.permissions())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = std::fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    #[test]
    fn a_failed_write_leaves_what_was_there() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a.idml");
        write_whole(&file, b"one").unwrap();
        let failed = write_whole_with(&file, |f| -> io::Result<()> {
            f.write_all(b"tw")?;
            Err(io::Error::other("the disk is full"))
        });
        assert_eq!(failed.unwrap_err().to_string(), "the disk is full");
        assert_eq!(std::fs::read(&file).unwrap(), b"one");
        write_whole(&file, b"two").unwrap();
        assert_eq!(std::fs::read(&file).unwrap(), b"two");
        assert_eq!(names(dir.path()), ["a.idml"], "nothing is left beside it");
    }

    #[test]
    fn a_path_that_cannot_be_written_says_so() {
        let dir = tempfile::tempdir().unwrap();
        let e = write_whole(dir.path().join("none/a.pdf"), b"x").unwrap_err();
        assert!(e.to_string().starts_with("write "), "{e}");
        assert!(write_whole(dir.path(), b"x").is_err(), "a folder");
        assert!(names(dir.path()).is_empty());
    }

    #[test]
    fn writes_of_one_file_at_once_leave_one_of_them() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a");
        std::thread::scope(|s| {
            for n in 0..8u8 {
                let file = &file;
                s.spawn(move || {
                    for _ in 0..20 {
                        write_whole(file, [n; 4096]).unwrap();
                    }
                });
            }
        });
        let bytes = std::fs::read(&file).unwrap();
        assert_eq!(bytes.len(), 4096);
        assert!(bytes.iter().all(|b| *b == bytes[0]));
        assert_eq!(names(dir.path()), ["a"]);
    }

    #[cfg(unix)]
    #[test]
    fn a_link_stays_and_its_target_is_written() {
        use std::os::unix::fs::symlink;
        let dir = tempfile::tempdir().unwrap();
        let real = dir.path().join("real");
        std::fs::create_dir(&real).unwrap();
        std::fs::write(real.join("a.pdf"), b"old").unwrap();
        // Relative, through a second link, and to a file not there yet.
        symlink("real/a.pdf", dir.path().join("one")).unwrap();
        symlink("one", dir.path().join("two")).unwrap();
        symlink("real/new.pdf", dir.path().join("new")).unwrap();
        write_whole(dir.path().join("two"), b"new").unwrap();
        write_whole(dir.path().join("new"), b"made").unwrap();
        assert_eq!(std::fs::read(real.join("a.pdf")).unwrap(), b"new");
        assert_eq!(std::fs::read(real.join("new.pdf")).unwrap(), b"made");
        for link in ["one", "two", "new"] {
            let meta = std::fs::symlink_metadata(dir.path().join(link)).unwrap();
            assert!(meta.file_type().is_symlink(), "{link}");
        }
        symlink("loop", dir.path().join("loop")).unwrap();
        assert!(write_whole(dir.path().join("loop"), b"x").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn an_existing_file_keeps_its_permissions() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a");
        let mode = |m: u32| {
            std::fs::set_permissions(&file, std::fs::Permissions::from_mode(m)).unwrap();
        };
        write_whole(&file, b"one").unwrap();
        mode(0o640);
        write_whole(&file, b"two").unwrap();
        let meta = std::fs::metadata(&file).unwrap();
        assert_eq!(meta.permissions().mode() & 0o777, 0o640);
        // A file that refuses writing refuses this one (root writes it).
        mode(0o444);
        if OpenOptions::new().write(true).open(&file).is_err() {
            assert!(write_whole(&file, b"three").is_err());
            assert_eq!(std::fs::read(&file).unwrap(), b"two");
        }
        // A folder that takes no new file: its files are written in place.
        mode(0o644);
        std::fs::set_permissions(dir.path(), std::fs::Permissions::from_mode(0o555)).unwrap();
        let written = write_whole(&file, b"four");
        std::fs::set_permissions(dir.path(), std::fs::Permissions::from_mode(0o755)).unwrap();
        written.unwrap();
        assert_eq!(std::fs::read(&file).unwrap(), b"four");
    }

    /// A pipe is written, not replaced by a file.
    #[cfg(unix)]
    #[test]
    fn a_pipe_is_written_straight() {
        use std::os::unix::fs::FileTypeExt;
        let dir = tempfile::tempdir().unwrap();
        let pipe = dir.path().join("pipe");
        let made = std::process::Command::new("mkfifo").arg(&pipe).status();
        assert!(made.unwrap().success());
        let reader = std::thread::spawn({
            let pipe = pipe.clone();
            move || std::fs::read(pipe).unwrap()
        });
        write_whole(&pipe, b"through").unwrap();
        assert_eq!(reader.join().unwrap(), b"through");
        let kind = std::fs::symlink_metadata(&pipe).unwrap().file_type();
        assert!(kind.is_fifo());
        write_whole("/dev/null", b"x").unwrap();
    }
}
