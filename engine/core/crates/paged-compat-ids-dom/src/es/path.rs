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

//! ExtendScript's path spellings mapped onto the host's sandbox
//! ([`VPath`]), and the names a `File` or `Folder` gives back.
//!
//! A script names a file the way ExtendScript reads it on either platform:
//! a URI path (`/c/Jobs/x.txt`, percent-encoded or not), a Windows path
//! (`C:\Jobs\x.txt`, `C:/Jobs`, which ExtendScript itself writes as
//! `/c/Jobs`), a UNC path (`\\server\share\x`), `~` for the home folder, a
//! `file://` URI, or a path relative to `Folder.current`. Each becomes one
//! sandbox path; a backslash is a separator everywhere. `..` above the
//! sandbox's root is refused, never followed. What lies at a sandbox path
//! (a directory of the server, a mount) is the host's to say.

use paged_host_api::{HostError, VPath};

/// The folders ExtendScript names, as sandbox paths.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Folders {
    /// `~`.
    pub home: VPath,
    pub temp: VPath,
    pub desktop: VPath,
    pub documents: VPath,
    pub user_data: VPath,
    pub app_data: VPath,
}

impl Default for Folders {
    /// The adapter's layout of the sandbox: the home folder at `/home/user`,
    /// the temporary folder at `/tmp`.
    fn default() -> Self {
        let p = |s: &str| VPath::parse(s).expect("a sandbox path");
        Folders {
            home: p("/home/user"),
            temp: p("/tmp"),
            desktop: p("/home/user/Desktop"),
            documents: p("/home/user/Documents"),
            user_data: p("/home/user/Library/Application Support"),
            app_data: p("/Library/Application Support"),
        }
    }
}

/// The bytes ExtendScript's `File.encode` keeps as they are.
fn kept(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b"-_.!~*'();/?:@&=+$,#".contains(&b)
}

/// `File.encode`: every byte of the UTF-8 text but the URI's own
/// characters as `%XX` (a space, `%`, anything beyond ASCII).
pub(crate) fn encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for &b in s.as_bytes() {
        if kept(b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// `File.decode`: `%XX` sequences as UTF-8 bytes; one that is not an
/// escape stays as it is.
pub(crate) fn decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let hex = |b: u8| (b as char).to_digit(16);
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(h), Some(l)) = (hex(bytes[i + 1]), hex(bytes[i + 2])) {
                out.push((h * 16 + l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8(out).unwrap_or_else(|e| String::from_utf8_lossy(e.as_bytes()).into_owned())
}

/// The sandbox path a script's spelling names, relative ones against
/// `current`.
pub(crate) fn resolve(input: &str, current: &VPath, folders: &Folders) -> Result<VPath, HostError> {
    let mut s = input
        .strip_prefix("file://localhost")
        .or_else(|| input.strip_prefix("file://"))
        .unwrap_or(input)
        .replace('\\', "/");
    let b = s.as_bytes();
    if b.len() >= 2 && b[0].is_ascii_alphabetic() && b[1] == b':' && (b.len() == 2 || b[2] == b'/')
    {
        s = format!("/{}{}", (b[0] as char).to_ascii_lowercase(), &s[2..]);
    }
    let (base, rest) = if s == "~" || s.starts_with("~/") {
        (
            folders.home.clone(),
            s[1..].trim_start_matches('/').to_string(),
        )
    } else if s.starts_with('/') {
        (VPath::root(), s)
    } else {
        (current.clone(), s)
    };
    let decoded: Vec<String> = rest.split('/').map(decode).collect();
    let joined = decoded.join("/");
    if rest.starts_with('/') {
        VPath::root().join(&joined)
    } else {
        base.join(&joined)
    }
}

/// What a `File` or `Folder` answers for its path.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Names {
    /// `fullName`: decoded, `~` for the home folder.
    pub full_name: String,
    /// `fsName`: the platform path, decoded.
    pub fs_name: String,
    /// `absoluteURI` (and `toString()`): encoded, `~` for the home folder.
    pub absolute_uri: String,
    /// `name`: the last segment, encoded.
    pub name: String,
    /// `displayName`: the last segment, decoded.
    pub display_name: String,
    /// `path`: the folder's `absoluteURI`; empty at the top level.
    pub path: String,
}

fn under(p: &VPath, dir: &VPath) -> Option<String> {
    if p == dir {
        return Some(String::new());
    }
    let prefix = format!("{}/", dir.as_str().trim_end_matches('/'));
    p.as_str().strip_prefix(&prefix).map(str::to_string)
}

fn uri(p: &VPath, folders: &Folders) -> String {
    let encoded = |rest: &str| rest.split('/').map(encode).collect::<Vec<_>>().join("/");
    match under(p, &folders.home) {
        Some(rest) if rest.is_empty() => "~".to_string(),
        Some(rest) => format!("~/{}", encoded(&rest)),
        None if p.is_root() => "/".to_string(),
        None => format!("/{}", encoded(&p.as_str()[1..])),
    }
}

/// The names of `p`.
pub(crate) fn names(p: &VPath, folders: &Folders) -> Names {
    let last = p.file_name().unwrap_or_default();
    let full_name = match under(p, &folders.home) {
        Some(rest) if rest.is_empty() => "~".to_string(),
        Some(rest) => format!("~/{rest}"),
        None => p.as_str().to_string(),
    };
    let path = match p.parent() {
        Some(parent) if !parent.is_root() => uri(&parent, folders),
        _ => String::new(),
    };
    Names {
        full_name,
        fs_name: p.as_str().to_string(),
        absolute_uri: uri(p, folders),
        name: encode(last),
        display_name: last.to_string(),
        path,
    }
}

/// `getRelativeURI`: `p` relative to the folder `base`, encoded.
pub(crate) fn relative(p: &VPath, base: &VPath) -> String {
    let a: Vec<&str> = p.segments().collect();
    let b: Vec<&str> = base.segments().collect();
    let common = a.iter().zip(&b).take_while(|(x, y)| x == y).count();
    let mut parts: Vec<String> = std::iter::repeat_n("..".to_string(), b.len() - common).collect();
    parts.extend(a[common..].iter().map(|s| encode(s)));
    if parts.is_empty() {
        ".".to_string()
    } else {
        parts.join("/")
    }
}

/// `relativeURI`: relative to `current` when `p` lies below it, else the
/// absolute URI.
pub(crate) fn relative_uri(p: &VPath, current: &VPath, folders: &Folders) -> String {
    match under(p, current) {
        Some(_) => relative(p, current),
        None => uri(p, folders),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn r(s: &str) -> String {
        let cur = VPath::parse("/jobs").unwrap();
        resolve(s, &cur, &Folders::default())
            .map(|p| p.to_string())
            .unwrap_or_else(|e| format!("error: {e}"))
    }

    #[test]
    fn platform_spellings_name_one_sandbox_path() {
        assert_eq!(r("/c/Jobs/x.txt"), "/c/Jobs/x.txt");
        assert_eq!(r("C:\\Jobs\\x.txt"), "/c/Jobs/x.txt");
        assert_eq!(r("C:/Jobs/x.txt"), "/c/Jobs/x.txt");
        assert_eq!(r("D:"), "/d");
        assert_eq!(r("\\\\server\\share\\x"), "/server/share/x");
        assert_eq!(r("~/x.txt"), "/home/user/x.txt");
        assert_eq!(r("~"), "/home/user");
        assert_eq!(r("file:///tmp/a%20b.txt"), "/tmp/a b.txt");
        assert_eq!(r("in/a.idml"), "/jobs/in/a.idml");
        assert_eq!(r("sub\\b.txt"), "/jobs/sub/b.txt");
        assert_eq!(r("/a/./b/../c//d"), "/a/c/d");
        assert!(r("/../etc/passwd").starts_with("error"), "{}", r("/../etc"));
        assert!(r("../../x").starts_with("error"));
    }

    /// Engine ADR 1366: a spelling that hides a way out in its encoding is
    /// refused: `..` encoded, a backslash or a drive's colon decoded inside
    /// a segment (on Windows a separator or a drive), a slash decoded into
    /// `..` segments past the root.
    #[test]
    fn encoded_spellings_are_no_way_out() {
        for escape in [
            "%2E%2E/%2E%2E/x",
            "/%2E%2E/etc/passwd",
            "a%5C..%5C..%5C..%5Cx",
            "C%3A%5CWindows%5Cwin.ini",
            "/c/C%3Ax",
            "file:///..%2F..%2Fetc%2Fpasswd",
            "x.txt%3Astream",
        ] {
            assert!(r(escape).starts_with("error"), "{escape}: {}", r(escape));
        }
        // Encoded, but inside the sandbox: still a path.
        assert_eq!(r("a%2F..%2Fb.txt"), "/jobs/b.txt");
    }

    #[test]
    fn names_are_encoded_or_decoded_as_extendscript_gives_them() {
        let f = Folders::default();
        let n = names(&VPath::parse("/jobs/a b/c d.txt").unwrap(), &f);
        assert_eq!(n.full_name, "/jobs/a b/c d.txt");
        assert_eq!(n.fs_name, "/jobs/a b/c d.txt");
        assert_eq!(n.absolute_uri, "/jobs/a%20b/c%20d.txt");
        assert_eq!(n.name, "c%20d.txt");
        assert_eq!(n.display_name, "c d.txt");
        assert_eq!(n.path, "/jobs/a%20b");
        let n = names(&VPath::parse("/home/user/Desktop/ü.txt").unwrap(), &f);
        assert_eq!(n.full_name, "~/Desktop/ü.txt");
        assert_eq!(n.absolute_uri, "~/Desktop/%C3%BC.txt");
        assert_eq!(n.fs_name, "/home/user/Desktop/ü.txt");
        assert_eq!(n.path, "~/Desktop");
        assert_eq!(names(&VPath::parse("/x.txt").unwrap(), &f).path, "");
    }

    #[test]
    fn encode_and_decode_are_extendscripts() {
        assert_eq!(encode("a b/\u{fc}?#%&+"), "a%20b/%C3%BC?#%25&+");
        assert_eq!(decode("a%20b%C3%BC"), "a b\u{fc}");
        assert_eq!(decode("%zz%2"), "%zz%2");
        let a = VPath::parse("/w/ff/x/y.txt").unwrap();
        assert_eq!(relative(&a, &VPath::parse("/w").unwrap()), "ff/x/y.txt");
        assert_eq!(
            relative(&a, &VPath::parse("/w/q").unwrap()),
            "../ff/x/y.txt"
        );
        assert_eq!(relative(&a, &a), ".");
    }
}
