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

//! InDesign Server's command-line flags, single-dash, mapped onto the
//! server's settings. Phase 1 reads the few a SOAP server needs; the full
//! table (configurations, startup scripts, the error list, the admin port)
//! comes with PM-0022 Phase 2A.

/// The settings the flags give.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Flags {
    /// `-port N`; 0 takes a free port.
    pub port: u16,
    /// `-configuration NAME`: accepted, not yet acted on.
    pub configuration: Option<String>,
    /// `-console`: what scripts print goes to standard error as well.
    pub console: bool,
    /// `--bind ADDR`, paged's own flag: the address to listen on.
    pub bind: String,
}

/// What the command line asks for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Parsed {
    Serve(Flags),
    Help,
}

/// The usage text (`-help`, and after a usage error).
pub const USAGE: &str = "\
Usage: paged ids serve -port <N> [-configuration <NAME>] [-console] [--bind <ADDR>]

Serve InDesign Server's SOAP interface (RunScript, BeginSession, EndSession)
on port N; the service description is at http://<host>:<N>/service?wsdl.
Scripts run in one instance whose documents persist between calls, and see
the working directory as their file system.

  -port <N>              the port to listen on (required; 0 takes a free one)
  -configuration <NAME>  accepted; named configurations come with the full flag table
  -console               also print what scripts write on standard error
  --bind <ADDR>          the address to listen on (paged's own flag; default 127.0.0.1)
  -help                  print this help
";

/// Read the flags. An unknown flag, a missing or bad value and a missing
/// `-port` are usage errors (the message says which).
pub fn parse(args: &[String]) -> Result<Parsed, String> {
    let mut port = None;
    let mut configuration = None;
    let mut console = false;
    let mut bind = "127.0.0.1".to_string();
    let mut it = args.iter();
    while let Some(arg) = it.next() {
        let mut value = |flag: &str| {
            it.next()
                .cloned()
                .ok_or_else(|| format!("{flag} needs a value"))
        };
        match arg.to_ascii_lowercase().as_str() {
            "-help" | "--help" | "-h" | "-?" => return Ok(Parsed::Help),
            "-port" => {
                let v = value(arg)?;
                port = Some(
                    v.parse::<u16>()
                        .map_err(|_| format!("-port wants a port number, not `{v}`"))?,
                );
            }
            "-configuration" => configuration = Some(value(arg)?),
            "-console" => console = true,
            "-noconsole" => console = false,
            "--bind" => bind = value(arg)?,
            _ => return Err(format!("unknown flag `{arg}`")),
        }
    }
    let port = port.ok_or_else(|| "-port is required".to_string())?;
    Ok(Parsed::Serve(Flags {
        port,
        configuration,
        console,
        bind,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(s: &str) -> Vec<String> {
        s.split_whitespace().map(String::from).collect()
    }

    #[test]
    fn the_flags_are_read() {
        assert_eq!(
            parse(&args("-port 18383 -configuration ids1 -console")),
            Ok(Parsed::Serve(Flags {
                port: 18383,
                configuration: Some("ids1".into()),
                console: true,
                bind: "127.0.0.1".into(),
            }))
        );
        assert_eq!(parse(&args("-Port 1 -help")), Ok(Parsed::Help));
        assert!(
            matches!(parse(&args("--bind 0.0.0.0 -port 0")), Ok(Parsed::Serve(f)) if f.bind == "0.0.0.0" && f.port == 0)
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
        ] {
            let error = parse(&args(line)).unwrap_err();
            assert!(error.contains(says), "{line}: {error}");
        }
    }
}
