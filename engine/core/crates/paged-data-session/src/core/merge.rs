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

//! Data Merge (campaign Wave 5; engine ADR 1350): what a merge takes of a
//! query. The merge reads a query's result exactly as delivered (source
//! order, DM-2) and never goes through a binding's resolve, so it shares
//! nothing with the refresh path. The engine's `paged-merge` lays the
//! records out and writes them.

use data_core::{QueryId, RecordSet};

use super::{DataSession, SessionError};

impl DataSession {
    /// Plan an InDesign-style Data Merge of a query's result through a record
    /// template (`data_lower::merge`): records in the order the query
    /// delivered them, laid out Single Record or Multiple Records, field text
    /// verbatim. Errors when the query has no ingested result.
    pub fn plan_merge(
        &self,
        query_id: &QueryId,
        spec: &data_lower::merge::MergeSpec,
    ) -> Result<data_lower::merge::MergePlan, SessionError> {
        Ok(data_lower::merge::plan_merge(
            spec,
            self.merge_records(query_id)?,
        ))
    }

    /// The records a data merge of a query takes: its result as delivered,
    /// which the engine's merge (`paged.dataMerge({ records })`) lays out and
    /// writes. Errors when the query has no ingested result.
    pub fn merge_records(&self, query_id: &QueryId) -> Result<&RecordSet, SessionError> {
        self.engine.result(query_id).ok_or_else(|| {
            SessionError::Decode(format!("no result ingested for query '{query_id}'"))
        })
    }
}
