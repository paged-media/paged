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

//! The document's workbook between two calls (engine ADR 1540): read once,
//! and written as a stored version, with everything on the pages that shows
//! it, as one step of the document.

use paged_canvas::channel::{
    HostObjectError, MainToWorkerKind, MintedElement, Mutation, WorkerToMainKind,
};
use sheet_file::objects::{version, Book, Refusal, Written};
use sheet_file::session::SheetSession;

use super::{parts, refresh, threads, Workbook};
use crate::error::{Error, Result};
use crate::modules::{failed, refused, Answer};
use crate::session::DocSession;

pub(crate) const NO_WORKBOOK_OPEN: &str = "no workbook is open";

/// The document's workbook as it was last read or written.
pub(crate) struct Live {
    pub(super) book: Workbook,
    data_source: Option<String>,
    /// The label the document had.
    label: Option<String>,
    /// The stored version the workbook is, where that is known.
    version: Option<String>,
    /// `workbook.xlsx` as it was.
    base: Vec<u8>,
}

impl Live {
    pub fn session(&mut self) -> &mut SheetSession {
        &mut self.book.session
    }

    /// What the host knows of the workbook and the workbook does not.
    pub fn book(&self) -> Book {
        Book {
            name: self.book.name.clone(),
            version: self.label.clone(),
            data_source: self.data_source.clone(),
        }
    }
}

/// The document's workbook, if it keeps one: the one of the last call while
/// the document names the same version of the same workbook. An undo names
/// another.
fn take(doc: &mut DocSession) -> Result<Option<Live>> {
    let held = doc.modules.remove::<Live>();
    let model = doc.model()?;
    let Some(base) = parts::base(model) else {
        return Ok(None);
    };
    let label = parts::label(model);
    if let Some(live) = held.filter(|l| l.label == label && l.base == base) {
        return Ok(Some(live));
    }
    let base = base.to_vec();
    let data_source = parts::data_source(model);
    let book = Workbook::of(model)?;
    Ok(book.map(|(book, version)| Live {
        book,
        data_source,
        label,
        version,
        base,
    }))
}

/// Work with the document's workbook, which stays as it is; `None` for a
/// document without one.
pub(crate) fn read<T>(
    doc: &mut DocSession,
    ask: impl FnOnce(&mut DocSession, &mut Live) -> Answer<T>,
) -> Answer<Option<T>> {
    let Some(mut live) = take(doc).map_err(failed)? else {
        return Ok(None);
    };
    let answer = ask(doc, &mut live);
    doc.modules.insert(live);
    answer.map(Some)
}

/// What a write did.
pub(crate) struct Done {
    pub written: Written,
    /// How many placed copies of charts went with them.
    pub copies: usize,
}

/// Change the document's workbook. A change that leaves it as it was writes
/// nothing; any other is stored as a version the document names, and what the
/// pages show of the workbook follows.
///
/// The caller makes one undo step of all it writes, and takes it back when
/// this fails.
pub(crate) fn write<T>(
    doc: &mut DocSession,
    change: impl FnOnce(&mut SheetSession) -> std::result::Result<(T, Written), Refusal>,
) -> Answer<(T, Done)> {
    let live = take(doc).map_err(failed)?;
    let mut live = live.ok_or_else(|| failed(NO_WORKBOOK_OPEN))?;
    let before = match &live.version {
        Some(hash) => hash.clone(),
        None => save(&mut live)?.hash,
    };
    let page = refresh::Page::read(doc.model().map_err(failed)?, &mut live.book.session);
    let (value, written) = match change(&mut live.book.session) {
        Ok(done) => done,
        Err(refusal) => {
            // One that is half written is read again.
            if !refusal.half_done {
                doc.modules.insert(live);
            }
            return Err(self::refusal(refusal));
        }
    };
    if let Some(name) = &written.name {
        live.book.name.clone_from(name);
    }
    let (comments, _) = threads::follow(doc, live.session()).map_err(failed)?;
    let now = save(&mut live)?;
    let mut done = Done { written, copies: 0 };
    if now.hash == before {
        live.version = Some(before);
        doc.modules.insert(live);
        return Ok((value, done));
    }
    let follow = || -> Result<()> {
        parts::store(doc.model_mut()?, &now)?;
        let (removed, copies) = page.without_charts(&done.written.deleted_charts);
        done.copies = copies;
        let label = parts::name_version(doc.model()?, &now.hash);
        mutate(
            doc,
            removed.into_iter().chain(comments).chain([label]).collect(),
        )?;
        page.refresh(doc, &live.book.session, &done.written)?;
        threads::agree(doc, &live.book.session)
    };
    follow().map_err(failed)?;
    live.label = Some(now.hash.clone());
    live.version = Some(now.hash);
    doc.modules.insert(live);
    Ok((value, done))
}

/// Bring the workbook's threaded comments and the document's together, as one
/// step of the document.
pub(super) fn settle(doc: &mut DocSession) -> Result<()> {
    let Some(mut live) = take(doc)? else {
        return Ok(());
    };
    let mark = doc.model()?.last_applied_seq();
    let done = settle_with(doc, &mut live);
    match done {
        Ok(()) => {
            doc.modules.insert(live);
            doc.group_since(mark)
        }
        Err(e) => {
            doc.take_back(mark);
            Err(e)
        }
    }
}

/// [`settle`] while the workbook is at hand.
pub(super) fn settle_with(doc: &mut DocSession, live: &mut Live) -> Result<()> {
    let (mut ops, changed) = threads::follow(doc, live.session())?;
    if changed {
        let now = save(live).map_err(|e| Error::engine(e.reason))?;
        parts::store(doc.model_mut()?, &now)?;
        ops.push(parts::name_version(doc.model()?, &now.hash));
        live.label = Some(now.hash.clone());
        live.version = Some(now.hash);
    }
    if !ops.is_empty() {
        mutate(doc, ops)?;
    }
    threads::agree(doc, &live.book.session)
}

fn save(live: &mut Live) -> Answer<version::Version> {
    let Workbook { session, name, .. } = &mut live.book;
    version::save(session, name).map_err(refusal)
}

/// The workbook's refusal as the registry answers it.
pub(crate) fn refusal(r: Refusal) -> HostObjectError {
    refused(r.code, r.reason)
}

/// Apply `ops` together; answers what they made.
pub(crate) fn mutate(doc: &mut DocSession, ops: Vec<Mutation>) -> Result<Vec<MintedElement>> {
    let batch = Mutation::Batch { ops, label: None };
    match doc.send(MainToWorkerKind::Mutate(batch))? {
        WorkerToMainKind::MutationApplied { minted, .. } => Ok(minted),
        WorkerToMainKind::MutationFailed { error } => Err(Error::engine(error.to_string())),
        other => Err(Error::engine(format!("the engine answered {other:?}"))),
    }
}
