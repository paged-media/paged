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

//! What a page takes as a picture (engine ADR 1537): the one table of the
//! formats, their names, extensions and media types, and which of them the
//! bytes of a file are.
//!
//! Every surface asks here: the host's place, the editor's pickers and drop
//! zone (through the catalogue), the Office readers. A format is in the
//! table when the engine draws it.

use crate::office::{document_file, DocumentFile};

/// How a picture of a format goes onto a page: in a graphic frame, drawn
/// from its own bytes, or as page items (paths, groups and text). Of two,
/// the first is what it does unless asked.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum PlacedAs {
    Picture,
    PictureOrItems,
    ItemsOrPicture,
    Items,
}

impl PlacedAs {
    /// Whether a graphic frame can hold it.
    pub fn in_a_frame(self) -> bool {
        self != PlacedAs::Items
    }

    /// Whether it can become page items.
    pub fn as_items(self) -> bool {
        self != PlacedAs::Picture
    }

    /// Whether it is a drawing: page items unless a frame is asked to hold
    /// it.
    pub fn is_drawing(self) -> bool {
        matches!(self, PlacedAs::ItemsOrPicture | PlacedAs::Items)
    }
}

/// One format a page takes as a picture.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PictureFormat {
    /// The format's id: its usual extension.
    pub name: &'static str,
    /// Its name in a sentence.
    pub label: &'static str,
    /// Its extensions, the usual one first, without the dot.
    pub extensions: &'static [&'static str],
    /// Its media types, the usual one first.
    pub media_types: &'static [&'static str],
    pub placed: PlacedAs,
}

const fn picture(
    name: &'static str,
    label: &'static str,
    extensions: &'static [&'static str],
    media_types: &'static [&'static str],
) -> PictureFormat {
    PictureFormat {
        name,
        label,
        extensions,
        media_types,
        placed: PlacedAs::Picture,
    }
}

const fn art(
    placed: PlacedAs,
    name: &'static str,
    label: &'static str,
    extensions: &'static [&'static str],
    media_types: &'static [&'static str],
) -> PictureFormat {
    PictureFormat {
        name,
        label,
        extensions,
        media_types,
        placed,
    }
}

/// Every format, the ones a designer meets most first.
pub const PICTURE_FORMATS: &[PictureFormat] = &[
    picture("jpg", "JPEG", &["jpg", "jpeg", "jfif"], &["image/jpeg"]),
    picture("png", "PNG", &["png"], &["image/png"]),
    picture("tif", "TIFF", &["tif", "tiff"], &["image/tiff"]),
    picture(
        "psd",
        "Photoshop",
        &["psd", "psb"],
        &["image/vnd.adobe.photoshop", "application/x-photoshop"],
    ),
    art(
        PlacedAs::PictureOrItems,
        "pdf",
        "PDF",
        &["pdf"],
        &["application/pdf"],
    ),
    art(
        PlacedAs::PictureOrItems,
        "ai",
        "Illustrator",
        &["ai"],
        &[
            "application/illustrator",
            "application/vnd.adobe.illustrator",
        ],
    ),
    art(
        PlacedAs::PictureOrItems,
        "eps",
        "EPS",
        &["eps", "epsf"],
        &["application/postscript", "image/x-eps"],
    ),
    art(
        PlacedAs::ItemsOrPicture,
        "svg",
        "SVG",
        &["svg", "svgz"],
        &["image/svg+xml"],
    ),
    art(
        PlacedAs::Items,
        "dxf",
        "DXF",
        &["dxf"],
        &["image/vnd.dxf", "application/dxf"],
    ),
    picture("webp", "WebP", &["webp"], &["image/webp"]),
    picture("avif", "AVIF", &["avif"], &["image/avif"]),
    picture("jxl", "JPEG XL", &["jxl"], &["image/jxl"]),
    picture("gif", "GIF", &["gif"], &["image/gif"]),
    picture("bmp", "BMP", &["bmp"], &["image/bmp"]),
    picture("dng", "DNG", &["dng"], &["image/x-adobe-dng"]),
    picture("exr", "OpenEXR", &["exr"], &["image/x-exr"]),
    picture("hdr", "Radiance HDR", &["hdr"], &["image/vnd.radiance"]),
    picture("tga", "TGA", &["tga"], &["image/x-tga"]),
    picture("qoi", "QOI", &["qoi"], &["image/qoi"]),
    picture(
        "ico",
        "Windows icon",
        &["ico"],
        &["image/vnd.microsoft.icon", "image/x-icon"],
    ),
];

/// The format named `name`.
pub fn picture_format(name: &str) -> Option<&'static PictureFormat> {
    PICTURE_FORMATS.iter().find(|f| f.name == name)
}

/// The format a file with the extension `ext` claims to be, for a list of
/// names; what it is, [`picture_of`] says.
pub fn picture_with_extension(ext: &str) -> Option<&'static PictureFormat> {
    PICTURE_FORMATS
        .iter()
        .find(|f| f.extensions.iter().any(|e| e.eq_ignore_ascii_case(ext)))
}

/// The format of the picture `bytes` are, by their content; `None` for
/// anything else. An Illustrator file saved with its PDF is a `pdf`, one
/// saved as PostScript an `eps`: that is what is read of it.
pub fn picture_of(bytes: &[u8]) -> Option<&'static PictureFormat> {
    let name = if document_file(bytes) == Some(DocumentFile::Pdf) {
        "pdf"
    } else if is_svg(bytes) {
        "svg"
    } else if is_dxf(bytes) {
        "dxf"
    } else {
        crate::sniff(bytes)?.extension()
    };
    picture_format(name)
}

/// Whether `bytes` are an SVG, or a compressed one: the only gzip file read
/// as a picture.
pub fn is_svg(bytes: &[u8]) -> bool {
    if bytes.starts_with(&[0x1F, 0x8B]) {
        return true;
    }
    // Its root element, after a declaration, comments and a doctype.
    let head = &bytes[..bytes.len().min(1 << 16)];
    let head = head.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(head);
    let head = head.trim_ascii_start();
    if !head.starts_with(b"<") {
        return false;
    }
    let mut rest = head;
    while let Some(at) = rest.iter().position(|b| *b == b'<') {
        rest = &rest[at + 1..];
        let end = if rest.starts_with(b"!--") {
            find(rest, b"-->")
        } else if rest.starts_with(b"?") {
            find(rest, b"?>")
        } else if rest.starts_with(b"!") {
            doctype_end(rest)
        } else {
            let end = rest
                .iter()
                .position(|b| b.is_ascii_whitespace() || matches!(b, b'>' | b'/'))
                .unwrap_or(rest.len());
            let name = &rest[..end];
            let local = name.rsplit(|b| *b == b':').next().unwrap_or(name);
            return local == b"svg";
        };
        match end {
            Some(end) => rest = &rest[end..],
            None => return false,
        }
    }
    false
}

fn find(bytes: &[u8], what: &[u8]) -> Option<usize> {
    bytes.windows(what.len()).position(|w| w == what)
}

/// The end of a doctype, past the entities Illustrator declares in one.
fn doctype_end(bytes: &[u8]) -> Option<usize> {
    let close = bytes.iter().position(|b| *b == b'>')?;
    match bytes[..close].iter().position(|b| *b == b'[') {
        Some(open) => {
            let inner = find(&bytes[open..], b"]")? + open;
            bytes[inner..]
                .iter()
                .position(|b| *b == b'>')
                .map(|e| inner + e)
        }
        None => Some(close),
    }
}

/// Whether `bytes` are a DXF: the binary form's sentinel, or a text file
/// whose first group opens a section (after the comments some writers put
/// before it).
pub fn is_dxf(bytes: &[u8]) -> bool {
    if bytes.starts_with(b"AutoCAD Binary DXF") {
        return true;
    }
    let head = &bytes[..bytes.len().min(4096)];
    let head = head.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(head);
    let mut lines = head.split(|b| *b == b'\n').map(<[u8]>::trim_ascii);
    while let (Some(code), Some(value)) = (lines.next(), lines.next()) {
        match code {
            b"999" => {}
            b"0" => return value == b"SECTION",
            _ => return false,
        }
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Format;

    #[test]
    fn a_format_is_named_once() {
        for (i, f) in PICTURE_FORMATS.iter().enumerate() {
            assert_eq!(f.extensions[0], f.name);
            let upper = f.extensions[f.extensions.len() - 1].to_uppercase();
            assert_eq!(picture_with_extension(&upper), Some(f));
            for other in &PICTURE_FORMATS[i + 1..] {
                assert_ne!(f.name, other.name);
                assert!(f.extensions.iter().all(|e| !other.extensions.contains(e)));
                assert!(f.media_types.iter().all(|m| !other.media_types.contains(m)));
            }
        }
    }

    #[test]
    fn every_container_is_in_the_table() {
        for format in Format::ALL {
            let row = picture_format(format.extension()).expect("a row");
            assert_eq!(row.media_types[0], format.mime(), "{format:?}");
        }
    }

    #[test]
    fn a_file_is_known_by_its_content() {
        let name = |bytes: &[u8]| picture_of(bytes).map(|f| f.name);
        assert_eq!(name(b"%PDF-1.7\n"), Some("pdf"));
        assert_eq!(name(b"%!PS-Adobe-3.0 EPSF-3.0\n"), Some("eps"));
        assert_eq!(name(b"\x89PNG\r\n\x1a\n"), Some("png"));
        assert_eq!(name(b"8BPS\0\x02"), Some("psd"));
        assert_eq!(name(b"  0\r\nSECTION\r\n  2\r\nHEADER\r\n"), Some("dxf"));
        assert_eq!(name(b"999\nmade by x\n0\nSECTION\n"), Some("dxf"));
        assert_eq!(name(b"AutoCAD Binary DXF\r\n\x1a\0"), Some("dxf"));
        for svg in [
            "<svg xmlns=\"http://www.w3.org/2000/svg\"/>",
            "\u{FEFF}<?xml version=\"1.0\"?>\n<!-- <html> -->\n<svg:svg/>",
            "<?xml version=\"1.0\"?><!DOCTYPE svg PUBLIC \"-//W3C//DTD SVG 1.1//EN\" \"x\" [\n\
             <!ENTITY ns \"http://www.w3.org/2000/svg\">\n]>\n<svg>",
        ] {
            assert_eq!(name(svg.as_bytes()), Some("svg"), "{svg}");
        }
        assert_eq!(name(b"\x1F\x8B\x08\0"), Some("svg"));
        for other in [
            &b"<?xml version=\"1.0\"?><Snippet/>"[..],
            b"<html><svg/></html>",
            b"name,price\n1,2\n",
            b"0\nEOF\n",
            b"PK\x03\x04",
            b"",
        ] {
            assert_eq!(name(other), None, "{:?}", String::from_utf8_lossy(other));
        }
    }
}
