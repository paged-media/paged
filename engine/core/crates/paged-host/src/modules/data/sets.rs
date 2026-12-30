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

//! `applyDataSet` (data spec §9.9): the values a data set captured, written
//! where its variables are.

use std::collections::BTreeMap;

use data_core::BindingId;
use data_session::datamerge::PlacedAt;
use data_session::labels::oid_selector;
use serde_json::{json, Value};

use crate::data::live::{self, Live, Need};
use crate::modules::{failed, invalid, Answer};
use crate::DocSession;

/// Where the text of each variable is: its text variable, or the first
/// placeholder field of it.
fn fields(doc: &DocSession, live: &Live) -> Answer<BTreeMap<String, Value>> {
    let mut fields = BTreeMap::new();
    for field in super::template::placed(doc, live)? {
        match field.at {
            PlacedAt::Text { story, offset, .. } => {
                let at = json!({ "storyId": story, "offset": offset });
                fields.entry(field.binding).or_insert(at);
            }
            PlacedAt::Variable(id) => {
                let at = json!({ "storyId": id, "offset": 0, "variable": id });
                fields.insert(field.binding, at);
            }
        }
    }
    Ok(fields)
}

pub(super) fn apply(doc: &mut DocSession, name: &str) -> Answer<Value> {
    live::write(doc, Need::Records, |doc, live| {
        if !live.open.held.list("dataSet").iter().any(|set| set == name) {
            return Err(invalid(format!("no data set \"{name}\"")));
        }
        let applies = live.open.held.data.apply_data_set(name);
        let applies = applies.map_err(|e| invalid(e.to_string()))?;
        if applies.is_empty() {
            return Ok(json!({ "applied": 0, "skipped": {} }));
        }
        let facts = &live.open.held.facts;
        let frames = facts.image.iter().map(|(id, t)| (id, &t.element_id));
        let elements = facts.visibility.iter().map(|(id, t)| (id, &t.element_id));
        let hosts = facts
            .host_oids
            .iter()
            .map(|(id, oid)| (id, oid_selector(oid)));
        let lowered = json!({
            "kind": "dataSet",
            "applies": applies,
            "targets": {
                "fields": fields(doc, live)?,
                "frames": frames.collect::<BTreeMap<_, _>>(),
                "elements": elements.collect::<BTreeMap<_, _>>(),
            },
            "hosts": hosts.collect::<BTreeMap<_, _>>(),
        });
        let model = doc.model_mut().map_err(failed)?;
        let report = paged_merge::write_lowered(model, &lowered).map_err(failed)?;
        let written = report["written"].as_object();
        let written: Vec<String> = written
            .into_iter()
            .flatten()
            .map(|(id, _)| id.clone())
            .collect();
        let held = &mut live.open.held;
        if !written.is_empty() {
            held.saved.data_set = Some(name.to_string());
            // The set's value stands now in place of a text that was kept.
            for id in &written {
                let targets = &held.saved.targets;
                let shown = targets.stepped.get(id).or_else(|| targets.record.get(id));
                let shown = shown.copied().unwrap_or(0);
                held.data
                    .clear_override_at(&BindingId::from(id.as_str()), shown);
            }
        }
        Ok(json!({ "applied": written.len(), "skipped": report["skipped"] }))
    })
}
