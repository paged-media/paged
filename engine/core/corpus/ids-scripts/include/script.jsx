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

// Conformance case (engine ADR 1326): includes resolved relative to this
// file, then along the include path; a data file included in the middle of
// an array literal; a file evaluated at run time. Each included line keeps
// its own file and line.
#include "lib/helpers.jsxinc"
#includepath "lib"
//@include "format.jsxinc"
var values = [
#include "data/values.txt"
];
var here = $.fileName.replace(/[^\/]*$/, "");
var evaluated = $.evalFile(File(here + "lib/eval.jsx"));
[helperName(), format(values.length), values[1], evaluated, whereHelper, $.line];
