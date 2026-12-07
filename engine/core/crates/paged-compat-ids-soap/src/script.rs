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

//! One `RunScript`: which language, which source, and the run through the
//! scripting adapter (`paged_compat_ids_dom::run`) on the instance's host.
//! `paged ids run` runs scripts through the same function.

use paged_compat_ids_dom::error::{def, IdsError};
use paged_compat_ids_dom::{
    ConsoleLine, IdsValue, Language, Origin, RunBudget, RunRequest, UnsupportedUse,
};
use paged_host_api::{DocumentHost, VPath};

use crate::codec::{RunScriptParameters, RunScriptResult};

/// The marker a compiled ExtendScript file starts with.
const JSXBIN: &str = "@JSXBIN@";

/// Where a script comes from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Source {
    Text(String),
    /// A path of the host's sandbox, as the client gave it.
    File(String),
}

/// A script the service will run.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Plan {
    pub language: Language,
    pub source: Source,
}

/// What a run answers: the SOAP answer, and what only a local caller sees.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScriptRun {
    pub response: RunScriptResult,
    /// The error the run ended in, with what the SOAP answer does not
    /// carry (its line and file).
    pub error: Option<IdsError>,
    pub console: Vec<ConsoleLine>,
    /// `app.scriptArgs` when the run ended.
    pub script_args: Vec<(String, String)>,
    pub unsupported: Vec<UnsupportedUse>,
}

/// A run refused before it started, as InDesign's errors are shaped.
fn refusal(message: String) -> IdsError {
    IdsError::of("error", "", "", &message, None)
}

/// The language a request names, or why it is refused.
fn language_of(params: &RunScriptParameters) -> Result<Option<Language>, IdsError> {
    let named: String = params
        .script_language
        .as_deref()
        .unwrap_or("")
        .chars()
        .filter(|c| !matches!(c, ' ' | '_' | '-'))
        .flat_map(char::to_lowercase)
        .collect();
    match named.as_str() {
        "" => Ok(None),
        "javascript" => Ok(Some(Language::ExtendScript)),
        "uxpscript" | "uxp" => Ok(Some(Language::Uxp)),
        "applescript" | "applescriptlanguage" => Err(refusal(
            "AppleScript is not supported: paged runs JavaScript (ExtendScript) and UXP scripts"
                .into(),
        )),
        "visualbasic" | "visualbasiclanguage" | "vbscript" | "vb" => Err(refusal(
            "Visual Basic is not supported: paged runs JavaScript (ExtendScript) and UXP scripts"
                .into(),
        )),
        _ => Err(refusal(format!(
            "the script language {:?} is not supported: paged runs javascript and uxpscript",
            params.script_language.as_deref().unwrap_or("")
        ))),
    }
}

/// Decide what a request runs, without reading anything: the source
/// (`scriptText` when it is not empty, else `scriptFile`) and the language
/// (`scriptLanguage`, else a file's extension, else JavaScript).
pub fn plan(params: &RunScriptParameters) -> Result<Plan, IdsError> {
    let named = language_of(params)?;
    let text = params.script_text.as_deref().filter(|t| !t.is_empty());
    let file = params
        .script_file
        .as_deref()
        .map(str::trim)
        .filter(|f| !f.is_empty());
    let (source, extension) = match (text, file) {
        (Some(t), _) => (Source::Text(t.to_string()), None),
        (None, Some(f)) => (
            Source::File(f.to_string()),
            f.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()),
        ),
        (None, None) => {
            return Err(refusal(
                "RunScript names no script: send scriptText or scriptFile".into(),
            ))
        }
    };
    let by_extension = match extension.as_deref() {
        Some("jsxbin") => {
            return Err(refusal(
                "compiled ExtendScript (.jsxbin) is not supported: send the script's source".into(),
            ))
        }
        Some("scpt" | "applescript") => return Err(refusal(
            "AppleScript is not supported: paged runs JavaScript (ExtendScript) and UXP scripts"
                .into(),
        )),
        Some("vbs" | "vb") => return Err(refusal(
            "Visual Basic is not supported: paged runs JavaScript (ExtendScript) and UXP scripts"
                .into(),
        )),
        Some("idjs") => Some(Language::Uxp),
        _ => None,
    };
    Ok(Plan {
        language: by_extension.or(named).unwrap_or(Language::ExtendScript),
        source,
    })
}

/// A run refused before it started, with `message` as its error.
pub fn refused(message: String) -> ScriptRun {
    failed(refusal(message), Vec::new())
}

fn failed(error: IdsError, args: Vec<(String, String)>) -> ScriptRun {
    ScriptRun {
        response: response_of(IdsValue::Undefined, Some(&error)),
        error: Some(error),
        console: Vec::new(),
        script_args: args,
        unsupported: Vec::new(),
    }
}

/// The SOAP answer of a run's value or error. A number of 0 (paged's own
/// conditions, the budgets) is answered as the generic error's, since a
/// client reads 0 as success.
pub fn response_of(result: IdsValue, error: Option<&IdsError>) -> RunScriptResult {
    match error {
        Some(e) => RunScriptResult {
            error_number: if e.number == 0 {
                def("error").number
            } else {
                e.number
            },
            error_string: Some(e.message.clone()),
            script_result: None,
        },
        None => RunScriptResult {
            error_number: 0,
            error_string: None,
            script_result: match result {
                IdsValue::Undefined | IdsValue::Null => None,
                v => Some(v),
            },
        },
    }
}

/// Run one `RunScript` on `host`: the file read through the host's sandbox,
/// the script through the scripting adapter with `budget`.
pub fn run(
    host: &mut dyn DocumentHost,
    params: &RunScriptParameters,
    budget: RunBudget,
) -> ScriptRun {
    let args = params.script_args.clone();
    let plan = match plan(params) {
        Ok(plan) => plan,
        Err(e) => return failed(e, args),
    };
    let (source, origin) = match plan.source {
        Source::Text(text) => (text, Origin::Text),
        Source::File(path) => {
            let vpath = match VPath::parse(&path) {
                Ok(p) => p,
                Err(e) => {
                    return failed(
                        IdsError::of("include", "", "", &format!("{path}: {e}"), Some(path)),
                        args,
                    )
                }
            };
            match host.fs().read(&vpath) {
                Ok(bytes) => (
                    String::from_utf8_lossy(&bytes).into_owned(),
                    Origin::File(vpath),
                ),
                Err(e) => {
                    return failed(
                        IdsError::of(
                            "include",
                            "",
                            "",
                            &format!("cannot read the script {vpath}: {e}"),
                            Some(path),
                        ),
                        args,
                    )
                }
            }
        }
    };
    if source
        .trim_start_matches('\u{feff}')
        .trim_start()
        .starts_with(JSXBIN)
    {
        return failed(
            refusal(
                "compiled ExtendScript (.jsxbin) is not supported: send the script's source".into(),
            ),
            args,
        );
    }
    let outcome = paged_compat_ids_dom::run(
        host,
        RunRequest {
            language: plan.language,
            source,
            origin,
            args,
            budget,
        },
    );
    if let Some(error) = &outcome.error {
        paged_compat_ids_dom::server::record(host, error);
    }
    ScriptRun {
        response: response_of(outcome.result, outcome.error.as_ref()),
        error: outcome.error,
        console: outcome.console,
        script_args: outcome.script_args_out,
        unsupported: outcome.unsupported,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn params(text: Option<&str>, lang: Option<&str>, file: Option<&str>) -> RunScriptParameters {
        RunScriptParameters {
            script_text: text.map(String::from),
            script_language: lang.map(String::from),
            script_file: file.map(String::from),
            script_args: Vec::new(),
        }
    }

    #[test]
    fn the_language_follows_the_request_then_the_file() {
        let lang = |p: RunScriptParameters| plan(&p).map(|p| p.language);
        assert_eq!(
            lang(params(Some("1"), None, None)),
            Ok(Language::ExtendScript)
        );
        assert_eq!(
            lang(params(Some("1"), Some("JavaScript"), None)),
            Ok(Language::ExtendScript)
        );
        assert_eq!(
            lang(params(Some("1"), Some("UXPScript"), None)),
            Ok(Language::Uxp)
        );
        assert_eq!(
            lang(params(None, None, Some("/s/a.idjs"))),
            Ok(Language::Uxp)
        );
        assert_eq!(
            lang(params(Some(""), Some("javascript"), Some("/s/a.jsx"))),
            Ok(Language::ExtendScript)
        );
    }

    #[test]
    fn other_languages_and_compiled_scripts_are_refused() {
        for (p, says) in [
            (params(Some("1"), Some("applescript"), None), "AppleScript"),
            (
                params(Some("1"), Some("applescript_language"), None),
                "AppleScript",
            ),
            (
                params(Some("1"), Some("visual basic"), None),
                "Visual Basic",
            ),
            (params(Some("1"), Some("perl"), None), "\"perl\""),
            (params(None, None, Some("/a.jsxbin")), ".jsxbin"),
            (params(None, None, Some("/a.scpt")), "AppleScript"),
            (params(None, None, None), "names no script"),
        ] {
            let e = plan(&p).expect_err(says);
            assert_ne!(e.number, 0);
            assert!(e.message.contains(says), "{}", e.message);
        }
    }

    #[test]
    fn an_error_numbered_zero_is_answered_as_an_error() {
        let e = IdsError::of("overTime", "", "", "100", None);
        assert_eq!(e.number, 0);
        let r = response_of(IdsValue::Undefined, Some(&e));
        assert_ne!(r.error_number, 0);
        assert!(r.error_string.unwrap().contains("wall-clock"));
    }
}
