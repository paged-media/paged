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

//! Engine ADR 1320 — the object model's description: the generated files
//! are current, the description passes its checks (every member bound,
//! every `object:` and `path:` binding a catalog row, every IDML spelling a
//! value of its row, every class reached from Application), and each check
//! fires on a description that breaks it.

use paged_compat_ids_dom::description::{
    Access, Bind, ClassDef, EnumDef, EnumValue, MemberDef, MemberKind, Source, Units,
};
use paged_compat_ids_dom::gen::{coverage, crate_dir, load, outputs, validate, Description};
use paged_compat_ids_dom::generated::{CLASSES, COLLECTIONS, ENUMS, ERRORS};

fn description() -> Description {
    load(&crate_dir().join("dom")).unwrap_or_else(|problems| panic!("{problems:#?}"))
}

#[test]
fn the_description_passes_its_checks() {
    let problems = validate(&description());
    assert!(problems.is_empty(), "{problems:#?}");
}

#[test]
fn the_generated_files_are_current() {
    let d = description();
    let mut stale = Vec::new();
    let mut partings = Vec::new();
    for (rel, content) in outputs(&d) {
        let path = crate_dir().join(&rel);
        let committed = std::fs::read_to_string(&path).unwrap_or_default();
        if committed != content {
            stale.push(rel.display().to_string());
            // Where the committed file first parts from the generated one.
            let (a, b): (Vec<&str>, Vec<&str>) =
                (committed.lines().collect(), content.lines().collect());
            let at = a
                .iter()
                .zip(&b)
                .position(|(x, y)| x != y)
                .unwrap_or(a.len().min(b.len()));
            let window = |l: &[&str]| l[at.saturating_sub(3)..(at + 4).min(l.len())].join("\n");
            partings.push(format!(
                "{}: line {}\n--- committed\n{}\n--- generated\n{}",
                rel.display(),
                at + 1,
                window(&a),
                window(&b)
            ));
        }
    }
    assert!(
        stale.is_empty(),
        "stale: {stale:?} — run `cargo run -p paged-compat-ids-dom --bin dom-gen`\n{}",
        partings.join("\n")
    );
    // And the runtime's tables are the description.
    assert_eq!(CLASSES, d.classes.as_slice());
    assert_eq!(COLLECTIONS, d.collections.as_slice());
    assert_eq!(ENUMS, d.enums.as_slice());
    assert_eq!(ERRORS, d.errors.as_slice());
}

/// Engine ADR 1344 — the census's weighted coverage: computed from the
/// census and the bindings, each served name counted once by what serves
/// it, held at 60 % at least.
#[test]
fn the_census_s_weighted_coverage_is_computed_and_held() {
    use paged_compat_ids_dom::gen::{census_coverage, census_coverage_now};
    let d = description();
    let census = serde_json::json!({ "members": {
        "geometricBounds": { "scripts": 10 },
        "POINTS": { "scripts": 4 },
        "itemByRange": { "scripts": 3 },
        "push": { "scripts": 2 },
        "onClick": { "scripts": 1 }
    }});
    let none = paged_compat_ids_dom::gen::DesktopOnly::default();
    let c = census_coverage(&d, &census, &["push".to_string()], &none);
    assert_eq!(
        (c.served_usage, c.total_usage, c.served, c.members),
        (19, 20, 4, 5)
    );
    assert_eq!(c.weighted_members, 95.0);
    assert_eq!(c.by_source["objectModel"], 10);
    assert_eq!(c.by_source["enumerations"], 4);
    assert_eq!(c.by_source["collections"], 3);
    assert_eq!(c.by_source["language"], 2);
    assert_eq!(c.unserved, vec![("onClick".to_string(), 1)]);
    // The runtime answers the language's members itself.
    let names = paged_compat_ids_dom::es::runtime_member_names();
    for n in [
        "push",
        "join",
        "writeln",
        "fsName",
        "parseInt",
        "toUpperCase",
    ] {
        assert!(names.iter().any(|x| x == n), "the runtime answers {n}");
    }
    // The committed number: Phase 2B's acceptance holds it at 60 % or more,
    // and dom-gen refuses to let it fall.
    let now = census_coverage_now(&d);
    assert!(now.weighted_members >= 60.0, "{}", now.weighted_members);
}

/// Engine ADR 1359 — the scripts every member of which is served, of all
/// scripts and of those InDesign Server runs (no ScriptUI, no member
/// Adobe's documentation says the server lacks, not compiled), and the
/// weighted coverage over the members the server serves.
#[test]
fn the_scripts_covered_are_counted_from_the_census_rows() {
    use paged_compat_ids_dom::gen::{census_coverage, desktop_only, DesktopOnly};
    let d = description();
    // Members by name, so the rows index them in this order.
    let census = serde_json::json!({
        "members": {
            "POINTS": { "scripts": 4 },
            "activeDocument": { "scripts": 3 },
            "geometricBounds": { "scripts": 5 },
            "onClick": { "scripts": 2 },
            "zzUnserved": { "scripts": 1 }
        },
        "scripts": { "rows": [
            { "m": [0, 2] },
            { "m": [2, 4] },
            { "m": [1, 2] },
            { "m": [3], "scriptUI": true },
            { "m": [], "jsxbin": true }
        ]}
    });
    let desktop = DesktopOnly {
        members: ["activeDocument".to_string()].into_iter().collect(),
    };
    let c = census_coverage(&d, &census, &[], &desktop);
    let s = &c.scripts;
    assert_eq!((s.total, s.covered), (5, 2), "{s:?}");
    assert_eq!((s.server, s.server_covered), (2, 1), "{s:?}");
    assert_eq!((s.desktop_only, s.compiled), (2, 1));
    assert_eq!(c.scripts_covered, 40.0);
    assert_eq!(c.scripts_covered_server, 50.0);
    assert_eq!(s.blocking, vec![("zzUnserved".to_string(), 1)]);
    // activeDocument is listed, onClick only desktop scripts use: both
    // out of the server's members.
    assert_eq!(c.desktop_members, 2);
    assert_eq!((c.server_served_usage, c.server_total_usage), (9, 10));
    assert_eq!(c.weighted_members_server, 90.0);
    // The committed list cites its sources and lists the documented names.
    let listed = desktop_only(&paged_compat_ids_dom::gen::crate_dir().join("dom")).unwrap();
    for n in [
        "activeDocument",
        "selection",
        "activeWindow",
        "dialogs",
        "paste",
    ] {
        assert!(listed.members.contains(n), "{n}");
    }
}

#[test]
fn coverage_is_computed_from_the_bindings() {
    let d = description();
    let c = coverage(&d);
    let members: u32 = d.classes.iter().map(|c| c.members.len() as u32).sum();
    let unsupported = d
        .classes
        .iter()
        .flat_map(|c| c.members)
        .filter(|m| matches!(m.bind, Bind::Unsupported { .. }))
        .count() as u32;
    assert_eq!(c.total.members, members);
    assert_eq!(c.total.unsupported, unsupported);
    assert_eq!(c.total.bound, members - unsupported);
    assert!(c.total.runnable <= c.total.bound);
    // Every unsupported member of the seed says what paged's object model
    // needs for it.
    for class in &d.classes {
        for m in class.members {
            if matches!(m.bind, Bind::Unsupported { .. }) {
                assert!(
                    m.needs.is_some(),
                    "{}.{} needs nothing?",
                    class.name,
                    m.name
                );
            }
        }
    }
}

fn member(name: &'static str, ty: &'static str, bind: Bind) -> MemberDef {
    MemberDef {
        name,
        kind: MemberKind::Property,
        ty,
        units: Units::None,
        access: Access::R,
        bind,
        needs: None,
        default: None,
    }
}

fn leak<T>(v: Vec<T>) -> &'static [T] {
    Box::leak(v.into_boxed_slice())
}

/// The seed with one class's members replaced.
fn with_members(class: &str, members: Vec<MemberDef>) -> Description {
    let mut d = description();
    let at = d.classes.iter().position(|c| c.name == class).unwrap();
    d.classes[at] = ClassDef {
        members: leak(members),
        ..d.classes[at]
    };
    d
}

fn fires(d: &Description, needle: &str) {
    let problems = validate(d);
    assert!(
        problems.iter().any(|p| p.contains(needle)),
        "no problem mentions {needle:?}: {problems:#?}"
    );
}

#[test]
fn a_binding_must_name_a_catalog_row() {
    let d = with_members(
        "TextFrame",
        vec![
            member(
                "a",
                "bounds",
                Bind::Object {
                    kind: "frame",
                    member: "noSuchMember",
                },
            ),
            member("b", "string", Bind::Path { path: "noSuchPath" }),
            member(
                "c",
                "string",
                Bind::Object {
                    kind: "page",
                    member: "pageBounds",
                },
            ),
            MemberDef {
                access: Access::Rw,
                ..member(
                    "d",
                    "number",
                    Bind::Object {
                        kind: "frame",
                        member: "pdfPageCount",
                    },
                )
            },
        ],
    );
    fires(
        &d,
        "TextFrame.a: paged's object model has no frame.noSuchMember",
    );
    fires(
        &d,
        "TextFrame.b: the catalog has no path \"noSuchPath\" on frame",
    );
    fires(
        &d,
        "TextFrame.c: object:page.pageBounds on a class whose objects are frame",
    );
    fires(
        &d,
        "TextFrame.d: writable, but frame.pdfPageCount is derived",
    );
}

#[test]
fn bindings_name_known_operations_resolvers_and_selectors() {
    let d = with_members(
        "Document",
        vec![
            member("a", "string", Bind::Session { op: "teleport" }),
            member("b", "string", Bind::Native { resolver: "magic" }),
            member("c", "Pages", Bind::Collection { selector: "page[" }),
            member("d", "string", Bind::Const { value: "not json" }),
            member("e", "string", Bind::Unsupported { code: "Bad Code" }),
            member("f", "NoSuchClass", Bind::Const { value: "1" }),
        ],
    );
    fires(&d, "Document.a: session:teleport is not a host operation");
    fires(&d, "Document.b: native:magic is not a resolver");
    fires(&d, "Document.c: selector \"page[\"");
    fires(&d, "Document.d: const:not json is not JSON");
    fires(&d, "Document.e: unsupported:Bad Code is a kebab-case code");
    fires(&d, "Document.f: type \"NoSuchClass\"");
}

/// Engine ADR 1327: a collection of paged's object model answers a
/// collection and is not written; an addressed class names the element of
/// its specifiers.
#[test]
fn a_model_collection_answers_a_collection_and_a_class_names_its_element() {
    let mut d = with_members(
        "Document",
        vec![
            member(
                "a",
                "string",
                Bind::Object {
                    kind: "doc",
                    member: "pages",
                },
            ),
            MemberDef {
                access: Access::Rw,
                ..member(
                    "b",
                    "Pages",
                    Bind::Object {
                        kind: "doc",
                        member: "pages",
                    },
                )
            },
        ],
    );
    let at = d.classes.iter().position(|c| c.name == "Page").unwrap();
    d.classes[at] = ClassDef {
        specifier: "{parent}/page[@id={id}]",
        ..d.classes[at]
    };
    fires(
        &d,
        "Document.a: object:doc.pages is a collection of paged's object model",
    );
    fires(&d, "Document.b: writable, but doc.pages is a collection");
    fires(
        &d,
        "Page: an addressed class names the element of its specifiers",
    );
}

#[test]
fn an_idml_spelling_must_be_a_value_of_its_row() {
    let mut d = description();
    d.enums.push(EnumDef {
        name: "EndCap",
        catalog: Some("frame.frameStrokeEndCap"),
        values: leak(vec![
            EnumValue {
                name: "BUTT",
                alias: "butt",
                value: 1,
                fourcc: None,
                idml: Some("ButtEndCap"),
                source: Source::Tbd,
            },
            EnumValue {
                name: "FLAT",
                alias: "flat",
                value: 2,
                fourcc: None,
                idml: Some("FlatEndCap"),
                source: Source::Tbd,
            },
        ]),
    });
    fires(
        &d,
        "EndCap: the IDML spelling \"FlatEndCap\" is not a value of frame.frameStrokeEndCap",
    );
    assert!(!validate(&d).iter().any(|p| p.contains("ButtEndCap")));

    // A member typed by an enumeration and bound to an enum row is held to
    // the row's values too.
    let mut d = with_members(
        "TextFrame",
        vec![member(
            "endCap",
            "enum:EndCap",
            Bind::Object {
                kind: "frame",
                member: "frameStrokeEndCap",
            },
        )],
    );
    d.enums.push(EnumDef {
        name: "EndCap",
        catalog: None,
        values: leak(vec![EnumValue {
            name: "ROUND",
            alias: "round",
            value: 1,
            fourcc: None,
            idml: Some("Roundish"),
            source: Source::Tbd,
        }]),
    });
    fires(
        &d,
        "TextFrame.endCap: EndCap's IDML spelling \"Roundish\" is not a value",
    );
}

#[test]
fn every_class_is_reached_from_application() {
    let mut d = description();
    d.classes.push(ClassDef {
        name: "Orphan",
        extends: None,
        collection: None,
        address: None,
        specifier: "/orphan",
        members: &[],
    });
    fires(&d, "Orphan is not reached from Application");
}

#[test]
fn a_member_without_a_binding_does_not_load() {
    let dir = tempfile::tempdir().unwrap();
    let dom = dir.path();
    std::fs::create_dir_all(dom.join("classes")).unwrap();
    std::fs::create_dir_all(dom.join("enums")).unwrap();
    std::fs::write(
        dom.join("classes/Application.toml"),
        "name = \"Application\"\n[[member]]\nname = \"x\"\ntype = \"string\"\n",
    )
    .unwrap();
    std::fs::write(dom.join("errors.toml"), "").unwrap();
    let problems = load(dom).unwrap_err();
    assert!(
        problems
            .iter()
            .any(|p| p.contains("Application.x: no binding")),
        "{problems:#?}"
    );
}

#[test]
fn enumeration_values_are_their_four_characters() {
    for e in ENUMS {
        for v in e.values {
            if let Some(code) = v.fourcc {
                assert_eq!(
                    paged_compat_ids_dom::description::fourcc_value(code),
                    Some(v.value),
                    "{}.{}",
                    e.name,
                    v.name
                );
            }
        }
    }
    let save = ENUMS.iter().find(|e| e.name == "SaveOptions").unwrap();
    assert_eq!(save.values[0].value, 0x6E6F_2020);
}
