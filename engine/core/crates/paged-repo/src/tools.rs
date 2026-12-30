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

//! What the store tools of paged's MCP surface answer and write, for every
//! host of a repository: `paged mcp` over the library on disk and
//! paged.server's `/mcp` over its repositories (PM-0026). A host brings the
//! objects and the access; the shapes and the staging of parts are here.

use std::collections::BTreeMap;

use base64::Engine as _;
use serde::Deserialize;
use serde_json::{json, Value};

use crate::{address, encode, part_entry, ActorKind, Commit, Error, Hash, Kind, Tree};

/// The objects a write brings, by address.
pub type Objects = BTreeMap<Hash, (Kind, Vec<u8>)>;

/// A document's or a branch's short name: lowercase letters, digits and `-`,
/// at most 64.
pub fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && name
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// The branch `create_branch` starts for the agent run `run`.
pub fn agent_branch(run: &str, name: &str) -> Result<String, Error> {
    if !valid_name(name) {
        return Err(Error::Malformed(
            "a branch name is lowercase letters, digits and '-'".into(),
        ));
    }
    Ok(format!("agent/{run}/{name}"))
}

/// `describe_document`: the version, every ref, and the version's parts.
pub fn describe(version: &Hash, refs: Vec<(String, Hash)>, tree: &Tree) -> Value {
    let refs: BTreeMap<String, String> = refs.into_iter().map(|(k, v)| (k, v.to_hex())).collect();
    let parts: Vec<Value> = tree
        .entries
        .iter()
        .map(|e| json!({ "path": e.path, "size": e.size }))
        .collect();
    json!({ "version": version.to_hex(), "refs": refs, "parts": parts })
}

/// `history`: a branch's versions, newest first as the log gives them.
pub fn history(log: &[(Hash, Commit)]) -> Value {
    let versions: Vec<Value> = log
        .iter()
        .map(|(h, c)| {
            json!({
                "version": h.to_hex(),
                "message": c.message,
                "author": c.author.id,
                "agent": c.author.kind == ActorKind::Agent,
                "ts": c.ts,
                "for": c.provenance.as_ref().map(|p| &p.on_behalf_of),
            })
        })
        .collect();
    json!({ "versions": versions })
}

/// `diff`: the parts that differ from `from` to `to`, and how.
pub fn changes(from: &Tree, to: &Tree) -> Value {
    crate::diff_trees(from, to)
        .iter()
        .map(|c| json!({ "path": c.path, "change": format!("{:?}", c.kind).to_lowercase() }))
        .collect()
}

/// One part of a `commit_parts` call.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct PartEdit {
    pub path: String,
    pub text: Option<String>,
    pub base64: Option<String>,
    pub delete: bool,
}

/// `base` with `parts` written over it: the new tree's address, and every
/// object it brings (the tree's own among them), ready for
/// [`crate::Repo::commit`].
pub fn edit_parts(base: Tree, parts: Vec<PartEdit>) -> Result<(Hash, Objects), Error> {
    let mut entries: BTreeMap<String, crate::TreeEntry> = base
        .entries
        .into_iter()
        .map(|e| (e.path.clone(), e))
        .collect();
    let mut objects = Objects::new();
    for part in parts {
        let PartEdit {
            path,
            text,
            base64,
            delete,
        } = part;
        if delete {
            entries.remove(&path);
            continue;
        }
        let bytes = match (text, base64) {
            (Some(text), _) => text.into_bytes(),
            (None, Some(b)) => base64::engine::general_purpose::STANDARD
                .decode(b.trim())
                .map_err(|_| Error::Malformed(format!("`{path}` is not base64")))?,
            (None, None) => {
                return Err(Error::Malformed(format!(
                    "`{path}` needs text, base64 or delete"
                )))
            }
        };
        let entry = part_entry(path.clone(), bytes, &mut objects);
        entries.insert(path, entry);
    }
    let tree = Tree {
        v: 1,
        entries: entries.into_values().collect(),
    };
    tree.validate()?;
    let bytes = encode(&tree);
    let at = address(Kind::Tree, &bytes);
    objects.insert(at, (Kind::Tree, bytes));
    Ok((at, objects))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn part(path: &str, text: &str) -> PartEdit {
        PartEdit {
            path: path.into(),
            text: Some(text.into()),
            ..PartEdit::default()
        }
    }

    fn tree(at: Hash, objects: &Objects) -> Tree {
        crate::decode(&objects[&at].1).unwrap()
    }

    #[test]
    fn parts_are_written_over_a_version() {
        let empty = Tree {
            v: 1,
            entries: vec![],
        };
        let (a, objects) =
            edit_parts(empty, vec![part("b.xml", "one"), part("a.xml", "two")]).unwrap();
        let first = tree(a, &objects);
        assert_eq!(
            first
                .entries
                .iter()
                .map(|e| &e.path[..])
                .collect::<Vec<_>>(),
            ["a.xml", "b.xml"]
        );
        let gone = PartEdit {
            path: "a.xml".into(),
            delete: true,
            ..PartEdit::default()
        };
        let binary = PartEdit {
            path: "c.bin".into(),
            base64: Some(" AAEC ".into()),
            ..PartEdit::default()
        };
        let (b, objects) =
            edit_parts(first.clone(), vec![gone, part("b.xml", "three"), binary]).unwrap();
        let second = tree(b, &objects);
        assert_eq!(
            changes(&first, &second),
            json!([
                { "path": "a.xml", "change": "removed" },
                { "path": "b.xml", "change": "modified" },
                { "path": "c.bin", "change": "added" },
            ])
        );
        assert_eq!(second.get("c.bin").unwrap().size, 3);
    }

    #[test]
    fn a_part_without_content_is_refused_by_its_path() {
        let base = || Tree {
            v: 1,
            entries: vec![],
        };
        let empty = PartEdit {
            path: "x.xml".into(),
            ..PartEdit::default()
        };
        let bad = PartEdit {
            path: "x.bin".into(),
            base64: Some("%".into()),
            ..PartEdit::default()
        };
        for (edit, why) in [(empty, "`x.xml` needs"), (bad, "`x.bin` is not base64")] {
            let e = edit_parts(base(), vec![edit]).unwrap_err().to_string();
            assert!(e.contains(why), "{e}");
        }
        assert!(agent_branch("r1", "Bad Name").is_err());
        assert_eq!(agent_branch("r1", "fix").unwrap(), "agent/r1/fix");
    }
}
