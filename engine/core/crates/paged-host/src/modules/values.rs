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

//! The plugin contract's value types (ADR 132) as values: whether a value fits
//! its type, and the defaults a caller may leave out. The plugin SDK's
//! `object-schema.ts` is the other reader of the same declarations; both are
//! held to the cases in `value-type-cases.json`, reasons included.

use std::collections::BTreeMap;

use regress::Regex;
use serde::Deserialize;
use serde_json::{Map, Value};

#[derive(Debug, Clone, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub(crate) enum ValueType {
    Bool,
    Number {
        #[serde(default)]
        integer: bool,
        #[serde(default)]
        keywords: Vec<String>,
    },
    Length,
    Color,
    Enum {
        members: Vec<String>,
    },
    Text {
        #[serde(default)]
        max_length: Option<usize>,
    },
    Ref {
        to: String,
    },
    Bounds,
    Transform,
    Point,
    Bytes,
    Asset,
    List {
        of: Box<ValueType>,
        #[serde(default)]
        max_items: Option<usize>,
    },
    Map {
        of: Box<ValueType>,
        #[serde(default)]
        key_pattern: Option<String>,
    },
    Struct {
        fields: BTreeMap<String, Field>,
        #[serde(default)]
        open: bool,
    },
}

/// A field of a struct.
#[derive(Debug, Clone, Deserialize)]
pub(crate) struct Field {
    #[serde(flatten)]
    pub value: ValueType,
    #[serde(default)]
    pub optional: bool,
    #[serde(default)]
    pub default: Option<Value>,
}

/// What a schema row says of its value beyond the type.
#[derive(Debug, Clone, Default, Deserialize)]
pub(crate) struct Limits {
    #[serde(default)]
    pub nullable: bool,
    #[serde(default)]
    pub range: Option<Range>,
}

#[derive(Debug, Clone, Copy, Default, Deserialize)]
pub(crate) struct Range {
    #[serde(default)]
    pub min: Option<f64>,
    #[serde(default)]
    pub max: Option<f64>,
}

const NONE: Limits = Limits {
    nullable: false,
    range: None,
};

impl ValueType {
    /// Why `value`, called `at`, does not fit.
    pub fn check(&self, value: &Value, limits: &Limits, at: &str) -> Option<String> {
        if value.is_null() {
            return (!limits.nullable).then(|| format!("{at} may not be null"));
        }
        let within = |n: f64| {
            let range = limits.range.unwrap_or_default();
            if let Some(min) = range.min.filter(|min| n < *min) {
                return Some(format!("{at} {n} is below {min}"));
            }
            let max = range.max.filter(|max| n > *max)?;
            Some(format!("{at} {n} is above {max}"))
        };
        let numbers = |count: usize, what: &str| {
            let fits = value
                .as_array()
                .is_some_and(|a| a.len() == count && a.iter().all(Value::is_number));
            (!fits).then(|| format!("{at} must be {what}"))
        };
        match self {
            ValueType::Bool => (!value.is_boolean()).then(|| format!("{at} must be a boolean")),
            ValueType::Number { integer, keywords } => {
                if value
                    .as_str()
                    .is_some_and(|v| keywords.iter().any(|k| k == v))
                {
                    return None;
                }
                let Some(n) = value.as_f64() else {
                    return Some(if keywords.is_empty() {
                        format!("{at} must be a number")
                    } else {
                        format!("{at} must be a number or one of {}", keywords.join(" | "))
                    });
                };
                if *integer && n.fract() != 0.0 {
                    return Some(format!("{at} must be an integer"));
                }
                within(n)
            }
            ValueType::Length => match value.as_f64() {
                Some(n) => within(n),
                None => Some(format!("{at} must be a length in pt")),
            },
            ValueType::Color => (!value.is_string()).then(|| format!("{at} must be a string")),
            ValueType::Text { max_length } => {
                let Some(text) = value.as_str() else {
                    return Some(format!("{at} must be a string"));
                };
                let max = max_length.filter(|max| text.encode_utf16().count() > *max)?;
                Some(format!("{at} is longer than {max}"))
            }
            ValueType::Enum { members } => {
                let known = value
                    .as_str()
                    .is_some_and(|v| members.iter().any(|m| m == v));
                (!known).then(|| format!("{at} must be one of {}", members.join(" | ")))
            }
            ValueType::Ref { to } => {
                let named = value.as_str().is_some_and(|v| !v.is_empty());
                (!named).then(|| format!("{at} must be a {to} reference"))
            }
            ValueType::Bounds => numbers(4, "[top, left, bottom, right]"),
            ValueType::Transform => numbers(6, "[a, b, c, d, tx, ty]"),
            ValueType::Point => numbers(2, "[x, y]"),
            // Bytes in JSON are base64.
            ValueType::Bytes => match value.as_str().map(base64_of) {
                Some(Some(_)) => None,
                _ => Some(format!("{at} must be bytes")),
            },
            ValueType::Asset => {
                let Some(text) = value.as_str() else {
                    return Some(format!("{at} must be a data: URI, base64 text or bytes"));
                };
                match text.strip_prefix("data:").map(|uri| uri.split_once(',')) {
                    Some(None) => {
                        return Some(format!(
                            "{at}: a data: URI needs a comma before its payload"
                        ))
                    }
                    Some(Some((head, _))) if !head.ends_with(";base64") => {
                        return Some(format!(
                            "{at}: a data: URI must carry its bytes as base64 (`;base64,`)"
                        ))
                    }
                    _ => {}
                }
                match base64_of(text) {
                    Some(b) if b.is_empty() => {
                        Some(format!("{at} has no bytes (clear the content with null)"))
                    }
                    Some(_) => None,
                    None => Some(format!("{at} is not base64")),
                }
            }
            ValueType::List { of, max_items } => {
                let Some(items) = value.as_array() else {
                    return Some(format!("{at} must be a list"));
                };
                if let Some(max) = max_items.filter(|max| items.len() > *max) {
                    return Some(format!("{at} has more than {max} items"));
                }
                let mut items = items.iter().enumerate();
                items.find_map(|(i, item)| of.check(item, &NONE, &format!("{at}[{i}]")))
            }
            ValueType::Map { of, key_pattern } => {
                let Some(map) = value.as_object() else {
                    return Some(format!("{at} must be a map"));
                };
                let keys = key_pattern.as_ref().and_then(|p| Regex::new(p).ok());
                map.iter().find_map(|(k, item)| {
                    if keys.as_ref().is_some_and(|keys| keys.find(k).is_none()) {
                        return Some(format!("{at} key \"{k}\" is not allowed"));
                    }
                    of.check(item, &NONE, &format!("{at}[{k}]"))
                })
            }
            ValueType::Struct { fields, open } => {
                let Some(record) = value.as_object() else {
                    return Some(format!("{at} must be a record"));
                };
                if !open {
                    if let Some(k) = record.keys().find(|k| !fields.contains_key(*k)) {
                        return Some(format!("{at} has no field \"{k}\""));
                    }
                }
                fields.iter().find_map(|(k, field)| match record.get(k) {
                    None if field.optional || field.default.is_some() => None,
                    None => Some(format!("{at}.{k} is missing")),
                    Some(v) => field.value.check(v, &NONE, &format!("{at}.{k}")),
                })
            }
        }
    }

    /// `value`, which fits, with the defaults of the fields it leaves out.
    pub fn with_defaults(&self, value: Value) -> Value {
        match (self, value) {
            (ValueType::Struct { fields, .. }, Value::Object(mut record)) => {
                for (k, field) in fields {
                    match record.remove(k) {
                        Some(v) => {
                            record.insert(k.clone(), field.value.with_defaults(v));
                        }
                        None => {
                            if let Some(d) = &field.default {
                                record.insert(k.clone(), d.clone());
                            }
                        }
                    }
                }
                Value::Object(record)
            }
            (ValueType::List { of, .. }, Value::Array(items)) => {
                Value::Array(items.into_iter().map(|v| of.with_defaults(v)).collect())
            }
            (ValueType::Map { of, .. }, Value::Object(map)) => Value::Object(
                map.into_iter()
                    .map(|(k, v)| (k, of.with_defaults(v)))
                    .collect::<Map<_, _>>(),
            ),
            (_, value) => value,
        }
    }
}

impl ValueType {
    /// `value` with the files its bytes name read: `"@path"` or
    /// `{"$file": path}`; `{"base64": …}` is the text itself.
    pub fn with_files<E>(
        &self,
        value: Value,
        read: &mut dyn FnMut(&str) -> std::result::Result<Vec<u8>, E>,
    ) -> std::result::Result<Value, E> {
        use base64::Engine as _;
        Ok(match (self, value) {
            (ValueType::Bytes, value) => {
                let path = match &value {
                    Value::String(text) => text.strip_prefix('@'),
                    value => value.get("$file").and_then(Value::as_str),
                };
                if let Some(path) = path {
                    let bytes = read(path)?;
                    Value::String(base64::engine::general_purpose::STANDARD.encode(bytes))
                } else {
                    value.get("base64").cloned().unwrap_or(value)
                }
            }
            (ValueType::List { of, .. }, Value::Array(items)) => Value::Array(
                items
                    .into_iter()
                    .map(|v| of.with_files(v, read))
                    .collect::<std::result::Result<_, E>>()?,
            ),
            (ValueType::Map { of, .. }, Value::Object(map)) => Value::Object(
                map.into_iter()
                    .map(|(k, v)| Ok((k, of.with_files(v, read)?)))
                    .collect::<std::result::Result<_, E>>()?,
            ),
            (ValueType::Struct { fields, .. }, Value::Object(record)) => Value::Object(
                record
                    .into_iter()
                    .map(|(k, v)| {
                        let v = match fields.get(&k) {
                            Some(field) => field.value.with_files(v, read)?,
                            None => v,
                        };
                        Ok((k, v))
                    })
                    .collect::<std::result::Result<_, E>>()?,
            ),
            (_, value) => value,
        })
    }

    /// The bytes in `value`: itself, or its one field that is bytes.
    pub fn bytes_of(&self, value: &Value) -> Option<Vec<u8>> {
        match self {
            ValueType::Bytes => base64_of(value.as_str()?),
            ValueType::Struct { fields, .. } => {
                let mut bytes = fields
                    .iter()
                    .filter(|(_, f)| matches!(f.value, ValueType::Bytes));
                let (name, _) = bytes.next()?;
                let only = bytes.next().is_none();
                only.then(|| base64_of(value.get(name)?.as_str()?))?
            }
            _ => None,
        }
    }
}

/// The bytes of base64 text or of a `data:` URI that carries them.
pub(crate) fn base64_of(text: &str) -> Option<Vec<u8>> {
    use base64::Engine as _;
    let payload = match text.strip_prefix("data:") {
        Some(uri) => {
            let (head, payload) = uri.split_once(',')?;
            head.ends_with(";base64").then_some(payload)?
        }
        None => text,
    };
    base64::engine::general_purpose::STANDARD
        .decode(payload.trim())
        .ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Deserialize)]
    struct Case {
        #[serde(rename = "type")]
        value_type: ValueType,
        #[serde(default)]
        row: Limits,
        value: Value,
        #[serde(default)]
        refused: Option<String>,
        #[serde(default)]
        filled: Option<Value>,
    }

    /// The cases the plugin SDK's validator passes too.
    #[test]
    fn a_value_fits_or_not_as_the_plugin_sdk_says() {
        let cases: Vec<Case> = serde_json::from_str(include_str!(
            "../../../../../../platform/extensions/packages/plugin-sdk/test/fixtures/value-type-cases.json"
        ))
        .expect("the cases read");
        assert!(cases.len() > 40, "only {} cases", cases.len());
        for c in cases {
            let why = c.value_type.check(&c.value, &c.row, "value");
            assert_eq!(why, c.refused, "{:?} against {:?}", c.value, c.value_type);
            if let Some(filled) = c.filled {
                assert_eq!(c.value_type.with_defaults(c.value), filled);
            }
        }
    }
}
