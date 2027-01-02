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

//! `paged export --tagged` / `--bookmarks` / `--comments` reach the PDF writer: the
//! flags were wire options with no CLI spelling.

use std::path::PathBuf;
use std::process::Command;

fn export(stem: &str, flags: &[&str]) -> Vec<u8> {
    let repo = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..");
    let out = std::env::temp_dir().join(format!(
        "paged-pdf-flags-{stem}-{}-{}.pdf",
        flags.len(),
        std::process::id()
    ));
    let run = Command::new(env!("CARGO_BIN_EXE_paged"))
        .arg("export")
        .arg(repo.join(format!("corpus/generated/{stem}.idml")))
        .args(["--format", "pdf", "-o", out.to_str().unwrap()])
        .args(flags)
        .output()
        .expect("run paged export");
    assert!(
        run.status.success(),
        "{}",
        String::from_utf8_lossy(&run.stderr)
    );
    std::fs::read(&out).expect("pdf written")
}

fn has(pdf: &[u8], needle: &str) -> bool {
    pdf.windows(needle.len()).any(|w| w == needle.as_bytes())
}

#[test]
fn tagged_flag_writes_a_structure_tree() {
    assert!(!has(&export("text", &[]), "/StructTreeRoot"));
    let pdf = export("text", &["--tagged"]);
    assert!(has(&pdf, "/StructTreeRoot"));
    assert!(has(&pdf, "/MarkInfo"));
}

#[test]
fn bookmarks_flag_writes_the_outline() {
    assert!(has(&export("navigation", &["--bookmarks"]), "/Outlines"));
}

#[test]
fn comments_flag_is_accepted_and_a_document_without_comments_gets_no_notes() {
    let pdf = export("text", &["--comments"]);
    assert!(has(&pdf, "%PDF-"));
    assert!(!has(&pdf, "/Subtype /Text"));
}

#[test]
fn all_pages_are_the_document_whatever_a_profile_names() {
    let file = std::env::temp_dir().join(format!("paged-first-page-{}.json", std::process::id()));
    std::fs::write(&file, r#"{ "pages": [0] }"#).unwrap();
    let path = file.to_str().unwrap();
    let whole = export("navigation", &[]);
    assert_eq!(export("navigation", &["--pages", "all"]), whole);
    let first = export("navigation", &["--profile", path]);
    assert_ne!(first, whole);
    assert_eq!(export("navigation", &["--pages", "1"]), first);
    assert_eq!(
        export("navigation", &["--profile", path, "--pages", "all"]),
        whole
    );
    std::fs::remove_file(&file).unwrap();
}

/// Engine ADR 1531: a profile file is the flags it spells, one of paged's
/// profiles under them when it names one, and a flag wins over the file.
#[test]
fn a_profile_file_exports_what_its_settings_do() {
    let file = std::env::temp_dir().join(format!("paged-house-{}.json", std::process::id()));
    std::fs::write(
        &file,
        r#"{ "profile": "screen", "cropMarks": true, "bleed": [9, 9, 9, 9] }"#,
    )
    .unwrap();
    let path = file.to_str().unwrap();
    let spelled = ["--profile", "screen", "--crop-marks", "--bleed", "9,9,9,9"];
    assert_eq!(
        export("text", &["--profile", path]),
        export("text", &spelled)
    );
    let mut more = spelled.to_vec();
    more.push("--color-bars");
    assert_eq!(
        export("text", &["--profile", path, "--color-bars"]),
        export("text", &more)
    );
    std::fs::remove_file(&file).unwrap();
}
