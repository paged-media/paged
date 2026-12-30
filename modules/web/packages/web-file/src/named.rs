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

//! The files an HTML document names.

use std::collections::{HashSet, VecDeque};

use bytes::Bytes;
use web_render::inputs::{font_faces, relative_path, resource_urls, CssFace};

/// The files one document may pull in.
const MAX_FILES: usize = 64;

/// A URL that names a picture placed in the document.
pub(crate) const PLACED: &str = "paged-image:";

#[derive(Debug, Default)]
pub(crate) struct Named {
    /// Those that are there, by the path the engine asks for them under.
    pub files: Vec<(String, Bytes)>,
    /// Those that are not.
    pub missing: Vec<String>,
    /// The `@font-face` rules of the document and its stylesheets.
    pub faces: Vec<CssFace>,
}

/// The files `html` names, and those its stylesheets name; `read` answers
/// for a path beside the document, or a [`PLACED`] picture.
pub(crate) fn named(html: &str, read: impl Fn(&str) -> Option<Bytes>) -> Named {
    let mut out = Named {
        faces: font_faces(html, ""),
        ..Named::default()
    };
    let mut open: VecDeque<(String, String)> = resource_urls(html)
        .into_iter()
        .map(|url| (url, String::new()))
        .collect();
    let mut seen = HashSet::new();
    while let Some((url, base)) = open.pop_front() {
        if seen.len() == MAX_FILES {
            break;
        }
        let picture = url.starts_with(PLACED);
        let key = match picture {
            true => url.split(['?', '#']).next().map(str::to_string),
            false => relative_path(&url, &base),
        };
        let Some(key) = key.filter(|k| seen.insert(k.clone())) else {
            continue;
        };
        let Some(bytes) = read(&key) else {
            out.missing.push(key);
            continue;
        };
        if !picture && key.to_ascii_lowercase().ends_with(".css") {
            let text = String::from_utf8_lossy(&bytes);
            let folder = key.rfind('/').map_or("", |i| &key[..=i]);
            let nested = resource_urls(&text).into_iter();
            open.extend(nested.map(|url| (url, folder.to_string())));
            out.faces.extend(font_faces(&text, folder));
        }
        out.files.push((key, bytes));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_stylesheets_files_are_found_from_its_folder() {
        let html = r#"<link rel="stylesheet" href="css/a.css"><img src="gone.png">
            <img src="https://example.com/x.png"><img src="paged-image:u1?x">"#;
        let out = named(html, |key| {
            match key {
            "css/a.css" => Some(Bytes::from_static(
                b"@font-face { font-family: B; src: url(../fonts/b.ttf) } p { background: url(p.png) }",
            )),
            "fonts/b.ttf" | "css/p.png" | "paged-image:u1" => Some(Bytes::from_static(b"x")),
            _ => None,
        }
        });
        let mut files: Vec<&str> = out.files.iter().map(|(k, _)| &**k).collect();
        files.sort_unstable();
        assert_eq!(
            files,
            ["css/a.css", "css/p.png", "fonts/b.ttf", "paged-image:u1"]
        );
        assert_eq!(out.missing, ["gone.png"]);
        assert_eq!(out.faces.len(), 1);
        assert_eq!(out.faces[0].base, "css/");
    }
}
