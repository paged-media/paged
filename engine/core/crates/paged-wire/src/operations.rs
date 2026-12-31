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

//! The payloads of the operations the engine makes of others: they need the
//! mutation engine, so a consumer that only reads has none of them.

#[path = "artwork_ops.rs"]
pub mod artwork_ops;
#[path = "brush_ops.rs"]
pub mod brush_ops;
#[path = "composite_ops.rs"]
pub mod composite_ops;
#[path = "live_paint_ops.rs"]
pub mod live_paint_ops;
#[path = "paint_ops.rs"]
pub mod paint_ops;
#[path = "recipe_ops.rs"]
pub mod recipe_ops;
#[path = "slide_ops.rs"]
pub mod slide_ops;
#[path = "structure_ops.rs"]
pub mod structure_ops;
#[path = "style_ops.rs"]
pub mod style_ops;
#[path = "trace_ops.rs"]
pub mod trace_ops;
#[path = "vector_ops.rs"]
pub mod vector_ops;
