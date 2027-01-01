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

//! The workbook's threaded comments and the document's comment threads, kept
//! together (sheet ADR 528) natively as the editor's sheet module keeps them.
//!
//! The document gets a workbook's threads with the cells it shows. What is
//! then said in the document (a reply, an edit, a thread started on a cell)
//! goes to the workbook with its next write, and at the latest when the
//! document or the workbook is written to a file.

use paged_canvas::channel::{CommentSummary, Mutation};
use paged_canvas::CanvasModel;
use paged_wire::ElementId;
use sheet_file::page::binding::Binding;
use sheet_file::page::threads::{moved, said, Agreed, Frame, Row, Settled, Threads};
use sheet_file::session::SheetSession;

use super::{clock_ms, engine, live, place, Workbook};
use crate::error::Result;
use crate::session::{DocSession, Notice};

/// What the document and its workbook last agreed on.
#[derive(Default)]
struct Known(Agreed);

/// The document's comment threads.
fn rows(model: &CanvasModel) -> Vec<Row> {
    if model.scene().comment_threads.is_empty() {
        return Vec::new();
    }
    let threads = model.comments().into_iter();
    let row = |c: CommentSummary| Row {
        id: c.id,
        parent_id: c.parent_id,
        author: c.author,
        initials: c.initials,
        date: c.date,
        text: c.text,
        resolved: c.resolved,
        person: c.person,
        orphaned: c.orphaned,
        anchor: c.anchor,
        source: c.source,
    };
    threads.filter(|c| c.thread_id.is_some()).map(row).collect()
}

/// The frames that show cells of the workbook.
fn frames(model: &CanvasModel, session: &SheetSession) -> Vec<Frame> {
    let bound = place::stamped(model).into_iter();
    bound
        .filter_map(|item| match item.element {
            ElementId::TextFrame(id) => {
                let binding = Binding::parse(&item.value).filter(|b| session.is_shown_by(b))?;
                Some(Frame::new(id, &binding))
            }
            _ => None,
        })
        .collect()
}

/// A document was opened: what its threads say is what its workbook says.
pub(crate) fn opened(doc: &mut DocSession) -> Result<()> {
    let agreed = said(&rows(doc.model()?));
    doc.modules.insert(Known(agreed));
    Ok(())
}

/// The two agree now.
pub(super) fn agree(doc: &mut DocSession, session: &SheetSession) -> Result<()> {
    let agreed = session.agreed_threads(&rows(doc.model()?));
    doc.modules.insert(Known(agreed));
    Ok(())
}

/// Write to the workbook what the document's threads say; what the document
/// has to take is the answer.
fn settle_in(session: &mut SheetSession, model: &CanvasModel, agreed: Agreed) -> Settled {
    let rows = rows(model);
    if rows.is_empty() && agreed.is_empty() && !session.has_threads() {
        return Settled::default();
    }
    let now = clock_ms();
    let frames = frames(model, session);
    session.settle_threads(&Threads {
        rows,
        agreed,
        frames,
        now,
        seed: now as u64 as u32,
    })
}

fn known(doc: &DocSession) -> Agreed {
    let known = doc.modules.get::<Known>();
    known.map(|k| k.0.clone()).unwrap_or_default()
}

/// [`settle_in`] for the workbook of `doc`; whether the workbook changed.
pub(super) fn follow(
    doc: &mut DocSession,
    session: &mut SheetSession,
) -> Result<(Vec<Mutation>, bool)> {
    let settled = settle_in(session, doc.model()?, known(doc));
    for message in settled.refused {
        doc.notice(Notice::FileLoss {
            format: "xlsx",
            message: format!("the workbook did not take a comment: {message}"),
        });
    }
    Ok((settled.ops, settled.changed))
}

/// The threads of a workbook that `model` just took in, `agreed` with the one
/// it had before.
fn take_in(book: &mut Workbook, settled: Settled) -> Result<Option<Mutation>> {
    if settled.changed {
        book.bytes = book.session.save_xlsx().map_err(engine)?;
    }
    let ops = settled.ops;
    Ok((!ops.is_empty()).then_some(Mutation::Batch { ops, label: None }))
}

/// The threads of the workbook a new document is made from.
pub(super) fn first(book: &mut Workbook, model: &CanvasModel) -> Result<Option<Mutation>> {
    let settled = settle_in(&mut book.session, model, Agreed::new());
    take_in(book, settled)
}

/// The threads of a workbook `doc` takes in place of its own.
pub(super) fn replaced(book: &mut Workbook, doc: &DocSession) -> Result<Option<Mutation>> {
    let settled = settle_in(&mut book.session, doc.model()?, known(doc));
    take_in(book, settled)
}

/// Bring the two together, where the document's threads say something else
/// than when they last agreed: before a file is written that holds both. A
/// document that refuses is written as it is, which is said.
pub(crate) fn settle(doc: &mut DocSession) -> Result<()> {
    let model = doc.model()?;
    if super::parts::base(model).is_none() || !moved(&rows(model), &known(doc)) {
        return Ok(());
    }
    if let Err(e) = live::settle(doc) {
        doc.notice(Notice::FileLoss {
            format: "xlsx",
            message: format!("the workbook does not have the document's new comments: {e}"),
        });
    }
    Ok(())
}
