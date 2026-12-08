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

//! What one script uses: member names by kind of use, the global names it
//! reads, and the feature flags derived from both.

use std::collections::BTreeSet;

/// A runtime facility whose use the census counts per script.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Feature {
    /// `#include`, `#includepath` or their `//@` spellings.
    Include,
    /// `#targetengine`: a persistent engine.
    TargetEngine,
    /// The ExtendScript `$` object (`$.writeln`, `$.evalFile`, ...).
    Dollar,
    /// `File` or `Folder`.
    FileFolder,
    /// E4X syntax: XML literals, `.@attribute`, `..descendants`, `for each`.
    E4x,
    /// ExtendScript's multi-line string literals (`'''…'''`, `"""…"""`).
    TripleQuote,
    /// The `XML` / `XMLList` classes.
    XmlClass,
    UnitValue,
    /// Compiled ExtendScript.
    Jsxbin,
    /// `doScript` with a script language argument.
    DoScriptLanguage,
    /// `doScript` at all.
    DoScript,
    Socket,
    /// ScriptUI: `Window` or `ScriptUI`.
    ScriptUi,
    /// `app.activeDocument`.
    ActiveDocument,
    /// `app.selection`.
    Selection,
    /// `app.scriptArgs`.
    ScriptArgs,
    /// A call of `exportFile`.
    ExportFile,
    /// A call of `place`.
    Place,
    /// A member whose name begins with `dataMerge`.
    DataMerge,
    /// GREP find/change: `findGrep`, `changeGrep` or their preferences.
    FindChangeGrep,
    /// Text find/change: `findText`, `changeText` or their preferences.
    FindChangeText,
    /// UXP: `require("indesign")` / `require("uxp")`, or an `.idjs` file.
    Uxp,
}

impl Feature {
    pub const ALL: [Feature; 22] = [
        Feature::Include,
        Feature::TargetEngine,
        Feature::Dollar,
        Feature::FileFolder,
        Feature::E4x,
        Feature::TripleQuote,
        Feature::XmlClass,
        Feature::UnitValue,
        Feature::Jsxbin,
        Feature::DoScriptLanguage,
        Feature::DoScript,
        Feature::Socket,
        Feature::ScriptUi,
        Feature::ActiveDocument,
        Feature::Selection,
        Feature::ScriptArgs,
        Feature::ExportFile,
        Feature::Place,
        Feature::DataMerge,
        Feature::FindChangeGrep,
        Feature::FindChangeText,
        Feature::Uxp,
    ];

    pub fn name(self) -> &'static str {
        match self {
            Feature::Include => "include",
            Feature::TargetEngine => "targetengine",
            Feature::Dollar => "dollar",
            Feature::FileFolder => "fileFolder",
            Feature::E4x => "e4x",
            Feature::TripleQuote => "tripleQuote",
            Feature::XmlClass => "xmlClass",
            Feature::UnitValue => "unitValue",
            Feature::Jsxbin => "jsxbin",
            Feature::DoScriptLanguage => "doScriptLanguage",
            Feature::DoScript => "doScript",
            Feature::Socket => "socket",
            Feature::ScriptUi => "scriptUI",
            Feature::ActiveDocument => "activeDocument",
            Feature::Selection => "selection",
            Feature::ScriptArgs => "scriptArgs",
            Feature::ExportFile => "exportFile",
            Feature::Place => "place",
            Feature::DataMerge => "dataMerge",
            Feature::FindChangeGrep => "findChangeGrep",
            Feature::FindChangeText => "findChangeText",
            Feature::Uxp => "uxp",
        }
    }
}

/// The member names and global names one script uses.
///
/// A member is a property name after a dot (or a string literal in
/// brackets); `get`, `set` and `call` are the ways it is used: read, written
/// (a compound assignment or `++` both reads and writes), or called. The
/// receiver is not typed here: that needs the object model's description
/// (see [`crate::typed`]).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Usage {
    pub get: BTreeSet<String>,
    pub set: BTreeSet<String>,
    pub call: BTreeSet<String>,
    /// Global names read (identifiers that are not member names), used for
    /// the feature flags only; never reported.
    pub globals: BTreeSet<String>,
    /// Engine ADR 1359 — member names the script defines itself: a
    /// function assigned to a member, a method or key of an object literal
    /// it builds (not one passed straight to a call or written to
    /// `properties`, which is a property bag for the object model). They
    /// stay in the member counts but leave the script's own row: what a
    /// script defines, it serves.
    pub defined: BTreeSet<String>,
    pub flags: BTreeSet<Feature>,
}

impl Usage {
    /// Every member name, whatever the use.
    pub fn members(&self) -> BTreeSet<&str> {
        self.get
            .iter()
            .chain(&self.set)
            .chain(&self.call)
            .map(String::as_str)
            .collect()
    }

    /// The flags that follow from the names alone (the rest come from the
    /// directives, the syntax and the shape of a call).
    pub fn derive_flags(&mut self) {
        let g = |n: &str| self.globals.contains(n);
        let mut add = Vec::new();
        if g("$") {
            add.push(Feature::Dollar);
        }
        if g("File") || g("Folder") {
            add.push(Feature::FileFolder);
        }
        if g("XML") || g("XMLList") {
            add.push(Feature::XmlClass);
        }
        if g("UnitValue") {
            add.push(Feature::UnitValue);
        }
        if g("Socket") {
            add.push(Feature::Socket);
        }
        if g("Window") || g("ScriptUI") {
            add.push(Feature::ScriptUi);
        }
        if self.call.contains("doScript") {
            add.push(Feature::DoScript);
        }
        if self.call.contains("exportFile") {
            add.push(Feature::ExportFile);
        }
        if self.call.contains("place") {
            add.push(Feature::Place);
        }
        let members = self.members();
        if members.iter().any(|m| m.starts_with("dataMerge")) {
            add.push(Feature::DataMerge);
        }
        let any = |names: &[&str]| names.iter().any(|n| members.contains(n));
        if any(&[
            "findGrep",
            "changeGrep",
            "findGrepPreferences",
            "changeGrepPreferences",
        ]) {
            add.push(Feature::FindChangeGrep);
        }
        if any(&[
            "findText",
            "changeText",
            "findTextPreferences",
            "changeTextPreferences",
        ]) {
            add.push(Feature::FindChangeText);
        }
        self.flags.extend(add);
    }
}
