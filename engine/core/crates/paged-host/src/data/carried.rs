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

//! What a signed `.paged` document brings to the run that reproduces it
//! (engine ADR 1386, amendment 2026-12-16): the files imported for its
//! sources and the locale its values are formatted in, as the editor's data
//! session keeps them in its part `session.json` (data ADR 552). A small file
//! is inline; a large one is a part of its own, named by the SHA-256 of its
//! bytes. An IDML package carries no parts.

use std::collections::BTreeMap;

use data_core::Locale;
use serde::Deserialize;

use super::*;

const SESSION_PART: &str = "paged/media.paged.data/session.json";
const DATA_PART_DIR: &str = "paged/media.paged.data/data/";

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

    /// Import it into `data` as the recipe's `source` says (a carried file:
    /// as the editor did).
    pub(super) fn import(&self, data: &mut DataSession, source: &Value) -> Result<()> {
        let (format, sheet) = match &self.carried {
            Some((format, sheet)) => (*format, sheet.as_deref()),
            None => (format_of(source, &self.file)?, None),
        };
        data.store_import(&self.id, format, &self.bytes, sheet)
            .map_err(|e| anyhow!("import {}: {e}", self.id))?;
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
    locale: Option<String>,
    #[serde(default)]
    data: Vec<StoredFile>,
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

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoredFile {
    source: String,
    format: String,
    file_name: Option<String>,
    sheet: Option<String>,
    text: Option<String>,
    base64: Option<String>,
    #[serde(rename = "ref")]
    part: Option<PartRef>,
}

#[derive(Deserialize)]
struct PartRef {
    hash: String,
}

/// Give `run` what its caller left out and the document carries: each
/// source's file, and the locale.
pub(super) fn complete(session: &mut Session, run: &mut ApplyRun<'_>) -> Result<()> {
    if !run.container {
        return Ok(());
    }
    let Some(part) = read_part(session, SESSION_PART)? else {
        return Ok(());
    };
    let kept: SessionPart = serde_json::from_slice(&part)
        .with_context(|| format!("the document's data session ({SESSION_PART})"))?;
    let declared = sources_to_relink(&read_recipe(session)?.payload);
    for f in kept.data {
        if !declared.iter().any(|s| s.id == f.source)
            || run.sources.iter().any(|s| s.id == f.source)
        {
            continue;
        }
        let format = data_store::Format::parse(&f.format)
            .ok_or_else(|| anyhow!("source {}: {:?} is no file format", f.source, f.format))?;
        let bytes = f
            .bytes(session)
            .with_context(|| format!("the data the document carries for source {}", f.source))?;
        run.sources.push(RunSource {
            file: f
                .file_name
                .unwrap_or_else(|| format!("{}.{}", f.source, f.format)),
            id: f.source,
            bytes,
            carried: Some((format, f.sheet)),
        });
    }
    if run.locale.is_none() {
        run.locale = kept.locale.filter(|tag| Locale::from_tag(tag).is_some());
    }
    Ok(())
}

impl StoredFile {
    fn bytes(&self, session: &mut Session) -> Result<Vec<u8>> {
        use base64::Engine as _;
        if let Some(text) = &self.text {
            return Ok(text.clone().into_bytes());
        }
        if let Some(b64) = &self.base64 {
            return Ok(base64::engine::general_purpose::STANDARD.decode(b64)?);
        }
        let hash = match &self.part {
            Some(p) if p.hash.len() >= 32 && p.hash.bytes().all(|b| b.is_ascii_hexdigit()) => {
                p.hash.to_ascii_lowercase()
            }
            _ => bail!("it names neither the data nor its part"),
        };
        let path = format!("{DATA_PART_DIR}{}.{}", hash, self.format);
        let bytes = read_part(session, &path)?.ok_or_else(|| anyhow!("no part {path}"))?;
        if !sha256_hex(&bytes).starts_with(&hash) {
            bail!("{path} does not hold the bytes its name hashes");
        }
        Ok(bytes)
    }
}
