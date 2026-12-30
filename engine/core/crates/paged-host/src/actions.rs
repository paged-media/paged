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

//! The built-in modules' actions on this host (PM-0015, engine ADR 1570):
//! what `paged.actions.*` offers a script, and what a data column's chain
//! runs its pictures through (data ADR 563). Each is the module's own Rust,
//! the one the editor registers through the module's wasm.

use std::cell::RefCell;
use std::sync::Arc;

use paged_action::{Action, ActionError, ActionValue, Registry, Step};

/// How many results a column's chains keep: the same picture placed for
/// record after record is worked once, and a run of thousands holds a few.
const KEPT: usize = 16;

/// Every action the built-in modules offer.
pub fn builtin() -> Vec<Arc<dyn Action>> {
    image_engine::actions::actions()
}

thread_local! {
    /// The columns' own registry: a script's actions are its session's, not
    /// a document's.
    static COLUMNS: RefCell<Registry> = RefCell::new({
        let mut registry = Registry::caching(KEPT);
        for action in builtin() {
            let _ = registry.register(action);
        }
        registry
    });
}

/// What a column's chain made of a picture.
pub(crate) struct Acted {
    pub bytes: Vec<u8>,
    /// `hash(picture).hash(chain)`, the key the editor's pipeline has too.
    pub key: String,
}

/// Why a chain gave no picture.
pub(crate) enum ChainError {
    /// This host cannot run one of its steps.
    NotHere(String),
    /// A step refused the picture or its parameters.
    Failed(String),
}

/// Run a column's `chain` over a picture.
pub(crate) fn run_chain(
    chain: &[Step],
    bytes: Vec<u8>,
    media_type: String,
) -> Result<Acted, ChainError> {
    let input = ActionValue::Asset { bytes, media_type };
    let ran = COLUMNS.with(|r| r.borrow_mut().run_chain(chain, input));
    let ran = ran.map_err(|e| match &e {
        ActionError::Unknown(_) => ChainError::NotHere(format!(
            "{e} here (an extension's and a script's actions run in the editor)"
        )),
        ActionError::Failed { message, .. } if message == image_engine::actions::NO_MODEL => {
            ChainError::NotHere(e.to_string())
        }
        _ => ChainError::Failed(format!("the action chain failed: {e}")),
    })?;
    match ran.output {
        ActionValue::Asset { bytes, .. } => Ok(Acted {
            bytes,
            key: ran.key,
        }),
        _ => Err(ChainError::Failed(
            "the action chain did not give an asset".into(),
        )),
    }
}

/// A media type from the bytes' signature, else the name's extension: what
/// the editor's asset pipeline hands an action (`mediaTypeOf`), so a chain's
/// key is the same.
pub(crate) fn media_type_of(bytes: &[u8], name: &str) -> &'static str {
    let magic: [(&[u8], &str); 4] = [
        (&[0x89, b'P', b'N', b'G'], "image/png"),
        (&[0xff, 0xd8], "image/jpeg"),
        (b"GIF", "image/gif"),
        (b"%PDF", "application/pdf"),
    ];
    if let Some((_, media_type)) = magic.iter().find(|(m, _)| bytes.starts_with(m)) {
        return media_type;
    }
    let name = name.split(['?', '#']).next().unwrap_or_default();
    let extension = name.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase());
    match extension.as_deref() {
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("svg") => "image/svg+xml",
        Some("tif" | "tiff") => "image/tiff",
        Some("pdf") => "application/pdf",
        _ => "application/octet-stream",
    }
}
