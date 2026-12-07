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

//! A server's configuration home (engine ADR 1328): one folder that holds
//! what a running server takes from its operator, in paged's layout.
//!
//! ```text
//! <home>/
//!   startup/    scripts each instance runs when it starts, by name
//!   fonts/      font files every document opens with
//!   profiles/   export profiles: <name>.json, paged's PDF options
//!   logs/       the request log and one event log per instance
//! ```
//!
//! The folders are made when missing. What a protocol does with each (which
//! startup scripts it runs, in which language) is the server's that uses
//! the home; this type only names the folders.

use std::io;
use std::path::{Path, PathBuf};

/// A configuration home.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Home {
    root: PathBuf,
}

impl Home {
    /// The folder of startup scripts.
    pub const STARTUP: &'static str = "startup";
    /// The folder of fonts.
    pub const FONTS: &'static str = "fonts";
    /// The folder of export profiles.
    pub const PROFILES: &'static str = "profiles";
    /// The folder of logs.
    pub const LOGS: &'static str = "logs";

    /// The home at `root`, its folders made when missing.
    pub fn open(root: &Path) -> io::Result<Home> {
        for sub in [Self::STARTUP, Self::FONTS, Self::PROFILES, Self::LOGS] {
            std::fs::create_dir_all(root.join(sub))?;
        }
        Ok(Home {
            root: root.to_path_buf(),
        })
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn startup(&self) -> PathBuf {
        self.root.join(Self::STARTUP)
    }

    pub fn fonts(&self) -> PathBuf {
        self.root.join(Self::FONTS)
    }

    pub fn profiles(&self) -> PathBuf {
        self.root.join(Self::PROFILES)
    }

    pub fn logs(&self) -> PathBuf {
        self.root.join(Self::LOGS)
    }

    /// The files directly in `dir` whose extension is one of `extensions`
    /// (any case), by name.
    fn files(dir: &Path, extensions: &[&str]) -> io::Result<Vec<PathBuf>> {
        let mut out: Vec<PathBuf> = std::fs::read_dir(dir)?
            .filter_map(Result::ok)
            .map(|e| e.path())
            .filter(|p| p.is_file())
            .filter(|p| {
                p.extension()
                    .and_then(|e| e.to_str())
                    .is_some_and(|e| extensions.iter().any(|x| x.eq_ignore_ascii_case(e)))
            })
            .collect();
        out.sort();
        Ok(out)
    }

    /// The startup scripts with one of `extensions`, in the order they run
    /// (by file name).
    pub fn startup_scripts(&self, extensions: &[&str]) -> io::Result<Vec<PathBuf>> {
        Self::files(&self.startup(), extensions)
    }

    /// The export profiles' files (`*.json`), by name.
    pub fn profile_files(&self) -> io::Result<Vec<PathBuf>> {
        Self::files(&self.profiles(), &["json"])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_home_makes_its_folders_and_lists_its_startup_scripts_by_name() {
        let dir = tempfile::tempdir().unwrap();
        let home = Home::open(&dir.path().join("h")).unwrap();
        for sub in ["startup", "fonts", "profiles", "logs"] {
            assert!(home.root().join(sub).is_dir(), "{sub}");
        }
        for name in ["b.jsx", "a.JSX", "c.txt", "d.idjs"] {
            std::fs::write(home.startup().join(name), "").unwrap();
        }
        std::fs::create_dir(home.startup().join("e.jsx")).unwrap();
        let names: Vec<String> = home
            .startup_scripts(&["jsx", "idjs"])
            .unwrap()
            .iter()
            .map(|p| p.file_name().unwrap().to_string_lossy().into_owned())
            .collect();
        assert_eq!(names, ["a.JSX", "b.jsx", "d.idjs"]);
    }
}
