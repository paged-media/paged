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

//! Document files other applications write, told by their content: what a
//! host opens through a reader of its own, whatever the file is called.

/// A document file of another application.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum DocumentFile {
    /// A PowerPoint presentation, template or show.
    Presentation,
    /// A Word document or template.
    Word,
    /// An Excel workbook.
    Workbook,
    /// An OpenDocument text.
    OpenText,
    /// An OpenDocument spreadsheet or its template.
    OpenWorkbook,
    /// Rich Text Format.
    Rtf,
    /// A PDF, or an Illustrator file, which carries one.
    Pdf,
    /// An HTML page, or a part of one.
    Html,
    /// Office's binary format before 2007 (`.doc`, `.ppt`, `.xls`), which no
    /// reader takes.
    OldOffice,
}

/// The document file the bytes are, if they are one another application
/// writes. A Paged or IDML package is `None`: the engine reads those.
pub fn document_file(bytes: &[u8]) -> Option<DocumentFile> {
    if bytes.starts_with(b"{\\rtf") {
        return Some(DocumentFile::Rtf);
    }
    // A PDF's header may follow up to a kilobyte of anything but a package,
    // which can hold a PDF that near its start.
    let head = &bytes[..bytes.len().min(1024)];
    if !bytes.starts_with(b"PK") && head.windows(5).any(|w| w == b"%PDF-") {
        return Some(DocumentFile::Pdf);
    }
    if bytes.starts_with(b"\xD0\xCF\x11\xE0\xA1\xB1\x1A\xE1") {
        return Some(DocumentFile::OldOffice);
    }
    if !bytes.starts_with(b"PK") {
        return is_html(bytes).then_some(DocumentFile::Html);
    }
    let mut open_packaging = false;
    let mut kind = None;
    for name in zip_names(bytes) {
        match name {
            b"[Content_Types].xml" => open_packaging = true,
            b"ppt/presentation.xml" => kind = Some(DocumentFile::Presentation),
            // Word names it `document2.xml` in a file it recovered.
            _ if name.starts_with(b"word/document") && name.ends_with(b".xml") => {
                kind = Some(DocumentFile::Word);
            }
            b"xl/workbook.xml" => kind = Some(DocumentFile::Workbook),
            _ => {}
        }
    }
    if open_packaging && kind.is_some() {
        return kind;
    }
    // An OpenDocument package names its type first, stored.
    let named = bytes
        .get(30..)?
        .strip_prefix(b"mimetypeapplication/vnd.oasis.opendocument.")?;
    if named.starts_with(b"text") {
        Some(DocumentFile::OpenText)
    } else {
        named
            .starts_with(b"spreadsheet")
            .then_some(DocumentFile::OpenWorkbook)
    }
}

/// The elements an HTML file, or a part of one, starts with.
const HTML_STARTS: [&str; 44] = [
    "html",
    "head",
    "body",
    "title",
    "meta",
    "link",
    "base",
    "style",
    "script",
    "noscript",
    "template",
    "div",
    "p",
    "span",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "header",
    "footer",
    "main",
    "nav",
    "section",
    "article",
    "aside",
    "figure",
    "table",
    "ul",
    "ol",
    "dl",
    "blockquote",
    "pre",
    "form",
    "img",
    "a",
    "b",
    "i",
    "em",
    "strong",
    "center",
    "hr",
    "br",
];

/// Whether the text is HTML: its first tag is one of HTML's, or its document
/// type says so. In a file with an XML declaration only `<html>` counts.
fn is_html(bytes: &[u8]) -> bool {
    let mut rest = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes);
    let past = |text: &'_ [u8], end: &[u8]| {
        let at = text.windows(end.len()).position(|w| w == end);
        at.map(|i| i + end.len())
    };
    let mut xml = false;
    loop {
        rest = rest.trim_ascii_start();
        let skip = if rest.starts_with(b"<!--") {
            past(rest, b"-->")
        } else if rest.starts_with(b"<?") {
            xml |= rest.starts_with(b"<?xml");
            past(rest, b"?>")
        } else {
            break;
        };
        let Some(skip) = skip else { return false };
        rest = &rest[skip..];
    }
    let word = |text: &'_ [u8]| {
        let ends = |c: &u8| c.is_ascii_whitespace() || matches!(c, b'>' | b'/');
        let word = &text[..text.iter().position(ends)?];
        String::from_utf8(word.to_ascii_lowercase()).ok()
    };
    match word(rest) {
        Some(tag) if tag == "<!doctype" => {
            word(rest[tag.len()..].trim_ascii_start()).as_deref() == Some("html")
        }
        Some(tag) => match tag.strip_prefix('<') {
            Some(name) if xml => name == "html",
            Some(name) => HTML_STARTS.contains(&name),
            None => false,
        },
        None => false,
    }
}

/// The names of a zip archive's entries, from its central directory. Ends
/// where the directory stops making sense; empty for anything else.
pub fn zip_names(bytes: &[u8]) -> impl Iterator<Item = &[u8]> {
    let mut at = directory(bytes);
    std::iter::from_fn(move || {
        let entry = bytes.get(at?..)?;
        if !entry.starts_with(b"PK\x01\x02") {
            return None;
        }
        let [name, extra, comment] = [28, 30, 32].map(|o| int(entry, o, 2));
        let (name, extra, comment) = (name?, extra?, comment?);
        at = Some(at? + 46 + name + extra + comment);
        entry.get(46..46 + name)
    })
}

/// Where the central directory starts: the end record's word for it.
fn directory(bytes: &[u8]) -> Option<usize> {
    // The end record is 22 bytes and a comment of up to 64 KiB.
    let from = bytes.len().saturating_sub(22 + 0xFFFF);
    let end = bytes[from..].windows(4).rposition(|w| w == b"PK\x05\x06")?;
    let end = bytes.get(from + end..from + end + 22)?;
    int(end, 16, 4)
}

fn int(bytes: &[u8], at: usize, len: usize) -> Option<usize> {
    let field = bytes.get(at..at.checked_add(len)?)?;
    Some(
        field
            .iter()
            .rev()
            .fold(0, |n, &b| (n << 8) | usize::from(b)),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A zip of empty stored entries.
    fn zip(names: &[&str]) -> Vec<u8> {
        let (mut out, mut directory) = (Vec::new(), Vec::new());
        for name in names {
            let at = out.len() as u32;
            let mut local = vec![0u8; 30];
            local[..4].copy_from_slice(b"PK\x03\x04");
            local[26..28].copy_from_slice(&(name.len() as u16).to_le_bytes());
            out.extend(local);
            out.extend(name.as_bytes());
            let mut entry = vec![0u8; 46];
            entry[..4].copy_from_slice(b"PK\x01\x02");
            entry[28..30].copy_from_slice(&(name.len() as u16).to_le_bytes());
            entry[42..46].copy_from_slice(&at.to_le_bytes());
            directory.extend(entry);
            directory.extend(name.as_bytes());
        }
        let start = out.len() as u32;
        let mut end = vec![0u8; 22];
        end[..4].copy_from_slice(b"PK\x05\x06");
        end[10..12].copy_from_slice(&(names.len() as u16).to_le_bytes());
        end[12..16].copy_from_slice(&(directory.len() as u32).to_le_bytes());
        end[16..20].copy_from_slice(&start.to_le_bytes());
        out.extend(directory);
        out.extend(end);
        out
    }

    #[test]
    fn an_office_package_is_told_by_its_main_part() {
        let of = |main| document_file(&zip(&["[Content_Types].xml", "_rels/.rels", main]));
        assert_eq!(of("ppt/presentation.xml"), Some(DocumentFile::Presentation));
        assert_eq!(of("word/document.xml"), Some(DocumentFile::Word));
        assert_eq!(of("word/document2.xml"), Some(DocumentFile::Word));
        assert_eq!(of("xl/workbook.xml"), Some(DocumentFile::Workbook));
        assert_eq!(of("other.xml"), None);
    }

    #[test]
    fn an_open_document_is_told_by_the_type_it_names_first() {
        let of = |kind: &str| {
            let mut file = vec![0u8; 30];
            file[..4].copy_from_slice(b"PK\x03\x04");
            file.extend(b"mimetypeapplication/vnd.oasis.opendocument.");
            file.extend(kind.as_bytes());
            document_file(&file)
        };
        assert_eq!(of("text"), Some(DocumentFile::OpenText));
        assert_eq!(of("spreadsheet"), Some(DocumentFile::OpenWorkbook));
        assert_eq!(of("spreadsheet-template"), Some(DocumentFile::OpenWorkbook));
        assert_eq!(of("graphics"), None);
    }

    #[test]
    fn a_paged_package_that_keeps_an_office_file_is_the_engine_s() {
        let own = zip(&["mimetype", "designmap.xml", "paged/m/ppt/presentation.xml"]);
        assert_eq!(document_file(&own), None);
    }

    #[test]
    fn rtf_and_pdf_are_told_by_their_first_bytes() {
        assert_eq!(document_file(br"{\rtf1\ansi x}"), Some(DocumentFile::Rtf));
        assert_eq!(document_file(b"%PDF-1.7\n"), Some(DocumentFile::Pdf));
        assert_eq!(
            document_file(b"\xEF\xBB\xBF\n%PDF-1.4"),
            Some(DocumentFile::Pdf)
        );
        assert_eq!(
            document_file(b"\xD0\xCF\x11\xE0\xA1\xB1\x1A\xE1\0\0"),
            Some(DocumentFile::OldOffice)
        );
        assert_eq!(document_file(b"PK\x03\x04 %PDF-1.7"), None);
        assert_eq!(document_file(b"plain text"), None);
        assert_eq!(document_file(b""), None);
    }

    #[test]
    fn html_is_told_by_its_first_tag() {
        for html in [
            "<!DOCTYPE html><html>",
            "\u{feff}\n<!-- a page --> <!doctype HTML PUBLIC \"-//W3C//DTD HTML 4.01//EN\">",
            "<?xml version=\"1.0\"?>\n<!DOCTYPE html PUBLIC \"x\">",
            "<?xml version=\"1.0\"?><html xmlns=\"http://www.w3.org/1999/xhtml\">",
            "<HTML lang=en>",
            "  <p>A part of a page",
            "<br/>",
        ] {
            assert_eq!(
                document_file(html.as_bytes()),
                Some(DocumentFile::Html),
                "{html}"
            );
        }
        for other in [
            "<svg xmlns=\"http://www.w3.org/2000/svg\"/>",
            "<!DOCTYPE svg PUBLIC \"x\">",
            "<?xml version=\"1.0\"?><table/>",
            "<catalog><p/></catalog>",
            "<!-- never closed <p>",
            "<",
            "p { color: red }",
        ] {
            assert_eq!(document_file(other.as_bytes()), None, "{other}");
        }
    }

    #[test]
    fn a_damaged_archive_names_what_it_can() {
        let whole = zip(&["a", "bc"]);
        assert_eq!(zip_names(&whole).collect::<Vec<_>>(), [&b"a"[..], b"bc"]);
        for cut in 0..whole.len() {
            assert_eq!(zip_names(&whole[..cut]).count(), 0, "cut at {cut}");
            let _ = document_file(&whole[..cut]);
        }
        // A directory that points outside the file.
        let mut wild = whole.clone();
        let at = wild.len() - 6;
        wild[at..at + 4].copy_from_slice(&u32::MAX.to_le_bytes());
        assert_eq!(zip_names(&wild).count(), 0);
    }
}
