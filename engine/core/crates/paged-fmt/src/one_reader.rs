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

//! One compiled reader for a large message type.
//!
//! serde compiles a type's reader anew for every format it is read from, and
//! rustc once more in every crate that reads it. For the operations of the
//! wire that was a megabyte of wasm each time, six times over. A type named in
//! [`one_reader!`](crate::one_reader) is taken apart into a [`Tree`] first,
//! which is small code, and read from there by one function of its own crate.
//!
//! The type keeps its derive and adds `#[serde(remote = "Self")]`: the derive
//! then writes an inherent `deserialize` and `serialize`, and the macro the
//! two trait impls. It has to be read from an object (a struct, or an enum
//! with a tag).
//!
//! What the document keeps as JSON text (a removed item for its undo, a label)
//! is read with [`from_text`] for the same reason.

use std::borrow::Cow;
use std::fmt;

use serde::de::value::{MapDeserializer, SeqDeserializer};
use serde::de::{self, Deserialize, Deserializer, IntoDeserializer, MapAccess, SeqAccess, Visitor};
use serde::forward_to_deserialize_any;

pub use serde;
pub use serde_json::Error;

/// A value the document keeps as JSON text. Its reader is the one for a JSON
/// value, which captures and scripts need anyway, so that the model's types are
/// not compiled for text as well.
pub fn from_text<T: de::DeserializeOwned>(text: &str) -> Result<T, Error> {
    serde_json::from_value(serde_json::from_str(text)?)
}

/// A value of the message, whatever it was read from.
#[derive(Clone, Debug, PartialEq)]
pub enum Tree<'de> {
    Null,
    Bool(bool),
    Unsigned(u64),
    Signed(i64),
    Float(f64),
    Text(Cow<'de, str>),
    /// A list of whole numbers below 256, a byte each: a picture in a message
    /// is one of millions.
    Bytes(Vec<u8>),
    List(Vec<Tree<'de>>),
    Object(Vec<(Cow<'de, str>, Tree<'de>)>),
}

impl<'de> Deserialize<'de> for Tree<'de> {
    fn deserialize<D: Deserializer<'de>>(from: D) -> Result<Self, D::Error> {
        from.deserialize_any(Reader)
    }
}

/// The key of an object, borrowed where the format can.
struct Key<'de>(Cow<'de, str>);

impl<'de> Deserialize<'de> for Key<'de> {
    fn deserialize<D: Deserializer<'de>>(from: D) -> Result<Self, D::Error> {
        match Tree::deserialize(from)? {
            Tree::Text(text) => Ok(Key(text)),
            _ => Err(de::Error::custom("a key must be a string")),
        }
    }
}

struct Reader;

impl<'de> Visitor<'de> for Reader {
    type Value = Tree<'de>;

    fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str("a value")
    }

    fn visit_unit<E>(self) -> Result<Tree<'de>, E> {
        Ok(Tree::Null)
    }

    fn visit_none<E>(self) -> Result<Tree<'de>, E> {
        Ok(Tree::Null)
    }

    fn visit_some<D: Deserializer<'de>>(self, from: D) -> Result<Tree<'de>, D::Error> {
        Tree::deserialize(from)
    }

    fn visit_newtype_struct<D: Deserializer<'de>>(self, from: D) -> Result<Tree<'de>, D::Error> {
        Tree::deserialize(from)
    }

    fn visit_bool<E>(self, value: bool) -> Result<Tree<'de>, E> {
        Ok(Tree::Bool(value))
    }

    fn visit_u64<E>(self, value: u64) -> Result<Tree<'de>, E> {
        Ok(Tree::Unsigned(value))
    }

    fn visit_i64<E>(self, value: i64) -> Result<Tree<'de>, E> {
        Ok(Tree::Signed(value))
    }

    fn visit_f64<E>(self, value: f64) -> Result<Tree<'de>, E> {
        Ok(Tree::Float(value))
    }

    fn visit_borrowed_str<E>(self, value: &'de str) -> Result<Tree<'de>, E> {
        Ok(Tree::Text(Cow::Borrowed(value)))
    }

    fn visit_str<E>(self, value: &str) -> Result<Tree<'de>, E> {
        Ok(Tree::Text(Cow::Owned(value.to_owned())))
    }

    fn visit_string<E>(self, value: String) -> Result<Tree<'de>, E> {
        Ok(Tree::Text(Cow::Owned(value)))
    }

    fn visit_seq<A: SeqAccess<'de>>(self, mut from: A) -> Result<Tree<'de>, A::Error> {
        let mut bytes = Vec::new();
        let other = loop {
            match from.next_element::<Tree>()? {
                None => return Ok(Tree::Bytes(bytes)),
                Some(Tree::Unsigned(n)) if n < 256 => bytes.push(n as u8),
                Some(other) => break other,
            }
        };
        let mut list: Vec<Tree> = bytes.into_iter().map(whole).collect();
        list.push(other);
        while let Some(next) = from.next_element()? {
            list.push(next);
        }
        Ok(Tree::List(list))
    }

    fn visit_map<A: MapAccess<'de>>(self, mut from: A) -> Result<Tree<'de>, A::Error> {
        let mut entries = Vec::new();
        while let Some((Key(key), value)) = from.next_entry()? {
            entries.push((key, value));
        }
        Ok(Tree::Object(entries))
    }
}

fn whole<'de>(byte: u8) -> Tree<'de> {
    Tree::Unsigned(byte.into())
}

impl<'de> IntoDeserializer<'de, Error> for Tree<'de> {
    type Deserializer = Self;

    fn into_deserializer(self) -> Self {
        self
    }
}

impl<'de> Deserializer<'de> for Tree<'de> {
    type Error = Error;

    fn deserialize_any<V: Visitor<'de>>(self, visitor: V) -> Result<V::Value, Error> {
        match self {
            Tree::Null => visitor.visit_unit(),
            Tree::Bool(value) => visitor.visit_bool(value),
            Tree::Unsigned(value) => visitor.visit_u64(value),
            Tree::Signed(value) => visitor.visit_i64(value),
            Tree::Float(value) => visitor.visit_f64(value),
            Tree::Text(Cow::Borrowed(value)) => visitor.visit_borrowed_str(value),
            Tree::Text(Cow::Owned(value)) => visitor.visit_string(value),
            Tree::Bytes(value) => {
                visitor.visit_seq(SeqDeserializer::new(value.into_iter().map(whole)))
            }
            Tree::List(value) => visitor.visit_seq(SeqDeserializer::new(value.into_iter())),
            Tree::Object(value) => visitor.visit_map(MapDeserializer::new(value.into_iter())),
        }
    }

    forward_to_deserialize_any! {
        bool i8 i16 i32 i64 i128 u8 u16 u32 u64 u128 f32 f64 char str string bytes byte_buf
        option unit unit_struct newtype_struct seq tuple tuple_struct map struct enum
        identifier ignored_any
    }
}

/// The two trait impls of a type with `#[serde(remote = "Self")]`; see the
/// module's comment.
#[macro_export]
macro_rules! one_reader {
    ($type:ty) => {
        const _: () = {
            use $crate::one_reader::serde::{de, Deserialize, Deserializer, Serialize, Serializer};
            use $crate::one_reader::{Error, Tree};

            // `flatten` gives the derive serde's own buffer to read from. That
            // is the reader the derive needs anyway, for an object whose tag
            // comes last: read from a `Tree` it would be a second one.
            #[derive($crate::one_reader::serde::Deserialize)]
            #[serde(crate = "paged_fmt::one_reader::serde")]
            struct Through {
                #[serde(flatten, deserialize_with = "derived")]
                it: $type,
            }

            fn derived<'de, D: Deserializer<'de>>(from: D) -> Result<$type, D::Error> {
                <$type>::deserialize(from)
            }

            #[inline(never)]
            fn read(from: Tree) -> Result<$type, Error> {
                Through::deserialize(from).map(|through| through.it)
            }

            impl<'de> Deserialize<'de> for $type {
                fn deserialize<D: Deserializer<'de>>(from: D) -> Result<Self, D::Error> {
                    read(Tree::deserialize(from)?).map_err(de::Error::custom)
                }
            }

            impl Serialize for $type {
                fn serialize<S: Serializer>(&self, to: S) -> Result<S::Ok, S::Error> {
                    <$type>::serialize(self, to)
                }
            }
        };
    };
}
