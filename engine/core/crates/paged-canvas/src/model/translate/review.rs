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

//! Review: tracked changes, comments and their threads, and the people who
//! wrote them.

use super::*;

impl CanvasModel {
    pub(super) fn translate_review(&self, mutation: &Mutation) -> Option<paged_mutate::Operation> {
        use paged_mutate::Operation;
        match mutation {
            Mutation::AcceptTrackedChange { story_id, offset } => {
                Some(Operation::AcceptTrackedChange {
                    story_id: story_id.clone(),
                    offset: *offset,
                })
            }
            Mutation::RejectTrackedChange { story_id, offset } => {
                Some(Operation::RejectTrackedChange {
                    story_id: story_id.clone(),
                    offset: *offset,
                })
            }
            // Engine ADR 1040 — tracked changes recorded and resolved.
            Mutation::RecordChange {
                story_id,
                start,
                end,
                cell,
                paragraph,
                change,
            } => Some(Operation::RecordChange {
                story_id: story_id.clone(),
                cell: cell.as_ref().map(|c| paged_mutate::operation::CellAddr {
                    table_id: c.table_id.clone(),
                    row: c.row,
                    col: c.col,
                }),
                start: *start,
                end: *end,
                paragraph: *paragraph,
                change: paged_mutate::ChangeSpec {
                    // The engine names a new change before it applies, so
                    // the redo of an undone record lands on the same id.
                    id: change.id.clone().or_else(|| {
                        (!matches!(
                            change.kind,
                            paged_mutate::ChangeSpecKind::Insert
                                | paged_mutate::ChangeSpecKind::Delete
                        ))
                        .then(|| paged_mutate::next_change_id(&self.scene))
                    }),
                    ..change.clone()
                },
            }),
            Mutation::AcceptChange {
                story_id,
                id,
                author,
            } => Some(Operation::AcceptChange {
                story_id: story_id.clone(),
                id: id.clone(),
                author: author.clone(),
            }),
            Mutation::RejectChange {
                story_id,
                id,
                author,
            } => Some(Operation::RejectChange {
                story_id: story_id.clone(),
                id: id.clone(),
                author: author.clone(),
            }),
            // Engine ADR 1020 — comments.
            Mutation::InsertComment {
                story_id,
                start,
                end,
                cell,
                comment,
            } => Some(Operation::InsertComment {
                story_id: story_id.clone(),
                cell: cell.as_ref().map(|c| paged_mutate::operation::CellAddr {
                    table_id: c.table_id.clone(),
                    row: c.row,
                    col: c.col,
                }),
                start: *start,
                end: *end,
                comment: paged_mutate::CommentSpec {
                    id: comment
                        .id
                        .clone()
                        .or_else(|| Some(paged_mutate::next_comment_id(&self.scene))),
                    // A comment inserted on a range is a thread's root.
                    parent_id: None,
                    ..comment.clone()
                },
            }),
            Mutation::ReplyComment { parent_id, comment } => {
                // A reply into a document thread (engine ADR 1055): the thread
                // is the parent's, whichever comment of it was replied to.
                if let Some((ti, _)) = paged_mutate::thread_comment(&self.scene, parent_id) {
                    return Some(Operation::ReplyCommentThread {
                        thread_id: self.scene.comment_threads[ti].id.clone(),
                        comment: paged_mutate::CommentSpec {
                            id: comment.id.clone(),
                            parent_id: None,
                            ..comment.clone()
                        },
                    });
                }
                let story_id = paged_mutate::comment_story(&self.scene, parent_id)?;
                // A reply to a reply joins its thread's root, as Word's do.
                let root = self
                    .scene
                    .stories
                    .iter()
                    .flat_map(|s| s.story.comments.iter())
                    .find(|c| &c.id == parent_id)
                    .and_then(|c| c.parent.clone())
                    .unwrap_or_else(|| parent_id.clone());
                Some(Operation::InsertComment {
                    story_id,
                    cell: None,
                    start: 0,
                    end: 0,
                    comment: paged_mutate::CommentSpec {
                        id: comment
                            .id
                            .clone()
                            .or_else(|| Some(paged_mutate::next_comment_id(&self.scene))),
                        parent_id: Some(root),
                        ..comment.clone()
                    },
                })
            }
            Mutation::InsertCommentThread {
                anchor,
                thread_kind,
                comment,
            } => Some(Operation::InsertCommentThread {
                anchor: anchor.clone(),
                thread_kind: thread_kind.clone(),
                comment: paged_mutate::CommentSpec {
                    id: comment
                        .id
                        .clone()
                        .or_else(|| Some(paged_mutate::next_comment_id(&self.scene))),
                    parent_id: None,
                    ..comment.clone()
                },
            }),
            Mutation::SetCommentAnchor { thread_id, anchor } => Some(Operation::SetCommentAnchor {
                thread_id: thread_id.clone(),
                anchor: anchor.clone(),
            }),
            Mutation::SetPerson { person } => Some(Operation::SetPerson {
                person: person.clone(),
            }),
            Mutation::ResolveComment {
                comment_id,
                resolved,
            } => Some(Operation::ResolveComment {
                comment_id: comment_id.clone(),
                resolved: *resolved,
            }),
            Mutation::DeleteComment { comment_id } => Some(Operation::DeleteComment {
                comment_id: comment_id.clone(),
            }),
            Mutation::EditComment {
                comment_id,
                text,
                date,
            } => Some(Operation::EditComment {
                comment_id: comment_id.clone(),
                text: text.clone(),
                date: date.clone(),
            }),
            _ => None,
        }
    }
}
