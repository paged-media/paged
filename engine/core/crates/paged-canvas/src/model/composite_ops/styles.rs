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

//! `redefineStyle` and `createParagraphStyleFrom` (engine ADR 1529): a
//! paragraph style takes the formatting a text shows.

use paged_wire::composite_ops::{CreateParagraphStyleFrom, RedefineStyle};
use paged_wire::VirtualTarget;

use super::*;
use crate::model::virtual_set::ReadError;

/// The formatting a paragraph style takes from a text.
const TEXT_FORMATTING: [&str; 15] = [
    "characterFontFamily",
    "characterFontStyle",
    "characterFontSize",
    "characterLeading",
    "characterCase",
    "characterPosition",
    "characterUnderline",
    "characterStrikethru",
    "characterFillColor",
    "paragraphJustification",
    "paragraphLeftIndent",
    "paragraphRightIndent",
    "paragraphFirstLineIndent",
    "paragraphSpaceBefore",
    "paragraphSpaceAfter",
];

/// A value that says nothing: what a style that leaves a property alone reads.
fn is_unset(v: &Value) -> bool {
    match v {
        Value::Length(None) | Value::ColorRef(None) | Value::Bool(false) => true,
        Value::Text(t) => t.is_empty(),
        _ => false,
    }
}

impl CanvasModel {
    pub(super) fn redefine_style(&self, r: &RedefineStyle) -> Ops {
        let what = |e: String| format!("redefineStyle: {e}");
        let id = match &r.style {
            None => self
                .paragraph_style_at(&r.text)
                .map_err(what)?
                .ok_or_else(|| what(format!("{}: the text has no paragraph style", r.text)))?,
            Some(address) => match Address::parse(address).map(|a| self.target_of(&a)) {
                Ok(Ok(VirtualTarget::Style {
                    family: paged_wire::StyleFamily::Paragraph,
                    style_id,
                })) => style_id,
                Ok(Err(e)) => return Err(what(e)),
                Err(e) => return Err(what(e.to_string())),
                Ok(Ok(_)) => return Err(what(format!("{address}: not a paragraph style"))),
            },
        };
        let style =
            Address::parse(&format!("style:paragraph/{id}")).map_err(|e| what(e.to_string()))?;
        Ok(self
            .formatting_beyond(&r.text, Some(&id))
            .map_err(what)?
            .into_iter()
            .map(|(path, value)| Mutation::Set {
                address: style.clone(),
                path: path.to_string(),
                value,
            })
            .collect())
    }

    pub(super) fn create_paragraph_style_from(&self, c: &CreateParagraphStyleFrom) -> Ops {
        let what = |e: String| format!("createParagraphStyleFrom: {e}");
        let based_on = self.first_paragraph_style_at(&c.text).map_err(what)?;
        let styles = &self.scene.styles.paragraph_styles;
        if c.name.trim().is_empty() {
            return Err(what("a style needs a name".into()));
        }
        let self_id = (1..)
            .map(|n| format!("ParagraphStyle/u{n}"))
            .find(|id| !styles.contains_key(id))
            .expect("the numbers do not run out");
        let address = |a: &str| Address::parse(a).map_err(|e| what(e.to_string()));
        let style = address(&format!("style:paragraph/{self_id}"))?;
        let mut ops = vec![Mutation::CreateParagraphStyle {
            self_id: Some(self_id.clone()),
            name: Some(c.name.clone()),
            based_on: based_on.clone(),
        }];
        let formatting = self.formatting_beyond(&c.text, based_on.as_deref());
        for (path, value) in formatting.map_err(what)? {
            ops.push(Mutation::Set {
                address: style.clone(),
                path: path.to_string(),
                value,
            });
        }
        if c.apply {
            ops.push(Mutation::Set {
                address: address(&c.text)?,
                path: "appliedParagraphStyle".to_string(),
                value: Value::Text(self_id),
            });
        }
        Ok(ops)
    }

    fn text_at(&self, address: &str) -> Result<VirtualTarget, String> {
        let target = Address::parse(address)
            .map_err(|e| e.to_string())
            .and_then(|a| self.target_of(&a))?;
        match target {
            VirtualTarget::Element {
                element_id: ElementId::StoryRange { .. },
            } => Ok(target),
            _ => Err(format!("{address}: not a text range")),
        }
    }

    /// The one paragraph style of the text at `address`, if it has any.
    fn paragraph_style_at(&self, address: &str) -> Result<Option<String>, String> {
        match self.get_property(&self.text_at(address)?, "appliedParagraphStyle") {
            Ok(Value::Text(id)) if !id.is_empty() => Ok(Some(id)),
            Ok(_) => Ok(None),
            Err(ReadError::Mixed) => Err(format!(
                "{address}: the text has more than one paragraph style"
            )),
            Err(e) => Err(e.to_string()),
        }
    }

    /// The paragraph style the text at `address` begins with, if any.
    fn first_paragraph_style_at(&self, address: &str) -> Result<Option<String>, String> {
        let mut text = self.text_at(address)?;
        if let VirtualTarget::Element {
            element_id: ElementId::StoryRange { start, end, .. },
        } = &mut text
        {
            *end = (*end).min(*start + 1);
        }
        match self.get_property(&text, "appliedParagraphStyle") {
            Ok(Value::Text(id)) => Ok(Some(id).filter(|id| !id.is_empty())),
            Ok(_) => Ok(None),
            Err(e) => Err(e.to_string()),
        }
    }

    /// What the text at `address` shows and paragraph style `style` does not
    /// say: a value the whole text has in common.
    fn formatting_beyond(
        &self,
        address: &str,
        style: Option<&str>,
    ) -> Result<Vec<(&'static str, Value)>, String> {
        let text = self.text_at(address)?;
        let defaults: Vec<String> = self
            .provenance(&crate::provenance::ProvenanceQuery {
                items: vec![crate::provenance::ProvenanceItem {
                    address: address.to_string(),
                    paths: Vec::new(),
                }],
            })
            .items
            .into_iter()
            .flat_map(|i| i.facts)
            .filter(|f| matches!(f.source, ValueSource::Default))
            .filter_map(|f| f.path)
            .collect();
        let mut out = Vec::new();
        for path in TEXT_FORMATTING {
            let value = match self.get_property(&text, path) {
                Ok(value) => value,
                Err(ReadError::Mixed) => continue,
                Err(e) => return Err(e.to_string()),
            };
            let said = style.and_then(|id| self.style_says(id, path));
            let new = match (&said, is_unset(&value)) {
                (None, unset) => !unset && !defaults.iter().any(|d| d == path),
                // Off where the style has it on is a value; unset is none.
                (Some(_), true) => matches!(value, Value::Bool(false)),
                (Some(said), false) => *said != value,
            };
            if new {
                out.push((path, value));
            }
        }
        Ok(out)
    }

    /// The value paragraph style `id` has for `path`, its own or the nearest
    /// one of the styles it is based on.
    fn style_says(&self, id: &str, path: &str) -> Option<Value> {
        let styles = &self.scene.styles.paragraph_styles;
        let mut at = Some(id.to_string());
        for _ in 0..=styles.len() {
            let style_id = at?;
            let target = VirtualTarget::Style {
                family: paged_wire::StyleFamily::Paragraph,
                style_id: style_id.clone(),
            };
            match self.get_property(&target, path) {
                Ok(v) if !is_unset(&v) => return Some(v),
                _ => at = styles.get(&style_id).and_then(|s| s.based_on.clone()),
            }
        }
        None
    }
}
