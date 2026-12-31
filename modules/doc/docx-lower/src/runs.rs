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

//! A paragraph's runs: which of them its lowering has, and those lowered.

use std::collections::BTreeSet;

use docx_core::Run;

use crate::ir::{LoweredParagraph, LoweredRun};
use crate::{len, Lowering, StyleCollection};

/// Which of a paragraph's runs its lowering has: those with text, and of a
/// merge field that was given an empty value its first run, so that it is
/// still a field, to be filled again. `of`: the merge field a run shows (its
/// occurrence) and the run's text.
pub fn kept_runs<R>(runs: &[R], of: impl Fn(&R) -> (Option<u32>, &str)) -> Vec<bool> {
    let shown: BTreeSet<u32> = runs
        .iter()
        .map(&of)
        .filter_map(|(field, text)| field.filter(|_| !text.is_empty()))
        .collect();
    let mut held = BTreeSet::new();
    let kept = |run: &R| match of(run) {
        (_, text) if !text.is_empty() => true,
        (Some(field), _) => !shown.contains(&field) && held.insert(field),
        _ => false,
    };
    runs.iter().map(kept).collect()
}

/// [`kept_runs`] of a paragraph as it was read.
pub fn kept_source_runs(runs: &[Run]) -> Vec<bool> {
    kept_runs(runs, |r| {
        (r.merge_field.as_ref().map(|f| f.occurrence), &r.text)
    })
}

/// A paragraph that shows no text.
pub(crate) fn textless(p: &LoweredParagraph) -> bool {
    p.runs.iter().all(|r| r.text.is_empty())
}

impl Lowering {
    /// The runs of a paragraph whose style is `style`, each with the leading
    /// of `leadings` its text asks for.
    pub(crate) fn lower_runs(
        &mut self,
        source: &[Run],
        style: Option<&str>,
        leadings: Vec<Option<f32>>,
    ) -> Vec<LoweredRun> {
        let mut runs: Vec<LoweredRun> = Vec::new();
        let mut leadings = leadings.into_iter();
        let kept = source.iter().zip(kept_source_runs(source));
        for (r, _) in kept.filter(|(_, kept)| *kept) {
            if r.text.is_empty() {
                runs.push(LoweredRun {
                    merge_field: r.merge_field.clone(),
                    ..LoweredRun::default()
                });
                continue;
            }
            let mut run = self.lower_run(r, style);
            if let Some(pt) = leadings.next().flatten() {
                run.char_style_id = Some(self.synthesize(
                    StyleCollection::Character,
                    run.char_style_id.take(),
                    vec![len("characterLeading", pt)],
                ));
                if let Some(f) = run.format_change.as_mut() {
                    f.before_char_style_id = Some(self.synthesize(
                        StyleCollection::Character,
                        f.before_char_style_id.take(),
                        vec![len("characterLeading", pt)],
                    ));
                }
            }
            runs.push(run);
        }
        runs
    }
}
