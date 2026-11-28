/*
 * This file is part of paged (https://paged.media): paged.server, the optional
 * remote for paged repositories.
 *
 * paged is free software: you may redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License, version 3, as published by
 * the Free Software Foundation, OR under the Paged Media Enterprise License
 * (PMEL), a commercial license available from And The Next GmbH. Full
 * copyright and license information is available in LICENSE.md, distributed
 * with this source code.
 *
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

//! Where things are in the bucket, in one place, so that erasure enumerates
//! exactly what the writers wrote:
//!
//!   e/<repo>/<address>     a large blob, sealed under the repository's key
//!   r/<repo>/<address>     the same, written in plain before keys existed
//!   b/<repo>/<ts>.json     a maintenance snapshot of refs and evidence head
//!   w/<run>.paged          a headless run's working copy, sealed per run
//!
//! `<repo>` is `name` or `workspace/name`, so one repository's prefix can be
//! the beginning of another's (`e/acme/` of the personal repository `acme`
//! and `e/acme/report/` of the workspace's). A key belongs to a repository
//! only when nothing but its last segment follows the prefix.

/// The prefixes one repository writes under, in the order erasure empties them.
pub fn erasure_prefixes(repo: &str) -> [String; 3] {
    [
        format!("e/{repo}/"),
        format!("r/{repo}/"),
        format!("b/{repo}/"),
    ]
}

pub fn sealed_key(repo: &str, address_hex: &str) -> String {
    format!("e/{repo}/{address_hex}")
}

pub fn plain_key(repo: &str, address_hex: &str) -> String {
    format!("r/{repo}/{address_hex}")
}

pub fn snapshot_key(repo: &str, ts_ms: i64) -> String {
    format!("b/{repo}/{ts_ms}.json")
}

/// Whether `key`, listed under `prefix`, is the repository's own: a direct
/// child, not something in a repository whose name begins the same way.
pub fn owned(prefix: &str, key: &str) -> bool {
    key.strip_prefix(prefix)
        .is_some_and(|rest| !rest.is_empty() && !rest.contains('/'))
}

/// The keys of one listing page that erasure deletes.
pub fn owned_keys(prefix: &str, listed: impl IntoIterator<Item = String>) -> Vec<String> {
    listed.into_iter().filter(|k| owned(prefix, k)).collect()
}

/// A run's name as it may stand in a key: what the MCP host hands out, and
/// nothing that could name another object.
pub fn valid_run(run: &str) -> bool {
    !run.is_empty()
        && run.len() <= 64
        && run.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

/// Where a headless run's working copy is, if `run` is a run's name.
pub fn working_key(run: &str) -> Option<String> {
    valid_run(run).then(|| format!("w/{run}.paged"))
}

#[cfg(test)]
mod tests {
    use super::*;

    const A: &str = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

    #[test]
    fn erasure_covers_every_prefix_a_repository_writes_under() {
        for repo in ["report", "acme/report"] {
            let prefixes = erasure_prefixes(repo);
            for written in [
                sealed_key(repo, A),
                plain_key(repo, A),
                snapshot_key(repo, 1_800_000_000_000),
            ] {
                assert!(
                    prefixes.iter().any(|p| owned(p, &written)),
                    "{written} is written but not erased"
                );
            }
        }
        assert_eq!(
            erasure_prefixes("acme/report"),
            ["e/acme/report/", "r/acme/report/", "b/acme/report/"]
        );
        assert_eq!(snapshot_key("report", 42), "b/report/42.json");
    }

    #[test]
    fn erasing_a_repository_leaves_the_ones_named_alike() {
        // The personal repository `acme` and the workspace `acme`.
        for (prefix, theirs) in [
            ("e/acme/", sealed_key("acme/report", A)),
            ("r/acme/", plain_key("acme/report", A)),
            ("b/acme/", snapshot_key("acme/report", 7)),
        ] {
            assert!(!owned(prefix, &theirs), "{theirs}");
        }
        // A name that merely begins the same way is not under the prefix.
        assert!(!owned("e/acme/", &sealed_key("acme-2", A)));
        assert!(!owned("e/acme/", "e/acme/"));
        assert!(!owned("e/acme/", "e/acme"));
        assert!(!owned("e/acme/", ""));
        // Its own keys are.
        assert!(owned("e/acme/", &sealed_key("acme", A)));
        assert!(owned("b/acme/report/", &snapshot_key("acme/report", 7)));

        let page = vec![
            sealed_key("acme", A),
            sealed_key("acme/report", A),
            "e/acme/other/deeper/x".to_string(),
            "e/acme/second".to_string(),
        ];
        assert_eq!(
            owned_keys("e/acme/", page),
            [sealed_key("acme", A), "e/acme/second".to_string()]
        );
    }

    #[test]
    fn a_working_copy_is_keyed_by_a_runs_name_only() {
        assert_eq!(
            working_key("ab12-cd34").as_deref(),
            Some("w/ab12-cd34.paged")
        );
        for bad in [
            "",
            "a/b",
            "../e/acme/x",
            "a.paged",
            "a b",
            "a\n",
            "ä",
            &"a".repeat(65),
        ] {
            assert_eq!(working_key(bad), None, "{bad:?}");
        }
        assert!(valid_run(&"a".repeat(64)));
        // A working copy is under no repository's prefix.
        for p in erasure_prefixes("w") {
            assert!(!owned(&p, "w/run-1.paged"));
        }
    }
}
