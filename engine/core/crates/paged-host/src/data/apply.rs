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
use data_session::labels::decode_aid;

use data_session::core::keys::Placement;
use data_session::core::overrides::OverrideState;
use paged_fmt::json::ascii;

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
    pub(super) recipe: RestoredRecipe,
    pub(super) data: DataSession,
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
pub(super) fn load(session: &mut Session, run: &ApplyRun<'_>, bindings: bool) -> Result<Loaded> {
    let recipe = read_recipe(session)?;
    let payload = recipe.document_payload().context("the document's recipe")?;
    if bindings
        && payload.bindings.is_empty()
        && payload.layouts.is_empty()
        && payload.catalogue.runs.is_empty()
    {
        bail!("no bindings (no {DATA_LABEL_KEY} label in the document)");
    }
    let mut data = DataSession::from_payload(payload, run.today);
    if let Some(tag) = &run.locale {
        data.set_locale(
            Locale::from_tag(tag)
                .ok_or_else(|| anyhow!("the data language has no locale {tag:?}"))?,
        );
    }

    let declared = recipe.payload["sources"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    for given in &run.sources {
        let source = declared
            .iter()
            .find(|s| s.get("id").and_then(Value::as_str) == Some(given.id.as_str()))
            .ok_or_else(|| anyhow!("the document has no source {:?}", given.id))?;
        given.import(&mut data, source)?;
    }
    let missing: Vec<String> = sources_to_relink(&recipe.payload)
        .into_iter()
        .filter(|s| !run.sources.iter().any(|given| given.id == s.id))
        .map(|s| s.id)
        .collect();

    let mut report: Vec<Value> = Vec::new();
    // How many records each query that ran has: a check over every record
    // reads it (engine ADR 1384).
    let mut counts = serde_json::Map::new();
    for q in data.refresh_queries() {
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
        recipe,
        data,
        missing,
        report,
        counts,
    })
}

fn write(session: &mut Session, run: &mut ApplyRun<'_>) -> Result<Value> {
    let Loaded {
        recipe,
        mut data,
        missing,
        report,
        counts,
    } = load(session, run, true)?;

    // Where each per-record binding resolves (PM-0023): at the run's key or
    // record when it names one, else at the record it was placed at, found
    // by its key wherever the data has moved it, else at record 0. A key
    // that is gone or names several records leaves its binding unwritten
    // and says so: no neighbour stands in for it.
    let defs: Vec<(BindingId, Binding)> = data
        .payload()
        .bindings
        .into_iter()
        .map(|d| (d.id, d.binding))
        .collect();
    let places = placements(&data, &defs, run)?;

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
        let lowered = matches!(
            binding,
            Binding::Table { .. }
                | Binding::Image { .. }
                | Binding::Barcode { .. }
                | Binding::Rule { .. }
                | Binding::RecordFlow { .. }
        );
        if let Some(kept) = lowered.then(|| kept_by_sync(&data, id)).flatten() {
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
            Binding::Table { .. } => {
                applied.push(apply_table(session, &mut data, id, record, facts))
            }
            // The picture is what the column's actions make of the file
            // (data ADR 563). They run in the editor; the file itself in
            // the frame would be another picture, so it is not placed.
            Binding::Image { .. } if doc_assets.actions_of(session, binding).is_some() => {
                let actions = doc_assets.actions_of(session, binding).unwrap_or_default();
                applied.push(Applied::new(id.as_str(), "notHeadless").because(format!(
                    "its column sends its pictures through actions ({}), which run in the \
                     editor: the frame keeps the picture it has",
                    actions.join(", ")
                )));
            }
            Binding::Image { .. } => applied.push(apply_image(
                session,
                &mut data,
                id,
                record,
                facts,
                &mut *run.read_image,
                run.fetch,
                &mut doc_assets,
            )),
            Binding::Barcode { .. } => {
                applied.push(apply_barcode(session, &mut data, id, record, facts))
            }
            // After everything else: a rule styles content (a table's cells)
            // that this apply may just have replaced.
            Binding::Rule { .. } => rules.push(id),
            // Places every record, so `--record` does not restrict it.
            Binding::RecordFlow { .. } => {
                applied.push(apply_record_flow(session, &mut data, id, facts))
            }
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
        applied.push(apply_rule(session, &mut data, id, facts));
    }

    // Each row names the record it resolved at; a binding written at a
    // record keeps that record's key (or, at a record of a query that
    // declares no key, no longer keeps one), in its labels, for the next
    // apply to find it again.
    let mut moved: BTreeMap<String, Option<RecordKey>> = BTreeMap::new();
    for row in &mut applied {
        let Some(Placement::At { record, key }) = places.get(row.binding.as_str()) else {
            continue;
        };
        row.record = Some(*record);
        row.key = key.as_ref().map(ToString::to_string);
        let id = BindingId::from(row.binding.as_str());
        if row.outcome == "written" && data.set_binding_record(&id, key.clone()) {
            moved.insert(row.binding.clone(), key.clone());
        }
    }
    write_placements(session, &moved)?;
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
    let layouts = super::compose::compose_kept(
        session,
        &data,
        &recipe.payload,
        false,
        super::compose::source_base(run).as_deref(),
    );
    // And the catalogues it keeps (data ADR 560).
    let catalogues = super::compose::catalogue_kept(session, &data, false);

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

/// Each per-record binding's [`Placement`] for `run`, by binding id. Fails when
/// the run names a key no query of the document has the fields of.
fn placements(
    data: &DataSession,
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
            Placement::At {
                record: 0,
                key: data.record_key(query, 0, &declared),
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

/// Set (or, for `None`, remove) the `record` of each binding of `moved`
/// in a label's `bind` array; `true` when one was there.
fn place(bind: &mut Value, moved: &BTreeMap<String, Option<RecordKey>>) -> bool {
    let mut changed = false;
    for def in bind.as_array_mut().into_iter().flatten() {
        let Some(id) = def.get("id").and_then(Value::as_str).map(str::to_string) else {
            continue;
        };
        let (Some(key), Some(def)) = (moved.get(&id), def.as_object_mut()) else {
            continue;
        };
        match key {
            Some(key) => {
                def.insert(
                    "record".to_string(),
                    serde_json::to_value(key).expect("a record key is JSON"),
                );
            }
            None => {
                def.remove("record");
            }
        }
        changed = true;
    }
    changed
}

/// Keep in the document where each binding of `moved` is placed now
/// (PM-0023): its copy in the label of the element that carries it and in
/// the document label's recipe gets its `record` (or loses it, for `None`).
fn write_placements(
    session: &mut Session,
    moved: &BTreeMap<String, Option<RecordKey>>,
) -> Result<()> {
    if moved.is_empty() {
        return Ok(());
    }
    for address in query(session, &format!("frame[label={DATA_LABEL_KEY}]"))? {
        let Some((kind, raw)) = address.split_once(':') else {
            continue;
        };
        let Some(mut data) = label_of(session, raw).as_deref().and_then(label_data) else {
            continue;
        };
        if !data.get_mut("bind").is_some_and(|bind| place(bind, moved)) {
            continue;
        }
        let element_id: ElementId = serde_json::from_value(json!({ "kind": kind, "id": raw }))
            .with_context(|| format!("the element {address}"))?;
        mutate(
            session,
            Mutation::SetPluginMetadata {
                element_id,
                key: DATA_LABEL_KEY.to_string(),
                value: Some(ascii(
                    &json!({ "v": 1, "data": Value::Object(data) }).to_string(),
                )),
                caller: None,
            },
        )
        .with_context(|| format!("the label of {address}"))?;
    }
    let label = session
        .model()?
        .scene()
        .designmap
        .labels
        .iter()
        .find(|(k, _)| k == DATA_LABEL_KEY)
        .map(|(_, v)| v.clone());
    let envelope = label.and_then(|l| serde_json::from_str::<Value>(&decode_aid(&l)).ok());
    if let Some(mut envelope) = envelope {
        if envelope
            .pointer_mut("/data/recipe/bindings")
            .is_some_and(|bindings| place(bindings, moved))
        {
            mutate(
                session,
                Mutation::SetDocumentMetadata {
                    key: DATA_LABEL_KEY.to_string(),
                    value: Some(ascii(&envelope.to_string())),
                    caller: None,
                },
            )
            .context("the document label")?;
        }
    }
    Ok(())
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
/// the binding is placed), and write the recipe's overrides into the
/// document's label: one undo step. Answers what it did.
pub fn set_override(
    session: &mut Session,
    run: &mut ApplyRun<'_>,
    spec: &OverrideSpec,
) -> Result<Value> {
    let mark = session.model_mut()?.last_applied_seq();
    let Loaded { mut data, .. } = load(session, run, true)?;
    let id = BindingId::from(spec.binding.as_str());
    let (record, cleared) = match &spec.field {
        Some(field) => keep_field(&mut data, run, &id, field, spec)?,
        None => keep_binding(&mut data, run, &id, spec)?,
    };
    let overrides = serde_json::to_value(data.overrides())?;
    let result = write_recipe(session, "overrides", overrides).and_then(|()| {
        session.group_since(mark)?;
        Ok(())
    });
    if let Err(e) = result {
        session.take_back(mark);
        return Err(e);
    }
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
    let places = placements(data, &defs, run)?;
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

/// Write `value` as the recipe's `key` in the document's data label (an
/// empty array removes it): the overrides (engine ADR 1387), the repeat
/// layouts (engine ADR 1385).
pub(super) fn write_recipe(session: &mut Session, key: &str, value: Value) -> Result<()> {
    let label = session
        .model()?
        .scene()
        .designmap
        .labels
        .iter()
        .find(|(k, _)| k == DATA_LABEL_KEY)
        .map(|(_, v)| v.clone());
    // A document whose recipe lives in its items' labels gets a document
    // label holding what only the document carries.
    let mut envelope: Value = match label {
        Some(l) => serde_json::from_str(&decode_aid(&l))
            .with_context(|| format!("the {DATA_LABEL_KEY} label"))?,
        None => json!({ "v": 1, "data": {} }),
    };
    let data = envelope
        .get_mut("data")
        .and_then(Value::as_object_mut)
        .ok_or_else(|| anyhow!("the {DATA_LABEL_KEY} label holds no data"))?;
    let recipe = data
        .entry("recipe")
        .or_insert_with(|| json!({}))
        .as_object_mut()
        .ok_or_else(|| anyhow!("the document's label holds no recipe"))?;
    if value.as_array().is_some_and(Vec::is_empty) {
        recipe.remove(key);
    } else {
        recipe.insert(key.into(), value);
    }
    mutate(
        session,
        Mutation::SetDocumentMetadata {
            key: DATA_LABEL_KEY.to_string(),
            value: Some(ascii(&envelope.to_string())),
            caller: None,
        },
    )
    .context("the document label")?;
    Ok(())
}
