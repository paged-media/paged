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

//! Engine ADR 1394 — the cross-references, as a Cross-References panel
//! lists them: each source's place and the text it says now, where it
//! goes, the page its destination is on, and whether Update would write
//! other words.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

use crate::model::CanvasModel;

/// One cross-reference of `LookupQuery::CrossReferences`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct CrossReferenceResult {
    /// The `CrossReferenceSource` (the tag its runs carry).
    pub source_id: String,
    /// The hyperlink that takes it to its destination.
    pub hyperlink_id: Option<String>,
    /// Where its text is: the story and the story-range characters
    /// (`storyRange:<story>@<start>..<end>`), and the page it is set on.
    pub story_id: String,
    pub start: u32,
    pub end: u32,
    pub page_id: Option<String>,
    /// Its format, by id and name.
    pub format_id: Option<String>,
    pub format_name: Option<String>,
    /// The text destination or paragraph it goes to, the story that holds
    /// it, the page that paragraph is set on and that page's name.
    pub destination_id: Option<String>,
    pub destination_story_id: Option<String>,
    pub destination_page_id: Option<String>,
    pub destination_page: Option<String>,
    /// What it says now, its page number as the destination's page.
    pub text: String,
    /// Update Cross-References would write other words (its destination's
    /// text changed since it was written).
    pub out_of_date: bool,
    /// Its destination or format is missing: nothing for Update to write.
    pub unresolved: bool,
}

impl CanvasModel {
    pub(crate) fn cross_reference_results(
        &self,
        story_id: Option<&str>,
    ) -> Vec<CrossReferenceResult> {
        let scene = &self.scene;
        let dm = &scene.designmap;
        let laid_out = self.built.paragraph_pages();
        let pages: Vec<(String, String)> = self
            .pages()
            .into_iter()
            .map(|p| (p.self_id, p.name))
            .collect();
        let page_of = |story: &str, para: usize| {
            laid_out
                .get(story)
                .and_then(|m| m.get(&para).copied())
                .and_then(|i| pages.get(i).cloned())
        };
        // Every destination standing in a story: id → (story, paragraph,
        // name, a paragraph destination).
        let mut destinations: HashMap<&str, (&str, usize, Option<&str>, bool)> = HashMap::new();
        for s in &scene.stories {
            for d in &s.story.destinations {
                destinations.insert(
                    &d.self_id,
                    (
                        &s.self_id,
                        d.paragraph as usize,
                        d.name.as_deref(),
                        d.paragraph_destination,
                    ),
                );
            }
        }
        let mut out = Vec::new();
        for parsed in &scene.stories {
            if story_id.is_some_and(|id| id != parsed.self_id) {
                continue;
            }
            for source in &parsed.story.cross_reference_sources {
                let link = dm
                    .hyperlinks
                    .iter()
                    .find(|h| h.source.as_deref() == Some(source.self_id.as_str()));
                let destination_id = link.and_then(|h| h.destination.clone());
                let target = destination_id
                    .as_deref()
                    .and_then(|d| destinations.get(d).copied());
                let format = source
                    .format
                    .as_deref()
                    .and_then(|f| dm.cross_reference_formats.iter().find(|x| x.self_id == f));
                let target_page = target.and_then(|(story, para, ..)| page_of(story, para));
                // Its runs: where they are and what they say, the page
                // number (a run of the page variable) as the page.
                let (mut start, mut end, mut at) = (None, 0u32, 0u32);
                let (mut text, mut words, mut para_at) = (String::new(), String::new(), None);
                for (pi, p) in parsed.story.paragraphs.iter().enumerate() {
                    for r in &p.runs {
                        let n = r.text.chars().count() as u32;
                        if r.hyperlink_source.as_deref() == Some(source.self_id.as_str()) {
                            start.get_or_insert(at);
                            para_at.get_or_insert(pi);
                            end = at + n;
                            if r.text_variable.is_some() {
                                text.push_str(
                                    &target_page.as_ref().map_or(r.text.clone(), |p| p.1.clone()),
                                );
                            } else {
                                text.push_str(&r.text);
                                words.push_str(&r.text);
                            }
                        }
                        at += n;
                    }
                }
                let expected = match (format, target) {
                    (Some(format), Some((story, para, name, paragraph_destination))) => scene
                        .stories
                        .iter()
                        .find(|s| s.self_id == story)
                        .and_then(|s| {
                            let target = s.story.paragraphs.get(para)?;
                            let labels =
                                paged_renderer::pipeline::printed_list_labels(scene, story);
                            let blocks = crate::model::lowering::cross_reference_text(
                                format,
                                target,
                                labels.get(para).cloned().flatten().as_deref(),
                                name.filter(|_| !paragraph_destination),
                                dm.document_name.as_deref(),
                            );
                            Some(
                                blocks
                                    .into_iter()
                                    .filter_map(|(w, _)| w)
                                    .collect::<String>(),
                            )
                        }),
                    _ => None,
                };
                let story_page = para_at.and_then(|pi| page_of(&parsed.self_id, pi));
                out.push(CrossReferenceResult {
                    source_id: source.self_id.clone(),
                    hyperlink_id: link.map(|h| h.self_id.clone()),
                    story_id: parsed.self_id.clone(),
                    start: start.unwrap_or(at),
                    end: end.max(start.unwrap_or(at)),
                    page_id: story_page.map(|p| p.0),
                    format_id: source.format.clone(),
                    format_name: format.and_then(|f| f.name.clone()),
                    destination_id,
                    destination_story_id: target.map(|t| t.0.to_string()),
                    destination_page_id: target_page.as_ref().map(|p| p.0.clone()),
                    destination_page: target_page.map(|p| p.1),
                    text,
                    out_of_date: expected.as_ref().is_some_and(|e| *e != words),
                    unresolved: expected.is_none(),
                });
            }
        }
        out
    }
}
