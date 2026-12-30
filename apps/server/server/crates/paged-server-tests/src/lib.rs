/*
 * This file is part of paged (https://paged.media): paged.server, the optional
 * remote for paged repositories.
 *
 * paged is free software: you may redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License, version 3, as published by
 * the Free Software Foundation, OR under the Paged Media Enterprise License
 * (PMEL), a commercial license available from And The Next GmbH. Full
 * copyright and license information is available in LICENSE.md, distributed
 * with this source code.
 *
 *  @copyright  Copyright (c) And The Next GmbH
 *  @license    AGPL-3.0-only OR Paged Media Enterprise License (PMEL)
 */

//! What the integration tests reach a running paged.server with: the engine's
//! sync client over one plain HTTP agent.

use paged_sync::{Remote, Workspace};

fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .http_status_as_error(false)
        .build()
        .into()
}

/// The repository `repo` (or `workspace/repo`) of the server at `url`.
pub fn repository(url: &str, repo: &str, token: &str) -> Remote {
    Remote::new(agent(), url, repo, token)
}

/// The workspace `ws` of the server at `url`.
pub fn workspace(url: &str, ws: &str, token: &str) -> Workspace {
    Workspace::new(agent(), url, ws, token)
}
