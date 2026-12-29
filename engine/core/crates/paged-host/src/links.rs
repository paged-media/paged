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

//! A document's links and fonts, reported and kept up (engine ADRs 1330,
//! 1331): what `paged links`, `paged fonts`, a script's `doc.links` and
//! `doc.fonts`, and the servers answer.
//!
//! * [`list`] — every placed file with where it resolves now and its
//!   status: `normal`, `missing`, `outOfDate` (the file changed since the
//!   document read it, or appeared after the document drew it missing),
//!   `embedded`.
//! * [`relink`] — the link pointed at another file, one undo step that
//!   keeps the frame and the picture's size in it (engine ADR 1308).
//! * [`update`] — the file read again.
//! * [`embed`] — the file's bytes put into the document, the link keeping
//!   its name: embedding is always asked for, never a side effect of
//!   drawing.
//! * [`fonts`] — every font the text is set in and what serves it: a face
//!   the options registered, one of the font registry's sources, the
//!   fallback face, or nothing (the missing-font report).

use std::path::{Path, PathBuf};

use paged_canvas::channel::{MainToWorkerKind, Mutation};
pub use paged_host_api::{DocumentFont, FontOrigin, FontStatus, LinkInfo, LinkStatus};

use crate::assets::Stamp;
use crate::error::{Error, IoContext, Result};
use crate::session::DocSession;

/// The kind of file a link names, by its name.
pub fn format_of(name: &str) -> String {
    let ext = crate::link::extension(Path::new(name));
    match ext.as_str() {
        "jpg" | "jpeg" => "JPEG".into(),
        "png" => "PNG".into(),
        "tif" | "tiff" => "TIFF".into(),
        "psd" | "psb" => "Photoshop".into(),
        "eps" => "EPS".into(),
        "ai" => "Illustrator".into(),
        "pdf" => "PDF".into(),
        "svg" | "svgz" => "SVG".into(),
        "gif" => "GIF".into(),
        "webp" => "WebP".into(),
        "" => "unknown".into(),
        other => other.to_ascii_uppercase(),
    }
}

/// The file name a link spells (its last path segment, decoded).
pub fn link_name(uri: &str) -> String {
    let spelled = match crate::link::link_path(uri) {
        Some(p) => p.to_string_lossy().replace('\\', "/"),
        None => uri.to_string(),
    };
    spelled
        .trim_end_matches('/')
        .rsplit('/')
        .next()
        .unwrap_or_default()
        .to_string()
}

/// A link's file as a `file:` URI: the absolute path, percent-escaped
/// where a URI needs it, spelled as InDesign spells a Mac path
/// (`file:/Users/…`).
pub fn file_uri(path: &Path) -> String {
    let spelled = path.to_string_lossy().replace('\\', "/");
    let mut out = String::from("file:");
    if !spelled.starts_with('/') {
        out.push('/');
    }
    for b in spelled.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'/' | b'-' | b'_' | b'.' | b'~' | b':' => {
                out.push(b as char)
            }
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

/// The document's links, in the order its spreads and stories hold them.
pub fn list(session: &DocSession) -> Result<Vec<LinkInfo>> {
    let model = session.model()?;
    let assets = session.assets();
    let mut out = Vec::new();
    for link in model.links() {
        let id = format!(
            "{}:{}",
            link.host_kind.to_ascii_lowercase(),
            link.host_self_id
        );
        let inline = link.uri.starts_with("inline:");
        let name = if inline {
            link.host_self_id.clone()
        } else {
            link_name(&link.uri)
        };
        let found = if inline {
            None
        } else {
            assets.and_then(|a| a.links().resolve(&link.uri))
        };
        let stamp = found.as_deref().and_then(Stamp::of);
        let drawn = link.status == "ok";
        let status = if link.embedded {
            LinkStatus::Embedded
        } else if let Some(path) = &found {
            let served = assets.and_then(|a| a.served(&link.uri));
            let changed = served.is_some_and(|s| &s.path != path || Some(s.stamp) != stamp);
            if changed || link.status == "missing" {
                LinkStatus::OutOfDate
            } else {
                LinkStatus::Normal
            }
        } else {
            LinkStatus::Missing
        };
        out.push(LinkInfo {
            format: format_of(&name),
            id,
            name,
            uri: link.uri,
            path: found.map(|p| p.display().to_string()),
            status,
            size: stamp.map(|s| s.len),
            modified: stamp.and_then(|s| s.modified_ms()),
            drawn,
        });
    }
    Ok(out)
}

/// The link `id` names, or the error that lists what the document has.
fn find(session: &DocSession, id: &str) -> Result<LinkInfo> {
    let links = list(session)?;
    let bare = id.rsplit(':').next().unwrap_or(id);
    links
        .iter()
        .find(|l| l.id == id || l.id.rsplit(':').next() == Some(bare))
        .cloned()
        .ok_or_else(|| {
            let known: Vec<&str> = links.iter().map(|l| l.id.as_str()).collect();
            Error::invalid(format!(
                "{id:?} is no link of the document; its links are {}",
                if known.is_empty() {
                    "none".to_string()
                } else {
                    known.join(", ")
                }
            ))
        })
}

/// The `Self` id of a link's frame.
fn frame_of(link: &LinkInfo) -> String {
    link.id.rsplit(':').next().unwrap_or(&link.id).to_string()
}

fn relinked(
    session: &mut DocSession,
    link: &LinkInfo,
    uri: String,
    bytes: Option<Vec<u8>>,
) -> Result<()> {
    let reply = session.send(MainToWorkerKind::Mutate(Mutation::RelinkImage {
        element_id: frame_of(link),
        uri,
        bytes: bytes.map(Into::into),
    }))?;
    crate::link::applied(reply, &format!("relink {}", link.id))
}

/// The link after a change, by its id.
fn row(session: &DocSession, id: &str) -> Result<LinkInfo> {
    find(session, id)
}

/// Point the link `id` at the file `file`: the document keeps a link to
/// it (a `file:` URI of its absolute path), drawn from disk; the frame,
/// its fitting and the picture's size in it stay (engine ADR 1308). One
/// undo step.
pub fn relink(session: &mut DocSession, id: &str, file: &Path) -> Result<LinkInfo> {
    let link = find(session, id)?;
    if !file.is_file() {
        return Err(Error::invalid(format!(
            "{} is no file to relink {} to",
            file.display(),
            link.id
        )));
    }
    let absolute: PathBuf = file
        .canonicalize()
        .io_context(|| format!("resolve {}", file.display()))?;
    let uri = file_uri(&absolute);
    if let Some(assets) = session.assets() {
        assets.forget(&uri);
    }
    relinked(session, &link, uri, None)?;
    row(session, &link.id)
}

/// Read the file of the link `id` again, and draw the document with it.
pub fn update(session: &mut DocSession, id: &str) -> Result<LinkInfo> {
    let link = find(session, id)?;
    match link.status {
        LinkStatus::Missing => {
            return Err(Error::invalid(format!(
                "{} is missing: no file answers {}; relink it",
                link.id, link.uri
            )))
        }
        LinkStatus::Embedded => return Ok(link),
        LinkStatus::Normal | LinkStatus::OutOfDate => {}
    }
    if let Some(assets) = session.assets() {
        assets.forget(&link.uri);
    }
    session
        .model_mut()?
        .reload_links(std::slice::from_ref(&link.uri))
        .map_err(|e| Error::engine(format!("update {}: {e:?}", link.id)))?;
    row(session, &link.id)
}

/// Every out-of-date link read again: what opening a document after its
/// files changed would do. Answers the links it updated.
pub fn update_all(session: &mut DocSession) -> Result<Vec<LinkInfo>> {
    let stale: Vec<String> = list(session)?
        .into_iter()
        .filter(|l| l.status == LinkStatus::OutOfDate)
        .map(|l| l.id)
        .collect();
    stale.iter().map(|id| update(session, id)).collect()
}

/// Embed the file of the link `id` as it is on disk now: the document
/// carries its bytes and keeps the link's name. One undo step.
pub fn embed(session: &mut DocSession, id: &str) -> Result<LinkInfo> {
    let link = find(session, id)?;
    if link.status == LinkStatus::Embedded {
        return Ok(link);
    }
    let Some(path) = link.path.as_deref().map(PathBuf::from) else {
        return Err(Error::invalid(format!(
            "{} is missing: no file answers {}; relink it first",
            link.id, link.uri
        )));
    };
    let bytes = std::fs::read(&path).io_context(|| format!("read {}", path.display()))?;
    relinked(session, &link, link.uri.clone(), Some(bytes))?;
    row(session, &link.id)
}

/// The fonts the document's text is set in and what serves each: a face
/// the options registered, a face of the registry's sources (the
/// document's `Document fonts/`, the font folders, the system's), the
/// fallback face, or nothing. A face of the family that lacks the asked
/// style sets the text in its own: `substituted`.
pub fn fonts(session: &DocSession) -> Result<Vec<DocumentFont>> {
    let model = session.model()?;
    let registry = crate::fonts::shared();
    let fallback = model.default_font_bytes();
    let mut out = Vec::new();
    for (family, runs, styles) in model.font_asks() {
        // Text no font is named for is set in the fallback face: reported
        // under that face's family, or missing without one.
        if family.is_empty() {
            let named = fallback.and_then(|b| {
                paged_renderer::asset::face_family_names(b)
                    .into_iter()
                    .next()
            });
            out.push(DocumentFont {
                family: named.clone().unwrap_or_default(),
                style: "Regular".into(),
                status: if named.is_some() {
                    FontStatus::Installed
                } else {
                    FontStatus::Missing
                },
                origin: named.as_ref().map(|_| FontOrigin::Fallback),
                path: None,
                postscript_name: fallback.and_then(|b| paged_canvas::font_postscript_name(b)),
                runs,
            });
            continue;
        }
        for style in styles {
            let asked = style.as_deref();
            let shown = asked.unwrap_or("Regular").to_string();
            let registered =
                paged_canvas::font_face_lookup(session.registered_fonts(), &family, asked);
            let (status, origin, path, postscript) = if let Some(entry) = registered {
                let supplies = paged_renderer::asset::face_supplies(&entry.bytes, &family, asked);
                (
                    supplies,
                    Some(FontOrigin::Registered),
                    registry
                        .file_of(&entry.bytes)
                        .map(|p| p.display().to_string()),
                    paged_canvas::font_postscript_name(&entry.bytes),
                )
            } else if let Some(entry) =
                paged_canvas::font_face_lookup(model.carried_fonts(), &family, asked)
            {
                // A face the document's own container carries (engine ADR 1535).
                (
                    paged_renderer::asset::face_supplies(&entry.bytes, &family, asked),
                    Some(FontOrigin::Document),
                    None,
                    paged_canvas::font_postscript_name(&entry.bytes),
                )
            } else if let Some(found) = session
                .assets()
                // The fallback face serves its own family before the
                // sources do, as the resolver has it.
                .filter(|_| {
                    !fallback.is_some_and(|b| paged_renderer::asset::face_is_family(b, &family))
                })
                .and_then(|a| registry.find(a.fonts(), &family, asked))
            {
                (
                    found.face.supplies(asked),
                    Some(found.origin),
                    Some(found.face.path.display().to_string()),
                    found.face.postscript_name.clone(),
                )
            } else if let Some(bytes) = fallback {
                (
                    paged_renderer::asset::face_supplies(bytes, &family, asked),
                    Some(FontOrigin::Fallback),
                    None,
                    paged_canvas::font_postscript_name(bytes),
                )
            } else {
                out.push(DocumentFont {
                    family: family.clone(),
                    style: shown,
                    status: FontStatus::Missing,
                    origin: None,
                    path: None,
                    postscript_name: None,
                    runs,
                });
                continue;
            };
            out.push(DocumentFont {
                family: family.clone(),
                style: shown,
                status: if status {
                    FontStatus::Installed
                } else {
                    FontStatus::Substituted
                },
                origin,
                path,
                postscript_name: postscript,
                runs,
            });
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_link_names_its_file_and_its_kind() {
        assert_eq!(
            link_name("file:/Users/a/Links/my%20photo.JPG"),
            "my photo.JPG"
        );
        assert_eq!(link_name("file:C:/Jobs/logo.ai"), "logo.ai");
        assert_eq!(link_name("photo.png"), "photo.png");
        assert_eq!(format_of("my photo.JPG"), "JPEG");
        assert_eq!(format_of("logo.ai"), "Illustrator");
        assert_eq!(format_of("x.psd"), "Photoshop");
        assert_eq!(
            file_uri(Path::new("/Users/a/Links/my photo.jpg")),
            "file:/Users/a/Links/my%20photo.jpg"
        );
        assert_eq!(
            crate::link::link_path(&file_uri(Path::new("/a/é b.png"))),
            Some(PathBuf::from("/a/é b.png"))
        );
    }
}
