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

//! Paths in the sandboxed file system.

use serde::{Deserialize, Serialize};

use crate::types::{HostError, HostErrorKind};

/// A path in a host's sandboxed file system: absolute, `/`-separated, with
/// no `.` or `..` segment and no empty one, so it can never name anything
/// above the sandbox's root. No segment holds a backslash or a colon
/// (engine ADR 1366): on Windows either would make a segment a separator,
/// a drive (`C:`) or a stream, and so a way out of a folder. How a host maps it onto storage (a directory,
/// memory, an object store) and how an adapter maps another product's path
/// spellings onto it is theirs to say.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub struct VPath(String);

impl VPath {
    /// The sandbox's root, `/`.
    pub fn root() -> VPath {
        VPath("/".to_string())
    }

    /// Normalise `s`: it must start with `/`; `.` segments and empty ones
    /// drop, `..` removes the segment before it and is refused at the root;
    /// a segment with a backslash or a colon is refused.
    pub fn parse(s: &str) -> Result<VPath, HostError> {
        if !s.starts_with('/') {
            return Err(HostError::new(
                HostErrorKind::Invalid,
                format!("a sandbox path is absolute: {s:?}"),
            ));
        }
        VPath::root().join(s)
    }

    /// `rel` resolved against this path (an absolute `rel` replaces it).
    pub fn join(&self, rel: &str) -> Result<VPath, HostError> {
        if rel.contains('\0') {
            return Err(HostError::new(
                HostErrorKind::Invalid,
                "a sandbox path holds no NUL character",
            ));
        }
        let mut segments: Vec<&str> = if rel.starts_with('/') {
            Vec::new()
        } else {
            self.segments().collect()
        };
        for segment in rel.split('/') {
            match segment {
                "" | "." => {}
                ".." => {
                    if segments.pop().is_none() {
                        return Err(HostError::new(
                            HostErrorKind::Denied,
                            format!("{rel:?} leaves the sandbox"),
                        ));
                    }
                }
                s if s.contains(['\\', ':']) => {
                    return Err(HostError::new(
                        HostErrorKind::Denied,
                        format!(
                            "{rel:?} names no sandbox path: a segment holds a backslash \
                             or a colon (a drive, a stream or a separator)"
                        ),
                    ));
                }
                s => segments.push(s),
            }
        }
        Ok(VPath(format!("/{}", segments.join("/"))))
    }

    /// The path as text.
    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// The segments below the root.
    pub fn segments(&self) -> impl Iterator<Item = &str> {
        self.0.split('/').filter(|s| !s.is_empty())
    }

    /// The directory that holds this path; `None` for the root.
    pub fn parent(&self) -> Option<VPath> {
        if self.is_root() {
            return None;
        }
        let cut = self.0.rfind('/').unwrap_or(0);
        Some(if cut == 0 {
            VPath::root()
        } else {
            VPath(self.0[..cut].to_string())
        })
    }

    /// Whether this is the root.
    pub fn is_root(&self) -> bool {
        self.0 == "/"
    }

    /// The last segment; `None` for the root.
    pub fn file_name(&self) -> Option<&str> {
        self.segments().last()
    }

    /// The file name's extension, without the dot.
    pub fn extension(&self) -> Option<&str> {
        let name = self.file_name()?;
        let dot = name.rfind('.').filter(|&i| i > 0)?;
        Some(&name[dot + 1..])
    }

    /// The file name without its extension.
    pub fn stem(&self) -> Option<&str> {
        let name = self.file_name()?;
        Some(match name.rfind('.').filter(|&i| i > 0) {
            Some(dot) => &name[..dot],
            None => name,
        })
    }
}

impl std::fmt::Display for VPath {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl TryFrom<String> for VPath {
    type Error = HostError;
    fn try_from(s: String) -> Result<Self, HostError> {
        VPath::parse(&s)
    }
}

impl From<VPath> for String {
    fn from(p: VPath) -> String {
        p.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_normalise_and_never_leave_the_root() {
        let p = VPath::parse("/jobs/./in//a.idml").unwrap();
        assert_eq!(p.as_str(), "/jobs/in/a.idml");
        assert_eq!(p.file_name(), Some("a.idml"));
        assert_eq!(p.extension(), Some("idml"));
        assert_eq!(p.stem(), Some("a"));
        assert_eq!(p.parent().unwrap().as_str(), "/jobs/in");
        assert_eq!(
            p.join("../out/b.pdf").unwrap().as_str(),
            "/jobs/in/out/b.pdf"
        );
        assert_eq!(
            VPath::parse("/jobs/in/../out").unwrap().as_str(),
            "/jobs/out"
        );
        assert_eq!(VPath::parse("/a/..").unwrap(), VPath::root());
        assert_eq!(
            VPath::parse("/../etc").unwrap_err().kind,
            HostErrorKind::Denied
        );
        assert_eq!(
            VPath::parse("relative").unwrap_err().kind,
            HostErrorKind::Invalid
        );
        assert_eq!(VPath::root().parent(), None);
        assert_eq!(VPath::parse("/.hidden").unwrap().extension(), None);
        assert_eq!(VPath::parse("/a").unwrap().parent().unwrap(), VPath::root());
    }

    /// Engine ADR 1366: no spelling of a segment is a way out, on any
    /// platform: not `..` past the root, nor a Windows separator, drive or
    /// stream hidden in one.
    #[test]
    fn no_segment_is_a_separator_a_drive_or_a_stream() {
        for escape in [
            "/a/..\\..\\etc",
            "/a\\b",
            "/C:/Windows",
            "/C:",
            "/a/C:x",
            "/file.txt:stream",
            "/..\\x",
        ] {
            assert_eq!(
                VPath::parse(escape).unwrap_err().kind,
                HostErrorKind::Denied,
                "{escape}"
            );
        }
        let base = VPath::parse("/in").unwrap();
        assert_eq!(
            base.join("..\\..\\x").unwrap_err().kind,
            HostErrorKind::Denied
        );
        assert_eq!(base.join("D:\\x").unwrap_err().kind, HostErrorKind::Denied);
        assert_eq!(
            base.join("/../../x").unwrap_err().kind,
            HostErrorKind::Denied
        );
        assert_eq!(
            base.join("a/../../..").unwrap_err().kind,
            HostErrorKind::Denied
        );
        assert_eq!(base.join("a b/c.idml").unwrap().as_str(), "/in/a b/c.idml");
    }
}
