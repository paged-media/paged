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

//! Engine ADR 1394 — articles created, renamed and deleted, and their
//! members added, taken out and reordered: the reading order an Articles
//! panel edits (`DesignMap::articles`, each an ordered list of page items).
//!
//! Every op captures the articles for its inverse, `RestoreArticles`, so
//! undo lands on the exact prior state. An article is a reading order, not
//! artwork: no op moves, restacks or changes an item.

use paged_model::Article;
use paged_scene::Document;

use crate::error::OperationError;
use crate::operation::{AppliedOperation, InvalidationHint, NodeId, Operation};

fn capture(doc: &Document) -> String {
    serde_json::to_string(&doc.designmap.articles).expect("articles serialize")
}

fn missing(article_id: &str) -> OperationError {
    OperationError::CollectionEntryNotFound {
        collection: "articles".to_string(),
        id: article_id.to_string(),
    }
}

fn position(doc: &Document, article_id: &str) -> Result<usize, OperationError> {
    doc.designmap
        .articles
        .iter()
        .position(|a| a.self_id == article_id)
        .ok_or_else(|| missing(article_id))
}

/// True when `id` is a page item on a document spread (a group counts).
fn is_page_item(doc: &Document, id: &str) -> bool {
    let is = |s: Option<&str>| s == Some(id);
    doc.spreads.iter().map(|p| &p.spread).any(|s| {
        s.text_frames.iter().any(|f| is(f.self_id.as_deref()))
            || s.rectangles.iter().any(|f| is(f.self_id.as_deref()))
            || s.ovals.iter().any(|f| is(f.self_id.as_deref()))
            || s.polygons.iter().any(|f| is(f.self_id.as_deref()))
            || s.graphic_lines.iter().any(|f| is(f.self_id.as_deref()))
            || s.groups.iter().any(|g| is(g.self_id.as_deref()))
    })
}

fn require_item(doc: &Document, item: &str) -> Result<(), OperationError> {
    if is_page_item(doc, item) {
        Ok(())
    } else {
        Err(OperationError::CollectionEntryNotFound {
            collection: "pageItems".to_string(),
            id: item.to_string(),
        })
    }
}

fn applied(op: Operation, before: String) -> Result<AppliedOperation, OperationError> {
    Ok(AppliedOperation {
        op,
        inverse: Operation::RestoreArticles { state: before },
        // Articles print nothing; an export reads them when it runs.
        invalidation: InvalidationHint::default(),
    })
}

pub(super) fn apply_create(
    doc: &mut Document,
    article_id: &str,
    name: &str,
    members: &[String],
    index: Option<u32>,
) -> Result<AppliedOperation, OperationError> {
    if doc
        .designmap
        .articles
        .iter()
        .any(|a| a.self_id == article_id)
    {
        return Err(OperationError::DuplicateNodeId {
            id: article_id.to_string(),
        });
    }
    let mut kept: Vec<String> = Vec::new();
    for m in members {
        require_item(doc, m)?;
        if !kept.contains(m) {
            kept.push(m.clone());
        }
    }
    let before = capture(doc);
    let articles = &mut doc.designmap.articles;
    let at = index.map_or(articles.len(), |i| (i as usize).min(articles.len()));
    articles.insert(
        at,
        Article {
            self_id: article_id.to_string(),
            name: Some(name.to_string()),
            members: kept,
        },
    );
    applied(
        Operation::CreateArticle {
            article_id: article_id.to_string(),
            name: name.to_string(),
            members: members.to_vec(),
            index,
        },
        before,
    )
}

pub(super) fn apply_rename(
    doc: &mut Document,
    article_id: &str,
    name: &str,
) -> Result<AppliedOperation, OperationError> {
    let i = position(doc, article_id)?;
    let before = capture(doc);
    doc.designmap.articles[i].name = Some(name.to_string());
    applied(
        Operation::RenameArticle {
            article_id: article_id.to_string(),
            name: name.to_string(),
        },
        before,
    )
}

pub(super) fn apply_delete(
    doc: &mut Document,
    article_id: &str,
) -> Result<AppliedOperation, OperationError> {
    let i = position(doc, article_id)?;
    let before = capture(doc);
    doc.designmap.articles.remove(i);
    applied(
        Operation::DeleteArticle {
            article_id: article_id.to_string(),
        },
        before,
    )
}

pub(super) fn apply_add_member(
    doc: &mut Document,
    article_id: &str,
    item: &str,
    index: Option<u32>,
) -> Result<AppliedOperation, OperationError> {
    let i = position(doc, article_id)?;
    require_item(doc, item)?;
    if doc.designmap.articles[i].members.iter().any(|m| m == item) {
        return Err(OperationError::InvalidParent {
            parent: NodeId::Document(article_id.to_string()),
            child_kind: format!("{item}, already a member of the article"),
        });
    }
    let before = capture(doc);
    let members = &mut doc.designmap.articles[i].members;
    let at = index.map_or(members.len(), |k| (k as usize).min(members.len()));
    members.insert(at, item.to_string());
    applied(
        Operation::AddArticleMember {
            article_id: article_id.to_string(),
            item: item.to_string(),
            index,
        },
        before,
    )
}

fn member_position(doc: &Document, i: usize, item: &str) -> Result<usize, OperationError> {
    doc.designmap.articles[i]
        .members
        .iter()
        .position(|m| m == item)
        .ok_or_else(|| OperationError::CollectionEntryNotFound {
            collection: "articleMembers".to_string(),
            id: item.to_string(),
        })
}

pub(super) fn apply_remove_member(
    doc: &mut Document,
    article_id: &str,
    item: &str,
) -> Result<AppliedOperation, OperationError> {
    let i = position(doc, article_id)?;
    let k = member_position(doc, i, item)?;
    let before = capture(doc);
    doc.designmap.articles[i].members.remove(k);
    applied(
        Operation::RemoveArticleMember {
            article_id: article_id.to_string(),
            item: item.to_string(),
        },
        before,
    )
}

pub(super) fn apply_move_member(
    doc: &mut Document,
    article_id: &str,
    item: &str,
    index: u32,
) -> Result<AppliedOperation, OperationError> {
    let i = position(doc, article_id)?;
    let k = member_position(doc, i, item)?;
    let before = capture(doc);
    let members = &mut doc.designmap.articles[i].members;
    let moved = members.remove(k);
    let at = (index as usize).min(members.len());
    members.insert(at, moved);
    applied(
        Operation::MoveArticleMember {
            article_id: article_id.to_string(),
            item: item.to_string(),
            index,
        },
        before,
    )
}

pub(super) fn apply_restore(
    doc: &mut Document,
    state: &str,
) -> Result<AppliedOperation, OperationError> {
    let articles: Vec<Article> =
        paged_fmt::one_reader::from_text(state).map_err(|e| OperationError::InvalidParent {
            parent: NodeId::Document(String::new()),
            child_kind: format!("articles that do not read ({e})"),
        })?;
    let before = capture(doc);
    doc.designmap.articles = articles;
    Ok(AppliedOperation {
        op: Operation::RestoreArticles {
            state: state.to_string(),
        },
        inverse: Operation::RestoreArticles { state: before },
        invalidation: InvalidationHint::default(),
    })
}
