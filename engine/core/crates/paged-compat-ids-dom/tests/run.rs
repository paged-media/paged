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

//! Engine ADRs 1319 and 1320 — `run` on the test host: the completion
//! value typed as InDesign Server types it, the console, `app.scriptArgs`,
//! the script preferences kept for the session, errors shaped as InDesign
//! shapes them (never silent), the budgets, Annex B, the preprocessor and
//! UXP's `require`.

use paged_compat_ids_dom::{
    run, IdsError, IdsValue, Language, Origin, RunBudget, RunOutcome, RunRequest,
};
use paged_host_api::{ConsoleChannel, DocumentHost, TestHost, VPath};

fn host() -> (tempfile::TempDir, TestHost) {
    let dir = tempfile::tempdir().unwrap();
    let host = TestHost::new(dir.path());
    (dir, host)
}

fn request(language: Language, source: &str) -> RunRequest {
    RunRequest {
        language,
        source: source.to_string(),
        origin: Origin::Text,
        args: Vec::new(),
        budget: RunBudget::default(),
    }
}

fn jsx(host: &mut TestHost, source: &str) -> RunOutcome {
    run(host, request(Language::ExtendScript, source))
}

fn ok(host: &mut TestHost, source: &str) -> IdsValue {
    let out = jsx(host, source);
    assert!(out.error.is_none(), "{source}: {:?}", out.error);
    out.result
}

fn err(host: &mut TestHost, source: &str) -> IdsError {
    let out = jsx(host, source);
    assert_eq!(out.result, IdsValue::Undefined);
    out.error
        .unwrap_or_else(|| panic!("{source}: no error, result {:?}", out.result))
}

#[test]
fn the_completion_value_is_typed() {
    let (_dir, mut host) = host();
    assert_eq!(ok(&mut host, "40 + 2"), IdsValue::Int(42));
    assert_eq!(ok(&mut host, "1 / 4"), IdsValue::Double(0.25));
    assert_eq!(ok(&mut host, "'a' + 'b'"), IdsValue::String("ab".into()));
    assert_eq!(ok(&mut host, "1 < 2"), IdsValue::Bool(true));
    assert_eq!(ok(&mut host, "null"), IdsValue::Null);
    assert_eq!(ok(&mut host, "var x = 1;"), IdsValue::Undefined);
    assert_eq!(
        ok(&mut host, "[1, 'two', [3.5]]"),
        IdsValue::List(vec![
            IdsValue::Int(1),
            IdsValue::String("two".into()),
            IdsValue::List(vec![IdsValue::Double(3.5)]),
        ])
    );
    assert_eq!(
        ok(&mut host, "SaveOptions.NO"),
        IdsValue::Enum {
            name: "SaveOptions.NO".into(),
            value: 1_852_776_480,
        }
    );
    assert_eq!(
        ok(&mut host, "app"),
        IdsValue::Object {
            specifier: "/".into(),
            class: "Application".into(),
        }
    );
    assert_eq!(
        ok(&mut host, "app.scriptPreferences"),
        IdsValue::Object {
            specifier: "/script-preference".into(),
            class: "ScriptPreference".into(),
        }
    );
    assert_eq!(
        ok(&mut host, "({ a: 1 })"),
        IdsValue::String("[object Object]".into())
    );
}

#[test]
fn enumerations_compare_as_their_numbers_and_print_their_names() {
    let (_dir, mut host) = host();
    assert_eq!(
        ok(
            &mut host,
            "SaveOptions.NO == 1852776480 && SaveOptions.YES != SaveOptions.NO"
        ),
        IdsValue::Bool(true)
    );
    assert_eq!(
        ok(&mut host, "String(MeasurementUnits.POINTS)"),
        IdsValue::String("POINTS".into())
    );
    assert_eq!(
        ok(&mut host, "NothingEnum.NOTHING === NothingEnum.NOTHING"),
        IdsValue::Bool(true)
    );
}

#[test]
fn dollar_writes_to_the_console_and_the_host() {
    let (_dir, mut host) = host();
    let out = jsx(
        &mut host,
        "$.writeln('one'); $.write('t', 'wo'); $.write(' more\\nthree'); $.writeln(); $.write('tail')",
    );
    assert!(out.error.is_none(), "{:?}", out.error);
    let lines: Vec<&str> = out.console.iter().map(|l| l.text.as_str()).collect();
    assert_eq!(lines, vec!["one", "two more", "three", "tail"]);
    assert!(out.console.iter().all(|l| l.channel == ConsoleChannel::Log));
    let forwarded: Vec<&str> = host.console.iter().map(|(_, t)| t.as_str()).collect();
    assert_eq!(forwarded, lines);
}

#[test]
fn script_args_go_in_and_come_out() {
    let (_dir, mut host) = host();
    let mut req = request(
        Language::ExtendScript,
        r#"
            var seen = app.scriptArgs.getValue("job") + ":" + app.scriptArgs.isDefined("job")
                + ":" + app.scriptArgs.isDefined("nope") + ":" + app.scriptArgs.getValue("nope");
            app.scriptArgs.setValue("status", "done");
            app.scriptArgs.setValue("job", "7");
            try { app.scriptArgs.setValue("job", 8); } catch (e) { seen += ":" + e.number; }
            seen;
        "#,
    );
    req.args = vec![("job".into(), "42".into()), ("mode".into(), "draft".into())];
    let out = run(&mut host, req);
    assert!(out.error.is_none(), "{:?}", out.error);
    // A value that is no string is refused, as InDesign refuses it.
    assert_eq!(out.result, IdsValue::String("42:true:false::30477".into()));
    assert_eq!(
        out.script_args_out,
        vec![
            ("job".to_string(), "7".to_string()),
            ("mode".to_string(), "draft".to_string()),
            ("status".to_string(), "done".to_string()),
        ]
    );
    let out = jsx(
        &mut host,
        "app.scriptArgs.clear(); app.scriptArgs.isDefined('job')",
    );
    assert_eq!(out.result, IdsValue::Bool(false));
    assert!(out.script_args_out.is_empty());
    let e = err(&mut host, "app.scriptArgs.getValue()");
    assert_eq!(
        (e.number, e.paged_code.as_str()),
        (30477, "invalidParameter")
    );
}

#[test]
fn the_application_answers_its_name_and_version() {
    let (_dir, mut host) = host();
    assert_eq!(ok(&mut host, "app.name"), IdsValue::String("paged".into()));
    assert_eq!(
        ok(&mut host, "app.version"),
        IdsValue::String(paged_compat_ids_dom::COMPAT_VERSION.into())
    );
    assert_eq!(
        ok(&mut host, "String(app) + ' ' + app.toString()"),
        IdsValue::String("[object Application] [object Application]".into())
    );
    assert_eq!(
        ok(&mut host, "('scriptArgs' in app) + ',' + ('nope' in app)"),
        IdsValue::String("true,false".into())
    );
}

#[test]
fn script_preferences_last_for_the_session_and_are_checked() {
    let (_dir, mut host) = host();
    assert_eq!(
        ok(&mut host, "app.scriptPreferences.userInteractionLevel"),
        IdsValue::Enum {
            name: "UserInteractionLevels.INTERACT_WITH_ALL".into(),
            value: 1_699_311_169,
        }
    );
    assert_eq!(
        ok(
            &mut host,
            "app.scriptPreferences.measurementUnit === AutoEnum.AUTO_VALUE"
        ),
        IdsValue::Bool(true)
    );
    ok(
        &mut host,
        "app.scriptPreferences.userInteractionLevel = UserInteractionLevels.NEVER_INTERACT;
         app.scriptPreferences.enableRedraw = false;
         app.scriptPreferences.measurementUnit = MeasurementUnits.MILLIMETERS;",
    );
    // The next run on the same host sees them.
    assert_eq!(
        ok(
            &mut host,
            "[app.scriptPreferences.userInteractionLevel === UserInteractionLevels.NEVER_INTERACT,
              app.scriptPreferences.enableRedraw,
              String(app.scriptPreferences.measurementUnit)]"
        ),
        IdsValue::List(vec![
            IdsValue::Bool(true),
            IdsValue::Bool(false),
            IdsValue::String("MILLIMETERS".into()),
        ])
    );
    // A number that is a value of the enumeration is taken too.
    ok(
        &mut host,
        "app.scriptPreferences.measurementUnit = 2054188905",
    );
    assert_eq!(
        ok(&mut host, "String(app.scriptPreferences.measurementUnit)"),
        IdsValue::String("POINTS".into())
    );
    let e = err(&mut host, "app.scriptPreferences.measurementUnit = 'cm'");
    assert_eq!((e.number, e.paged_code.as_str()), (30477, "invalidValue"));
    assert!(
        e.message.contains(
            "Expected MeasurementUnits enumerator or AutoEnum enumerator, but received \"cm\"."
        ),
        "{}",
        e.message
    );
    let e = err(&mut host, "app.scriptPreferences.enableRedraw = 'no'");
    assert_eq!(e.paged_code, "invalidValue");
    // A refused write changed nothing.
    assert_eq!(
        ok(&mut host, "app.scriptPreferences.enableRedraw"),
        IdsValue::Bool(false)
    );
}

#[test]
fn nothing_unbound_is_silent() {
    let (_dir, mut host) = host();
    let e = err(&mut host, "app.noSuchThing");
    assert_eq!((e.number, e.paged_code.as_str()), (55, "unknownMember"));
    assert_eq!(
        e.message,
        "Object does not support the property or method 'noSuchThing'"
    );
    assert_eq!(e.line, Some(1));

    // A use paged does not support: InDesign's error 55, counted.
    const APPLESCRIPT: &str = "app.doScript('x', ScriptLanguage.APPLESCRIPT_LANGUAGE)";
    let out = jsx(&mut host, &format!("{APPLESCRIPT};"));
    let e = out.error.unwrap();
    assert_eq!((e.number, e.paged_code.as_str()), (55, "unsupported"));
    assert!(e.message.contains("doScript"), "{}", e.message);
    assert_eq!(out.unsupported.len(), 1);
    assert_eq!(out.unsupported[0].member, "Application.doScript");
    assert_eq!(out.unsupported[0].code, "script-language");

    // A file that is not there is InDesign's 29446.
    let e = err(&mut host, "app.open(File('/a.idml'))");
    assert_eq!((e.number, e.paged_code.as_str()), (29446, "missingFile"));
    let e = err(&mut host, "app.name = 'x'");
    assert_eq!(e.paged_code, "readOnly");
    let e = err(&mut host, "app.scriptArgs = null");
    assert_eq!(e.paged_code, "readOnly");

    // A script catches them as InDesign's errors.
    assert_eq!(
        ok(
            &mut host,
            &format!(
                "var r; try {{ {APPLESCRIPT} }} catch (e) {{ r = e.number + ':' + e.pagedCode }} r"
            )
        ),
        IdsValue::String("55:unsupported".into())
    );
    // Counted, once per member and code.
    let out = jsx(
        &mut host,
        &format!("for (var i = 0; i < 3; i++) {{ try {{ {APPLESCRIPT} }} catch (e) {{}} }}"),
    );
    assert!(out.error.is_none());
    assert_eq!(out.unsupported[0].count, 3);
}

#[test]
fn engine_errors_take_extendscripts_numbers_and_lines() {
    let (_dir, mut host) = host();
    let e = err(&mut host, "var a = 1;\nnoSuchName + 1;");
    assert_eq!((e.number, e.paged_code.as_str()), (2, "reference"));
    assert_eq!(e.line, Some(2));
    // ExtendScript's own number and message for a missing operand.
    let e = err(&mut host, "var a = 1;\nvar b = ;");
    assert_eq!((e.number, e.paged_code.as_str()), (23, "syntaxNoValue"));
    assert_eq!(e.message, "; does not have a value");
    assert_eq!(e.line, Some(2));
    let e = err(&mut host, "var a = 1;\nvar b = (1;");
    assert_eq!((e.number, e.paged_code.as_str()), (25, "syntax"));
    let e = err(&mut host, "var o;\n\no.x");
    assert_eq!((e.number, e.paged_code.as_str()), (21, "undefinedObject"));
    assert_eq!(e.line, Some(3));
    let e = err(&mut host, "var f = 1; f()");
    assert_eq!((e.number, e.paged_code.as_str()), (24, "notAFunction"));
    let e = err(&mut host, "throw new Error('stop here')");
    assert_eq!((e.number, e.paged_code.as_str()), (1, "error"));
    assert!(e.message.contains("stop here"), "{}", e.message);
    let e = err(
        &mut host,
        "var e = new Error('custom'); e.number = 1234; throw e;",
    );
    assert_eq!((e.number, e.message.as_str()), (1234, "custom"));
    let e = err(&mut host, "throw 'plain'");
    assert_eq!(e.paged_code, "error");
    assert!(e.message.contains("plain"), "{}", e.message);
}

#[test]
fn budgets_stop_runaway_scripts() {
    let (_dir, mut host) = host();
    let mut req = request(Language::ExtendScript, "while (true) {}");
    req.budget = RunBudget {
        loop_iterations: u64::MAX / 128,
        recursion_depth: 64,
        wall_clock_ms: Some(150),
    };
    let started = std::time::Instant::now();
    let out = run(&mut host, req);
    let e = out.error.unwrap();
    assert_eq!(e.paged_code, "overTime");
    assert!(started.elapsed().as_secs() < 10);

    let mut req = request(
        Language::ExtendScript,
        "function f(n) { return n === 0 ? 0 : f(n - 1) + f(n - 1); } f(40)",
    );
    req.budget = RunBudget {
        loop_iterations: 10_000,
        recursion_depth: 64,
        wall_clock_ms: None,
    };
    let e = run(&mut host, req).error.unwrap();
    assert_eq!(e.paged_code, "overBudget");
}

#[test]
fn extendscript_runs_its_legacy_syntax() {
    let (_dir, mut host) = host();
    assert_eq!(
        ok(
            &mut host,
            "#target indesign\n#targetengine \"session\"\n\
             if (true) function pad(s) { return ('000' + s).substr(-3); }\n\
             escape(' ') + pad(7)"
        ),
        IdsValue::String("%20007".into())
    );
    let e = err(&mut host, "var a;\n#include \"lib.jsxinc\"\n");
    assert_eq!((e.paged_code.as_str(), e.line), ("include", Some(2)));
}

/// Engine ADR 1370 — `app.activeScript` is the running script's file (a
/// file `doScript` runs, its own); text and functions have none (30490);
/// `description` is an error's message under a second name.
#[test]
fn the_active_script_is_the_running_script_s_file() {
    let (_dir, mut host) = host();
    let path = VPath::parse("/scripts/job.jsx").unwrap();
    host.fs()
        .write(
            &path,
            b"var f = app.activeScript; [f.name, f.fsName, f instanceof File]",
        )
        .unwrap();
    let mut req = request(Language::ExtendScript, "");
    req.origin = Origin::File(path);
    let out = run(&mut host, req);
    assert_eq!(
        out.result,
        IdsValue::List(vec![
            IdsValue::String("job.jsx".into()),
            IdsValue::String("/scripts/job.jsx".into()),
            IdsValue::Bool(true),
        ])
    );
    let e = err(&mut host, "app.activeScript");
    assert_eq!(
        (e.number, e.paged_code.as_str()),
        (30490, "noActiveScriptFile")
    );
    let helper = r#"
        var h = File("/scripts/helper.jsx");
        h.open("w"); h.write("app.activeScript.name"); h.close();
        var inFn;
        try { app.doScript(function () { return app.activeScript; }); } catch (e) { inFn = e.number; }
        [app.doScript(h, ScriptLanguage.JAVASCRIPT), inFn]
    "#;
    assert_eq!(
        ok(&mut host, helper),
        IdsValue::List(vec![
            IdsValue::String("helper.jsx".into()),
            IdsValue::Int(30490)
        ])
    );
    assert_eq!(
        ok(
            &mut host,
            "var m = new Error('a'); m.description = 'b'; \
             try { nope.x } catch (e) { [e.description === e.message, m.message] }"
        ),
        IdsValue::List(vec![IdsValue::Bool(true), IdsValue::String("b".into())])
    );
}

#[test]
fn a_script_file_is_read_from_the_sandbox() {
    let (_dir, mut host) = host();
    let path = VPath::parse("/scripts/job.jsx").unwrap();
    host.fs()
        .write(&path, b"\xEF\xBB\xBF$.writeln('from file');\nnope();")
        .unwrap();
    let mut req = request(Language::ExtendScript, "");
    req.origin = Origin::File(path);
    let out = run(&mut host, req);
    assert_eq!(out.console[0].text, "from file");
    let e = out.error.unwrap();
    assert_eq!(e.file.as_deref(), Some("/scripts/job.jsx"));
    assert_eq!((e.paged_code.as_str(), e.line), ("reference", Some(2)));

    // A run that never starts hands the arguments back as they came.
    let mut req = request(Language::ExtendScript, "");
    req.origin = Origin::File(VPath::parse("/scripts/missing.jsx").unwrap());
    req.args = vec![("k".into(), "v".into())];
    let out = run(&mut host, req);
    assert_eq!(out.error.unwrap().paged_code, "include");
    assert_eq!(
        out.script_args_out,
        vec![("k".to_string(), "v".to_string())]
    );
}

/// Engine ADR 1370 — the census counts the UXP layer's names as served;
/// the list it counts is what a UXP run answers.
#[test]
fn the_uxp_layer_answers_the_names_the_census_counts() {
    let (_dir, mut host) = host();
    let out = run(
        &mut host,
        request(
            Language::Uxp,
            &format!(
                "require('uxp').script.setResult({})",
                paged_compat_ids_dom::UXP_LISTING
            ),
        ),
    );
    assert!(out.error.is_none(), "{:?}", out.error);
    let IdsValue::String(listed) = out.result else {
        panic!("{:?}", out.result);
    };
    let listed: Vec<&str> = listed.lines().collect();
    assert_eq!(listed, paged_compat_ids_dom::UXP_MEMBERS);
    let names = paged_compat_ids_dom::es::runtime_member_names();
    for n in [
        "localFileSystem",
        "storage",
        "warn",
        "nativePath",
        "setResult",
    ] {
        assert!(names.iter().any(|x| x == n), "the runtime answers {n}");
    }
}

#[test]
fn uxp_scripts_require_the_object_model_and_set_their_result() {
    let (_dir, mut host) = host();
    let out = run(
        &mut host,
        request(
            Language::Uxp,
            r#"
                const { app, SaveOptions } = require("indesign");
                const { script } = require("uxp");
                console.log("name", app.name);
                console.warn("careful");
                script.setResult([app.scriptArgs.isDefined("x"), Number(SaveOptions.YES)]);
                "the completion value is not the result";
            "#,
        ),
    );
    assert!(out.error.is_none(), "{:?}", out.error);
    assert_eq!(
        out.result,
        IdsValue::List(vec![IdsValue::Bool(false), IdsValue::Int(2_036_691_744)])
    );
    assert_eq!(out.console[0].text, "name paged");
    assert_eq!(out.console[1].channel, ConsoleChannel::Warn);
    // No `$`, no `app` global in UXP.
    let out = run(
        &mut host,
        request(
            Language::Uxp,
            "require('uxp').script.setResult(typeof $ + ' ' + typeof app)",
        ),
    );
    assert_eq!(out.result, IdsValue::String("undefined undefined".into()));
    // Without `setResult` the result is undefined, whatever the completion.
    let out = run(&mut host, request(Language::Uxp, "42"));
    assert_eq!(out.result, IdsValue::Undefined);
    // A module paged has not: InDesign's error, the use counted.
    let out = run(&mut host, request(Language::Uxp, "require('fs')"));
    assert!(out
        .error
        .unwrap()
        .message
        .starts_with("Module not found: \"fs\""));
    assert_eq!(out.unsupported[0].code, "uxp-module");
}

/// Engine ADR 1371 — ExtendScript's UnitValue: its units and spellings,
/// text and value forms, `as`, `convert` and the base unit; an unknown unit
/// is `?` and cannot convert (44); `type` is read only (46). Values as
/// InDesign 20.0.1 answers the `unit-value` case.
#[test]
fn unit_values_convert_between_extendscript_s_units() {
    let (_dir, mut host) = host();
    assert_eq!(
        ok(
            &mut host,
            "var mm = UnitValue('3 mm'), inch = UnitValue('1 in');
            var r = function (n) { return Math.round(n * 1e6) / 1e6; };
            [mm.type, mm.value, r(mm.as('pt')), r(UnitValue(2, 'traditional pica').as('pt')),
                UnitValue('abc').type, UnitValue(2, 'bogus').toString(),
                UnitValue(10, MeasurementUnits.MILLIMETERS).type, inch.convert('mm'), inch.type,
                r(inch.value), r(UnitValue('50 %').as('pt')), mm instanceof UnitValue,
                mm > 2, UnitValue('12').type + UnitValue('12').value,
                UnitValue(5).type + UnitValue(5).value].join(' ')"
        ),
        IdsValue::String(
            "mm 3 8.503937 23.910336 ? UnitValue 2.000000 mm true mm 25.4 0.5 true true ?0 ?0"
                .into()
        )
    );
    let e = err(&mut host, "UnitValue('1 in').as('bogus')");
    assert_eq!((e.number, e.message.as_str()), (44, "Cannot convert"));
    let e = err(&mut host, "var x = UnitValue('1 in'); x.type = 'cm';");
    assert_eq!((e.number, e.message.as_str()), (46, "type is read only"));
}

/// Engine ADR 1371 — `reflect` on InDesign's objects (the description's
/// members) and on the language's; `__count__`; the members a caught error
/// has of its own, which the census counts as the runtime's.
#[test]
fn objects_reflect_and_count_their_members() {
    let (_dir, mut host) = host();
    assert_eq!(
        ok(
            &mut host,
            "var f = app.scriptPreferences.reflect.find('measurementUnit');
            var own = [], ps = ({ a: 1, b: 2 }).reflect.properties;
            for (var i = 0; i < ps.length; i++) own.push(ps[i].name);
            function F() { this.x = 1; }
            F.prototype.y = 2;
            var sparse = [];
            sparse[5] = 1;
            [app.reflect.name, UnitValue('1 in').reflect.name, [].reflect.name,
                f.constructor.name, f.name, f.type, own.join(','),
                ({ a: 1, b: 2 }).__count__, [1, 2, 3].__count__, sparse.__count__,
                new F().__count__, 'abc'.__count__, (5).__count__].join(' ')"
        ),
        IdsValue::String(
            "Application UnitValue Array ReflectionInfo measurementUnit readwrite \
             a,b,__proto__,__count__,__class__,reflect 2 3 1 2 0 0"
                .into()
        )
    );
    let e = err(&mut host, "var o = { a: 1 }; o.__count__ = 9;");
    assert_eq!(
        (e.number, e.message.as_str()),
        (46, "__count__ is read only")
    );
    let caught = ok(
        &mut host,
        "var names; try { null.x; } catch (e) { names = [typeof e.number, typeof e.line, \
         typeof e.fileName, typeof e.source].join(' '); } names",
    );
    assert_eq!(
        caught,
        IdsValue::String("number number string string".into())
    );
    for name in paged_compat_ids_dom::es::ERROR_MEMBERS {
        assert!(
            paged_compat_ids_dom::es::runtime_member_names().contains(&name.to_string()),
            "{name}"
        );
    }
}
