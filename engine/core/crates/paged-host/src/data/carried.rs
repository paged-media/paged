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

//! The files of a run's sources: those its caller names, and for the others
//! the ones a `.paged` document carries with the locale its values are
//! formatted in (engine ADRs 1386, 1541), as its data session keeps them
//! (data ADR 552). An IDML package carries none.

use std::collections::BTreeMap;

use data_core::Locale;
use data_session::held::Held;
use data_session::saved::StoredFile;
use serde::Deserialize;

use super::*;

const SESSION_PART: &str = "paged/media.paged.data/session.json";

/// A source's file, read: what a run imports.
pub struct RunSource {
    pub id: String,
    /// The file's name; its folder is where relative pictures are read.
    pub file: String,
    pub bytes: Vec<u8>,
    /// Set when the document carried it: how the editor read it.
    carried: Option<(data_store::Format, Option<String>)>,
}

impl RunSource {
    /// A file the caller names.
    pub fn given(id: String, file: String, bytes: Vec<u8>) -> Self {
        RunSource {
            id,
            file,
            bytes,
            carried: None,
        }
    }

    /// Import it into `held` as the recipe's `source` says (a carried file:
    /// as the editor did). A document that carries another file for the
    /// source carries this one from now on.
    pub(super) fn import(&self, held: &mut Held, source: &Value) -> Result<()> {
        let (format, sheet) = match &self.carried {
            Some((format, sheet)) => (*format, sheet.as_deref()),
            None => (format_of(source, &self.file)?, None),
        };
        let report = held
            .data
            .store_import(&self.id, format, &self.bytes, sheet)
            .map_err(|e| anyhow!("import {}: {e}", self.id))?;
        let carries = held.saved.data.iter().any(|f| f.source == self.id);
        if self.carried.is_none() && carries {
            let name = self.file.rsplit(['/', '\\']).next();
            let text = matches!(format, data_store::Format::Csv | data_store::Format::Tsv);
            let file = StoredFile {
                source: self.id.clone(),
                format: if text { "csv" } else { format.name() }.into(),
                file_name: name.map(str::to_string),
                delimiter: text.then(|| format.name().into()),
                sheet: report.sheet,
                ..StoredFile::default()
            };
            held.store_file(file, &self.bytes);
        }
        Ok(())
    }

    /// How a run's report names it.
    pub(super) fn row(&self) -> Value {
        let mut row =
            json!({ "id": self.id, "file": self.file, "sha256": sha256_hex(&self.bytes) });
        if self.carried.is_some() {
            row["carried"] = json!(true);
        }
        row
    }
}

#[derive(Deserialize)]
struct SessionPart {
    /// The asset columns (data ADR 563), by `<query>.<field>`.
    #[serde(default)]
    assets: BTreeMap<String, AssetColumn>,
}

/// What an asset column does with its pictures.
#[derive(Deserialize)]
struct AssetColumn {
    #[serde(default)]
    chain: Vec<ActionStep>,
}

#[derive(Deserialize)]
struct ActionStep {
    action: String,
}

/// The actions the document's asset columns send their pictures through
/// before one is placed, by `<query>.<field>`; the columns without any are
/// left out.
pub(super) fn column_actions(session: &mut Session) -> BTreeMap<String, Vec<String>> {
    // A part that cannot be read is refused where its files are ([`complete`]).
    let part = read_part(session, SESSION_PART).ok().flatten();
    part.and_then(|bytes| serde_json::from_slice::<SessionPart>(&bytes).ok())
        .map(|kept| {
            kept.assets
                .into_iter()
                .filter(|(_, column)| !column.chain.is_empty())
                .map(|(key, column)| (key, column.chain.into_iter().map(|s| s.action).collect()))
                .collect()
        })
        .unwrap_or_default()
}

/// Give `run` what its caller left out and the document carries: each
/// source's file, and the locale.
pub(super) fn complete(
    session: &Session,
    document: &held::Document,
    run: &mut ApplyRun<'_>,
) -> Result<()> {
    let Some(saved) = &document.saved else {
        return Ok(());
    };
    let model = session.model()?;
    let read = |path: &str| held::part(model, path);
    let declared = sources_to_relink(&document.recipe.payload);
    for f in &saved.data {
        if !declared.iter().any(|s| s.id == f.source)
            || run.sources.iter().any(|s| s.id == f.source)
        {
            continue;
        }
        let format = data_store::Format::parse(&f.format)
            .ok_or_else(|| anyhow!("source {}: {:?} is no file format", f.source, f.format))?;
        let bytes = f.bytes(&read).map_err(|why| {
            anyhow!(
                "the data the document carries for source {}: {why}",
                f.source
            )
        })?;
        let file = f.file_name.clone();
        run.sources.push(RunSource {
            file: file.unwrap_or_else(|| format!("{}.{}", f.source, f.format)),
            id: f.source.clone(),
            bytes,
            carried: Some((format, f.sheet.clone())),
        });
    }
    if run.locale.is_none() {
        run.locale = Some(saved.locale.clone()).filter(|tag| Locale::from_tag(tag).is_some());
    }
    Ok(())
}
