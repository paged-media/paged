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

//! The draw module's typed commands and objects without an editor (draw ADR
//! 384): every one of them on a document, by the ids a script of the editor
//! calls them by.

use paged_host::{App, AppOptions, ConsoleSink, NoticeSink};
use paged_host_api::OpenOptions;
use paged_script::ScriptBudget;

/// Shapes on a page, and short names for a call and for what refuses one. The
/// editor runs the same scripts (`surface-commands.test.ts`).
const DRAWN: &str = include_str!("../scripts/draw/prelude.js");

/// The lines `source` logs.
fn log(source: &str) -> Vec<String> {
    let mut app = App::new(AppOptions {
        mounts: Vec::new(),
        assets: OpenOptions::default(),
        notices: NoticeSink::Keep,
        console: ConsoleSink::Keep,
        profiles: Vec::new(),
    });
    let budget = ScriptBudget {
        wall_clock_ms: None,
        ..ScriptBudget::default()
    };
    let r = app.run_script(&format!("paged.create();{DRAWN}{source}"), budget);
    assert_eq!(r.error, None, "{source}\n{:?}", r.output);
    let lines = r.output.iter();
    lines
        .map(|l| l.trim_start_matches("[log] ").to_string())
        .collect()
}

#[test]
fn paths_are_worked_on() {
    let out = log(include_str!("../scripts/draw/paths.js"));
    assert_eq!(
        out,
        [
            "null",
            "null",
            "null",
            r#"[{"id":"u3","kind":"polygon"}]"#,
            "[200,500]",
            "null 4",
            "null 5",
            "null",
            "null 3",
            "null [false]",
            r#""invalidValue: targets: name the objects; nothing is selected here""#,
            r#""failed: frame mutation failed: invalid value for ClosePath on Polygon(\"u1\"): Polygon(\"u1\") is a closed path""#,
            r#""unknownAddress: polygon:none names no page item""#,
        ]
    );
}

#[test]
fn a_stroke_of_a_tool_cuts_joins_erases_and_bends() {
    let out = log(include_str!("../scripts/draw/gestures.js"));
    assert_eq!(
        out,
        [
            r#"{"cut":1,"pieces":2} 2"#,
            r#"{"cut":"u3"} 3"#,
            "null 5",
            r#"{"kind":"join"}"#,
            r#"{"inserted":1,"removed":0}"#,
            "null",
            "[350,530]",
            r#"{"changed":1}"#,
            "null",
            r#"{"outlined":1}"#,
            r#""failed: a profile of zero widths has no area""#,
            r#""failed: a width profile needs an open path of one contour""#,
            r#""invalidValue: cut: at least 2 points""#,
        ]
    );
}

#[test]
fn shapes_are_inserted() {
    let out = log(include_str!("../scripts/draw/shapes.js"));
    assert_eq!(
        out,
        [
            "true",
            "true",
            "true",
            "true",
            "11",
            "true",
            r#"null {"type":"colorRef","value":"Gradient/udrawg1"}"#,
            r#"null {"type":"colorRef","value":"Gradient/udrawg2"}"#,
        ]
    );
}

#[test]
fn a_graphic_style_is_kept_and_followed() {
    let out = log(include_str!("../scripts/draw/graphic-styles.js"));
    assert_eq!(
        out,
        [
            "null",
            r#""Dark" [{"blendMode":"Normal","color":"Color/Black","opacity":100,"tint":100}] 1"#,
            "null true",
            r#"true [{"blendMode":"Normal","color":"Color/Black","opacity":100,"weight":3}]"#,
            r#"null [{"blendMode":"Normal","color":"Color/Black","opacity":100,"weight":3}]"#,
            r#"null "Night""#,
            "1",
            "1 2",
            r#""Both""#,
            "null null",
            "true 4",
            "null false",
            r#""failed: the document has no graphic style \"gs-1\"""#,
            r#""invalidValue: style: name one""#,
        ]
    );
}

#[test]
fn a_symbol_is_defined_placed_and_replaced() {
    let out = log(include_str!("../scripts/draw/symbols.js"));
    assert_eq!(
        out,
        [
            "null null",
            r#""Box" "Symbol 2" [-50,-50,50,50] 0"#,
            "null",
            "null",
            r#"true [300,400] ["instance:u3"]"#,
            "null 2",
            "null",
            r#"null "Card""#,
            r#"null "Tile""#,
            "null",
            "null 0",
            "null 1",
            r#""failed: frame mutation failed: invalid value for FrameTransform on Document(\"\"): the document has no symbol \"Symbol/none\"""#,
            r#""invalidValue: targets: none of them is an instance of a symbol""#,
        ]
    );
}

#[test]
fn live_paint_is_filled_edged_and_released() {
    let out = log(include_str!("../scripts/draw/live-paint.js"));
    assert_eq!(
        out,
        [
            "null",
            r#""Paint" 2 0 0"#,
            "3 true",
            "null 1",
            "null 1",
            "null 5",
            "null",
            r#""failed: there is no gap the group's gap size closes; name one""#,
            "null 0",
            "null 0",
            r#""failed: the document has no live paint group""#,
            "2 2 null 0",
        ]
    );
}

#[test]
fn patterns_and_repeats_are_made_changed_and_let_go() {
    let out = log(include_str!("../scripts/draw/repeats.js"));
    assert_eq!(
        out,
        [
            "null",
            r#""Dots" 1"#,
            "null",
            "true true",
            "null 1",
            "null true 0",
            "null true",
            r#""radial" 5 null"#,
            r#"null "The Radial""#,
            "null 0",
            "null true",
            r#""grid" 8 null"#,
            r#"null "The Grid""#,
            "null 9",
            "null true",
            r#""mirror" 1 null"#,
            r#"null "The Mirror""#,
            "null 0",
            "5 11",
            r#""invalidValue: targets: name the objects; nothing is selected here""#,
        ]
    );
}

#[test]
fn blends_and_objects_on_a_path_are_made_changed_and_let_go() {
    let out = log(include_str!("../scripts/draw/blends.js"));
    assert_eq!(
        out,
        [
            "null",
            r#""Fade" 2 true"#,
            "null",
            "null true",
            "null true",
            "null true",
            "null 0",
            "null true 0",
            "null",
            r#""Beads" 2 true"#,
            "null",
            r#"["plugin:media.paged.draw/objectsOnPath/op-1"] ["plugin:media.paged.draw/objectsOnPath/op-1"]"#,
            "null",
            "null 0",
            r#""failed: the document has no pattern, repeat, blend, objects on a path or live paint""#,
        ]
    );
}

#[test]
fn text_becomes_outlines_or_runs_along_a_path() {
    let out = log(include_str!("../scripts/draw/text.js"));
    assert_eq!(
        out,
        [
            r#"[{"id":"u1","kind":"textFrame"}] 2"#,
            "null",
            "null",
            r#""invalidValue: targets: none of them is a text frame""#,
        ]
    );
}

#[test]
fn envelopes_and_the_perspective_grid() {
    let out = log(include_str!("../scripts/draw/envelopes.js"));
    assert_eq!(
        out,
        [
            r#"[{"id":"u1","kind":"polygon"}]"#,
            r#"[{"id":"u2","kind":"polygon"}]"#,
            r#"[{"id":"u1","kind":"polygon"}]"#,
            r#"[{"id":"u2","kind":"polygon"}]"#,
            r#"[{"id":"u3","kind":"polygon"}]"#,
            r#"{"page":"usp","visible":true}"#,
            r#"{"locked":true,"page":"usp"}"#,
            r#"{"locked":false,"page":"usp"}"#,
            r#"{"kind":1,"page":"usp"}"#,
            r#"{"kind":3,"page":"usp"}"#,
            r#"{"kind":2,"page":"usp"}"#,
            r#"{"page":"usp","plane":"right"}"#,
            r#"{"attached":2,"plane":"right"}"#,
            r#"{"moved":1}"#,
            r#"{"released":2} {"released":0}"#,
            r#"{"plane":"right"}"#,
            r#"{"page":"usp","visible":false}"#,
        ]
    );
}

#[test]
fn brushes_pictures_and_colours() {
    let out = log(include_str!("../scripts/draw/brushes.js"));
    assert_eq!(
        out,
        [
            r#"{"applied":1}"#,
            r#"{"changed":1}"#,
            r#""failed: scalePct is between 1 and 10000""#,
            r#"{"applied":1}"#,
            r#"{"applied":1}"#,
            r#"{"removed":1}"#,
            r#"{"brush":"doc-1"}"#,
            r#""failed: there is no brush nope""#,
            r#"null {"type":"colorRef","value":"Color/FF0000"}"#,
            r#""rectangle" 2"#,
            r#""ran""#,
            "null 5",
            "null 5",
            "5",
            r#""failed: the target is not a traced image""#,
            r#""failed: u2: it has no picture that can be read""#,
        ]
    );
}

#[test]
fn a_path_object_is_written_whole() {
    let out = log(include_str!("../scripts/draw/objects.js"));
    assert_eq!(
        out,
        [
            "4 1 [false]",
            "[250,100]",
            r#""[{\"code\":\"failed\",\"ok\":false,\"reason\":\"a path is removed with paged.delete of the item\"}]""#,
            r#""[{\"code\":\"failed\",\"ok\":false,\"reason\":\"a blend is made with the command blendSelected\"}]""#,
            r#""unknownPath: unknownPath: polygon:u1 has 4 points, no points[9]""#,
        ]
    );
}

#[test]
fn a_command_that_opens_a_panel_says_what_to_call_instead() {
    let out = log(r#"say(await no("brushes"))"#);
    let why = "it opens a panel; a call gives the settings to the command the panel runs";
    let said = format!(r#""unmapped: media.paged.draw.command.brushes: {why}""#);
    assert_eq!(out, [said]);
}

/// Every command of the manifest that runs here runs above.
#[test]
fn no_command_is_left_out() {
    let scripts = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/scripts/draw");
    let scripts = std::fs::read_dir(scripts).expect("the scripts");
    let text = |f: std::io::Result<std::fs::DirEntry>| std::fs::read_to_string(f?.path());
    let source: String = scripts
        .map(|f| text(f).expect("a script is text"))
        .collect();
    let register = paged_host::modules::register();
    let commands = register["media.paged.draw"]["commands"].as_object();
    let here = commands
        .into_iter()
        .flatten()
        .filter(|(_, at)| *at == "everywhere");
    let names = here.filter_map(|(id, _)| id.rsplit('.').next());
    let in_a_loop = |name: &str| name.starts_with("perspective") || name.ends_with("Repeat");
    let missing =
        names.filter(|name| !in_a_loop(name) && !source.contains(&format!("(\"{name}\"")));
    assert_eq!(missing.collect::<Vec<_>>(), Vec::<&str>::new());
}
