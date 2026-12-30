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

//! The files of other applications from the command line (engine ADR 1535):
//! opened by content, written back, and exported like any document.

use crate::golden::{assert_pdf, Fx};
use std::path::{Path, PathBuf};

fn module(path: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../../modules")
        .join(path)
}

/// Each file, under a name that says nothing of its kind.
#[test]
fn a_presentation_a_word_file_and_a_workbook_export_as_pdf() {
    for (file, own) in [
        ("slide/slide-conformance/fixtures/charts.pptx", "pptx"),
        (
            "doc/packages/doc-bundle/test/fixtures/structure.docx",
            "docx",
        ),
        ("sheet/corpus/xlsx-corpus/02-formulas.xlsx", "xlsx"),
    ] {
        let fx = Fx::new(&format!("other-files-{own}"));
        let source = std::fs::read(module(file)).unwrap_or_else(|e| panic!("{file}: {e}"));
        fx.write("source", &source);
        // Every page that is drawn, those the text overflows onto too.
        let digest = fx.run(&["digest", "source"]).code(0).json();
        let pages = digest["pageDigests"].as_object().unwrap().len();
        assert!(pages > 0, "{file}");
        fx.run(&["export", "source", "-o", "out.pdf"]).code(0);
        assert_pdf(&fx.read("out.pdf"), pages);
        // Nothing was changed: the file itself is what comes back.
        let back = format!("back.{own}");
        fx.run(&["export", "source", "-o", &back]).code(0);
        assert!(fx.read(&back) == source, "{file} was rewritten");
        assert!(fx.read("source") == source, "{file} itself was changed");
    }
}

/// Fonts and folders that are not there are refused by every surface: the
/// document would open without them, and nothing would say so.
#[test]
fn a_font_or_folder_that_is_not_there_is_refused() {
    let fx = Fx::new("missing-assets");
    fx.run(&["new", "--size", "a5", "-o", "d.paged"]).code(0);
    for flag in ["--fonts", "--font-folder", "--link-folder"] {
        let r = fx.run(&["export", "d.paged", "-o", "d.pdf", flag, "nowhere"]);
        let r = r.code(2);
        assert!(r.stderr.contains("nowhere"), "{flag}: {}", r.stderr);
    }
    for option in ["fonts", "fontFolders", "linkFolders"] {
        let source = format!("paged.open('d.paged', {{ {option}: ['nowhere'] }});");
        fx.write("job.js", source);
        let r = fx.run(&["script", "job.js"]).code(1);
        let said = "nowhere: no such file or folder";
        assert!(r.stderr.contains(said), "{option}: {}", r.stderr);
    }
    let load = r#"{"cmd":"load","path":"d.paged","fonts":["nowhere"]}"#;
    let r = fx.run_stdin(&["session"], Some(format!("{load}\n").as_bytes()));
    assert!(r.stdout.contains("read fonts nowhere"), "{}", r.stdout);
}
