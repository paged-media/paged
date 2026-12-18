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

//! What a style reaches (engine ADR 1389): the uses that keep a value of
//! their own over it, and the styles, paragraphs, runs and items that
//! editing it changes.

use super::*;

impl CanvasModel {
    /// Engine ADR 1389 — how many uses of `style` (and of the styles
    /// `based_on_it`) keep a value of their own over it: with `path`, for
    /// that property (a local value, a character style over a paragraph
    /// style, a nearer style of the chain wins over the style's), and
    /// whether the answer is by `path`; without one, or for a property
    /// X-Ray does not explain, the uses with any local override.
    pub(crate) fn overriding_uses(
        &self,
        style: &StyleRef,
        based_on_it: &[StyleRef],
        path: Option<&str>,
    ) -> (u32, bool) {
        let family: BTreeSet<&str> = std::iter::once(style.id.as_str())
            .chain(based_on_it.iter().map(|s| s.id.as_str()))
            .collect();
        let styles = &self.scene.styles;
        let matches = |f: &PropertyFact, p: &str| f.path.as_deref() == Some(p) || f.property == p;
        // Whether the asked property is one X-Ray explains for the family.
        let by_path = path.filter(|p| match style.collection.as_str() {
            "object" => ["frameFillColor", "frameStrokeColor", "frameStrokeWeight"]
                .iter()
                .chain(["fillColor", "strokeColor", "strokeWeight"].iter())
                .any(|n| n == p),
            "character" => character_properties()
                .iter()
                .any(|c| c.name == *p || c.path == Some(*p)),
            _ => {
                character_properties()
                    .iter()
                    .any(|c| c.name == *p || c.path == Some(*p))
                    || paragraph_properties()
                        .iter()
                        .any(|c| c.name == *p || c.path == Some(*p))
                    || *p == "autoLeading"
                    || *p == "paragraphAutoLeading"
            }
        });
        // Whether one use's facts keep their own value over the style at
        // `depth` of its chain.
        let overrides = |facts: &[PropertyFact], depth: u32| match by_path {
            Some(p) => facts
                .iter()
                .filter(|f| matches(f, p))
                .any(|f| crate::provenance::nearer_than(&f.source, style, depth)),
            None => facts.iter().any(|f| {
                matches!(
                    f.source,
                    ValueSource::Character | ValueSource::Paragraph | ValueSource::Item
                )
            }),
        };
        let mut count = 0u32;
        match style.collection.as_str() {
            "paragraph" => {
                for parsed in &self.scene.stories {
                    for para in &parsed.story.paragraphs {
                        let applied = paged_scene::applied_paragraph_style(para);
                        if !family.contains(applied) {
                            continue;
                        }
                        let (ps_chain, _) = paragraph_chain(styles, applied);
                        let depth = ps_chain
                            .iter()
                            .position(|d| d.self_id == style.id)
                            .unwrap_or(0) as u32;
                        let hit = para.runs.iter().any(|run| {
                            let (_, cs_chain, _, _) = text_chains(styles, para, run);
                            overrides(&run_properties(para, run, &ps_chain, &cs_chain), depth)
                        });
                        if hit {
                            count += 1;
                        }
                    }
                }
            }
            "character" => {
                for parsed in &self.scene.stories {
                    for para in &parsed.story.paragraphs {
                        for run in &para.runs {
                            let Some(applied) = run.character_style.as_deref() else {
                                continue;
                            };
                            if !family.contains(applied) {
                                continue;
                            }
                            let (ps_chain, cs_chain, _, _) = text_chains(styles, para, run);
                            let depth = cs_chain
                                .iter()
                                .position(|d| d.self_id == style.id)
                                .unwrap_or(0) as u32;
                            let facts: Vec<PropertyFact> =
                                run_properties(para, run, &ps_chain, &cs_chain)
                                    .into_iter()
                                    .filter(|f| is_character_property(&f.property))
                                    .collect();
                            if overrides(&facts, depth) {
                                count += 1;
                            }
                        }
                    }
                }
            }
            _ => {
                let mut ids: Vec<String> = Vec::new();
                for parsed in &self.scene.spreads {
                    for_each_item(&parsed.spread, |_, view| {
                        if view
                            .applied_object_style
                            .is_some_and(|s| family.contains(s))
                        {
                            if let Some(id) = view.self_id {
                                ids.push(id.to_string());
                            }
                        }
                    });
                }
                for id in ids {
                    let Some((chain, facts)) = self.item_appearance(&id) else {
                        continue;
                    };
                    let depth = chain
                        .and_then(|c| c.chain.iter().position(|s| s.id == style.id))
                        .unwrap_or(0) as u32;
                    if overrides(&facts, depth) {
                        count += 1;
                    }
                }
            }
        }
        (count, by_path.is_some())
    }

    /// What editing `style` changes: the styles based on it, and the
    /// paragraphs, runs or items using any of them, with their pages.
    pub fn style_dependents(&self, style: &StyleRef) -> StyleDependents {
        let styles = &self.scene.styles;
        // The style and every style whose chain reaches it.
        let mut family: BTreeSet<String> = BTreeSet::new();
        family.insert(style.id.clone());
        let mut based_on_it: Vec<StyleRef> = Vec::new();
        match style.collection.as_str() {
            "paragraph" => {
                for def in styles.paragraph_styles.values() {
                    if def.self_id != style.id
                        && paragraph_chain(styles, &def.self_id)
                            .0
                            .iter()
                            .any(|d| d.self_id == style.id)
                    {
                        family.insert(def.self_id.clone());
                        based_on_it.push(paragraph_ref(def));
                    }
                }
            }
            "character" => {
                for def in styles.character_styles.values() {
                    if def.self_id != style.id
                        && character_chain(styles, &def.self_id)
                            .0
                            .iter()
                            .any(|d| d.self_id == style.id)
                    {
                        family.insert(def.self_id.clone());
                        based_on_it.push(character_ref(def));
                    }
                }
            }
            _ => {
                for def in styles.object_styles.values() {
                    if def.self_id != style.id
                        && object_chain(styles, &def.self_id)
                            .0
                            .iter()
                            .any(|d| d.self_id == style.id)
                    {
                        family.insert(def.self_id.clone());
                        based_on_it.push(object_ref(def));
                    }
                }
            }
        }
        // Where each body paragraph is set: its pages and frames.
        let mut placed: Placed<'_> = BTreeMap::new();
        for (page_index, page) in self.built.pages.iter().enumerate() {
            for line in page.story_layout.iter().filter(|l| l.cell.is_none()) {
                let e = placed
                    .entry((line.story_id.as_str(), line.paragraph_idx))
                    .or_default();
                e.0.insert(page_index as u32);
                if let Some(f) = &line.frame_id {
                    e.1.insert(f.clone());
                }
            }
        }
        let mut uses = 0u32;
        let mut stories: BTreeSet<&str> = BTreeSet::new();
        let mut items: BTreeSet<String> = BTreeSet::new();
        let mut pages: BTreeSet<u32> = BTreeSet::new();
        let mut unplaced = 0u32;
        let mut take = |story: &str, paragraph: u32, uses: &mut u32| {
            *uses += 1;
            match placed.get(&(story, paragraph)) {
                Some((p, f)) => {
                    pages.extend(p.iter().copied());
                    items.extend(f.iter().cloned());
                }
                None => unplaced += 1,
            }
        };
        match style.collection.as_str() {
            "paragraph" | "character" => {
                for parsed in &self.scene.stories {
                    let mut touched = false;
                    for (pi, para) in parsed.story.paragraphs.iter().enumerate() {
                        if style.collection == "paragraph" {
                            if family.contains(paged_scene::applied_paragraph_style(para)) {
                                take(&parsed.self_id, pi as u32, &mut uses);
                                touched = true;
                            }
                        } else {
                            for run in &para.runs {
                                if run
                                    .character_style
                                    .as_deref()
                                    .is_some_and(|c| family.contains(c))
                                {
                                    take(&parsed.self_id, pi as u32, &mut uses);
                                    touched = true;
                                }
                            }
                        }
                    }
                    if touched {
                        stories.insert(parsed.self_id.as_str());
                    }
                }
            }
            _ => {
                let mut ids: Vec<ElementId> = Vec::new();
                for parsed in &self.scene.spreads {
                    for_each_item(&parsed.spread, |kind, view| {
                        if view
                            .applied_object_style
                            .is_some_and(|s| family.contains(s))
                        {
                            if let Some(id) = view.self_id {
                                ids.push(element_of_kind(kind, id));
                            }
                        }
                    });
                }
                uses = ids.len() as u32;
                for g in self.element_geometry(&ids) {
                    items.insert(g.id.raw_id().to_string());
                    if let Some(p) = g.page_id.and_then(|p| self.page_index_of(&p)) {
                        pages.insert(p);
                    }
                }
            }
        }
        StyleDependents {
            style: style.clone(),
            based_on_it,
            uses,
            stories: stories.len() as u32,
            items: items.into_iter().collect(),
            pages: pages.into_iter().collect(),
            unplaced,
        }
    }
}
