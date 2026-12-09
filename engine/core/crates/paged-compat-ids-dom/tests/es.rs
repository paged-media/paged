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

//! Engine ADR 1326 — the ExtendScript layer on the test host: `#include`
//! through the sandbox with errors that name the included file's line,
//! `$` member by member, `File` and `Folder` over the sandbox, errors shaped
//! as ExtendScript shapes them in a `catch` block, the completion value,
//! and ExtendScript's syntax beyond ECMAScript. The expectations are the
//! desktop's (tooling/oracle/indesign/scripting/).

use paged_compat_ids_dom::{
    run, IdsError, IdsValue, Language, Origin, RunBudget, RunOutcome, RunRequest,
};
use paged_host_api::{DocumentHost, TestHost, VPath};

fn host() -> (tempfile::TempDir, TestHost) {
    let dir = tempfile::tempdir().unwrap();
    let host = TestHost::new(dir.path());
    (dir, host)
}

fn put(host: &mut TestHost, path: &str, text: &str) {
    host.fs()
        .write(&VPath::parse(path).unwrap(), text.as_bytes())
        .unwrap();
}

fn read(host: &mut TestHost, path: &str) -> Vec<u8> {
    host.fs().read(&VPath::parse(path).unwrap()).unwrap()
}

fn file_run(host: &mut TestHost, path: &str) -> RunOutcome {
    run(
        host,
        RunRequest {
            language: Language::ExtendScript,
            source: String::new(),
            origin: Origin::File(VPath::parse(path).unwrap()),
            args: Vec::new(),
            budget: RunBudget::default(),
        },
    )
}

fn jsx(host: &mut TestHost, source: &str) -> RunOutcome {
    run(
        host,
        RunRequest {
            language: Language::ExtendScript,
            source: source.to_string(),
            origin: Origin::Text,
            args: Vec::new(),
            budget: RunBudget::default(),
        },
    )
}

fn ok(host: &mut TestHost, source: &str) -> IdsValue {
    let out = jsx(host, source);
    assert!(out.error.is_none(), "{source}: {:?}", out.error);
    out.result
}

fn err(out: RunOutcome) -> IdsError {
    out.error.expect("an error")
}

fn s(v: &str) -> IdsValue {
    IdsValue::String(v.into())
}

fn list(items: Vec<IdsValue>) -> IdsValue {
    IdsValue::List(items)
}

#[test]
fn includes_resolve_through_the_sandbox_and_errors_name_the_included_line() {
    let (_dir, mut host) = host();
    put(&mut host, "/s/sub/inc1.jsxinc", "var incValue = 10;\n");
    put(
        &mut host,
        "/s/lib2/fromlib2.jsxinc",
        "var libv = \"lib2\";\n",
    );
    put(&mut host, "/s/sub/data.jsxinc", "1, \"two\", 3\n");
    put(
        &mut host,
        "/s/sub/bad.jsxinc",
        "// bad\nvar y = 2;\nbadThingInInclude.z;\n",
    );
    put(
        &mut host,
        "/s/main.jsx",
        "#includepath \"lib2;sub\"\n#include \"fromlib2.jsxinc\"\n//@include \"inc1.jsxinc\"\n\
         var data = [\n#include \"sub/data.jsxinc\"\n];\n[libv, incValue, data.length, data[1]];\n",
    );
    let out = file_run(&mut host, "/s/main.jsx");
    assert!(out.error.is_none(), "{:?}", out.error);
    assert_eq!(
        out.result,
        list(vec![
            s("lib2"),
            IdsValue::Int(10),
            IdsValue::Int(3),
            s("two")
        ])
    );

    put(
        &mut host,
        "/s/err.jsx",
        "var x = 1;\n#include \"sub/bad.jsxinc\"\nx;\n",
    );
    let e = err(file_run(&mut host, "/s/err.jsx"));
    assert_eq!((e.number, e.line), (2, Some(3)));
    assert_eq!(e.message, "badThingInInclude is undefined");
    assert_eq!(e.file.as_deref(), Some("/s/sub/bad.jsxinc"));

    // A line after an include is the file's own line.
    put(
        &mut host,
        "/s/after.jsx",
        "var a = 1;\n#include \"sub/inc1.jsxinc\"\nvar b = 2;\nafterInclude.q;\n",
    );
    let e = err(file_run(&mut host, "/s/after.jsx"));
    assert_eq!((e.line, e.file.as_deref()), (Some(4), Some("/s/after.jsx")));

    // Missing: IOError 48 at the directive; a cycle: 27 "Stack overrun".
    put(
        &mut host,
        "/s/missing.jsx",
        "var a = 1;\n#include \"nope.jsxinc\"\na;\n",
    );
    let e = err(file_run(&mut host, "/s/missing.jsx"));
    assert_eq!(
        (e.number, e.line, e.message.as_str()),
        (48, Some(2), "File or folder does not exist")
    );
    put(
        &mut host,
        "/s/cyc1.jsxinc",
        "#include \"cyc2.jsxinc\"\nvar c1 = 1;\n",
    );
    put(
        &mut host,
        "/s/cyc2.jsxinc",
        "#include \"cyc1.jsxinc\"\nvar c2 = 2;\n",
    );
    put(
        &mut host,
        "/s/cycle.jsx",
        "var before = 0;\n#include \"cyc1.jsxinc\"\n",
    );
    let e = err(file_run(&mut host, "/s/cycle.jsx"));
    assert_eq!(
        (e.number, e.message.as_str(), e.line),
        (27, "Stack overrun", Some(1))
    );
    assert_eq!(e.file.as_deref(), Some("/s/cyc2.jsxinc"));
}

#[test]
fn dollar_answers_member_by_member() {
    let (_dir, mut host) = host();
    put(
        &mut host,
        "/s/inc/fn.jsxinc",
        "var fnInInclude = [$.fileName, $.line];\n",
    );
    put(
        &mut host,
        "/s/main.jsx",
        "#include \"inc/fn.jsxinc\"\n[fnInInclude, $.fileName, $.line, typeof $.global, $.global === this, $.level,\n\
         $.engineName, $.locale, $.version, typeof $.os, typeof $.build, String($)];\n",
    );
    let out = file_run(&mut host, "/s/main.jsx");
    assert!(out.error.is_none(), "{:?}", out.error);
    assert_eq!(
        out.result,
        list(vec![
            list(vec![s("/s/inc/fn.jsxinc"), IdsValue::Int(1)]),
            s("/s/main.jsx"),
            IdsValue::Int(2),
            s("object"),
            IdsValue::Bool(true),
            IdsValue::Int(0),
            s("main"),
            s("en_US"),
            s("4.5.6"),
            s("string"),
            s("string"),
            s("[Helper Object]"),
        ])
    );
    // Read-only members are ExtendScript's error 46; kept ones read back.
    assert_eq!(
        ok(
            &mut host,
            "var r = []; try { $.fileName = 'x'; } catch (e) { r.push(e.number + ':' + e.message); }\n\
             $.level = 1; $.locale = 'de_DE'; r.push($.level, $.locale, $.decimalPoint); r"
        ),
        list(vec![s("46:fileName is read only"), IdsValue::Int(1), s("de_DE"), s(",")])
    );
    // The environment is the session's, never the host's process's.
    assert_eq!(
        ok(&mut host, "$.setenv('PAGED_JOB', 'x'); [$.getenv('PAGED_JOB'), $.getenv('PATH'), $.getenv('HOME')]"),
        list(vec![s("x"), IdsValue::Null, s("/home/user")])
    );
    assert_eq!(ok(&mut host, "$.getenv('PAGED_JOB')"), s("x"));
    // `$.hiresTimer` counts microseconds; `$.sleep` advances the run's clock.
    assert_eq!(
        ok(
            &mut host,
            "$.hiresTimer; $.sleep(20); var t = $.hiresTimer; t >= 20000"
        ),
        IdsValue::Bool(true)
    );
    // Unsupported members throw the adapter's error and are counted.
    let out = jsx(
        &mut host,
        "var n; try { $.bp(); } catch (e) { n = e.number; } n",
    );
    assert_eq!(out.result, IdsValue::Int(55));
    assert_eq!(out.unsupported[0].member, "$.bp");
    // An unknown member is undefined, and calling it ExtendScript's 24.
    let out = jsx(&mut host, "var a = $.noSuchMember;\n$.noSuchMember();");
    let e = err(out);
    assert_eq!(
        (e.number, e.message.as_str(), e.line),
        (24, "$.noSuchMember is not a function", Some(2))
    );
}

#[test]
fn sleeping_counts_against_the_wall_clock() {
    let (_dir, mut host) = host();
    let out = run(
        &mut host,
        RunRequest {
            language: Language::ExtendScript,
            source: "while (true) { $.sleep(1000); }".into(),
            origin: Origin::Text,
            args: Vec::new(),
            budget: RunBudget {
                wall_clock_ms: Some(5_000),
                ..RunBudget::default()
            },
        },
    );
    assert_eq!(err(out).paged_code, "overTime");
}

#[test]
fn eval_file_runs_a_file_of_the_sandbox() {
    let (_dir, mut host) = host();
    put(&mut host, "/s/ev.jsx", "var evv = 40;\nevv + 2;\n");
    put(
        &mut host,
        "/s/everr.jsx",
        "// line 1\nvar q = 1;\nnoSuchThingHere.x;\n",
    );
    put(&mut host, "/s/evsyntax.jsx", "var a = 1;\nvar b = (;\n");
    put(&mut host, "/s/evdollar.jsx", "[$.fileName, $.line];\n");
    put(
        &mut host,
        "/s/main.jsx",
        "function shape(f) { try { return f(); } catch (e) { return [e.number, e.name, e.message, e.line, e.fileName]; } }\n\
         [ $.evalFile(File('/s/ev.jsx')), $.evalFile('/s/ev.jsx'), $.evalFile('ev.jsx'),\n\
           shape(function () { return $.evalFile('/s/missing.jsx'); }),\n\
           shape(function () { return $.evalFile('/s/everr.jsx'); }),\n\
           shape(function () { return $.evalFile('/s/evsyntax.jsx'); }),\n\
           $.evalFile('/s/evdollar.jsx'), $.fileName ];\n",
    );
    let out = file_run(&mut host, "/s/main.jsx");
    assert!(out.error.is_none(), "{:?}", out.error);
    let IdsValue::List(items) = out.result else {
        panic!("{:?}", out.result)
    };
    assert_eq!(items[0], IdsValue::Int(42));
    assert_eq!(items[1], IdsValue::Int(42));
    assert_eq!(items[2], IdsValue::Int(42), "relative to Folder.current");
    assert_eq!(
        items[3],
        list(vec![
            IdsValue::Int(48),
            s("IOError"),
            s("File or folder does not exist"),
            IdsValue::Int(3),
            s("/s/main.jsx")
        ])
    );
    assert_eq!(
        items[4],
        list(vec![
            IdsValue::Int(2),
            s("ReferenceError"),
            s("noSuchThingHere is undefined"),
            IdsValue::Int(3),
            s("/s/everr.jsx")
        ])
    );
    assert_eq!(
        items[5],
        list(vec![
            IdsValue::Int(23),
            s("ReferenceError"),
            s("; does not have a value"),
            IdsValue::Int(2),
            s("/s/evsyntax.jsx")
        ])
    );
    assert_eq!(items[6], list(vec![s("/s/evdollar.jsx"), IdsValue::Int(1)]));
    assert_eq!(items[7], s("/s/main.jsx"));
}

#[test]
fn caught_errors_are_shaped_as_extendscript_shapes_them() {
    let (_dir, mut host) = host();
    let r = ok(
        &mut host,
        "function shape(f) { try { f(); } catch (e) { return [e.number, e.name, e.message]; } }\n\
         [shape(function () { pagedU + 1; }), shape(function () { var o; o.x; }),\n\
          shape(function () { var n = null; n.x; }), shape(function () { var o = {}; o.f(); }),\n\
          shape(function () { var n = 1; n(); }), shape(function () { var n = 1; new n(); }),\n\
          shape(function () { new Array(-1); })]",
    );
    let shapes = |n: i64, name: &str, msg: &str| list(vec![IdsValue::Int(n), s(name), s(msg)]);
    let IdsValue::List(items) = r else { panic!() };
    assert_eq!(items[0], shapes(2, "ReferenceError", "pagedU is undefined"));
    assert_eq!(
        items[1],
        shapes(21, "TypeError", "undefined is not an object")
    );
    assert_eq!(
        items[2],
        shapes(21, "TypeError", "undefined is not an object")
    );
    assert_eq!(
        items[3],
        shapes(24, "ReferenceError", "o.f is not a function")
    );
    assert_eq!(
        items[4],
        shapes(24, "ReferenceError", "n is not a function")
    );
    assert_eq!(
        items[5],
        shapes(22, "ReferenceError", "n does not have a constructor")
    );
    let IdsValue::List(range) = &items[6] else {
        panic!("{:?}", items[6])
    };
    assert_eq!(
        (&range[0], &range[1]),
        (&IdsValue::Int(41), &s("RangeError"))
    );
    // A script's own error: number 1, the line it was made on, named
    // `Error` whatever its class; every class answers instanceof.
    assert_eq!(
        ok(
            &mut host,
            "var a = 1;\ntry {\n  throw new Error('x');\n} catch (e) { [e.number, e.line, e.message, e.name,\n\
             new TypeError('t').name, e instanceof TypeError, e instanceof RangeError] }"
        ),
        list(vec![
            IdsValue::Int(1),
            IdsValue::Int(3),
            s("x"),
            s("Error"),
            s("Error"),
            IdsValue::Bool(true),
            IdsValue::Bool(true),
        ])
    );
    // A script's own number stays; a thrown string is a string.
    assert_eq!(
        ok(
            &mut host,
            "try { var e = new Error('c'); e.number = 77; throw e; } catch (x) { x.number }"
        ),
        IdsValue::Int(77)
    );
    assert_eq!(
        ok(&mut host, "try { throw 's'; } catch (x) { typeof x }"),
        s("string")
    );
    // `$.error` is the error a block last caught.
    assert_eq!(
        ok(&mut host, "try { nope; } catch (x) {} $.error.number"),
        IdsValue::Int(2)
    );
}

#[test]
fn the_completion_value_is_extendscripts() {
    let (_dir, mut host) = host();
    assert_eq!(ok(&mut host, "1; var x = 2;"), IdsValue::Undefined);
    assert_eq!(ok(&mut host, "1; if (false) { 2 }"), IdsValue::Undefined);
    assert_eq!(
        ok(&mut host, "if (true) { 'then' } else { 'else' }"),
        s("then")
    );
    assert_eq!(
        ok(
            &mut host,
            "var r = []; for (var i = 0; i < 3; i++) { i * 2 }"
        ),
        IdsValue::Int(4)
    );
    assert_eq!(ok(&mut host, "5; function g() {}"), IdsValue::Int(5));
    assert_eq!(ok(&mut host, "1; 2; 'last'"), s("last"));
}

#[test]
fn extendscripts_own_syntax_runs() {
    let (_dir, mut host) = host();
    assert_eq!(
        ok(
            &mut host,
            "var s = \"\"\"one\ntwo\\t\"\"\";\nvar t = '''x\"y''';\n[s, t, s.length]"
        ),
        list(vec![s("one\ntwo\t"), s("x\"y"), IdsValue::Int(8)])
    );
    assert_eq!(
        ok(
            &mut host,
            "var a; a || a = 5;\nvar b = 1; b && b = 7;\n[a, b]"
        ),
        list(vec![IdsValue::Int(5), IdsValue::Int(7)])
    );
    // Lines after a triple-quoted string keep their numbers.
    let e = err(jsx(&mut host, "var s = '''a\nb\nc''';\nnope.x;"));
    assert_eq!(e.line, Some(4));
}

#[test]
fn files_read_and_write_through_the_sandbox() {
    let (_dir, mut host) = host();
    let r = ok(
        &mut host,
        "var d = Folder('/w/ff'); var made = d.create();\n\
         var f = File('/w/ff/a.txt'); f.encoding = 'UTF-8';\n\
         var o = f.open('w'); var w = f.write('one', 'two'); f.writeln('three'); f.write('\\u00e4\\u20ac');\n\
         var t = f.tell(); f.close();\n\
         f.open('r'); var all = f.read(); var eof = f.eof; f.close();\n\
         [made, o, w, t, all, eof, f.length, f.exists, File('/w/ff/missing').exists, File('/w/ff/missing').length]",
    );
    assert_eq!(
        r,
        list(vec![
            IdsValue::Bool(true),
            IdsValue::Bool(true),
            IdsValue::Bool(true),
            IdsValue::Int(17),
            s("onetwothree\n\u{e4}\u{20ac}"),
            IdsValue::Bool(true),
            IdsValue::Int(17),
            IdsValue::Bool(true),
            IdsValue::Bool(false),
            IdsValue::Int(-1),
        ])
    );
    // The default line feed is a Macintosh one; the bytes are UTF-8.
    assert_eq!(
        read(&mut host, "/w/ff/a.txt"),
        b"onetwothree\r\xc3\xa4\xe2\x82\xac"
    );

    let r = ok(
        &mut host,
        "var f = File('/w/ff/lines.txt'); f.encoding = 'UTF-8'; f.lineFeed = 'Unix'; f.open('w');\n\
         f.write('l1\\nl2\\r\\nl3\\rl4'); f.close();\n\
         f.open('r'); var r = []; while (!f.eof) r.push(f.readln()); f.close();\n\
         var g = File('/w/ff/d.txt'); var e0 = g.encoding; g.open('w'); var e1 = g.encoding; g.write('\\u00e4'); g.close();\n\
         var h = File('/w/ff/u.txt'); h.encoding = 'BINARY'; h.open('w'); h.write('a\\u00c3\\u00a4'); h.close();\n\
         h.encoding = ''; h.open('r'); var e2 = h.encoding; var u = h.read(); h.close();\n\
         [r, e0, e1, e2, u, f.lineFeed]",
    );
    assert_eq!(
        r,
        list(vec![
            list(vec![s("l1"), s("l2"), s("l3"), s("l4")]),
            s(""),
            s("MACINTOSH"),
            s("UTF-8"),
            s("a\u{e4}"),
            s("unix"),
        ])
    );
    assert_eq!(read(&mut host, "/w/ff/d.txt"), vec![138]);

    // Names, encoded and decoded as ExtendScript gives them; a File of a
    // folder's path is a Folder.
    let r = ok(
        &mut host,
        "var f = File('/w/ff/a b/c d.txt');\n\
         [f.name, f.displayName, f.fullName, f.fsName, f.absoluteURI, f.path, String(f), f.parent.fullName,\n\
          File('/w/ff') instanceof Folder, Folder('/w/ff/a.txt') instanceof File, File('~/x.txt').fullName,\n\
          File('C:\\\\Jobs\\\\x.txt').fsName, File.encode('a b/\\u00fc'), File.decode('a%20b'), File.fs,\n\
          f.toSource()]",
    );
    assert_eq!(
        r,
        list(vec![
            s("c%20d.txt"),
            s("c d.txt"),
            s("/w/ff/a b/c d.txt"),
            s("/w/ff/a b/c d.txt"),
            s("/w/ff/a%20b/c%20d.txt"),
            s("/w/ff/a%20b"),
            s("/w/ff/a%20b/c%20d.txt"),
            s("/w/ff/a b"),
            IdsValue::Bool(true),
            IdsValue::Bool(true),
            s("~/x.txt"),
            s("/c/Jobs/x.txt"),
            s("a%20b/%C3%BC"),
            s("a b"),
            s("Macintosh"),
            s("new File (\"/w/ff/a%20b/c%20d.txt\")"),
        ])
    );

    // Copy, rename, remove, list.
    let r = ok(
        &mut host,
        "var f = File('/w/ff/a.txt');\n\
         var c = f.copy('/w/ff/copy.txt'); var c2 = f.copy(File('/w/ff/nodir/x.txt'));\n\
         var rn = f.rename('b.txt'); var gone = File('/w/ff/a.txt').exists;\n\
         var names = []; var all = Folder('/w/ff').getFiles();\n\
         for (var i = 0; i < all.length; i++) names.push(all[i].name);\n\
         var txt = Folder('/w/ff').getFiles('*.TXT').length;\n\
         var fn = Folder('/w/ff').getFiles(function (x) { return x instanceof Folder; }).length;\n\
         var rm = File('/w/ff/copy.txt').remove(); var rm2 = File('/w/ff/copy.txt').remove();\n\
         [c, c2, rn, f.name, gone, names, txt, fn, rm, rm2, Folder('/w/none').getFiles().length]",
    );
    assert_eq!(
        r,
        list(vec![
            IdsValue::Bool(true),
            IdsValue::Bool(false),
            IdsValue::Bool(true),
            s("b.txt"),
            IdsValue::Bool(false),
            list(vec![
                s("b.txt"),
                s("copy.txt"),
                s("d.txt"),
                s("lines.txt"),
                s("u.txt")
            ]),
            IdsValue::Int(5),
            IdsValue::Int(0),
            IdsValue::Bool(true),
            IdsValue::Bool(false),
            IdsValue::Int(0),
        ])
    );

    // A file left open reaches the sandbox when the run ends.
    ok(
        &mut host,
        "var f = File('/w/open.txt'); f.encoding = 'UTF-8'; f.open('w'); f.write('kept');",
    );
    assert_eq!(read(&mut host, "/w/open.txt"), b"kept");
}

#[test]
fn the_sandbox_is_never_left_and_desktop_members_throw() {
    let (_dir, mut host) = host();
    let out = jsx(&mut host, "File('/../etc/passwd')");
    let e = err(out);
    assert_eq!((e.number, e.paged_code.as_str()), (48, "sandbox"));
    let out = jsx(
        &mut host,
        "var n = []; try { File('/x').execute(); } catch (e) { n.push(e.number); }\n\
         try { Folder.startup; } catch (e) { n.push(e.number); } n",
    );
    assert_eq!(out.result, list(vec![IdsValue::Int(55), IdsValue::Int(55)]));
    let members: Vec<&str> = out.unsupported.iter().map(|u| u.member.as_str()).collect();
    assert_eq!(members, vec!["File.execute", "Folder.startup"]);
    // The folders ExtendScript names are sandbox folders.
    assert_eq!(
        ok(&mut host, "[Folder.temp.fsName, Folder.desktop.fullName, Folder.myDocuments.fsName, Folder.current.fsName]"),
        list(vec![s("/tmp"), s("~/Desktop"), s("/home/user/Documents"), s("/")])
    );
}

/// Engine ADR 1371: ExtendScript's XML objects read from text, reached by
/// name, method, attribute step and XPath, written back as text; text that
/// is not well-formed is SyntaxError 62.
#[test]
fn xml_objects_are_read_navigated_and_queried() {
    let (_dir, mut host) = host();
    assert_eq!(
        ok(
            &mut host,
            "var x = XML('<?xml version=\"1.0\"?>\\n<q v=\"1\"><i id=\"a\">one</i><i id=\"b\">two</i></q>');\n\
             [String(x.xpath(\"/q/i[2]/@id\")), x.i.length(), x.i[0].toString(), String(x.@v),\n\
              x.i.toXMLString(), x.toXMLString().split(\"\\n\").length, x.i[1].parent() == x,\n\
              x.xpath(\"//i\") instanceof XML, XML(\"plain\").nodeKind()].join(\"|\")"
        ),
        s("b|2|one|1|<i id=\"a\">one</i>\n<i id=\"b\">two</i>|4|true|true|text")
    );
    let e = err(jsx(&mut host, "XML('<a><b></a>')"));
    assert_eq!((e.number, e.line), (62, Some(1)));
}
