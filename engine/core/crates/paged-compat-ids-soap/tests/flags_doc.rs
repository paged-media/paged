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

//! The flag table of `docs/automation/ids-flags.md` is the parser's
//! (engine ADR 1329): every row names a flag of `flags::FLAGS` with the
//! same value, source and effect, in the same order, and each documented
//! flag parses as the table says (acted on, accepted with a notice, or
//! refused).

use paged_compat_ids_soap::flags::{parse, Effect, Parsed, FLAGS};

const DOC: &str = include_str!("../../../docs/automation/ids-flags.md");

/// A row: the flag, its value's name, the source and the effect.
fn rows() -> Vec<(String, Option<String>, String, String)> {
    DOC.lines()
        .filter(|l| l.starts_with("| `-"))
        .map(|l| {
            let cells: Vec<&str> = l.trim_matches('|').split('|').map(str::trim).collect();
            let flag = cells[0].trim_matches('`');
            let (name, value) = match flag.split_once(' ') {
                Some((n, v)) => (n.to_string(), Some(v.to_string())),
                None => (flag.to_string(), None),
            };
            (name, value, cells[1].to_string(), cells[2].to_string())
        })
        .collect()
}

/// A value of the kind a flag takes.
fn sample(value: &str) -> &'static str {
    match value {
        "N" => "2",
        "NAME" => "ids1",
        "PATH" => "some/file",
        "VALUE" => "30",
        "SECONDS" => "5",
        "ADDR" => "127.0.0.1",
        "MODE" => "thread",
        "DIR" => "some/dir",
        other => panic!("the table names a value kind the test does not know: {other}"),
    }
}

#[test]
fn the_documented_flags_are_the_parsed_ones() {
    let rows = rows();
    assert!(rows.len() >= 20, "the table was read: {} rows", rows.len());
    let documented: Vec<&str> = rows.iter().map(|r| r.0.as_str()).collect();
    let coded: Vec<&str> = FLAGS.iter().map(|f| f.name).collect();
    assert_eq!(
        documented, coded,
        "ids-flags.md and flags::FLAGS name the same flags in order"
    );
    for ((name, value, source, effect), def) in rows.iter().zip(FLAGS) {
        assert_eq!(value.as_deref(), def.value, "{name}: its value");
        assert_eq!(source, def.source.as_str(), "{name}: its source");
        assert_eq!(effect, def.effect.as_str(), "{name}: what paged does");
    }
}

#[test]
fn every_documented_flag_parses_as_the_table_says() {
    for (name, value, _, effect) in rows() {
        let mut args = vec!["-port".to_string(), "0".to_string()];
        // In another case, as InDesign Server's flags match in any.
        let spelled = if name.starts_with("--") {
            name.clone()
        } else {
            name.to_ascii_uppercase()
        };
        args.push(spelled);
        if let Some(v) = &value {
            args.push(sample(v).to_string());
        }
        let parsed = parse(&args);
        match (effect.as_str(), &parsed) {
            ("refused", Err(e)) => assert!(e.contains("not supported"), "{name}: {e}"),
            (_, Ok(Parsed::Help)) => assert_eq!(name, "-help"),
            ("notice", Ok(Parsed::Serve(f))) => {
                assert_eq!(f.notices.len(), 1, "{name}: one notice, {:?}", f.notices);
                assert!(f.notices[0].contains("accepted"), "{name}: {:?}", f.notices);
            }
            ("acts", Ok(Parsed::Serve(f))) => {
                assert!(f.notices.is_empty(), "{name}: no notice, {:?}", f.notices)
            }
            (e, other) => panic!("{name}: documented as {e}, parsed as {other:?}"),
        }
    }
    // A flag the table does not have is a usage error.
    let unknown = parse(&["-port".into(), "0".into(), "-turbo".into()]).unwrap_err();
    assert!(unknown.contains("unknown flag"), "{unknown}");
    assert!(FLAGS.iter().any(|f| f.effect == Effect::Refused));
}
