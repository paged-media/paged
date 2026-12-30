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

//! `paged invoke` / `paged ops` — every wire operation as a verb.
//!
//! The CLI had typed verbs for a handful of operations (`set`, `place`,
//! `new`), and the other operations were reachable only by writing a
//! script that called `paged.batch`. `paged invoke <doc> <op> [args]`
//! sends any of them as the one `Mutation` it names, with its arguments
//! as the JSON the wire takes (`{"pageId":"u1","bounds":[0,0,100,100]}`).
//!
//! The op vocabulary is not a list kept here: it is the catalog's
//! `operations` (the roster `Mutation::discriminant` is generated from),
//! so an op added to the engine is a verb on the next build, and the
//! command line's own value check (`--help`, `cli.json`) lists them.
//! What the CLI does NOT invoke is [`NOT_INVOKABLE`], each with why, and
//! `every_catalog_op_is_invokable_or_says_why` keeps the two total.
//!
//! A built-in module's typed command (`media.paged.sheet.command.place`)
//! goes to that module (engine ADR 1539), with the arguments its manifest
//! declares; `core.<op>` is an operation as a script's `paged.invoke` takes
//! it, with addresses for its ids.
//!
//! This is not a second general door like a raw `paged wire <json>`: it
//! sends one message kind (`Mutate`), refuses an op the catalog does not
//! list before anything is opened, and the arguments are checked by the
//! op's own type, so a missing or mistyped argument is an error.

use std::io::Read as _;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use anyhow::{anyhow, bail, Context, Result};
use paged_canvas::channel::{HostObjectCall, MainToWorkerKind, Mutation, WorkerToMainKind};
use serde_json::{json, Value};

use crate::engine::Session;
use crate::export::PdfOptions;
use crate::options::DocumentOptions;

/// Operations `paged invoke` does not send on their own, each with why.
///
/// **This list may only shrink.** An op that becomes invokable leaves it.
pub const NOT_INVOKABLE: &[(&str, &str)] = &[(
    "bindCreated",
    "legal only as a child of a batch: it names the element the previous creating child \
     minted, so there is nothing for it to name on its own; invoke a `batch` whose ops \
     carry it",
)];

/// Every wire op tag, from the catalog.
pub fn catalog_ops() -> &'static [String] {
    static OPS: OnceLock<Vec<String>> = OnceLock::new();
    OPS.get_or_init(|| paged_introspect::catalog::api_catalog().operations)
}

/// Why `op` is not invokable, if it is not.
pub fn not_invokable(op: &str) -> Option<&'static str> {
    NOT_INVOKABLE
        .iter()
        .find(|(name, _)| *name == op)
        .map(|(_, why)| *why)
}

/// The ops `paged invoke` sends: the catalog's, minus [`NOT_INVOKABLE`].
pub fn invokable() -> Vec<&'static str> {
    catalog_ops()
        .iter()
        .map(String::as_str)
        .filter(|op| not_invokable(op).is_none())
        .collect()
}

/// The `<OP>` argument's parser: the invokable ops as clap's possible
/// values, so `--help` and the generated `cli.json` list them; an id with a
/// dot is a typed command's, which `paged ops` lists too.
#[derive(Clone)]
pub struct OpParser;

impl clap::builder::TypedValueParser for OpParser {
    type Value = String;

    fn parse_ref(
        &self,
        cmd: &clap::Command,
        arg: Option<&clap::Arg>,
        value: &std::ffi::OsStr,
    ) -> std::result::Result<String, clap::Error> {
        if let Some(id) = value.to_str().filter(|v| v.contains('.')) {
            return match paged_host::modules::command(id) {
                Some(_) => Ok(id.to_string()),
                None => Err(cmd.clone().error(
                    clap::error::ErrorKind::InvalidValue,
                    format!("no command {id:?} (`paged ops` lists them)"),
                )),
            };
        }
        clap::builder::PossibleValuesParser::new(invokable()).parse_ref(cmd, arg, value)
    }

    fn possible_values(
        &self,
    ) -> Option<Box<dyn Iterator<Item = clap::builder::PossibleValue> + '_>> {
        Some(Box::new(
            invokable()
                .into_iter()
                .map(clap::builder::PossibleValue::new),
        ))
    }
}

/// The arguments: inline JSON (`{…}`), `-` for stdin, a file path, or
/// nothing (`{}`).
fn read_args(spec: Option<&str>) -> Result<Value> {
    let text = match spec {
        None => return Ok(json!({})),
        Some("-") => {
            let mut s = String::new();
            std::io::stdin()
                .read_to_string(&mut s)
                .context("read the arguments from stdin")?;
            s
        }
        Some(s) if s.trim_start().starts_with(['{', '[']) => s.to_string(),
        Some(path) => {
            std::fs::read_to_string(path).with_context(|| format!("read arguments {path}"))?
        }
    };
    serde_json::from_str(&text).context("the arguments are not JSON")
}

/// Build the mutation `op` names from its JSON arguments.
pub fn mutation(op: &str, args: Value) -> Result<Mutation> {
    if let Some(why) = not_invokable(op) {
        bail!("{op} is not invoked on its own: {why}");
    }
    if !catalog_ops().iter().any(|o| o == op) {
        bail!("{op:?} is not an operation (see `paged ops`)");
    }
    serde_json::from_value(json!({ "op": op, "args": args }))
        .map_err(|e| anyhow!("{op}: the arguments do not fit: {e}"))
}

/// Run a typed command, `core.<op>` or a module's (engine ADR 1539), and
/// print what it answers.
fn run_command(
    call: &Call<'_>,
    assets: &DocumentOptions,
    result_out: Option<&Path>,
    out: Option<&PathBuf>,
    pdf: &PdfOptions,
) -> Result<()> {
    let id = call.op;
    let command = paged_host::modules::command(id)
        .ok_or_else(|| anyhow!("no command {id:?} (`paged ops` lists them)"))?;
    if let Some(why) = command.editor_only {
        bail!("{id} runs in the editor only: {why}");
    }
    let args = command.with_files(read_args(call.args)?, &mut |path| {
        std::fs::read(path).with_context(|| format!("read {path}"))
    })?;
    let mut session = Session::new();
    assets.open(&mut session, call.doc)?;
    if let Some(role) = call.role {
        session.set_role(role)?;
    }
    let mut result = crate::object::call(
        &mut session,
        &HostObjectCall::Invoke {
            id: id.to_string(),
            args,
        },
    )?;
    if let Some(dest) = result_out {
        let bytes = command.bytes_of(&result);
        let bytes = bytes.ok_or_else(|| anyhow!("{id} answers no bytes to write"))?;
        paged_host::write_whole(dest, &bytes)?;
        result = json!({ "wrote": dest });
    }
    crate::object::written(&mut session, &format!("{id} ran"), out, pdf, Some(result))
}

/// What `paged invoke` was asked to run.
pub struct Call<'a> {
    pub doc: &'a Path,
    pub op: &'a str,
    pub args: Option<&'a str>,
    pub role: Option<paged_template::Role>,
}

pub fn run(
    call: &Call<'_>,
    assets: &DocumentOptions,
    result_out: Option<&Path>,
    out: Option<&PathBuf>,
    pdf: &PdfOptions,
) -> Result<()> {
    let Call {
        doc,
        op,
        args,
        role,
    } = *call;
    if op.contains('.') {
        return run_command(call, assets, result_out, out, pdf);
    }
    if result_out.is_some() {
        bail!("--result-out writes the bytes a module's command answers; {op} answers none");
    }
    let mutation = mutation(op, read_args(args)?)?;
    let mut session = Session::new();
    assets.open(&mut session, doc)?;
    if let Some(role) = role {
        session.set_role(role)?;
    }
    let reply = session.send(MainToWorkerKind::Mutate(mutation))?;
    let applied = match reply {
        WorkerToMainKind::MutationApplied {
            applied_seq,
            created_id,
            minted,
            ..
        } => json!({
            "op": op,
            "appliedSeq": applied_seq,
            "createdId": created_id,
            "minted": minted,
        }),
        WorkerToMainKind::MutationFailed { error } => bail!("{op}: {error}"),
        other => bail!("{op}: the engine answered {other:?}"),
    };
    match out {
        None => eprintln!(
            "{op} applied to the loaded document. Nothing saved — pass -o to write the result."
        ),
        Some(dest) => {
            let format = crate::export::format_for(dest)?;
            let bytes = crate::export::export_bytes(&mut session, format, pdf)?;
            paged_host::write_whole(dest, &bytes)?;
        }
    }
    println!("{}", serde_json::to_string(&applied)?);
    Ok(())
}

/// `paged ops`: every catalog operation, and whether `paged invoke`
/// sends it.
pub fn list(json_out: bool) -> Result<()> {
    let rows: Vec<Value> = catalog_ops()
        .iter()
        .map(|op| match not_invokable(op) {
            None => json!({ "op": op, "invokable": true }),
            Some(why) => json!({ "op": op, "invokable": false, "reason": why }),
        })
        .chain(module_rows())
        .collect();
    if json_out {
        println!("{}", serde_json::to_string_pretty(&rows)?);
        return Ok(());
    }
    for op in catalog_ops() {
        match not_invokable(op) {
            None => println!("{op}"),
            Some(why) => println!("{op}  (not invoked on its own: {why})"),
        }
    }
    for row in module_rows() {
        let op = row["op"].as_str().unwrap_or_default();
        match row["reason"].as_str() {
            None => println!("{op}"),
            Some(why) => println!("{op}  (in the editor only: {why})"),
        }
    }
    Ok(())
}

/// The modules' commands, as `paged ops` lists them after the engine's.
fn module_rows() -> Vec<Value> {
    let register = paged_host::modules::register();
    let modules = register.as_object().into_iter().flatten();
    modules
        .flat_map(|(owner, m)| {
            let commands = m["commands"].as_object().into_iter().flatten();
            commands.map(move |(name, where_)| {
                let op = name.clone();
                match where_["editorOnly"].as_str() {
                    None => json!({ "op": op, "invokable": true, "owner": owner }),
                    Some(why) => {
                        json!({ "op": op, "invokable": false, "owner": owner, "reason": why })
                    }
                }
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_catalog_op_is_invokable_or_says_why() {
        let ops = catalog_ops();
        assert!(ops.len() > 100, "only {} catalog ops", ops.len());
        for (op, why) in NOT_INVOKABLE {
            assert!(
                ops.iter().any(|o| o == op),
                "NOT_INVOKABLE names {op}, which the catalog does not have"
            );
            assert!(why.len() >= 80, "{op}: say why in a sentence");
        }
        assert_eq!(
            invokable().len() + NOT_INVOKABLE.len(),
            ops.len(),
            "every op is invokable or excused, never both"
        );
        // Pinned so the excused list cannot grow quietly.
        assert_eq!(NOT_INVOKABLE.len(), 1);
    }

    #[test]
    fn arguments_are_checked_by_the_ops_own_type() {
        let m = mutation(
            "insertTextFrame",
            json!({ "pageId": "u1", "bounds": [0, 0, 100, 100] }),
        )
        .expect("an insertTextFrame");
        assert_eq!(m.discriminant(), "InsertTextFrame");
        assert!(mutation("insertTextFrame", json!({ "pageId": "u1" })).is_err());
        assert!(mutation("notAnOp", json!({})).is_err());
        let err = mutation("bindCreated", json!({ "handle": "a" })).unwrap_err();
        assert!(err.to_string().contains("batch"), "{err}");
    }
}
