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

//! Applying a document's bindings at one record (core ADR 1014): what `paged
//! data apply` does and a script's `doc.dataApply(options)` reaches. Each
//! per-record binding resolves where its key says (engine ADR 1381), at the
//! evaluation date and locale the caller names.

use std::collections::BTreeMap;

use data_core::Locale;
use data_session::core::keys::Placement;
use data_session::core::overrides::OverrideState;
use data_session::held::Held;
use data_session::saved::TableIn;

use super::*;

/// The day `TODAY()` evaluates to: `given` (`YYYY-MM-DD`), else the clock's
/// ([`clock_day`]).
pub fn evaluation_day(given: Option<&str>) -> Result<i32> {
    match given {
        Some(date) => data_core::temporal::parse_iso_date(date.trim())
            .ok_or_else(|| anyhow!("{date:?} is not a date: give YYYY-MM-DD")),
        None => Ok(clock_day()),
    }
}

/// A day serial as `YYYY-MM-DD`.
fn iso_day(day: i32) -> String {
    let (y, m, d) = data_core::temporal::civil_from_days(day);
    format!("{y:04}-{m:02}-{d:02}")
}

/// One apply's inputs besides the document.
pub struct ApplyRun<'a> {
    /// The record (0-based) every per-record binding resolves at. `None`:
    /// each resolves at the record it was placed at, by its key (PM-0023),
    /// else at record 0.
    pub record: Option<usize>,
    /// The record every per-record binding over a query with these fields
    /// resolves at, by its key (field → value, typed as the query types
    /// the field). Wins over `record`.
    pub key: Option<BTreeMap<String, Value>>,
    /// Only look at `record`: each binding keeps the record it is placed at,
    /// and the next apply shows that again. What shows every record (a
    /// table, a record flow, a repeat) stays as it is.
    pub look: bool,
    /// With `look`: the query the document then says it stands at `record`
    /// of.
    pub stands_at: Option<&'a str>,
    /// The bindings to apply; every one without it.
    pub only: Option<&'a [String]>,
    /// The day `TODAY()` evaluates to (days since 1970-01-01): the caller's
    /// date, or the one its surface read from the clock ([`evaluation_day`]).
    pub today: i32,
    /// The locale values are formatted in (`de-AT`), for every binding
    /// without one of its own; `None`: `en`.
    pub locale: Option<String>,
    /// The sources' files.
    pub sources: Vec<RunSource>,
    /// Reads an image binding's local path.
    pub read_image: &'a mut ReadImage<'a>,
    /// Fetches a remote image from a consented origin.
    pub fetch: &'a dyn Fetch,
    /// Whether the document is a `.paged` container (it carries the
    /// pictures its asset columns fetched; an IDML carries none).
    pub container: bool,
}

/// Resolve the document's bindings at one record and write their values
/// (core ADR 1014): what `paged data apply` does and a script's
/// `doc.dataApply(options)` reaches. Answers the report: `{record, applied,
/// queries, missingSources, failed}` (`failed` names each binding that
/// failed, with why). Everything it writes is one undo step, and an apply
/// that stops on an error takes back what it wrote (PM-0023, engine ADR
/// 1383): nothing partial stays.
pub fn apply(session: &mut Session, run: &mut ApplyRun<'_>) -> Result<Value> {
    let mark = session.model_mut()?.last_applied_seq();
    match write(session, run) {
        Ok(report) => {
            session.group_since(mark)?;
            Ok(report)
        }
        Err(e) => {
            session.take_back(mark);
            Err(e)
        }
    }
}

/// What withholds the output of a strict run (engine ADR 1383): the data
/// run's findings (engine ADR 1384, `paged_preflight::data`), each binding
/// that failed or cannot be written headless, each query that did not run and
/// each source not given. Empty: the report holds nothing a published
/// document must not carry.
pub fn problems(report: &Value) -> Vec<String> {
    paged_preflight::data::data_findings(report)
        .into_iter()
        .map(|f| f.message)
        .collect()
}

/// A document's recipe loaded for a run: its data session with the run's
/// sources imported and its queries run.
pub(super) struct Loaded {
    pub(super) open: held::Open,
    /// The sources the recipe asks for that the run did not give.
    missing: Vec<String>,
    /// The queries that did not run.
    report: Vec<Value>,
    /// How many records each query that ran has.
    counts: serde_json::Map<String, Value>,
}

/// The document's recipe and a data session over it with the run's
/// sources, its queries run. `bindings`: refuse a recipe that binds nothing
/// (an apply); a composition reads records only.
pub(super) fn load(
    session: &mut Session,
    run: &mut ApplyRun<'_>,
    bindings: bool,
) -> Result<Loaded> {
    let document = held::Document::read(session)?;
    carried::complete(session, &document, run)?;
    let mut open = document.open(session, run.today)?;
    let payload = open.held.data.payload();
    if bindings
        && payload.bindings.is_empty()
        && payload.layouts.is_empty()
        && payload.catalogue.runs.is_empty()
    {
        bail!("no bindings (no {DATA_LABEL_KEY} label in the document)");
    }
    if let Some(tag) = &run.locale {
        open.held.data.set_locale(
            Locale::from_tag(tag)
                .ok_or_else(|| anyhow!("the data language has no locale {tag:?}"))?,
        );
    }

    let declared = open.recipe.payload["sources"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    for given in &run.sources {
        let source = declared
            .iter()
            .find(|s| s.get("id").and_then(Value::as_str) == Some(given.id.as_str()))
            .ok_or_else(|| anyhow!("the document has no source {:?}", given.id))?;
        given.import(&mut open.held, source)?;
    }
    let missing: Vec<String> = sources_to_relink(&open.recipe.payload)
        .into_iter()
        .filter(|s| !run.sources.iter().any(|given| given.id == s.id))
        .map(|s| s.id)
        .collect();

    let mut report: Vec<Value> = Vec::new();
    // How many records each query that ran has: a check over every record
    // reads it (engine ADR 1384).
    let mut counts = serde_json::Map::new();
    for q in open.held.data.refresh_queries() {
        match &q.outcome {
            Err(message) => report.push(
                json!({ "query": q.query.to_string(), "outcome": "failed", "message": message }),
            ),
            Ok(rows) => {
                counts.insert(q.query.to_string(), json!(rows));
            }
        }
    }

    Ok(Loaded {
        open,
        missing,
        report,
        counts,
    })
}

fn write(session: &mut Session, run: &mut ApplyRun<'_>) -> Result<Value> {
    let Loaded {
        mut open,
        missing,
        report,
        counts,
    } = load(session, run, true)?;
    let recipe = open.recipe.clone();
    let Held {
        data,
        saved,
        facts: on,
        ..
    } = &mut open.held;

    // Where each per-record binding resolves (PM-0023): at the run's key or
    // record when it names one, else at the record it was placed at, found
    // by its key wherever the data has moved it, else at record 0. A key
    // that is gone or names several records leaves its binding unwritten
    // and says so: no neighbour stands in for it.
    let defs: Vec<(BindingId, Binding)> = data
        .payload()
        .bindings
        .into_iter()
        .filter(|d| {
            let named = |only: &[String]| only.iter().any(|id| id == d.id.as_str());
            run.only.is_none_or(named)
        })
        .map(|d| (d.id, d.binding))
        .collect();
    let places = placements(data, &saved.targets.record, &defs, run)?;

    // Property and visibility bindings: one resolve per record they read.
    let mut applied = Vec::new();
    let mut by_record: BTreeMap<usize, Vec<BindingId>> = BTreeMap::new();
    for (id, binding) in &defs {
        if !matches!(
            binding,
            Binding::Property { .. } | Binding::Visibility { .. }
        ) {
            continue;
        }
        match places.get(id.as_str()) {
            Some(Placement::Unresolved { reason, cause }) => {
                applied.push(Applied::unresolved(id.as_str(), reason, *cause))
            }
            Some(Placement::At { record, .. }) => {
                by_record.entry(*record).or_default().push(id.clone())
            }
            None => by_record.entry(0).or_default().push(id.clone()),
        }
    }
    // Every record's property writes in one batch, one undo step.
    let mut properties = Vec::new();
    for (record, ids) in &by_record {
        properties.extend(data.resolve_properties_at(*record, true, Some(ids.as_slice())));
    }
    applied.extend(apply_properties(session, &properties));
    let facts = &recipe.facts;
    let mut doc_assets = DocumentAssets::of(run.container);
    let mut rules = Vec::new();
    // A table reads the whole result: the record does not matter to it.
    let whole = run.record.unwrap_or(0);
    for (id, binding) in &defs {
        // Written above: `resolve_properties_at` resolves a visibility
        // binding as the `elementVisible` property it is (ADR 558 §4).
        if matches!(
            binding,
            Binding::Property { .. } | Binding::Visibility { .. }
        ) {
            continue;
        }
        let whole_result = matches!(
            binding,
            Binding::Table { .. } | Binding::Rule { .. } | Binding::RecordFlow { .. }
        );
        if run.look && whole_result {
            continue;
        }
        let lowered = matches!(
            binding,
            Binding::Table { .. }
                | Binding::Image { .. }
                | Binding::Barcode { .. }
                | Binding::Rule { .. }
                | Binding::RecordFlow { .. }
        );
        if let Some(kept) = lowered.then(|| kept_by_sync(data, id)).flatten() {
            applied.push(kept);
            continue;
        }
        let record = match places.get(id.as_str()) {
            Some(Placement::Unresolved { reason, cause }) => {
                applied.push(Applied::unresolved(id.as_str(), reason, *cause));
                continue;
            }
            Some(Placement::At { record, .. }) => *record,
            None => whole,
        };
        match binding {
            Binding::Property { .. } | Binding::Visibility { .. } => {}
            Binding::Table { .. } => applied.push(apply_table(session, data, id, record, facts)),
            Binding::Image { .. } => applied.push(apply_image(
                session,
                data,
                (id, binding),
                record,
                facts,
                &mut *run.read_image,
                run.fetch,
                &mut doc_assets,
            )),
            Binding::Barcode { .. } => {
                applied.push(apply_barcode(session, data, id, record, facts))
            }
            // After everything else: a rule styles content (a table's cells)
            // that this apply may just have replaced.
            Binding::Rule { .. } => rules.push(id),
            // Places every record, so `--record` does not restrict it.
            Binding::RecordFlow { .. } => applied.push(apply_record_flow(session, data, id, facts)),
            Binding::Variable { .. } => {
                // Engine ADR 1387: kept text whose data changed since it was
                // kept is reviewed, not written over.
                if let Some(OverrideState::Conflict { source, now, .. }) =
                    data.override_state(id, record)
                {
                    let mut row = Applied::new(id.as_str(), "failed").because(format!(
                        "the data changed since this text was kept (it was {:?}, it is {:?}): review it",
                        source.unwrap_or_default(),
                        now.unwrap_or_default()
                    ));
                    row.code = Some("overrideConflict");
                    applied.push(row);
                    continue;
                }
                match data.resolve_lowered_at(id, record) {
                    Ok(LoweredOutput::Variable(v)) => applied.push(apply_variable(
                        session,
                        id.as_str(),
                        &v.target.to_string(),
                        &v.text,
                    )),
                    Ok(_) => {
                        applied.push(Applied::new(id.as_str(), "failed").because("not a variable"))
                    }
                    Err(e) => {
                        applied.push(Applied::new(id.as_str(), "failed").because(e.to_string()))
                    }
                }
            }
        }
    }
    for id in rules {
        applied.push(apply_rule(session, data, id, facts));
    }

    // Each row names the record it resolved at; a binding written at a
    // record keeps that record's key (or, at a record of a query that
    // declares no key, no longer keeps one), for the next apply to find it
    // again.
    for row in &mut applied {
        let Some(Placement::At { record, key }) = places.get(row.binding.as_str()) else {
            continue;
        };
        row.record = Some(*record);
        row.key = key.as_ref().map(ToString::to_string);
        if row.outcome != "written" {
            continue;
        }
        let targets = &mut saved.targets;
        if run.look {
            // Its own record is where it is without having been stepped.
            let own = targets.record.get(&row.binding).copied();
            match *record == own.unwrap_or(0) {
                true => targets.stepped.remove(&row.binding),
                false => targets.stepped.insert(row.binding.clone(), *record),
            };
            continue;
        }
        let id = BindingId::from(row.binding.as_str());
        data.set_binding_record(&id, key.clone());
        targets.stepped.remove(&row.binding);
        if *record > 0 || targets.record.contains_key(&row.binding) {
            targets.record.insert(row.binding.clone(), *record);
        }
    }
    // The first frame of a flow is the one that keeps its binding.
    for row in &applied {
        if row.outcome == "written" && row.path.as_deref() == Some("recordFlow") {
            if let Some(frame) = row.targets.first().and_then(|t| held::element(t)) {
                on.lowered.insert(row.binding.clone(), frame);
            }
        }
    }
    let tables = applied.iter().filter(|r| r.outcome == "written");
    for row in tables.filter(|r| r.path.as_deref() == Some("table")) {
        let frame = row.targets.first().and_then(|t| held::element(t));
        let story = frame.as_ref().and_then(|f| story_of_frame(session, &f.id));
        if let (Some(frame), Some(story_id)) = (frame, story) {
            let table_id = row.value.as_ref().and_then(|v| v["tableId"].as_str());
            let at = TableIn {
                frame,
                story_id,
                table_id: table_id.map(str::to_string),
            };
            saved.targets.table_in.insert(row.binding.clone(), at);
        }
    }
    if !run.look {
        data.mark_rows_applied();
    } else if let (Some(query), Some(record)) = (run.stands_at, run.record) {
        saved.preview.insert(query.to_string(), record);
    }
    // A text kept in one record of what shows many stands until it is
    // reviewed (engine ADR 1387).
    for c in data.kept_conflicts() {
        let mut row = Applied::new(c.binding.as_str(), "failed").because(format!(
            "the data changed since the text of {} was kept for {} (it was {:?}, it is {:?}): \
             review it",
            c.field,
            c.key,
            c.source.unwrap_or_default(),
            c.now.unwrap_or_default()
        ));
        row.code = Some("overrideConflict");
        row.key = Some(c.key.to_string());
        applied.push(row);
    }
    // Last, the repeat layouts the recipe keeps, composed again over the
    // run's records (engine ADR 1385).
    let mut layouts = Vec::new();
    // And the catalogues it keeps (data ADR 560).
    let mut catalogues = Vec::new();
    if !run.look {
        let base = super::compose::source_base(run);
        let payload = &recipe.payload;
        layouts = super::compose::compose_kept(session, data, payload, false, base.as_deref());
        catalogues = super::compose::catalogue_kept(session, data, false);
    }
    open.keep(session, false)?;

    // A binding that failed makes the run a failure for a caller that
    // takes the document only whole (the command line exits non-zero).
    let failed: Vec<String> = applied
        .iter()
        .filter(|a| a.outcome == "failed")
        .map(|a| match &a.message {
            Some(why) => format!("{} ({why})", a.binding),
            None => a.binding.clone(),
        })
        .chain(layouts.iter().filter_map(|l| {
            let why = l["error"].as_str()?;
            Some(format!(
                "layout {} ({why})",
                l["layout"].as_str().unwrap_or("?")
            ))
        }))
        .chain(catalogues.iter().filter_map(|c| {
            let why = c["error"].as_str()?;
            Some(format!(
                "catalogue {} ({why})",
                c["page"].as_str().unwrap_or("?")
            ))
        }))
        .collect();
    let mut report = json!({
        "record": run.record,
        "evaluationDate": iso_day(run.today),
        "locale": run.locale,
        "applied": applied,
        "queries": report,
        "recordCounts": counts,
        "missingSources": missing,
        "failed": failed,
    });
    if let Some(key) = &run.key {
        report["key"] = json!(key);
    }
    if !layouts.is_empty() {
        report["layouts"] = json!(layouts);
    }
    if !catalogues.is_empty() {
        report["catalogues"] = json!(catalogues);
    }
    Ok(report)
}

/// Each per-record binding's [`Placement`] for `run`, by binding id;
/// `records`: the one each binding without a key was placed at. Fails when
/// the run names a key no query of the document has the fields of.
fn placements(
    data: &DataSession,
    records: &BTreeMap<String, usize>,
    defs: &[(BindingId, Binding)],
    run: &ApplyRun<'_>,
) -> Result<BTreeMap<String, Placement>> {
    let mut out = BTreeMap::new();
    let mut keyed = false;
    for (id, binding) in defs {
        let per_record = matches!(
            binding,
            Binding::Property { .. }
                | Binding::Visibility { .. }
                | Binding::Variable { .. }
                | Binding::Image { .. }
                | Binding::Barcode { .. }
        );
        let Some(query) = binding.query().filter(|_| per_record) else {
            continue;
        };
        let declared = data.query_key(query);
        let given = run
            .key
            .as_ref()
            .filter(|given| data.result_has_fields(query, given.keys()));
        let at = if let Some(given) = given {
            keyed = true;
            match data.key_from_json(query, given) {
                Ok(key) => data.placement_of_key(query, key),
                Err(reason) => Placement::Unresolved {
                    reason,
                    cause: None,
                },
            }
        } else if let Some(record) = run.record {
            Placement::At {
                record,
                key: data.record_key(query, record, &declared),
            }
        } else if let Some(kept) = data.kept_placement(id) {
            kept
        } else {
            let record = records.get(id.as_str()).copied().unwrap_or(0);
            Placement::At {
                record,
                key: data.record_key(query, record, &declared),
            }
        };
        out.insert(id.to_string(), at);
    }
    if let (Some(given), false) = (&run.key, keyed) {
        let fields: Vec<&str> = given.keys().map(String::as_str).collect();
        bail!(
            "no query the bindings read has the key's field(s) {}",
            fields.join(", ")
        );
    }
    Ok(out)
}

/// What `set_override` sets: binding `binding`'s text at the run's record
/// (its key, record, or where the binding is placed), or none.
#[derive(Debug, Clone)]
pub struct OverrideSpec {
    /// The binding; with `field`, a repeated group or a catalogue's page
    /// too.
    pub binding: String,
    /// The field of one record of what shows many (a table's column, a
    /// record flow's, a repeated group's or a catalogue's field).
    pub field: Option<String>,
    /// The text to keep; `None` clears the override there.
    pub value: Option<String>,
    pub on_source_change: data_session::core::overrides::OnSourceChange,
}

/// Keep text for a binding instead of the data's, or stop keeping it (engine
/// ADR 1387), at the record the run names (its key or record, else where
/// the binding is placed), and write that into the document: one undo step.
/// Answers what it did.
pub fn set_override(
    session: &mut Session,
    run: &mut ApplyRun<'_>,
    spec: &OverrideSpec,
) -> Result<Value> {
    let mark = session.model_mut()?.last_applied_seq();
    let Loaded { mut open, .. } = load(session, run, true)?;
    let Held { data, saved, .. } = &mut open.held;
    let id = BindingId::from(spec.binding.as_str());
    let (record, cleared) = match &spec.field {
        Some(field) => keep_field(data, run, &id, field, spec)?,
        None => keep_binding(data, &saved.targets.record, run, &id, spec)?,
    };
    let result = open.keep(session, false).and_then(|_| {
        session.group_since(mark)?;
        Ok(())
    });
    if let Err(e) = result {
        session.take_back(mark);
        return Err(e);
    }
    let data = &open.held.data;
    let kept = match &spec.field {
        Some(field) => data.kept_at(&id, field, record),
        None => data.override_at(&id, record),
    };
    Ok(json!({
        "binding": spec.binding,
        "record": record,
        "override": kept,
        "cleared": cleared,
        "overrides": data.overrides().len(),
    }))
}

/// Keep (or clear) the text of a field of one record of what shows many:
/// the record and whether a kept text was cleared.
fn keep_field(
    data: &mut DataSession,
    run: &ApplyRun<'_>,
    id: &BindingId,
    field: &str,
    spec: &OverrideSpec,
) -> Result<(usize, bool)> {
    let query = data.kept_query(id, field).map_err(|e| anyhow!(e))?;
    let record = match (&run.key, run.record) {
        (Some(key), _) => data.record_for_key(&query, key).map_err(|e| anyhow!(e))?,
        (None, Some(record)) => record,
        (None, None) => bail!(
            "{} shows many records: name the one whose {field} is kept, by its key or number",
            spec.binding
        ),
    };
    let cleared = match &spec.value {
        Some(value) => data
            .keep_text(id, field, record, value.clone(), spec.on_source_change)
            .map(|()| false),
        None => data.drop_text(id, field, record),
    };
    Ok((record, cleared.map_err(|e| anyhow!(e))?))
}

/// Keep (or clear) the text of a binding that shows one record, at the
/// record the run names, else where the binding is placed.
fn keep_binding(
    data: &mut DataSession,
    records: &BTreeMap<String, usize>,
    run: &ApplyRun<'_>,
    id: &BindingId,
    spec: &OverrideSpec,
) -> Result<(usize, bool)> {
    let defs: Vec<(BindingId, Binding)> = data
        .payload()
        .bindings
        .into_iter()
        .filter(|d| &d.id == id)
        .map(|d| (d.id, d.binding))
        .collect();
    if defs.is_empty() {
        bail!("no binding {}", spec.binding);
    }
    if !matches!(defs[0].1, Binding::Variable { .. }) {
        bail!(
            "{} has no text of its own to keep: name the field and the record",
            spec.binding
        );
    }
    let places = placements(data, records, &defs, run)?;
    let record = match places.get(id.as_str()) {
        Some(Placement::At { record, .. }) => *record,
        Some(Placement::Unresolved { reason, .. }) => bail!("{}: {reason}", spec.binding),
        None => run.record.unwrap_or(0),
    };
    let cleared = match &spec.value {
        Some(value) => {
            data.set_override_at(id, record, value.clone(), spec.on_source_change)
                .map_err(|e| anyhow!(e))?;
            false
        }
        None => data.clear_override_at(id, record),
    };
    Ok((record, cleared))
}
