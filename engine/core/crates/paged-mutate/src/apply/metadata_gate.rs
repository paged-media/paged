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

//! The gates of a Label key-value write, before any mutation: the plugins'
//! reserved `x-paged:` namespace with its JSON envelope, and every other
//! key a plain-text label of the item, page or document (engine ADRs 1322
//! and 1343).

/// Plugin-metadata write cap: keeps documents loadable and the Label
/// mechanism friendly to other IDML consumers (facility design §2).
pub(super) const PLUGIN_METADATA_MAX_BYTES: usize = 64 * 1024;

/// The key a page item's plain-text label lives under: IDML's script label
/// (`<KeyValuePair Key="Label">`), so it round-trips.
pub const ITEM_LABEL_KEY: &str = "Label";

/// The prefix of the plugins' reserved keys.
const PLUGIN_PREFIX: &str = "x-paged:";

/// The gate of a Label write on a page item, a page or the document. A key
/// in the plugins' `x-paged:` namespace passes [`plugin_metadata_gate`];
/// any other key is a plain-text label — the item's own `Label`, or one a
/// script keeps under a key of its choosing, as InDesign's
/// `insertLabel(key, value)` writes them — taking any text up to the cap,
/// written by no plugin in particular (a `caller` is refused: a plugin keeps
/// its state under its own `x-paged:` key).
pub(super) fn label_gate(
    key: &str,
    new_value: Option<&str>,
    caller: Option<&str>,
) -> Result<(), String> {
    if key.starts_with(PLUGIN_PREFIX) {
        return plugin_metadata_gate(key, new_value, caller);
    }
    if key.is_empty() {
        return Err("a label needs a key".into());
    }
    if let Some(caller) = caller {
        return Err(format!(
            "caller \"{caller}\" may only write its own namespace \"{PLUGIN_PREFIX}{caller}\", not \"{key}\""
        ));
    }
    if let Some(v) = new_value {
        if v.len() > PLUGIN_METADATA_MAX_BYTES {
            return Err(format!(
                "a label is {} bytes; the cap is {PLUGIN_METADATA_MAX_BYTES}",
                v.len()
            ));
        }
    }
    Ok(())
}

/// The plugin-metadata write gate, shared by the page-item carrier and the
/// v69 document-scoped one: reserved key namespace, the optional B-16
/// caller namespace, the 64 KiB cap, and the JSON envelope. Runs BEFORE
/// any mutation.
pub(super) fn plugin_metadata_gate(
    key: &str,
    new_value: Option<&str>,
    caller: Option<&str>,
) -> Result<(), String> {
    if !key.starts_with(PLUGIN_PREFIX) || key.len() <= PLUGIN_PREFIX.len() {
        return Err(format!(
            "metadata keys live in the reserved namespace: expected \"x-paged:<plugin>\", got \"{key}\""
        ));
    }
    // B-16 — caller-identity gate (additive). When the request names a
    // calling plugin, the engine enforces that the key lives in THAT
    // plugin's namespace, mirroring the SDK door's `foreignMetadataKey`.
    // A bundle holding the raw handle can no longer write another
    // plugin's `x-paged:<other>` by passing `caller`. `None` (the
    // editor / pre-B-16 callers) keeps the prior behaviour.
    if let Some(caller) = caller {
        let own = format!("x-paged:{caller}");
        if key != own {
            return Err(format!(
                "caller \"{caller}\" may only write its own namespace \"{own}\", not \"{key}\""
            ));
        }
    }
    if let Some(v) = new_value {
        if v.len() > PLUGIN_METADATA_MAX_BYTES {
            return Err(format!(
                "metadata value is {} bytes; the cap is {PLUGIN_METADATA_MAX_BYTES} (assets belong in the asset store, not inline)",
                v.len()
            ));
        }
        let parsed: serde_json::Value = serde_json::from_str(v)
            .map_err(|e| format!("metadata value must be the JSON envelope: {e}"))?;
        let envelope_ok = parsed.as_object().is_some_and(|o| {
            o.get("v")
                .and_then(serde_json::Value::as_u64)
                .is_some_and(|n| n >= 1)
                && o.get("data").is_some_and(serde_json::Value::is_object)
        });
        if !envelope_ok {
            return Err(
                "metadata envelope must be { v: <int >= 1>, data: {…}, engine?: {…} }".into(),
            );
        }
    }
    Ok(())
}
