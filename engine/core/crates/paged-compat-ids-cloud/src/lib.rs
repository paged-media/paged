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

//! # paged-compat-ids-cloud — InDesign's cloud REST routes (PM-0022)
//!
//! A compatibility adapter (engine ADRs 1363 and 1364): the REST routes of
//! InDesign's server-side cloud APIs as a [`paged_serve::Service`] beside
//! paged's own job API, on the same server. It maps shapes, names and
//! errors; every job runs as paged's job API runs it:
//!
//! - [`schema`]: the requests and answers, written from the published API
//!   description;
//! - [`map`]: a request as a job (`create-rendition` → `export`,
//!   `merge-data` → `dataMerge`, `merge-data-tags` and `document-info` →
//!   `info`, `remap-links` → `relink`, a custom script → `script`), each
//!   field mapped, held at paged's behaviour or refused;
//! - [`status`]: a job's status as the documented events;
//! - [`scripts`]: custom script bundles, registered and kept on disk;
//! - [`runner`]: the script runners the adapter adds to the job API's
//!   instances (`ids-extendscript`, `ids-uxp`, `ids-capability`), which run
//!   a script through the InDesign scripting adapter;
//! - [`CloudService`]: the routes, with paged's own credentials (an API key
//!   as the bearer token or `x-api-key`; never an outside identity
//!   service), and the count of refused options.
//!
//! Nothing outside the `paged-compat-*` layer depends on it but the `paged`
//! binary that assembles it.

pub mod map;
pub mod runner;
pub mod schema;
pub mod scripts;
mod service;
pub mod status;

pub use service::{CloudService, MOUNTS};
