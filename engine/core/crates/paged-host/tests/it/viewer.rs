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

//! The viewer lays a document out as `paged render` does (engine ADR 1525):
//! its one load path, `paged_sdk::viewer_build`, against this host's own
//! open of the same bytes, page by page.

use paged_host::{DocSession, OpenOptions};
use paged_renderer::BytesResolver;

/// Samples that differ where two loads can: text without its face, master
/// items, tables, footnotes, spot and process ink, effects, facing pages,
/// layers that do not print.
const SAMPLES: &[&str] = &[
    "text",
    "images",
    "transparency",
    "gradients",
    "tables",
    "footnotes",
    "effects-attrs",
    "fieldwork-issue-04",
];

/// The page digests of `bytes` opened by the host to be written out.
fn rendered(bytes: Vec<u8>, name: &str, cmyk_profile: Option<String>) -> Vec<u64> {
    let mut session = DocSession::new();
    let options = OpenOptions {
        no_system_fonts: true,
        for_output: true,
        cmyk_profile,
        ..OpenOptions::default()
    };
    session
        .open_bytes(bytes, name, &options)
        .unwrap_or_else(|e| panic!("{name}: {e}"));
    let model = session.model().expect("a document");
    model
        .built()
        .pages
        .iter()
        .map(|p| p.list.digest())
        .collect()
}

fn viewed(bytes: &[u8], name: &str, assets: &BytesResolver) -> Vec<u64> {
    let opened =
        paged_renderer::container::open_document(bytes).unwrap_or_else(|e| panic!("{name}: {e}"));
    let build = paged_sdk::viewer_build(&opened.document, None, assets)
        .unwrap_or_else(|e| panic!("{name}: {e}"));
    build.built.pages.iter().map(|p| p.list.digest()).collect()
}

fn sample(name: &str) -> Vec<u8> {
    let sample = paged_gen::samples::build(name).unwrap_or_else(|| panic!("no sample {name}"));
    paged_gen::write_idml(&sample).expect("write")
}

/// The profile this machine's host opens `bytes` with, registered as a page
/// that embeds the viewer registers it: under the name the document gives.
fn profiles_of_the_host(bytes: &[u8]) -> BytesResolver {
    let mut assets = BytesResolver::new();
    let opened = paged_renderer::container::open_document(bytes).expect("open");
    let declared = opened.document.designmap.color_settings.cmyk_profile;
    if let Some(name) = declared {
        let given = std::env::var_os("PAGED_CMYK_PROFILE").filter(|p| !p.is_empty());
        let profile = match given {
            Some(path) => std::fs::read(path).ok(),
            None => paged_color::profiles::resolve_by_name(&name),
        };
        if let Some(profile) = profile {
            assets.icc.insert(name, profile.into());
        }
    }
    assets
}

#[test]
fn the_viewer_lays_out_what_the_host_renders() {
    for name in SAMPLES {
        let bytes = sample(name);
        let host = rendered(bytes.clone(), name, None);
        assert!(!host.is_empty(), "{name} has pages");
        assert_eq!(
            viewed(&bytes, name, &profiles_of_the_host(&bytes)),
            host,
            "{name}"
        );
    }
}

/// The host is given the profile, the viewer has it registered under the
/// name the document gives: the same colours.
#[test]
fn the_viewer_converts_cmyk_with_the_profile_the_document_names() {
    const NAME: &str = "Coated FOGRA39 (ISO 12647-2:2004)";
    let Some(profile) = paged_color::test_profiles::read_cmyk_profile(env!("CARGO_MANIFEST_DIR"))
    else {
        paged_test_resources::skip!(
            paged_test_resources::Resource::Icc,
            "{}",
            paged_color::test_profiles::NO_PROFILE_HINT
        );
    };
    let name = "fieldwork-issue-04";
    let bytes = sample(name);
    let mut opened = paged_renderer::container::open_document(&bytes).expect("open");
    opened.document.designmap.color_settings.cmyk_profile = Some(NAME.to_string());

    let bare =
        paged_sdk::viewer_build(&opened.document, None, &BytesResolver::new()).expect("bare");
    let missing: Vec<&str> = bare.losses.iter().map(|l| l.code.as_str()).collect();
    assert!(
        missing.contains(&"idml.import.cmykProfileMissing"),
        "{missing:?}"
    );

    let mut assets = BytesResolver::new();
    assets.icc.insert(NAME.to_string(), profile.clone().into());
    let build = paged_sdk::viewer_build(&opened.document, None, &assets).expect("build");
    assert!(
        build
            .losses
            .iter()
            .all(|l| l.code != "idml.import.cmykProfileMissing"),
        "{:?}",
        build.losses
    );
    let viewed: Vec<u64> = build.built.pages.iter().map(|p| p.list.digest()).collect();

    let file = tempfile::NamedTempFile::new().expect("a file");
    std::fs::write(file.path(), &profile).expect("write");
    let given = file.path().to_string_lossy().into_owned();
    assert_eq!(viewed, rendered(bytes, name, Some(given)));
}
