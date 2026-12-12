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

//! A record named by its key (PM-0023, engine ADR 1381; additive amendment
//! to the frozen contract).
//!
//! A position names whichever record is there now: after a row is inserted
//! above it, record 1 is another product. A key names the record itself, so
//! a placement made at one keeps showing it when the data changes, and a key
//! that is gone or matches twice is reported instead of falling back to a
//! neighbour.

use serde::{Deserialize, Serialize};

use crate::value::Value;

/// A record of a query named by its key: the key fields' values, in the
/// key's order, typed (the text `"001"` and the number `1` differ, as they
/// do in the result). What a binding placed at one record keeps
/// ([`crate::BindingDef::record`]).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RecordKey {
    /// The key fields, in order.
    pub fields: Vec<String>,
    /// Each field's value, in the same order.
    pub values: Vec<Value>,
}

impl RecordKey {
    /// A key of one field.
    pub fn single(field: impl Into<String>, value: Value) -> Self {
        RecordKey {
            fields: vec![field.into()],
            values: vec![value],
        }
    }
}

/// `sku=P-101`, fields joined by `, ` (`region=EU, sku=P-101`): how a report
/// and a message name the record.
impl std::fmt::Display for RecordKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        for (i, (field, value)) in self.fields.iter().zip(&self.values).enumerate() {
            if i > 0 {
                f.write_str(", ")?;
            }
            write!(f, "{field}={}", value.as_display())?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_key_is_typed_and_names_its_fields() {
        let text = RecordKey::single("sku", Value::Text("001".into()));
        let number = RecordKey::single("sku", Value::Number(1.0));
        assert_ne!(text, number);
        assert_eq!(text.to_string(), "sku=001");
        let json = serde_json::to_value(&text).unwrap();
        assert_eq!(
            json,
            serde_json::json!({"fields": ["sku"], "values": [{"t": "text", "v": "001"}]})
        );
        assert_eq!(serde_json::from_value::<RecordKey>(json).unwrap(), text);
    }
}
