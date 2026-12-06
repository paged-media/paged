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

//! Engine ADR 1318 — a long-running host loads documents again and again
//! on one thread, registering its fonts before every load as
//! `DocSession::open` does. What it holds must not grow with the loads.
//!
//! Counted, not measured: the session's face registry (entries, bytes and
//! distinct buffers), the renderer's font-id memo (entries and the bytes
//! it keeps alive) and the bytes the pipeline hashed to name faces. RSS
//! would say the same thing late and noisily.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

use paged_host::{DocSession, NoticeSink, OpenOptions};

fn engine_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

/// The generator's `text` sample (set in Open Sans), written where the
/// host opens it from.
fn text_document(dir: &Path) -> PathBuf {
    let sample = paged_gen::samples::build("text").expect("the text sample");
    let bytes = paged_gen::write_idml(&sample).expect("write the text sample");
    let path = dir.join("text.idml");
    std::fs::write(&path, bytes).expect("write text.idml");
    path
}

/// The faces the document sets in, and one it does not.
fn options() -> OpenOptions {
    let font = |name: &str| engine_root().join("corpus/fonts").join(name);
    OpenOptions {
        fonts: vec![
            font("OpenSans.ttf"),
            font("OpenSans-Italic.ttf"),
            font("Lora.ttf"),
        ],
        ..OpenOptions::default()
    }
}

/// What the session and the thread hold after a load.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Held {
    registry_entries: usize,
    registry_bytes: usize,
    registry_buffers: usize,
    memo_entries: usize,
    memo_bytes: usize,
}

fn held(session: &DocSession) -> Held {
    let registry = session.registered_fonts();
    let buffers: BTreeSet<usize> = registry.iter().map(|e| e.bytes.as_ptr() as usize).collect();
    let memo = paged_renderer::font_id_memo();
    Held {
        registry_entries: registry.len(),
        registry_bytes: registry.iter().map(|e| e.bytes.len()).sum(),
        registry_buffers: buffers.len(),
        memo_entries: memo.entries,
        memo_bytes: memo.bytes,
    }
}

/// Load the document `loads` times in one session; what is held after
/// each load, and the bytes hashed by each.
fn soak(loads: usize) -> Vec<(Held, u64)> {
    let dir = std::env::temp_dir().join(format!("paged-host-soak-{}-{loads}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let doc = text_document(&dir);
    let opts = options();
    let mut session = DocSession::with_sink(NoticeSink::Keep);
    let mut out = Vec::with_capacity(loads);
    for _ in 0..loads {
        let before = paged_compose::perf::snapshot();
        let handle = session.open(&doc, &opts).expect("open");
        assert!(handle.stats.glyphs > 0, "the document's text is set");
        let hashed = paged_compose::perf::snapshot()
            .since(&before)
            .font_bytes_hashed;
        out.push((held(&session), hashed));
    }
    let _ = std::fs::remove_dir_all(&dir);
    out
}

/// Print the table the ADR's numbers come from (`--nocapture`).
fn report(rows: &[(Held, u64)]) {
    let mb = |b: usize| b as f64 / 1_048_576.0;
    for (i, (h, hashed)) in rows.iter().enumerate() {
        if i < 3 || i + 1 == rows.len() {
            eprintln!(
                "load {:>4}: registry {:>3} entries {:>7.2} MB in {:>3} buffers; \
                 memo {:>3} entries {:>6.2} MB; hashed {:>6.2} MB",
                i + 1,
                h.registry_entries,
                mb(h.registry_bytes),
                h.registry_buffers,
                h.memo_entries,
                mb(h.memo_bytes),
                mb(*hashed as usize),
            );
        }
    }
}

/// Every load after the second holds exactly what the second held, and
/// hashes no more than the fallback face that arrives with each load.
fn assert_bounded(rows: &[(Held, u64)]) {
    report(rows);
    let first = rows[0].0;
    let steady = rows[1].0;
    let fallback = paged_host::BUNDLED_FONT.len() as u64;
    for (i, (h, hashed)) in rows.iter().enumerate() {
        assert_eq!(
            (h.registry_entries, h.registry_bytes, h.registry_buffers),
            (
                first.registry_entries,
                first.registry_bytes,
                first.registry_buffers
            ),
            "load {}: the registry grew",
            i + 1
        );
        if i >= 1 {
            assert_eq!(*h, steady, "load {}: what the thread holds grew", i + 1);
            assert!(
                *hashed <= fallback,
                "load {}: {hashed} bytes hashed, more than the fallback face's {fallback}",
                i + 1
            );
        }
    }
    // One buffer per registered face, and the memo holds no more than the
    // faces in use plus the fallback of this load and of the one before.
    assert_eq!(first.registry_buffers, first.registry_entries);
    assert!(
        steady.memo_bytes as u64 <= first.registry_bytes as u64 + 2 * fallback,
        "{steady:?}"
    );
}

#[test]
fn reloading_a_document_holds_no_more_fonts() {
    assert_bounded(&soak(12));
}

#[test]
#[ignore = "soak: 1000 loads (engine ADR 1318); --run-ignored only"]
fn a_thousand_loads_hold_no_more_fonts_than_one() {
    assert_bounded(&soak(1000));
}
