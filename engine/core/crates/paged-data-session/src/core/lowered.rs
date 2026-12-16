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

//! A binding's content as the host's writers take it, and the reads that
//! lower it without a resolve. A resolve is the user's action: it re-links a
//! pinned or edited binding and stamps the result. A preview of a record, a
//! capture and a check only look, so they go through `read_*`, which leaves
//! every sync state as it is.

use super::*;

impl DataSession {
    /// Binding `id` at record `record`, lowered as
    /// [`resolve_lowered_at`](Self::resolve_lowered_at) lowers it, read: its
    /// sync state stays.
    pub fn read_lowered_at(
        &self,
        id: &BindingId,
        record: usize,
    ) -> Result<LoweredOutput, SessionError> {
        self.lowered(id, record, self.engine.resolve_content(id, record)?)
    }

    /// [`lower_barcode_at`](Self::lower_barcode_at), read.
    pub fn read_barcode_at(
        &self,
        id: &BindingId,
        record: usize,
        box_w_pt: f64,
        box_h_pt: f64,
    ) -> Result<LoweredBarcode, SessionError> {
        barcode_in(self.engine.resolve_content(id, record)?, box_w_pt, box_h_pt)
    }

    /// [`lower_record_flow`](Self::lower_record_flow), read.
    pub fn read_record_flow(
        &self,
        id: &BindingId,
        chain: Vec<FrameCapacity>,
        opts: FlowLayoutOpts,
    ) -> Result<PaginatedFlow, SessionError> {
        self.flow_over(id, self.engine.resolve_content(id, 0)?, &chain, &opts)
    }

    /// [`resolve_properties_at`](Self::resolve_properties_at), read.
    pub fn read_properties_at(
        &mut self,
        record: usize,
        with_visibility: bool,
        ids: Option<&[BindingId]>,
    ) -> Vec<PropertyApply> {
        self.properties_at(record, with_visibility, ids, |s, id, record| {
            s.read_lowered_at(id, record)
        })
    }

    /// Lower what binding `id` resolved to at record `record`.
    pub(super) fn lowered(
        &self,
        id: &BindingId,
        record: usize,
        resolved: Resolved,
    ) -> Result<LoweredOutput, SessionError> {
        match resolved {
            // An override's text where it stands (engine ADR 1387).
            Resolved::Variable(v) => Ok(LoweredOutput::Variable(
                match self.override_text(id, record) {
                    Some(text) => lower_variable(v.target, &text, false),
                    None => lower_variable(v.target, &v.display, v.hidden),
                },
            )),
            Resolved::Table(mut t) => {
                self.keep_in_table(id, &mut t);
                let opts = self.lower_opts_for(&t.region);
                Ok(LoweredOutput::Table(lower_table(
                    t.region, &t.headers, &t.rows, &opts,
                )))
            }
            Resolved::Image(img) => Ok(LoweredOutput::Image(lower_image(
                img.target,
                img.reference,
                img.fit,
                img.status,
            ))),
            // A barcode encodes + scales into a default 1-inch square box; the
            // bundle re-lowers with the bound frame's real geometry via
            // `lower_barcode_sized` (like the table's defaultPlacement → frame).
            Resolved::Barcode(rb) => Ok(LoweredOutput::Barcode(encode_barcode(
                &rb,
                DEFAULT_BARCODE_BOX_PT,
                DEFAULT_BARCODE_BOX_PT,
            )?)),
            // A record flow needs a frame chain to paginate against: use
            // `lower_record_flow`.
            Resolved::RecordFlow(_) => Err(SessionError::Decode(
                "record flow: call lower_record_flow(id, chain)".to_string(),
            )),
            Resolved::Visibility(v) => Ok(LoweredOutput::Visibility(lower_visibility(
                v.target, v.visible,
            ))),
            Resolved::Property(p) => Ok(LoweredOutput::Property(data_lower::lower_property(
                p.target, &p.path, p.outcome,
            ))),
        }
    }

    /// Paginate what record flow `id` resolved to over a frame chain.
    pub(super) fn flow_over(
        &self,
        id: &BindingId,
        resolved: Resolved,
        chain: &[FrameCapacity],
        opts: &FlowLayoutOpts,
    ) -> Result<PaginatedFlow, SessionError> {
        let Resolved::RecordFlow(mut rf) = resolved else {
            return Err(SessionError::Decode(
                "binding is not a record flow".to_string(),
            ));
        };
        self.keep_in_flow(id, &mut rf);
        Ok(paginate_flow(&to_flow_groups(&rf), chain, opts))
    }
}

/// A resolved barcode's symbol scaled to its frame's content box.
pub(super) fn barcode_in(
    resolved: Resolved,
    box_w_pt: f64,
    box_h_pt: f64,
) -> Result<LoweredBarcode, SessionError> {
    match resolved {
        Resolved::Barcode(rb) => encode_barcode(&rb, box_w_pt, box_h_pt),
        _ => Err(SessionError::Decode("binding is not a barcode".to_string())),
    }
}
