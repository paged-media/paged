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

//! The text variable instances in a story part that is patched: the runs
//! the model added since the part was written, and the result stored with
//! each instance the part has.
//!
//! `ResultText` is the value the document last composed. A variable given
//! another value re-bakes its runs in the model, so an instance the part
//! already had must be written with the run's text: passed through as it
//! stood, the package said one value in the definition and another in the
//! text. An instance whose run still says what the part says is written
//! byte for byte.

use idml_import::{CharacterRun, Paragraph};
use quick_xml::events::BytesStart;

use crate::rewrite::{attr_value, patch_start, Patch};

/// Text variable instances the MODEL added since the part was written
/// (`InsertField` with a text variable), as `(paragraph address, run
/// index)` over the story-level paragraphs.
///
/// The parser makes each `<TextVariableInstance>` a run of its own, so a
/// model run tagged `text_variable` is either one of the source's
/// instances or new. Walking a paragraph's variable runs against the
/// source paragraph's, in order, the ones that do not line up are new.
/// They have no source element: the writer emits each as a range of its
/// own (see `resolve_run_skipping_new` and `split_tail`), and the
/// source ranges around them keep resolving to the right model runs.
pub(crate) fn new_variable_runs(
    model: &[Paragraph],
    source: &[Paragraph],
    align: &[Option<usize>],
) -> NewRuns {
    let mut out = NewRuns::new();
    for (i, sp) in source.iter().enumerate() {
        let Some(mp) = align.get(i).copied().flatten().and_then(|j| model.get(j)) else {
            continue;
        };
        let src: Vec<&str> = Some(sp)
            .map(|sp| {
                sp.runs
                    .iter()
                    .filter_map(|r| r.text_variable.as_deref())
                    .collect()
            })
            .unwrap_or_default();
        let mut k = 0usize;
        for (ri, r) in mp.runs.iter().enumerate() {
            let Some(id) = r.text_variable.as_deref() else {
                continue;
            };
            if src.get(k) == Some(&id) {
                k += 1;
            } else {
                out.insert((mp as *const Paragraph as usize, ri));
            }
        }
    }
    out
}

pub(crate) type NewRuns = std::collections::HashSet<(usize, usize)>;

pub(crate) fn is_new_run(new_runs: &NewRuns, para: Option<&Paragraph>, i: usize) -> bool {
    para.is_some_and(|p| new_runs.contains(&(p as *const Paragraph as usize, i)))
}

/// The instance `e` of the open range with the result its model run holds.
/// `first` is the model index of the range's first run; `nth` counts the
/// instances the range has shown, as the parser gives each a run.
pub(crate) fn patch_instance(
    e: &BytesStart,
    para: Option<&Paragraph>,
    first: Option<usize>,
    nth: &mut usize,
    new_runs: &NewRuns,
) -> Result<BytesStart<'static>, quick_xml::Error> {
    let verbatim = || Ok(e.clone().into_owned());
    let Some(id) = attr_value(e, b"AssociatedTextVariable") else {
        return verbatim();
    };
    let at = std::mem::replace(nth, *nth + 1);
    let run: Option<&CharacterRun> = para.zip(first).and_then(|(p, first)| {
        p.runs
            .iter()
            .enumerate()
            .skip(first)
            .filter(|(i, r)| r.text_variable.is_some() && !is_new_run(new_runs, para, *i))
            .map(|(_, r)| r)
            .nth(at)
    });
    let Some(run) = run.filter(|r| r.text_variable.as_deref() == Some(id.as_str())) else {
        return verbatim();
    };
    if attr_value(e, b"ResultText").unwrap_or_default() == run.text {
        return verbatim();
    }
    patch_start(
        e,
        |key, _| (key == b"ResultText").then(|| Patch::Set(run.text.clone())),
        &[("ResultText", run.text.clone())],
    )
}
