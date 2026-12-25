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

//! Reads a finished PDF back: the file the printer gets, not the document
//! it was made from. [`check`] says where the file breaks the PDF/X level it
//! claims, [`read`] what it holds: each page's boxes and pictures, the
//! fonts and whether they are embedded, and the output intent.

mod check;
mod report;

pub use check::{check, Level};
pub use report::{read, FontUse, OutputIntent, PageReport, PdfReport, Picture};
