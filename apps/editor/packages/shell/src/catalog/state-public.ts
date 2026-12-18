/*
 * This file is part of paged (https://paged.media), the commercial editor
 * for the paged IDML engine.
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

// The catalog's state kit as the shell's entry exports it (Direct Layout,
// ADR 1248): a readout's four states (a value, Mixed, Unavailable,
// Locked), the inspector search held for one scope, and a bound field's
// source, record and value with the words its mark says.

export { ReadoutValue, type ReadoutState } from "./readout";
export { useScopedSearch } from "./property-search";
export { boundWords } from "./object-field";
export { probeBinding, type FieldBinding } from "./property-field-model";
