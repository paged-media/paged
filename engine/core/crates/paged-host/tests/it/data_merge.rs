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

//! Data merge on the application host (engine ADR 1350): a data source in
//! the sandbox, its image fields' pictures read beside it and embedded, the
//! fonts the host lays out with — InDesign's recordings merge alike, the
//! overset records included.

use std::path::{Path, PathBuf};

use paged_host::{App, AppOptions, ConsoleSink, Mount, NoticeSink, OpenOptions};
use paged_host_api::{DataMergeOptions, DocumentHost, VPath};
use serde_json::Value;

fn lane() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../../modules/data/conformance/indesign-merge")
}

fn host(dir: &Path) -> App {
    App::new(AppOptions {
        mounts: vec![Mount {
            at: VPath::root(),
            dir: dir.to_path_buf(),
            writable: true,
        }],
        assets: OpenOptions::default(),
        notices: NoticeSink::Keep,
        console: ConsoleSink::Keep,
        profiles: Vec::new(),
    })
}

/// The lane's files of one recording, laid out as a job would: the
/// template, the data source in `data/`, the pictures beside it.
fn lay_out(dir: &Path, id: &str) {
    std::fs::create_dir_all(dir.join("data")).unwrap();
    std::fs::copy(
        lane().join(format!("templates/{id}.idml")),
        dir.join("template.idml"),
    )
    .unwrap();
    std::fs::copy(
        lane().join(format!("csv/{id}.csv")),
        dir.join("data/source.csv"),
    )
    .unwrap();
    for image in ["red.png", "green.png", "blue.png"] {
        std::fs::copy(
            lane().join("images").join(image),
            dir.join("data").join(image),
        )
        .unwrap();
    }
}

#[test]
fn every_recording_merges_on_the_host_with_its_fonts_and_pictures() {
    let fixtures: Value =
        serde_json::from_slice(&std::fs::read(lane().join("fixtures.json")).unwrap()).unwrap();
    for fx in fixtures["fixtures"].as_array().unwrap() {
        let id = fx["id"].as_str().unwrap();
        let rec: Value = serde_json::from_slice(
            &std::fs::read(lane().join(format!("recorded/{id}.json"))).unwrap(),
        )
        .unwrap();
        let dir = tempfile::tempdir().unwrap();
        lay_out(dir.path(), id);
        let mut app = host(dir.path());
        let doc = app
            .open(
                &VPath::parse("/template.idml").unwrap(),
                &Default::default(),
            )
            .unwrap();
        let m = &fx["merge"];
        let mut options = DataMergeOptions {
            remove_blank_lines: m["removeBlankLines"].as_bool().unwrap_or(false),
            ..Default::default()
        };
        if m["recordsPerPage"] == "multiple" {
            options.records_per_page = paged_merge::PerPage::Multiple;
            options.arrange = serde_json::from_value(m["arrangeBy"].clone()).unwrap();
            options.row_spacing = m["rowSpacing"].as_f64().unwrap_or(0.0);
            options.column_spacing = m["columnSpacing"].as_f64().unwrap_or(0.0);
        }
        let report = app
            .data_merge(doc, &VPath::parse("/data/source.csv").unwrap(), &options)
            .unwrap();
        assert_eq!(report["ok"], true, "{id}");
        assert_eq!(
            report["pages"].as_array().unwrap().len() as u64,
            rec["merged"]["page_count"].as_u64().unwrap(),
            "{id}"
        );
        // Overset, record by record, as InDesign reported it.
        let recorded: Vec<bool> = rec["merged"]["pages"]
            .as_array()
            .unwrap()
            .iter()
            .flat_map(|p| p["text_frames"].as_array().unwrap().iter())
            .map(|t| t["overset"].as_bool().unwrap())
            .collect();
        let ours: Vec<bool> = report["records"]
            .as_array()
            .unwrap()
            .iter()
            .flat_map(|r| r["frames"].as_array().unwrap().iter())
            .filter(|f| f["storyId"].is_string())
            .map(|f| f["overset"].as_bool().unwrap())
            .collect();
        assert_eq!(ours.len(), recorded.len(), "{id}");
        assert_eq!(
            ours.iter().filter(|o| **o).count(),
            recorded.iter().filter(|o| **o).count(),
            "{id}: overset records"
        );
        // Every picture is in its frame: the links resolve.
        let links = app.model(doc).unwrap().links();
        let wanted = rec["merged"]["pages"]
            .as_array()
            .unwrap()
            .iter()
            .flat_map(|p| p["rectangles"].as_array().unwrap().iter())
            .filter(|r| r["graphic"]["name"].is_string())
            .count();
        assert_eq!(links.len(), wanted, "{id}: {links:?}");
        assert!(
            links.iter().all(|l| l.status != "missing"),
            "{id}: {links:?}"
        );
    }
}

#[test]
fn a_script_merges_a_data_source_from_the_sandbox() {
    let dir = tempfile::tempdir().unwrap();
    lay_out(dir.path(), "image-field");
    let mut app = host(dir.path());
    let result = app.run_script(
        r#"const d = paged.open("/template.idml");
           const r = d.dataMerge("/data/source.csv", { records: "2-3" });
           console.log(r.pages.length, r.records.map(x => x.number).join(","));
           d.export("/merged.pdf");
           try { d.dataMerge("/data/none.csv") } catch (e) { console.log(e.code) }"#,
        paged_script::ScriptBudget {
            wall_clock_ms: None,
            ..Default::default()
        },
    );
    assert_eq!(result.error, None, "{:?}", result.output);
    assert_eq!(result.output, ["[log] 2 2,3", "[log] notFound"]);
    assert!(dir.path().join("merged.pdf").exists());
}

/// A frame whose text has several looks: a bold, centred name over a small
/// line with a bold field in it, and a red stretch from that line's last
/// field over the paragraph's end into the next.
const LOOKS: &str = r#"
const page = JSON.parse(paged.pages())[0].selfId;
const box = String(paged.insertTextFrame(page, [400, 40, 600, 300]));
const [story] = JSON.parse(paged.stories()).slice(-1);
paged.insertText(story.selfId, 0, "<<name>>\nArt. <<sku>>, <<size>>\n<<note>>");
const look = (from, to, set) => {
  for (const [path, value] of Object.entries(set))
    paged.set(`storyRange:${story.selfId}@${from}..${to}`, path, value);
};
look(0, 8, { characterFontStyle: "Bold", characterFontSize: 18, characterUnderline: true,
  paragraphJustification: "CenterAlign", paragraphSpaceAfter: 6 });
look(8, 30, { characterFontSize: 7 });
look(13, 20, { characterFontStyle: "Bold" });
look(22, 38, { characterFillColor: "Color/Black" });
const records = { fields: ["name", "sku", "size", "note"],
  rows: [["Lamp", "L-1", "M", "One\nTwo"], ["", "", "S", ""]] };
const made = paged.dataMerge({ records }, { frames: [box], template: "keep", ...OPTIONS });
console.log(JSON.stringify(made.records.map((r) => r.frames[0].storyId)));
"#;

/// What each merged text of [`LOOKS`] holds, a paragraph a line: its
/// justification and space after, and its stretches with their look.
fn looks(options: &str) -> Vec<Vec<String>> {
    let dir = tempfile::tempdir().unwrap();
    lay_out(dir.path(), "single-record");
    let mut app = host(dir.path());
    let doc = app
        .open(
            &VPath::parse("/template.idml").unwrap(),
            &Default::default(),
        )
        .unwrap();
    app.activate(Some(doc));
    let made = app.run_script(
        &LOOKS.replace("OPTIONS", options),
        paged_script::ScriptBudget {
            wall_clock_ms: None,
            ..Default::default()
        },
    );
    assert_eq!(made.error, None, "{:?}", made.output);
    let stories: Vec<String> =
        serde_json::from_str(made.output[0].trim_start_matches("[log] ")).unwrap();
    let model = app.model(doc).unwrap();
    let paragraph = |p: &paged_model::Paragraph| {
        let mut runs: Vec<(String, String)> = Vec::new();
        for r in p.runs.iter().filter(|r| !r.text.is_empty()) {
            let set = [
                r.point_size.map(|s| s.to_string()),
                r.font_style.clone(),
                r.underline.map(|_| "line".to_string()),
                r.fill_color.clone().map(|_| "ink".to_string()),
            ];
            let look = set.into_iter().flatten().collect::<Vec<_>>().join(" ");
            match runs.last_mut() {
                Some(last) if last.1 == look => last.0.push_str(&r.text),
                _ => runs.push((r.text.clone(), look)),
            }
        }
        let of = p.justification.map(|j| j.as_idml().to_string());
        let after = p.space_after.map(|s| s.to_string());
        let own = [of, after].into_iter().flatten().collect::<Vec<_>>();
        let runs = runs.iter().map(|(text, look)| format!("{text} ({look})"));
        own.into_iter().chain(runs).collect::<Vec<_>>().join(" | ")
    };
    stories
        .iter()
        .map(|id| {
            let scene = model.scene();
            let held = scene.stories.iter().find(|s| s.self_id == *id).unwrap();
            held.story.paragraphs.iter().map(paragraph).collect()
        })
        .collect()
}

#[test]
fn a_merged_text_keeps_the_looks_of_its_template() {
    let first = [
        "CenterAlign | 6 | Lamp (18 Bold line)",
        "Art.  (7) | L-1 (7 Bold) | ,  (7) | M (7 ink)",
        // The value's own line break: both paragraphs have the field's look.
        "One (ink)",
        "Two (ink)",
    ];
    // An empty field leaves its neighbours' looks where they are, and an
    // empty line its paragraph's.
    assert_eq!(
        looks("{}"),
        [
            first.to_vec(),
            vec!["CenterAlign | 6", "Art. ,  (7) | S (7 ink)", ""],
        ]
    );
    // Lines of empty fields taken out take nothing of the others with them.
    assert_eq!(
        looks("{ removeBlankLines: true }"),
        [first.to_vec(), vec!["Art. ,  (7) | S (7 ink)"]]
    );
}
