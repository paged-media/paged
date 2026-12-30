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

//! A document's data between two calls (engine ADR 1541): read once, its
//! files imported and its queries run when a call needs records, and read
//! again when the document names another state of it (an undo does).

use std::collections::BTreeMap;

use data_session::held::Trouble;
use paged_merge::MergeTemplate;

use super::held::{part, Document, Open, State};
use super::{clock_day, Result, Session};
use crate::modules::{failed, Answer};

pub(crate) struct Live {
    pub open: Open,
    pub today: i32,
    /// What of its files and queries could not be read, once they are.
    loaded: Option<Vec<Trouble>>,
    /// The template each merge consumed, by the merge's name.
    pub consumed: BTreeMap<String, MergeTemplate>,
}

fn take(doc: &mut Session) -> Result<Live> {
    let today = clock_day();
    let state = State::of(doc)?;
    let held = doc.modules.remove::<Live>();
    let consumed = match held {
        Some(live) if live.today == today && live.open.state == state => return Ok(live),
        Some(live) => live.consumed,
        None => BTreeMap::new(),
    };
    let open = Document::of(doc, state)?.open(doc, today)?;
    Ok(Live {
        open,
        today,
        loaded: None,
        consumed,
    })
}

impl Live {
    /// Import the files the document has and run its queries, unless that is
    /// done.
    fn load(&mut self, doc: &Session) -> Result<()> {
        if self.loaded.is_none() {
            let model = doc.model()?;
            let held = &mut self.open.held;
            let mut troubles = held.import_stored(&|path| part(model, path), &[]);
            troubles.extend(held.refresh());
            self.loaded = Some(troubles);
        }
        Ok(())
    }

    /// The recipe changed: run its queries again where they have run.
    pub fn changed(&mut self) {
        if self.loaded.is_some() {
            self.refresh();
        }
    }

    /// Run the queries again; what did not run, or was not read before.
    pub fn refresh(&mut self) -> &[Trouble] {
        let ran = self.open.held.refresh();
        let known = self.loaded.get_or_insert_default();
        known.retain(|t| self.open.held.saved.data.iter().any(|f| f.source == t.at));
        known.extend(ran);
        known
    }
}

/// What a call needs of the data.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Need {
    /// What is defined.
    Recipe,
    /// The records of its queries too.
    Records,
}

/// Work with the document's data, which stays as it is.
pub(crate) fn read<T>(
    doc: &mut Session,
    need: Need,
    ask: impl FnOnce(&mut Session, &mut Live) -> Answer<T>,
) -> Answer<T> {
    let mut live = take(doc).map_err(failed)?;
    if need == Need::Records {
        live.load(doc).map_err(failed)?;
    }
    let answer = ask(doc, &mut live);
    doc.modules.insert(live);
    answer
}

/// Change the document's data and write it into the document. What is
/// refused changes nothing: the caller takes the document back.
pub(crate) fn write<T>(
    doc: &mut Session,
    need: Need,
    change: impl FnOnce(&mut Session, &mut Live) -> Answer<T>,
) -> Answer<T> {
    let mut live = take(doc).map_err(failed)?;
    if need == Need::Records {
        live.load(doc).map_err(failed)?;
    }
    let value = change(doc, &mut live)?;
    live.open.keep(doc, true).map_err(failed)?;
    doc.modules.insert(live);
    Ok(value)
}
