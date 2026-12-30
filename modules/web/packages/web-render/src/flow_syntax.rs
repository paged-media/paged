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

//! The CSS Regions properties `flow-into` and `flow-from`, which name the
//! content that flows through a frame chain. The layout engine does not know
//! them, so a scan of flat `selector { … }` rules reads them.

use crate::js;

/// One such rule.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct NamedFlow {
    pub selector: String,
    pub name: String,
}

/// The rules that set `property` (`flow-into` or `flow-from`), in order;
/// `none` flows nowhere and is left out.
pub fn named_flows(css: &str, property: &str) -> Vec<NamedFlow> {
    let brace = |from: usize| {
        css[from..]
            .find(['{', '}'])
            .map(|i| (from + i, css.as_bytes()[from + i] == b'{'))
    };
    let mut out = Vec::new();
    let mut at = 0;
    while let Some((open, opens)) = brace(at) {
        let selector = &css[at..open];
        at = open + 1;
        if !opens || selector.is_empty() {
            continue;
        }
        let Some((close, nested)) = brace(at) else {
            break;
        };
        // A block in a block: read the inner one.
        if nested {
            continue;
        }
        if let Some(name) = flow_name(&css[at..close], property) {
            if !name.eq_ignore_ascii_case("none") {
                out.push(NamedFlow {
                    selector: js::trim(selector).to_string(),
                    name: name.to_string(),
                });
            }
        }
        at = close + 1;
    }
    out
}

/// The identifier `property` is set to in a rule's body.
fn flow_name<'a>(body: &'a str, property: &str) -> Option<&'a str> {
    let b = body.as_bytes();
    let mut at = 0;
    while let Some(i) = js::find_ci(body, property, at) {
        at = i + 1;
        let before = body[..i].chars().next_back();
        if !before.is_none_or(|c| matches!(c, ';' | '{') || js::is_space(c)) {
            continue;
        }
        let colon = js::skip_space(body, i + property.len());
        if b.get(colon) != Some(&b':') {
            continue;
        }
        let start = js::skip_space(body, colon + 1);
        if !b
            .get(start)
            .is_some_and(|c| c.is_ascii_alphabetic() || *c == b'_')
        {
            continue;
        }
        let len = b[start..]
            .iter()
            .position(|c| !(js::is_word(*c) || *c == b'-'))
            .unwrap_or(b.len() - start);
        return Some(&body[start..start + len]);
    }
    None
}

/// The selector of the content that flows through the group `name` (`""`:
/// the first rule's). `None`: the whole body.
pub fn flow_selector(css: &str, name: &str) -> Option<String> {
    named_flows(css, "flow-into")
        .into_iter()
        .find(|r| name.is_empty() || r.name == name)
        .map(|r| r.selector)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rules_name_what_flows_where() {
        let css = "@media print { article { FLOW-INTO : main; } }\n\
                   aside{x-flow-into:no;flow-into:side}p{flow-into:none}q{flow-into:}";
        let rules = named_flows(css, "flow-into");
        let got: Vec<(&str, &str)> = rules.iter().map(|r| (&*r.selector, &*r.name)).collect();
        assert_eq!(got, [("article", "main"), ("aside", "side")]);
        assert_eq!(flow_selector(css, "").as_deref(), Some("article"));
        assert_eq!(flow_selector(css, "side").as_deref(), Some("aside"));
        assert_eq!(flow_selector(css, "gone"), None);
    }
}
