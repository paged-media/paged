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

//! Who may call the job API (engine ADR 1362): the operator's API keys,
//! sent as `Authorization: Bearer <key>` or `x-api-key: <key>`. A server
//! without keys answers everyone, and it may only listen on a loopback
//! address: a development server on the operator's own machine.
//!
//! The keys are paged-serve's ([`paged_serve::Keys`], engine ADR 1366): the
//! one implementation of keys every server of paged uses, kept as digests
//! and compared in constant time.

pub use paged_serve::{AuthError, Keys as Auth};

/// The environment variable that holds the API keys (comma-separated) when
/// no key file is named.
pub const API_KEYS_ENV: &str = "PAGED_API_KEYS";

/// How the job API's keys are given, for the exposure check's message.
pub const API_KEYS_HOW: &str = "--api-key-file, or PAGED_API_KEYS";

/// The job API's keys: those of `file`, else of [`API_KEYS_ENV`], else none.
pub fn keys(file: Option<&std::path::Path>) -> Result<Auth, String> {
    Auth::from_file_or_env(file, API_KEYS_ENV)
}

/// Refuse a job API without keys off loopback.
pub fn check_exposure(auth: &Auth, bind: &str) -> Result<(), String> {
    auth.check_exposure(bind, "the job API", API_KEYS_HOW)
}
