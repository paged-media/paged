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

//! `app.serverSettings` and `app.errorListErrors` (engine ADRs 1327, 1329):
//! the server's settings and the error list the instance keeps in its
//! host's state (`crate::server`). A host no server configured (a test
//! host, `paged ids run`) answers the defaults and an empty list.

use boa_engine::{js_string, Context, JsResult, JsString, JsValue};

use super::coll::{Coll, Source};
use super::{class_index, DomRef, Target};
use crate::description::{ClassDef, MemberDef};
use crate::error::throw;
use crate::server::{ErrorList, ErrorListEntry, ServerSettings};

fn settings(ctx: &Context) -> ServerSettings {
    crate::host::with_host(ctx, |h| {
        h.state()
            .get::<ServerSettings>()
            .cloned()
            .unwrap_or_default()
    })
}

/// A member of `app.serverSettings`.
pub(crate) fn setting(ctx: &mut Context, member: &str) -> JsValue {
    let s = settings(ctx);
    match member {
        "port" => JsValue::from(s.port),
        "adminPort" => JsValue::from(s.admin_port.unwrap_or(0)),
        "configuration" => JsString::from(s.configuration).into(),
        "hostName" => JsString::from(s.host_name).into(),
        "useConsole" => JsValue::from(s.use_console),
        "useErrorList" => JsValue::from(s.use_error_list),
        "maximumErrors" => JsValue::from(s.maximum_errors as f64),
        "imagePreview" => JsValue::from(s.image_preview),
        _ => JsValue::undefined(),
    }
}

/// Write `useErrorList` or `maximumErrors`: the instance keeps it.
pub(crate) fn set_setting(
    ctx: &mut Context,
    class: &ClassDef,
    member: &MemberDef,
    value: &JsValue,
) -> JsResult<()> {
    let mut s = settings(ctx);
    match member.name {
        "useErrorList" => match value.as_boolean() {
            Some(b) => s.use_error_list = b,
            None => {
                let received = super::received(ctx, value)?;
                return Err(throw(
                    ctx,
                    "invalidValue",
                    class.name,
                    member.name,
                    &format!("Boolean, but received {received}."),
                ));
            }
        },
        _ => match value.as_number().filter(|n| *n >= 0.0 && n.fract() == 0.0) {
            Some(n) => s.maximum_errors = n as usize,
            None => {
                let received = super::received(ctx, value)?;
                return Err(throw(
                    ctx,
                    "invalidValue",
                    class.name,
                    member.name,
                    &format!("Long Integer, but received {received}."),
                ));
            }
        },
    }
    crate::host::with_host(ctx, |h| h.state().insert(s));
    Ok(())
}

/// The error list, oldest first.
pub(crate) fn entries(ctx: &Context) -> Vec<ErrorListEntry> {
    crate::host::with_host(ctx, |h| {
        h.state()
            .get::<ErrorList>()
            .map(|l| l.entries.iter().cloned().collect())
            .unwrap_or_default()
    })
}

/// `app.errorListErrors`.
pub(crate) fn list() -> Coll {
    Coll {
        class: class_index("ErrorListError"),
        specifier: "/error-list-error".into(),
        source: Source::ErrorList,
    }
}

/// A member of an error of the list.
pub(crate) fn entry(ctx: &mut Context, r: &DomRef, member: &MemberDef) -> JsResult<JsValue> {
    let found = match r.target {
        Target::ListError(i) => entries(ctx).into_iter().nth(i),
        _ => None,
    };
    let Some(e) = found else {
        return Err(throw(
            ctx,
            "invalidObject",
            "ErrorListError",
            member.name,
            "",
        ));
    };
    Ok(match member.name {
        "listErrorCode" => JsValue::from(e.code),
        "listErrorLevel" => JsValue::from(e.level),
        "listErrorMessage" => JsString::from(e.message).into(),
        _ => {
            let date = ctx.global_object().get(js_string!("Date"), ctx)?;
            match date.as_constructor() {
                Some(c) => c.construct(&[JsValue::from(e.time_ms)], None, ctx)?.into(),
                None => JsValue::from(e.time_ms),
            }
        }
    })
}
