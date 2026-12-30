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
//! What a new web frame holds: the source it starts with, and the starter
//! templates. They need nothing from outside the document: no webfont, no
//! framework, no address. `tests` hold every template to the linter
//! ([`crate::lint`]).

use serde::Serialize;

use crate::source::Source;

/// A starter template.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Template {
    pub id: &'static str,
    pub label: &'static str,
    pub description: &'static str,
    pub html: &'static str,
    pub css: &'static str,
}

macro_rules! sans {
    () => {
        "\"IBM Plex Sans\", system-ui, sans-serif"
    };
}

/// The templates, the empty one first, as they are offered.
pub const TEMPLATES: [Template; 4] = [
    Template {
        id: "empty",
        label: "Empty",
        description: "A blank frame — start from nothing.",
        html: "",
        css: "",
    },
    Template {
        id: "title-block",
        label: "Title block",
        description: "A heading and a subtitle — a section opener.",
        html: "\
<div class=\"title\">
  <h1>Section title</h1>
  <p>A short subtitle that sits under the heading.</p>
</div>",
        css: concat!(
            ".title { padding: 4px 0; }\n",
            ".title h1 { font: 600 24px/1.2 ",
            sans!(),
            "; margin: 0 0 4px; }\n",
            ".title p  { font: 14px/1.45 ",
            sans!(),
            "; margin: 0; color: #555; }"
        ),
    },
    Template {
        id: "card",
        label: "Card",
        description: "A bordered card with a title and body copy.",
        html: "\
<div class=\"card\">
  <h2>Card title</h2>
  <p>Body copy for the card. Replace this with your content.</p>
</div>",
        css: concat!(
            "* { box-sizing: border-box; }\n",
            ".card {\n",
            "  border: 1px solid #ddd;\n",
            "  border-radius: 8px;\n",
            "  padding: 16px;\n",
            "  background: #fff;\n",
            "}\n",
            ".card h2 { font: 600 16px/1.3 ",
            sans!(),
            "; margin: 0 0 8px; }\n",
            ".card p  { font: 13px/1.5 ",
            sans!(),
            "; margin: 0; color: #444; }"
        ),
    },
    Template {
        id: "two-column",
        label: "Two-column",
        description: "A two-column grid — text left, text right.",
        html: "\
<div class=\"cols\">
  <div class=\"col\">
    <h3>Left column</h3>
    <p>Content for the left column.</p>
  </div>
  <div class=\"col\">
    <h3>Right column</h3>
    <p>Content for the right column.</p>
  </div>
</div>",
        css: concat!(
            "* { box-sizing: border-box; }\n",
            ".cols {\n",
            "  display: grid;\n",
            "  grid-template-columns: 1fr 1fr;\n",
            "  gap: 16px;\n",
            "}\n",
            ".col h3 { font: 600 14px/1.3 ",
            sans!(),
            "; margin: 0 0 6px; }\n",
            ".col p  { font: 13px/1.5 ",
            sans!(),
            "; margin: 0; color: #444; }"
        ),
    },
];

/// The template with the id `id`.
pub fn template(id: &str) -> Option<&'static Template> {
    TEMPLATES.iter().find(|t| t.id == id)
}

/// The source a new web frame starts with.
pub fn starter() -> Source {
    Source {
        html: "<h1>Web frame</h1>\n<p>Authored as HTML/CSS, placed on the page.</p>".into(),
        css: "h1 { font: 600 18px/1.2 \"IBM Plex Sans\", sans-serif; margin: 0 0 6px; }\n\
              p  { font: 13px/1.45 \"IBM Plex Sans\", sans-serif; margin: 0; }"
            .into(),
        ..Source::default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::inputs::resource_urls;
    use crate::lint::html_findings;
    use crate::sanitize::sanitize_html;

    #[test]
    fn a_template_is_clean_and_needs_nothing_from_outside() {
        assert_eq!(TEMPLATES[0].id, "empty");
        for t in &TEMPLATES {
            assert_eq!(template(t.id), Some(t));
            let empty = t.html.is_empty() && t.id == "empty";
            assert!(empty || html_findings(t.html).is_empty(), "{}", t.id);
            assert_eq!(sanitize_html(t.html), (t.html.into(), vec![]), "{}", t.id);
            let both = format!("<style>{}</style>{}", t.css, t.html);
            assert!(resource_urls(&both).is_empty(), "{}", t.id);
        }
        assert!(template("nope").is_none());
        assert!(html_findings(&starter().html).is_empty());
    }
}
