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

//! InDesign Server's command line, mapped onto the settings of paged's
//! server (engine ADRs 1325 and 1328): the single-dash flags as InDesign
//! Server takes them (case-insensitive), and paged's own double-dash flags
//! beside them. [`FLAGS`] is the table, written down in
//! `engine/core/docs/automation/ids-flags.md` (a test holds the two to each
//! other); [`parse`] reads a command line through it.

use std::path::PathBuf;
use std::time::Duration;

/// Where a flag is known from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Source {
    /// InDesign Server's own usage line or reference documentation.
    Documented,
    /// Public forum posts only.
    Forum,
    /// Named in the programme's notes, not yet found in public material;
    /// the owner checks it against the Installation Guide.
    Unconfirmed,
    /// paged's own (double-dash).
    Paged,
}

impl Source {
    pub fn as_str(self) -> &'static str {
        match self {
            Source::Documented => "documented",
            Source::Forum => "forum",
            Source::Unconfirmed => "unconfirmed",
            Source::Paged => "paged",
        }
    }
}

/// What paged does with a flag.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Effect {
    /// It sets something of paged's server.
    Acts,
    /// Accepted, and said at the start (a notice): nothing in paged does
    /// what it asks, or what it asks is not documented.
    Notice,
    /// Refused with a clear error: what it asks cannot be given.
    Refused,
}

impl Effect {
    pub fn as_str(self) -> &'static str {
        match self {
            Effect::Acts => "acts",
            Effect::Notice => "notice",
            Effect::Refused => "refused",
        }
    }
}

/// One flag of the table.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FlagDef {
    /// As written in the table (`-port`, `-LogToApplicationEventLog`,
    /// `--instances`); a single-dash flag matches in any case.
    pub name: &'static str,
    /// The value it takes, if any (`N`, `NAME`, `PATH`).
    pub value: Option<&'static str>,
    pub source: Source,
    pub effect: Effect,
    /// What it maps onto, or why not.
    pub maps_to: &'static str,
}

const fn flag(
    name: &'static str,
    value: Option<&'static str>,
    source: Source,
    effect: Effect,
    maps_to: &'static str,
) -> FlagDef {
    FlagDef {
        name,
        value,
        source,
        effect,
        maps_to,
    }
}

use Effect::{Acts, Notice, Refused};
use Source::{Documented, Forum, Paged, Unconfirmed};

/// Every flag `paged ids serve` reads. Single-dash flags are InDesign
/// Server's and match in any case; double-dash flags are paged's.
pub const FLAGS: &[FlagDef] = &[
    flag("-port", Some("N"), Documented, Acts, "the SOAP listener's port; 0 takes a free one"),
    flag("-configuration", Some("NAME"), Documented, Acts, "the configuration home `<configurations>/NAME`"),
    flag("-console", None, Documented, Acts, "what scripts print is echoed on standard error"),
    flag("-noconsole", None, Documented, Acts, "what scripts print is not echoed (the default)"),
    flag("-errorlist", None, Documented, Acts, "the instance keeps an error list of the errors scripts end in"),
    flag("-noerrorlist", None, Documented, Acts, "no error list (the default)"),
    flag("-previews", None, Documented, Notice, "paged writes no previews into saved documents"),
    flag("-nopreviews", None, Documented, Acts, "no previews (what paged does anyway)"),
    flag("-iorfile", Some("PATH"), Documented, Refused, "CORBA is not served (PM-0022 §5): a client that reads the IOR file could not connect"),
    flag("-pluginpath", Some("PATH"), Documented, Notice, "InDesign plug-ins are not loaded (PM-0022): a script that uses a plug-in's objects fails on them, counted"),
    flag("-LogToApplicationEventLog", None, Documented, Notice, "the system event log is not written; the structured logs (standard error, the home's logs/) are"),
    flag("-timeout", Some("VALUE"), Documented, Notice, "its meaning is not documented publicly; not acted on (paged's per-call limit is --script-timeout)"),
    flag("-sleep", Some("VALUE"), Documented, Notice, "its meaning is not documented publicly; not acted on"),
    flag("-vcusersfile", Some("PATH"), Documented, Notice, "Version Cue is not served"),
    flag("-help", None, Documented, Acts, "prints this usage (also -h, --help)"),
    flag("-adminport", Some("N"), Forum, Acts, "the admin endpoint's port: HTTP and the line commands `ping` and `kill`"),
    flag("-heartbeatUpdateInterval", Some("SECONDS"), Forum, Notice, "the admin endpoint's `ping` answers the last activity exactly; no interval applies"),
    flag("-host", Some("NAME"), Forum, Acts, "the host name the admin endpoint reports (the address bound is --bind)"),
    flag("-maxerrors", Some("N"), Unconfirmed, Acts, "the error list's length (ServerSetting.maximumErrors is documented)"),
    flag("-onstartup", Some("PATH"), Unconfirmed, Acts, "a script each instance runs at its start, after the home's startup scripts"),
    flag("-noblockdialogs", None, Unconfirmed, Notice, "paged shows no dialogs, so none can block"),
    flag("-noblockss", None, Documented, Notice, "BeginSession never waits in paged"),
    flag("--bind", Some("ADDR"), Paged, Acts, "the address to listen on (default 127.0.0.1)"),
    flag("--admin-bind", Some("ADDR"), Paged, Acts, "the admin endpoint's address (default 127.0.0.1, whatever --bind says); any other needs a key"),
    flag("--admin-key-file", Some("PATH"), Paged, Acts, "the admin endpoint's keys, one a line (else $PAGED_ADMIN_KEY): every request then sends one as a bearer token, and no line command is served"),
    flag("--instances", Some("N"), Paged, Acts, "how many instances (default 1)"),
    flag("--port-per-instance", None, Paged, Acts, "instance k listens alone on port+k; without it the instances share the port, a session staying on its instance"),
    flag("--isolation", Some("MODE"), Paged, Acts, "`process` (the default: each instance a supervised child process) or `thread`"),
    flag("--spares", Some("N"), Paged, Acts, "warm spares per instance (default 1; process isolation): children started ahead and ready, so a restart costs the next call no start-up"),
    flag("--script-timeout", Some("SECONDS"), Paged, Acts, "a call's time limit: the script's wall-clock budget, and the supervisor kills an instance that does not answer (default: none)"),
    flag("--queue", Some("N"), Paged, Acts, "calls that wait for an instance; one more is busy (default 64)"),
    flag("--home", Some("DIR"), Paged, Acts, "the configuration home (startup/, fonts/, profiles/, logs/)"),
    flag("--configurations", Some("DIR"), Paged, Acts, "where -configuration NAME's homes are (default $PAGED_CONFIGURATIONS, else ~/.paged/configurations)"),
];

/// How an instance is isolated.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum IsolationKind {
    Process,
    Thread,
}

/// The settings the flags give.
#[derive(Debug, Clone, PartialEq)]
pub struct Flags {
    /// `-port N`; 0 takes a free port.
    pub port: u16,
    /// `-configuration NAME`.
    pub configuration: Option<String>,
    /// `-console`: what scripts print goes to standard error as well.
    pub console: bool,
    /// `-errorlist`.
    pub error_list: bool,
    /// `-maxerrors N`.
    pub max_errors: Option<usize>,
    /// `-adminport N`.
    pub admin_port: Option<u16>,
    /// `-host NAME`.
    pub host: Option<String>,
    /// `-onstartup PATH`, in order.
    pub on_startup: Vec<PathBuf>,
    /// What the flags accepted without acting on it, said at the start.
    pub notices: Vec<String>,
    /// `--bind ADDR`, paged's own flag: the address to listen on.
    pub bind: String,
    /// `--admin-bind ADDR`: the admin endpoint's address (loopback when
    /// none).
    pub admin_bind: Option<String>,
    /// `--admin-key-file PATH`: the admin endpoint's keys.
    pub admin_key_file: Option<PathBuf>,
    /// `--spares N`: warm spares per instance.
    pub spares: usize,
    /// `--instances N`.
    pub instances: usize,
    /// `--port-per-instance`.
    pub port_per_instance: bool,
    /// `--isolation`.
    pub isolation: IsolationKind,
    /// `--script-timeout SECONDS`.
    pub script_timeout: Option<Duration>,
    /// `--queue N`.
    pub queue: usize,
    /// `--home DIR`.
    pub home: Option<PathBuf>,
    /// `--configurations DIR`.
    pub configurations: Option<PathBuf>,
}

impl Flags {
    /// The settings with nothing given but the port.
    pub fn new(port: u16) -> Flags {
        Flags {
            port,
            configuration: None,
            console: false,
            error_list: false,
            max_errors: None,
            admin_port: None,
            host: None,
            on_startup: Vec::new(),
            notices: Vec::new(),
            bind: "127.0.0.1".into(),
            admin_bind: None,
            admin_key_file: None,
            spares: 1,
            instances: 1,
            port_per_instance: false,
            isolation: IsolationKind::Process,
            script_timeout: None,
            queue: 64,
            home: None,
            configurations: None,
        }
    }

    /// The configuration home: `--home`, else `-configuration NAME` in the
    /// configurations folder; none when neither is given.
    pub fn home_dir(&self) -> Option<PathBuf> {
        if let Some(home) = &self.home {
            return Some(home.clone());
        }
        let name = self.configuration.as_ref()?;
        let base = self.configurations.clone().or_else(|| {
            std::env::var_os("PAGED_CONFIGURATIONS")
                .map(PathBuf::from)
                .or_else(|| {
                    std::env::var_os("HOME")
                        .or_else(|| std::env::var_os("USERPROFILE"))
                        .map(|h| PathBuf::from(h).join(".paged").join("configurations"))
                })
        })?;
        Some(base.join(name))
    }
}

/// What the command line asks for.
// Parsed once per command line: boxing the flags would only move them.
#[allow(clippy::large_enum_variant)]
#[derive(Debug, Clone, PartialEq)]
pub enum Parsed {
    Serve(Flags),
    Help,
}

/// The usage text (`-help`, and after a usage error).
pub fn usage() -> String {
    let mut out = String::from(
        "\
Usage: paged ids serve -port <N> [InDesign Server's flags] [paged's flags]

Serve InDesign Server's SOAP interface (RunScript, BeginSession, EndSession)
on port N; the service description is at http://<host>:<N>/service?wsdl.
Each instance keeps its documents between calls and sees the working
directory as its file system. InDesign Server's flags match in any case;
engine/core/docs/automation/ids-flags.md says what each one maps onto.

",
    );
    for f in FLAGS {
        let head = match f.value {
            Some(v) => format!("{} <{v}>", f.name),
            None => f.name.to_string(),
        };
        let tag = match f.effect {
            Effect::Refused => " [refused]",
            Effect::Notice => " [accepted, not acted on]",
            Effect::Acts => "",
        };
        out.push_str(&format!("  {head:<35} {}{tag}\n", f.maps_to));
    }
    out
}

fn number<T: std::str::FromStr>(flag: &str, v: &str, what: &str) -> Result<T, String> {
    v.parse::<T>()
        .map_err(|_| format!("{flag} wants {what}, not `{v}`"))
}

/// Read the flags. An unknown flag, a missing or bad value, a refused flag
/// and a missing `-port` are usage errors (the message says which).
pub fn parse(args: &[String]) -> Result<Parsed, String> {
    let mut port = None;
    let mut flags = Flags::new(0);
    let mut it = args.iter();
    while let Some(arg) = it.next() {
        if matches!(
            arg.to_ascii_lowercase().as_str(),
            "-help" | "--help" | "-h" | "-?"
        ) {
            return Ok(Parsed::Help);
        }
        let Some(def) = FLAGS.iter().find(|f| {
            if f.name.starts_with("--") {
                f.name == arg
            } else {
                f.name.eq_ignore_ascii_case(arg)
            }
        }) else {
            return Err(format!("unknown flag `{arg}`"));
        };
        let value = match def.value {
            Some(_) => Some(
                it.next()
                    .cloned()
                    .ok_or_else(|| format!("{arg} needs a value"))?,
            ),
            None => None,
        };
        let v = value.clone().unwrap_or_default();
        if def.effect == Effect::Refused {
            return Err(format!("{arg} is not supported: {}", def.maps_to));
        }
        if def.effect == Effect::Notice {
            let shown = match &value {
                Some(v) => format!("{arg} {v}"),
                None => arg.clone(),
            };
            flags
                .notices
                .push(format!("{shown}: accepted; {}", def.maps_to));
        }
        match def.name {
            "-port" => port = Some(number::<u16>(arg, &v, "a port number")?),
            "-configuration" => flags.configuration = Some(v),
            "-console" => flags.console = true,
            "-noconsole" => flags.console = false,
            "-errorlist" => flags.error_list = true,
            "-noerrorlist" => flags.error_list = false,
            "-adminport" => flags.admin_port = Some(number::<u16>(arg, &v, "a port number")?),
            "-host" => flags.host = Some(v),
            "-maxerrors" => flags.max_errors = Some(number::<usize>(arg, &v, "a number")?),
            "-onstartup" => flags.on_startup.push(PathBuf::from(v)),
            "-heartbeatUpdateInterval" => {
                number::<f64>(arg, &v, "a number of seconds")?;
            }
            "--bind" => flags.bind = v,
            "--admin-bind" => flags.admin_bind = Some(v),
            "--admin-key-file" => flags.admin_key_file = Some(PathBuf::from(v)),
            "--spares" => flags.spares = number::<usize>(arg, &v, "a number")?,
            "--instances" => {
                flags.instances = number::<usize>(arg, &v, "a number")?;
                if flags.instances == 0 {
                    return Err("--instances wants at least 1".into());
                }
            }
            "--port-per-instance" => flags.port_per_instance = true,
            "--isolation" => {
                flags.isolation = match v.as_str() {
                    "process" => IsolationKind::Process,
                    "thread" => IsolationKind::Thread,
                    _ => return Err(format!("--isolation is process or thread, not `{v}`")),
                }
            }
            "--script-timeout" => {
                let secs = number::<f64>(arg, &v, "a number of seconds")?;
                if !(secs > 0.0 && secs.is_finite()) {
                    return Err(format!("--script-timeout wants seconds above 0, not `{v}`"));
                }
                flags.script_timeout = Some(Duration::from_secs_f64(secs));
            }
            "--queue" => flags.queue = number::<usize>(arg, &v, "a number")?,
            "--home" => flags.home = Some(PathBuf::from(v)),
            "--configurations" => flags.configurations = Some(PathBuf::from(v)),
            // The flags accepted with a notice only.
            _ => {}
        }
    }
    flags.port = port.ok_or_else(|| "-port is required".to_string())?;
    Ok(Parsed::Serve(flags))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(s: &str) -> Vec<String> {
        s.split_whitespace().map(String::from).collect()
    }

    fn served(s: &str) -> Flags {
        match parse(&args(s)) {
            Ok(Parsed::Serve(f)) => f,
            other => panic!("{s}: {other:?}"),
        }
    }

    #[test]
    fn the_flags_are_read() {
        let f = served(
            "-port 18383 -configuration ids1 -Console -errorlist -maxerrors 5 -adminport 3002",
        );
        assert_eq!(f.port, 18383);
        assert_eq!(f.configuration.as_deref(), Some("ids1"));
        assert!(f.console && f.error_list);
        assert_eq!((f.max_errors, f.admin_port), (Some(5), Some(3002)));
        assert_eq!(parse(&args("-Port 1 -help")), Ok(Parsed::Help));
        let f = served("--bind 0.0.0.0 -port 0 --instances 3 --port-per-instance --isolation thread --script-timeout 2.5");
        assert_eq!((f.bind.as_str(), f.port, f.instances), ("0.0.0.0", 0, 3));
        assert!(f.port_per_instance);
        assert_eq!(f.isolation, IsolationKind::Thread);
        assert_eq!(f.script_timeout, Some(Duration::from_millis(2500)));
        let f = served("-port 1 -timeout 30 -SLEEP 5 -pluginpath plugins");
        assert_eq!(f.notices.len(), 3, "{:?}", f.notices);
        assert!(
            f.notices[0].starts_with("-timeout 30: accepted"),
            "{:?}",
            f.notices
        );
    }

    #[test]
    fn usage_errors_say_what_is_wrong() {
        for (line, says) in [
            ("", "-port is required"),
            ("-port", "needs a value"),
            ("-port http", "not `http`"),
            ("-port 1 -fast", "unknown flag `-fast`"),
            ("-port 70000", "not `70000`"),
            ("-port 1 -iorfile ior.txt", "CORBA"),
            ("-port 1 --instances 0", "at least 1"),
            ("-port 1 --isolation fork", "process or thread"),
            ("-port 1 --script-timeout 0", "above 0"),
            ("-port 1 --INSTANCES 2", "unknown flag"),
        ] {
            let error = parse(&args(line)).unwrap_err();
            assert!(error.contains(says), "{line}: {error}");
        }
    }

    #[test]
    fn a_home_comes_from_home_or_the_configuration() {
        let f = served("-port 1 -configuration ids1 --configurations /srv/paged");
        assert_eq!(f.home_dir(), Some(PathBuf::from("/srv/paged/ids1")));
        let f = served("-port 1 -configuration ids1 --home /srv/h");
        assert_eq!(f.home_dir(), Some(PathBuf::from("/srv/h")));
        assert_eq!(served("-port 1").home_dir(), None);
    }

    #[test]
    fn every_flag_is_named_once() {
        let mut seen = std::collections::BTreeSet::new();
        for f in FLAGS {
            assert!(seen.insert(f.name.to_ascii_lowercase()), "{} twice", f.name);
        }
    }
}
