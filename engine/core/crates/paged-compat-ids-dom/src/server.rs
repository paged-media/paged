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

//! What an InDesign Server instance knows of its server (engine ADR 1328):
//! the settings its command line gave, as InDesign Server's
//! `ServerSetting` names them, and the error list `-errorlist` turns on.
//! Both are kept in the document host's state for the instance's life, so
//! the object model can bind `app.serverSettings` and `app.errorListErrors`
//! to them; the SOAP service fills them.

use std::collections::VecDeque;

use paged_host_api::DocumentHost;
use serde::{Deserialize, Serialize};

use crate::IdsError;

/// The error list's length when `-maxerrors` names none (our choice:
/// InDesign Server's default is not documented publicly).
pub const DEFAULT_MAXIMUM_ERRORS: usize = 100;

/// The server's settings, as `ServerSetting` names them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerSettings {
    /// `port`: the SOAP port (as given; 0 for a free one).
    pub port: u16,
    /// `adminPort`.
    pub admin_port: Option<u16>,
    /// `configuration`.
    pub configuration: String,
    /// `hostName`.
    pub host_name: String,
    /// `useConsole`.
    pub use_console: bool,
    /// `useErrorList`: the errors scripts end in are kept in the list.
    pub use_error_list: bool,
    /// `maximumErrors`.
    pub maximum_errors: usize,
    /// `imagePreview`.
    pub image_preview: bool,
}

impl Default for ServerSettings {
    fn default() -> Self {
        ServerSettings {
            port: 0,
            admin_port: None,
            configuration: String::new(),
            host_name: String::new(),
            use_console: false,
            use_error_list: false,
            maximum_errors: DEFAULT_MAXIMUM_ERRORS,
            image_preview: false,
        }
    }
}

/// One error of the list, as `ErrorListError` names its members.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ErrorListEntry {
    /// `listErrorCode`: the error's number.
    pub code: i32,
    /// `listErrorLevel`: 1 for every error a script ends in (our choice:
    /// the levels are not documented publicly).
    pub level: i32,
    /// `listErrorMessage`.
    pub message: String,
    /// `listErrorTime`, in milliseconds since 1970.
    pub time_ms: f64,
}

/// The error list: the latest errors first out when it is full.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct ErrorList {
    pub entries: VecDeque<ErrorListEntry>,
}

/// Keep `settings` on `host` for the instance's life.
pub fn configure(host: &mut dyn DocumentHost, settings: ServerSettings) {
    host.state().insert(settings);
}

/// Record a run's error in the host's error list, when the settings keep
/// one.
pub fn record(host: &mut dyn DocumentHost, error: &IdsError) {
    let Some(settings) = host.state().get::<ServerSettings>().cloned() else {
        return;
    };
    if !settings.use_error_list || settings.maximum_errors == 0 {
        return;
    }
    let time_ms = host.unix_ms();
    let list = host.state().get_or_default::<ErrorList>();
    while list.entries.len() >= settings.maximum_errors {
        list.entries.pop_front();
    }
    list.entries.push_back(ErrorListEntry {
        code: error.number,
        level: 1,
        message: error.message.clone(),
        time_ms,
    });
}
