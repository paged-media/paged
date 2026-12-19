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

//! The Direct Layout panels' edits (engine ADRs 1394, 1398, 1500) in the sweep:
//! an article, a bookmark's destination, an export tag and a guide's lock
//! print nothing; a font replaced, a frame anchored in the text and one
//! released from it, an effect on one target and a frame moved to another
//! spread's page move what is drawn. A template field's approved remedy (engine ADR 1399) grows its
//! overset frame, and the text it held back prints.

use super::*;

/// A one-member article on a rectangle of its own, made before the op.
fn seed_article(m: &mut CanvasModel) -> (String, String) {
    let item = add_rect(m, (400.0, 300.0, 460.0, 380.0));
    m.apply_mutation(&Mutation::CreateArticle {
        name: "Sweep".into(),
        members: vec![item.clone()],
        index: None,
    })
    .expect("seed an article");
    let article = m
        .articles()
        .last()
        .expect("the seeded article")
        .self_id
        .clone();
    (article, item)
}

pub(super) fn direct_layout_cases(c: &mut Vec<Case>) {
    c.push(paints("ReplaceFont", "text", |m| {
        let family = m
            .fonts()
            .into_iter()
            .map(|f| f.family)
            .next()
            .expect("the text asks for a family");
        Mutation::ReplaceFont {
            family,
            style: None,
            with_family: "Inter".into(),
            with_style: Some("Bold".into()),
        }
    }));
    c.push(inert(
        "SetBookmarkDestination",
        "navigation",
        "where a bookmark goes prints nowhere on the page",
        |m| Mutation::SetBookmarkDestination {
            bookmark_id: m.bookmarks()[0].self_id.clone(),
            page: Some(page_at(m, 0)),
            destination: None,
        },
    ));
    c.push(inert(
        "CreateArticle",
        "geometry",
        "an article orders an export's reading; it prints nothing",
        |m| Mutation::CreateArticle {
            name: "Sweep".into(),
            members: vec![add_rect(m, (400.0, 300.0, 460.0, 380.0))],
            index: None,
        },
    ));
    c.push(inert(
        "RenameArticle",
        "geometry",
        "an article's name prints nowhere",
        |m| Mutation::RenameArticle {
            article_id: seed_article(m).0,
            name: "Renamed".into(),
        },
    ));
    c.push(inert(
        "DeleteArticle",
        "geometry",
        "an article prints nothing; its members stay",
        |m| Mutation::DeleteArticle {
            article_id: seed_article(m).0,
        },
    ));
    c.push(inert(
        "AddArticleMember",
        "geometry",
        "an article's members print as they did",
        |m| {
            let (article_id, _) = seed_article(m);
            Mutation::AddArticleMember {
                article_id,
                item: add_rect(m, (500.0, 300.0, 560.0, 380.0)),
                index: None,
            }
        },
    ));
    c.push(inert(
        "RemoveArticleMember",
        "geometry",
        "an article's members print as they did",
        |m| {
            let (article_id, item) = seed_article(m);
            Mutation::RemoveArticleMember { article_id, item }
        },
    ));
    c.push(inert(
        "MoveArticleMember",
        "geometry",
        "the reading order prints nowhere",
        |m| {
            let (article_id, item) = seed_article(m);
            let second = add_rect(m, (500.0, 300.0, 560.0, 380.0));
            m.apply_mutation(&Mutation::AddArticleMember {
                article_id: article_id.clone(),
                item: second,
                index: None,
            })
            .expect("a second member");
            Mutation::MoveArticleMember {
                article_id,
                item,
                index: 1,
            }
        },
    ));
    c.push(paints("AnchorFrame", "text", |m| {
        let frame = add_rect(m, (400.0, 300.0, 460.0, 380.0));
        let (story_id, _) = biggest_story(m);
        Mutation::AnchorFrame {
            frame_id: format!("rectangle:{frame}"),
            story_id,
            offset: 0,
            paragraph: None,
            position: None,
            x_offset: 0.0,
            y_offset: 0.0,
        }
    }));
    // An inline object takes room in its line: released, the line closes up
    // and the object stands on the page.
    c.push(paints("ReleaseAnchoredFrame", "text", |m| {
        let (story_id, _) = biggest_story(m);
        let out = m
            .apply_mutation(&Mutation::InsertAnchoredFrame {
                paragraph: None,
                story_id,
                offset: 0,
                width: 60.0,
                height: 60.0,
                image_uri: None,
                kind: None,
                layout: None,
                cell: None,
            })
            .expect("an inline object");
        let Some(ElementId::Rectangle(frame_id)) = out.created_id else {
            panic!("the inline object's id, got {:?}", out.created_id);
        };
        Mutation::ReleaseAnchoredFrame { frame_id }
    }));
    c.push(inert(
        "SetStyleExportTag",
        "styles-cascade",
        "an export tag is read by an export; nothing on the page reads it",
        |m| Mutation::SetStyleExportTag {
            style_id: applied_paragraph_style(m),
            export_type: "PDF".into(),
            tag: Some("H1".into()),
            class: None,
        },
    ));
    c.push(paints("SetTargetEffectProperty", "effects", |m| {
        let id = rect_ids(m)
            .first()
            .expect("effects fixture carries a rectangle")
            .clone();
        Mutation::SetTargetEffectProperty {
            element_id: ElementId::Rectangle(id),
            target: paged_mutate::EffectTargetName::Fill,
            path: PropertyPath::FrameDropShadow,
            value: Value::Bool(true),
        }
    }));
    c.push(inert(
        "SetGuideLocked",
        "layout",
        "same as InsertGuide: a guide never enters the display list, so \
         locking one cannot change it",
        |m| Mutation::SetGuideLocked {
            guide_id: seed_guide(m),
            locked: true,
        },
    ));
    c.push(paints("MoveFrameToPage", "geometry", |m| {
        let frame = add_rect(m, (400.0, 300.0, 460.0, 380.0));
        m.apply_mutation(&Mutation::InsertPage {
            after_page_id: None,
            master_id: None,
        })
        .expect("a page to move onto");
        let last = m.pages().len() - 1;
        Mutation::MoveFrameToPage {
            frame_id: frame,
            page_id: page_at(m, last),
            transform: [1.0, 0.0, 0.0, 1.0, 20.0, 20.0],
        }
    }));
    c.push(paints("ApplyFieldRemedy", "text-overset", |m| {
        let frame = lone_overset_frame(m);
        // The template's author makes the frame a text field that
        // approves two lines; the remedy is then the filler's to apply.
        m.set_session_policy(paged_template::SessionPolicy {
            role: paged_template::Role::Author,
            overrides: vec![],
        });
        m.apply_mutation(&Mutation::SetPluginMetadata {
            element_id: ElementId::TextFrame(frame.clone()),
            key: paged_template::TEMPLATE_KEY.into(),
            value: Some(
                r#"{"v":1,"data":{"field":{"name":"sweep","kind":"text","constraints":{"remedies":[{"kind":"lines","lines":2}]}}}}"#
                    .into(),
            ),
            caller: None,
        })
        .expect("the author's field");
        Mutation::ApplyFieldRemedy {
            field: "sweep".into(),
            frame_id: frame,
            remedy: Some(paged_template::OverflowRemedy::Lines { lines: 2 }),
        }
    }));
}
