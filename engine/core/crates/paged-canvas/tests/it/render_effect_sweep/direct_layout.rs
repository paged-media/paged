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

//! The Direct Layout panels' edits (engine ADR 1394) in the sweep: an
//! article, a bookmark's destination and an export tag print nothing; a
//! font replaced, a frame anchored in the text and one released from it
//! (engine ADR 1500) move what is drawn.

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
}
