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

//! A value's JSON exactly as `JSON.stringify` writes it.
//!
//! What a document keeps as JSON text is written by the native host and by
//! the browser, hashed, and named by that hash, so the text must be the same
//! byte for byte: numbers in JavaScript's spelling, a field without a value
//! left out, a missing array element as `null`.

use std::fmt::Display;

use serde::ser::{self, Serialize};

use crate::json::js_number;

/// The `JSON.stringify` text of `value`.
pub fn js_json<T: Serialize + ?Sized>(value: &T) -> String {
    // The writer below never refuses a value.
    value.serialize(Js).ok().flatten().unwrap_or_default()
}

/// `value`'s JSON with every object's keys in order: the text two programs
/// that built the same value in another order agree on (TypeScript's
/// `sortedJson`).
pub fn sorted_json<T: Serialize + ?Sized>(value: &T) -> String {
    // A `serde_json` object keeps its keys sorted.
    js_json(&serde_json::to_value(value).unwrap_or_default())
}

#[derive(Debug)]
struct Never;

impl Display for Never {
    fn fmt(&self, _: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        Ok(())
    }
}
impl std::error::Error for Never {}
impl ser::Error for Never {
    fn custom<T: Display>(_: T) -> Self {
        Never
    }
}

/// `None` is JavaScript's `undefined`: an object leaves the key out.
type Text = Option<String>;

struct Js;

fn quoted(s: &str) -> String {
    serde_json::Value::from(s).to_string()
}

struct Array(String);

impl Array {
    fn push<T: Serialize + ?Sized>(&mut self, v: &T) -> Result<(), Never> {
        if self.0.len() > 1 {
            self.0.push(',');
        }
        self.0
            .push_str(v.serialize(Js)?.as_deref().unwrap_or("null"));
        Ok(())
    }
    fn close(mut self) -> Result<Text, Never> {
        self.0.push(']');
        Ok(Some(self.0))
    }
}

struct Object {
    text: String,
    key: String,
    /// A struct variant's name: the object is that key's value.
    variant: Option<&'static str>,
}

impl Object {
    fn new(variant: Option<&'static str>) -> Self {
        Object {
            text: "{".into(),
            key: String::new(),
            variant,
        }
    }
    fn put<T: Serialize + ?Sized>(&mut self, key: &str, v: &T) -> Result<(), Never> {
        if let Some(v) = v.serialize(Js)? {
            if self.text.len() > 1 {
                self.text.push(',');
            }
            self.text.push_str(&quoted(key));
            self.text.push(':');
            self.text.push_str(&v);
        }
        Ok(())
    }
    fn close(mut self) -> Result<Text, Never> {
        self.text.push('}');
        Ok(Some(match self.variant {
            Some(name) => format!("{{{}:{}}}", quoted(name), self.text),
            None => self.text,
        }))
    }
}

macro_rules! arrays {
    ($($t:ident $f:ident),*) => {$(
        impl ser::$t for Array {
            type Ok = Text;
            type Error = Never;
            fn $f<T: Serialize + ?Sized>(&mut self, v: &T) -> Result<(), Never> {
                self.push(v)
            }
            fn end(self) -> Result<Text, Never> {
                self.close()
            }
        }
    )*};
}
arrays!(
    SerializeSeq serialize_element,
    SerializeTuple serialize_element,
    SerializeTupleStruct serialize_field,
    SerializeTupleVariant serialize_field
);

macro_rules! objects {
    ($($t:ident),*) => {$(
        impl ser::$t for Object {
            type Ok = Text;
            type Error = Never;
            fn serialize_field<T: Serialize + ?Sized>(
                &mut self,
                key: &'static str,
                v: &T,
            ) -> Result<(), Never> {
                self.put(key, v)
            }
            fn end(self) -> Result<Text, Never> {
                self.close()
            }
        }
    )*};
}
objects!(SerializeStruct, SerializeStructVariant);

impl ser::SerializeMap for Object {
    type Ok = Text;
    type Error = Never;
    fn serialize_key<T: Serialize + ?Sized>(&mut self, key: &T) -> Result<(), Never> {
        let k = key.serialize(Js)?.unwrap_or_default();
        self.key = serde_json::from_str(&k).unwrap_or(k);
        Ok(())
    }
    fn serialize_value<T: Serialize + ?Sized>(&mut self, v: &T) -> Result<(), Never> {
        let key = std::mem::take(&mut self.key);
        self.put(&key, v)
    }
    fn end(self) -> Result<Text, Never> {
        self.close()
    }
}

macro_rules! numbers {
    ($($f:ident $t:ty),*) => {$(
        fn $f(self, v: $t) -> Result<Text, Never> {
            Ok(Some(js_number(v as f64)))
        }
    )*};
}

impl ser::Serializer for Js {
    type Ok = Text;
    type Error = Never;
    type SerializeSeq = Array;
    type SerializeTuple = Array;
    type SerializeTupleStruct = Array;
    type SerializeTupleVariant = Array;
    type SerializeMap = Object;
    type SerializeStruct = Object;
    type SerializeStructVariant = Object;

    numbers!(
        serialize_i8 i8,
        serialize_i16 i16,
        serialize_i32 i32,
        serialize_i64 i64,
        serialize_u8 u8,
        serialize_u16 u16,
        serialize_u32 u32,
        serialize_u64 u64,
        serialize_f32 f32,
        serialize_f64 f64
    );
    fn serialize_bool(self, v: bool) -> Result<Text, Never> {
        Ok(Some(v.to_string()))
    }
    fn serialize_char(self, v: char) -> Result<Text, Never> {
        Ok(Some(quoted(v.encode_utf8(&mut [0; 4]))))
    }
    fn serialize_str(self, v: &str) -> Result<Text, Never> {
        Ok(Some(quoted(v)))
    }
    fn serialize_bytes(self, v: &[u8]) -> Result<Text, Never> {
        v.serialize(self)
    }
    fn serialize_none(self) -> Result<Text, Never> {
        Ok(None)
    }
    fn serialize_some<T: Serialize + ?Sized>(self, v: &T) -> Result<Text, Never> {
        v.serialize(self)
    }
    /// A `null` that is there (`serde_json::Value::Null`), unlike a `None`.
    fn serialize_unit(self) -> Result<Text, Never> {
        Ok(Some("null".into()))
    }
    fn serialize_unit_struct(self, _: &'static str) -> Result<Text, Never> {
        Ok(None)
    }
    fn serialize_unit_variant(
        self,
        _: &'static str,
        _: u32,
        variant: &'static str,
    ) -> Result<Text, Never> {
        Ok(Some(quoted(variant)))
    }
    fn serialize_newtype_struct<T: Serialize + ?Sized>(
        self,
        _: &'static str,
        v: &T,
    ) -> Result<Text, Never> {
        v.serialize(self)
    }
    fn serialize_newtype_variant<T: Serialize + ?Sized>(
        self,
        _: &'static str,
        _: u32,
        variant: &'static str,
        v: &T,
    ) -> Result<Text, Never> {
        let mut o = Object::new(None);
        o.put(variant, v)?;
        o.close()
    }
    fn serialize_seq(self, _: Option<usize>) -> Result<Array, Never> {
        Ok(Array("[".into()))
    }
    fn serialize_tuple(self, _: usize) -> Result<Array, Never> {
        Ok(Array("[".into()))
    }
    fn serialize_tuple_struct(self, _: &'static str, _: usize) -> Result<Array, Never> {
        Ok(Array("[".into()))
    }
    fn serialize_tuple_variant(
        self,
        _: &'static str,
        _: u32,
        _: &'static str,
        _: usize,
    ) -> Result<Array, Never> {
        Ok(Array("[".into()))
    }
    fn serialize_map(self, _: Option<usize>) -> Result<Object, Never> {
        Ok(Object::new(None))
    }
    fn serialize_struct(self, _: &'static str, _: usize) -> Result<Object, Never> {
        Ok(Object::new(None))
    }
    fn serialize_struct_variant(
        self,
        _: &'static str,
        _: u32,
        variant: &'static str,
        _: usize,
    ) -> Result<Object, Never> {
        Ok(Object::new(Some(variant)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(serde::Serialize)]
    struct Row {
        a: f64,
        b: Option<u32>,
        c: Vec<Option<f32>>,
        t: (u32, &'static str),
    }

    #[test]
    fn writes_what_json_stringify_writes() {
        let v = Row {
            a: 15.0,
            b: None,
            c: vec![Some(0.1), None],
            t: (3, "a\"\u{1}é\n"),
        };
        assert_eq!(
            js_json(&v),
            r#"{"a":15,"c":[0.10000000149011612,null],"t":[3,"a\"\u0001é\n"]}"#
        );
    }

    #[test]
    fn sorted_text_is_the_values_whatever_built_it() {
        let built =
            serde_json::json!({ "b": [540.0, null], "a": { "z": 1e21, "10": true, "9": "é" } });
        assert_eq!(
            sorted_json(&built),
            r#"{"a":{"10":true,"9":"é","z":1e+21},"b":[540,null]}"#
        );
    }
}
