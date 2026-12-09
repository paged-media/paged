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

//! The object model's description as the runtime reads it: the static
//! tables `dom-gen` writes from `dom/**/*.toml` (engine ADR 1320).

use serde::Serialize;

/// A class of the scripting object model.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct ClassDef {
    pub name: &'static str,
    /// The class whose members this one inherits.
    pub extends: Option<&'static str>,
    /// The name of the collection of this class (`TextFrames`).
    pub collection: Option<&'static str>,
    /// The paged address kind an object of the class names (`frame`,
    /// `story`, `doc`); `None` for an object of the adapter's own (the
    /// application, its preferences).
    pub address: Option<&'static str>,
    /// The template of an object's specifier (`{parent}/textFrame[@id={id}]`).
    pub specifier: &'static str,
    pub members: &'static [MemberDef],
}

/// A collection class: its name and the class of its items.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct CollectionDef {
    pub name: &'static str,
    pub item: &'static str,
}

/// Property or method.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum MemberKind {
    Property,
    Method,
}

/// The measurement a value is in, which the measurement-unit preference
/// and the ruler origin convert: horizontal and vertical positions, bounds,
/// points, type sizes, stroke weights, angles, or nothing to convert.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Units {
    H,
    V,
    Bounds,
    Point,
    Typo,
    Stroke,
    Angle,
    None,
}

/// Read-only or read-write.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Access {
    R,
    Rw,
}

/// What a member is bound to (engine ADR 1320). Every member has one;
/// `Unsupported` is the only kind coverage does not count. Serialised as
/// the description spells it (`object:frame.frameBounds`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Bind {
    /// A member of paged's own object model (`object:frame.frameBounds`):
    /// the preferred target.
    Object {
        kind: &'static str,
        member: &'static str,
    },
    /// A catalog property path on the class's address kind.
    Path { path: &'static str },
    /// A catalog property path on the object's document.
    PathOnDoc { path: &'static str },
    /// A resolver of the adapter's own (InDesign semantics paged does not
    /// share: script arguments, the emulated version).
    Native { resolver: &'static str },
    /// The objects a paged selector names (`{self}` is the object's
    /// address).
    Collection { selector: &'static str },
    /// An operation of the document host.
    Session { op: &'static str },
    /// Kept and read back, with no effect, for the stated reason (a screen
    /// redraw on a server).
    Noop { reason: &'static str },
    /// A constant (JSON).
    Const { value: &'static str },
    /// Refused with an error naming the code; counted.
    Unsupported { code: &'static str },
}

impl Bind {
    /// Parse a binding's text (`object:frame.frameBounds`, `noop:reason`).
    pub fn parse(text: &'static str) -> Result<Bind, String> {
        let (kind, rest) = text
            .split_once(':')
            .ok_or_else(|| format!("binding {text:?} has no kind (kind:target)"))?;
        let need = |what: &str| -> Result<&'static str, String> {
            if rest.trim().is_empty() {
                Err(format!("binding {text:?} names no {what}"))
            } else {
                Ok(rest)
            }
        };
        Ok(match kind {
            "object" => {
                let (kind, member) = need("member")?
                    .split_once('.')
                    .ok_or_else(|| format!("binding {text:?} is object:<kind>.<member>"))?;
                Bind::Object { kind, member }
            }
            "path" => Bind::Path {
                path: need("path")?,
            },
            "path@doc" => Bind::PathOnDoc {
                path: need("path")?,
            },
            "native" => Bind::Native {
                resolver: need("resolver")?,
            },
            "collection" => Bind::Collection {
                selector: need("selector")?,
            },
            "session" => Bind::Session { op: need("op")? },
            "noop" => Bind::Noop {
                reason: need("reason")?,
            },
            "const" => Bind::Const {
                value: need("value")?,
            },
            "unsupported" => Bind::Unsupported {
                code: need("code")?,
            },
            other => return Err(format!("binding {text:?}: unknown kind {other:?}")),
        })
    }

    /// The target after the kind (`frame.frameBounds`).
    pub fn target(&self) -> String {
        match self {
            Bind::Object { kind, member } => format!("{kind}.{member}"),
            Bind::Path { path } | Bind::PathOnDoc { path } => path.to_string(),
            Bind::Native { resolver } => resolver.to_string(),
            Bind::Collection { selector } => selector.to_string(),
            Bind::Session { op } => op.to_string(),
            Bind::Noop { reason } => reason.to_string(),
            Bind::Const { value } => value.to_string(),
            Bind::Unsupported { code } => code.to_string(),
        }
    }

    /// The kind's name, as the description spells it.
    pub fn kind_name(&self) -> &'static str {
        match self {
            Bind::Object { .. } => "object",
            Bind::Path { .. } => "path",
            Bind::PathOnDoc { .. } => "path@doc",
            Bind::Native { .. } => "native",
            Bind::Collection { .. } => "collection",
            Bind::Session { .. } => "session",
            Bind::Noop { .. } => "noop",
            Bind::Const { .. } => "const",
            Bind::Unsupported { .. } => "unsupported",
        }
    }
}

impl std::fmt::Display for Bind {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}:{}", self.kind_name(), self.target())
    }
}

impl Serialize for Bind {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.collect_str(self)
    }
}

/// A member of a class.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct MemberDef {
    pub name: &'static str,
    pub kind: MemberKind,
    /// `string`, `number`, `bool`, `bounds`, `array`, `any`, `undefined`,
    /// `file`, `enum:<Enum>`, a class or a collection; `|` joins
    /// alternatives.
    #[serde(rename = "type")]
    pub ty: &'static str,
    pub units: Units,
    pub access: Access,
    pub bind: Bind,
    /// What paged's own object model needs before an unsupported member
    /// can be bound (`object:frame.contents`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub needs: Option<&'static str>,
    /// The value before anything is written: JSON, or `Enum.NAME`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub default: Option<&'static str>,
}

/// Where a number comes from: public documentation, behaviour observed in
/// the desktop application, not yet confirmed (the desktop probe confirms
/// it), or paged's own (a condition the desktop application does not have).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Source {
    PublicDoc,
    Observed,
    Tbd,
    Paged,
}

impl Source {
    /// The spelling the description uses.
    pub fn parse(s: &str) -> Option<Source> {
        Some(match s {
            "public-doc" => Source::PublicDoc,
            "observed" => Source::Observed,
            "tbd" => Source::Tbd,
            "paged" => Source::Paged,
            _ => return None,
        })
    }
}

/// An enumeration.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct EnumDef {
    pub name: &'static str,
    /// The catalog row (`frame.frameStrokeEndCap`) whose values the IDML
    /// spellings name, when the enumeration has one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub catalog: Option<&'static str>,
    pub values: &'static [EnumValue],
}

/// A value of an enumeration.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct EnumValue {
    pub name: &'static str,
    /// The script name InDesign answers for the value besides `name`
    /// (`ContentType.graphicType` for `GRAPHIC_TYPE`, engine ADR 1370):
    /// [`script_alias`] of the name unless the description says otherwise.
    pub alias: &'static str,
    pub value: i64,
    /// The four characters whose big-endian bytes are `value`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fourcc: Option<&'static str>,
    /// The IDML spelling of the value.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub idml: Option<&'static str>,
    pub source: Source,
}

/// An error the adapter throws: its code (`pagedCode`), the number scripts
/// see, the message template (`{member}`, `{class}`, `{detail}`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct ErrorDef {
    pub code: &'static str,
    pub number: i32,
    pub message: &'static str,
    pub source: Source,
}

/// The integer of four characters, big-endian (`'no  '` → 1852776480).
pub fn fourcc_value(code: &str) -> Option<i64> {
    let bytes = code.as_bytes();
    if bytes.len() != 4 || !code.is_ascii() {
        return None;
    }
    Some(i64::from(u32::from_be_bytes([
        bytes[0], bytes[1], bytes[2], bytes[3],
    ])))
}

/// Engine ADR 1370 — the script name of an enumeration value, as InDesign
/// 20.0.1 answers it besides the upper-case one: the words of the name, the
/// first in lower case, each further one capitalised (`PDF_TYPE` →
/// `pdfType`, `ACROBAT_8` → `acrobat8`, `PDFX1A2001_STANDARD` →
/// `pdfx1a2001Standard`). A value whose alias does not follow it names it in
/// the description (`AUTOMATIC_JPEG_2000` → `automaticJPEG2000`).
pub fn script_alias(name: &str) -> String {
    let mut out = String::with_capacity(name.len());
    for (i, word) in name.split('_').filter(|w| !w.is_empty()).enumerate() {
        let lower = word.to_ascii_lowercase();
        if i == 0 {
            out.push_str(&lower);
        } else {
            let mut chars = lower.chars();
            if let Some(c) = chars.next() {
                out.push(c.to_ascii_uppercase());
                out.push_str(chars.as_str());
            }
        }
    }
    out
}
