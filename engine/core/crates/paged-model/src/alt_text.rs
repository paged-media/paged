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

//! A page item's alternative text (engine ADR 1532): what it shows, in the
//! words a screen reader speaks. [`Spread::alt_texts`] holds it.

use crate::Spread;

/// The label the editor's assistant kept it in before it was a property:
/// `{"v":1,"data":{"text":"…"}}`.
pub const LABEL: &str = "x-paged:alt";

/// Take the text out of the label, once. A text the item already has stays:
/// it is the newer one.
pub fn lift(spread: &mut Spread) {
    for (item, labels) in &mut spread.labels {
        let Some(at) = labels.iter().position(|(key, _)| key == LABEL) else {
            continue;
        };
        let (_, json) = labels.remove(at);
        let value: serde_json::Value = serde_json::from_str(&json).unwrap_or_default();
        if let Some(text) = value["data"]["text"].as_str().filter(|t| !t.is_empty()) {
            let text = text.to_string();
            spread.alt_texts.entry(item.clone()).or_insert(text);
        }
    }
    spread.labels.retain(|_, labels| !labels.is_empty());
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_label_becomes_the_text_unless_there_is_one() {
        let mut spread = Spread::default();
        let label = |text: &str| {
            let json = format!(r#"{{"v":1,"data":{{"text":"{text}"}}}}"#);
            (LABEL.to_string(), json)
        };
        let other = ("x-paged:sheet".to_string(), "{}".to_string());
        spread.labels.insert("a".into(), vec![label("A mill")]);
        let both = vec![other.clone(), label("old")];
        spread.labels.insert("b".into(), both);
        spread.alt_texts.insert("b".into(), "new".into());
        lift(&mut spread);
        assert_eq!(spread.alt_texts["a"], "A mill");
        assert_eq!(spread.alt_texts["b"], "new");
        assert_eq!(spread.labels.len(), 1);
        assert_eq!(spread.labels["b"], [other]);
    }
}
