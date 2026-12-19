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

//! v71 — a suspended script's calls on the host's object registry (ADR 323
//! `host.objects`) and the host's answers.

use serde::{Deserialize, Serialize};
use tsify_next::Tsify;

/// v71 — one call a suspended script makes on the host's object
/// registry (ADR 323 `host.objects`). Addresses, selectors and op values
/// are the registry's own spelling; core never interprets a `plugin:`
/// address.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(tag = "op", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum HostObjectCall {
    /// `objects.get(address, path)`. Answer: the `ObjectValue`.
    Get { address: String, path: String },
    /// `objects.batch(ops)` — `ObjectOp[]` (`{ op: "set", address, path,
    /// value }`, `create`, `delete`), committed as ONE undo step. Answer:
    /// the `ObjectWriteResult`; a refusal is the answer's `error` (with
    /// the failing op's `index`).
    Batch {
        #[tsify(type = "unknown[]")]
        ops: Vec<serde_json::Value>,
    },
    /// `objects.query(selector)`. Answer: `string[]`.
    Query { selector: String },
    /// `objects.schema(addressOrKind)`. Answer: `PropertySchema[]`.
    Schema { target: String },
    /// `objects.invoke(id, args)` — a typed command (`core.<op>` or a
    /// plugin's), run by the host's registry as ONE batch. Answer: the
    /// command's result (`{ created, undoSteps }` for a core command).
    /// Additive within v71.
    Invoke {
        id: String,
        #[serde(default)]
        #[tsify(type = "unknown")]
        args: serde_json::Value,
    },
    /// `objects.commands(owner?)` — the typed commands the host offers
    /// (core's first), optionally of one owner (`"core"`, a plugin id).
    /// Answer: `CommandInfo[]`. Additive within v71.
    Commands {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        owner: Option<String>,
    },
}

/// v71 — the host's answer to one `HostObjectCall`: `value` on success,
/// `error` when the registry refused (the script sees an exception
/// carrying `code`).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct HostObjectAnswer {
    #[serde(default)]
    #[tsify(optional, type = "unknown")]
    pub value: serde_json::Value,
    #[serde(default)]
    pub error: Option<HostObjectError>,
}

/// v71 — a refused host-object call: the registry's `ObjectErrorCode`
/// (`unknownAddress`, `unknownPath`, `invalidValue`, `readOnly`,
/// `denied`, `unmapped`, `failed`, …), its reason, and for a batch the
/// index of the op that failed.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, Tsify)]
#[tsify(into_wasm_abi, from_wasm_abi, missing_as_null)]
#[serde(rename_all = "camelCase")]
pub struct HostObjectError {
    pub code: String,
    pub reason: String,
    #[serde(default)]
    pub index: Option<u32>,
}
