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

//! The one check that keeps non-finite numbers out of the document.
//!
//! A NaN or an infinity in a geometry, a size or an opacity does not fail
//! where it is written: it fails later, in layout, in the rasterizer or in
//! an export, far from the edit that carried it. JSON has no spelling for
//! either, but an `f32` field reads `1e39` as infinity, and a script, a
//! gesture or a binary door hands over whatever arithmetic produced.
//!
//! [`check`] walks a value through its `Serialize` impl and refuses at the
//! first `f32` / `f64` that is not finite, naming the field. It is a walk
//! of the VALUE, not a list of properties: an operation added later is
//! covered without a line here. [`apply_checked`](crate::apply_checked)
//! runs it on every user edit that becomes an [`Operation`]; undo, redo
//! and rollback apply what the document already held and are not checked.
//!
//! [`Operation`]: crate::Operation

use serde::ser::{self, Serialize};

use crate::error::OperationError;

/// Refuse `value` when any number in it is NaN or infinite.
pub fn check<T: Serialize + ?Sized>(value: &T) -> Result<(), OperationError> {
    let mut walk = Walk { field: None };
    match value.serialize(&mut walk) {
        Ok(()) => Ok(()),
        Err(NonFinite(field)) => Err(OperationError::NonFinite { field }),
    }
}

/// The field a non-finite number was found in (empty when it stood in no
/// named field), or a `Serialize` impl's own error (never raised by the
/// derived impls the operations use; reported the same way rather than
/// swallowed).
#[derive(Debug)]
struct NonFinite(String);

impl std::fmt::Display for NonFinite {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for NonFinite {}

impl ser::Error for NonFinite {
    fn custom<T: std::fmt::Display>(msg: T) -> Self {
        NonFinite(msg.to_string())
    }
}

/// The walker: every method is a no-op but the two float ones. `field` is
/// the innermost named struct field (or map key) being serialised.
struct Walk {
    field: Option<&'static str>,
}

impl Walk {
    fn float(&self, finite: bool) -> Result<(), NonFinite> {
        if finite {
            Ok(())
        } else {
            Err(NonFinite(self.field.unwrap_or_default().to_string()))
        }
    }
}

type Done = Result<(), NonFinite>;

impl ser::Serializer for &mut Walk {
    type Ok = ();
    type Error = NonFinite;
    type SerializeSeq = Self;
    type SerializeTuple = Self;
    type SerializeTupleStruct = Self;
    type SerializeTupleVariant = Self;
    type SerializeMap = Self;
    type SerializeStruct = Self;
    type SerializeStructVariant = Self;

    fn serialize_f32(self, v: f32) -> Done {
        self.float(v.is_finite())
    }
    fn serialize_f64(self, v: f64) -> Done {
        self.float(v.is_finite())
    }

    fn serialize_bool(self, _: bool) -> Done {
        Ok(())
    }
    fn serialize_i8(self, _: i8) -> Done {
        Ok(())
    }
    fn serialize_i16(self, _: i16) -> Done {
        Ok(())
    }
    fn serialize_i32(self, _: i32) -> Done {
        Ok(())
    }
    fn serialize_i64(self, _: i64) -> Done {
        Ok(())
    }
    fn serialize_u8(self, _: u8) -> Done {
        Ok(())
    }
    fn serialize_u16(self, _: u16) -> Done {
        Ok(())
    }
    fn serialize_u32(self, _: u32) -> Done {
        Ok(())
    }
    fn serialize_u64(self, _: u64) -> Done {
        Ok(())
    }
    fn serialize_char(self, _: char) -> Done {
        Ok(())
    }
    fn serialize_str(self, _: &str) -> Done {
        Ok(())
    }
    fn serialize_bytes(self, _: &[u8]) -> Done {
        Ok(())
    }
    fn serialize_none(self) -> Done {
        Ok(())
    }
    fn serialize_some<T: Serialize + ?Sized>(self, value: &T) -> Done {
        value.serialize(self)
    }
    fn serialize_unit(self) -> Done {
        Ok(())
    }
    fn serialize_unit_struct(self, _: &'static str) -> Done {
        Ok(())
    }
    fn serialize_unit_variant(self, _: &'static str, _: u32, _: &'static str) -> Done {
        Ok(())
    }
    fn serialize_newtype_struct<T: Serialize + ?Sized>(self, _: &'static str, value: &T) -> Done {
        value.serialize(self)
    }
    fn serialize_newtype_variant<T: Serialize + ?Sized>(
        self,
        _: &'static str,
        _: u32,
        _: &'static str,
        value: &T,
    ) -> Done {
        value.serialize(self)
    }
    fn serialize_seq(self, _: Option<usize>) -> Result<Self, NonFinite> {
        Ok(self)
    }
    fn serialize_tuple(self, _: usize) -> Result<Self, NonFinite> {
        Ok(self)
    }
    fn serialize_tuple_struct(self, _: &'static str, _: usize) -> Result<Self, NonFinite> {
        Ok(self)
    }
    fn serialize_tuple_variant(
        self,
        _: &'static str,
        _: u32,
        _: &'static str,
        _: usize,
    ) -> Result<Self, NonFinite> {
        Ok(self)
    }
    fn serialize_map(self, _: Option<usize>) -> Result<Self, NonFinite> {
        Ok(self)
    }
    fn serialize_struct(self, _: &'static str, _: usize) -> Result<Self, NonFinite> {
        Ok(self)
    }
    fn serialize_struct_variant(
        self,
        _: &'static str,
        _: u32,
        _: &'static str,
        _: usize,
    ) -> Result<Self, NonFinite> {
        Ok(self)
    }
}

impl ser::SerializeSeq for &mut Walk {
    type Ok = ();
    type Error = NonFinite;
    fn serialize_element<T: Serialize + ?Sized>(&mut self, value: &T) -> Done {
        value.serialize(&mut **self)
    }
    fn end(self) -> Done {
        Ok(())
    }
}

impl ser::SerializeTuple for &mut Walk {
    type Ok = ();
    type Error = NonFinite;
    fn serialize_element<T: Serialize + ?Sized>(&mut self, value: &T) -> Done {
        value.serialize(&mut **self)
    }
    fn end(self) -> Done {
        Ok(())
    }
}

impl ser::SerializeTupleStruct for &mut Walk {
    type Ok = ();
    type Error = NonFinite;
    fn serialize_field<T: Serialize + ?Sized>(&mut self, value: &T) -> Done {
        value.serialize(&mut **self)
    }
    fn end(self) -> Done {
        Ok(())
    }
}

impl ser::SerializeTupleVariant for &mut Walk {
    type Ok = ();
    type Error = NonFinite;
    fn serialize_field<T: Serialize + ?Sized>(&mut self, value: &T) -> Done {
        value.serialize(&mut **self)
    }
    fn end(self) -> Done {
        Ok(())
    }
}

impl ser::SerializeMap for &mut Walk {
    type Ok = ();
    type Error = NonFinite;
    fn serialize_key<T: Serialize + ?Sized>(&mut self, key: &T) -> Done {
        key.serialize(&mut **self)
    }
    fn serialize_value<T: Serialize + ?Sized>(&mut self, value: &T) -> Done {
        value.serialize(&mut **self)
    }
    fn end(self) -> Done {
        Ok(())
    }
}

impl ser::SerializeStruct for &mut Walk {
    type Ok = ();
    type Error = NonFinite;
    fn serialize_field<T: Serialize + ?Sized>(&mut self, key: &'static str, value: &T) -> Done {
        let outer = self.field.replace(key);
        value.serialize(&mut **self)?;
        self.field = outer;
        Ok(())
    }
    fn end(self) -> Done {
        Ok(())
    }
}

impl ser::SerializeStructVariant for &mut Walk {
    type Ok = ();
    type Error = NonFinite;
    fn serialize_field<T: Serialize + ?Sized>(&mut self, key: &'static str, value: &T) -> Done {
        let outer = self.field.replace(key);
        value.serialize(&mut **self)?;
        self.field = outer;
        Ok(())
    }
    fn end(self) -> Done {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(serde::Serialize)]
    struct Inner {
        weight: f32,
        dashes: Vec<f64>,
    }

    #[derive(serde::Serialize)]
    #[serde(tag = "op", content = "args")]
    enum Op {
        Resize {
            bounds: [f32; 4],
            inner: Option<Inner>,
        },
        Name(String),
        Batch {
            ops: Vec<Op>,
        },
    }

    fn field(r: Result<(), OperationError>) -> String {
        match r {
            Err(OperationError::NonFinite { field }) => field,
            other => panic!("expected a non-finite refusal, got {other:?}"),
        }
    }

    #[test]
    fn finite_values_pass_and_the_field_is_named() {
        let ok = Op::Resize {
            bounds: [0.0, -1.5, f32::MAX, f32::MIN_POSITIVE],
            inner: Some(Inner {
                weight: 1.0,
                dashes: vec![2.0, 3.0],
            }),
        };
        assert!(check(&ok).is_ok());
        assert!(check(&Op::Name("NaN".into())).is_ok());

        let nan = Op::Resize {
            bounds: [0.0, f32::NAN, 1.0, 1.0],
            inner: None,
        };
        assert_eq!(field(check(&nan)), "bounds");
        for bad in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
            let op = Op::Batch {
                ops: vec![
                    Op::Name("a".into()),
                    Op::Resize {
                        bounds: [0.0; 4],
                        inner: Some(Inner {
                            weight: 1.0,
                            dashes: vec![1.0, bad],
                        }),
                    },
                ],
            };
            assert_eq!(field(check(&op)), "dashes");
        }
        let weight = Op::Resize {
            bounds: [0.0; 4],
            inner: Some(Inner {
                weight: f32::INFINITY,
                dashes: vec![],
            }),
        };
        assert_eq!(field(check(&weight)), "weight");
        // A bare number has no field to name.
        assert_eq!(field(check(&f32::NAN)), "");
    }
}
