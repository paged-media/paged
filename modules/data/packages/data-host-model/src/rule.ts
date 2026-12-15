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

// The data-driven rule IR (D-13, spec §9.5) — the exact shape the `data-js`
// engine serialises from `evaluate_rule` (`RuleResult`). The engine decided
// WHICH records fired WHICH style (the data-driven half); its one rule writer
// (`paged_merge::rule`, PM-0023 D9), handed this through `doc.dataApply`,
// writes the named DOCUMENT style (never a parallel styling system, never a
// color literal — §9.5). Type-only.

/** The engine's `evaluate_rule` output (`RuleResult`, serde camelCase). `apply`
 *  is a tagged document-style action (`action` discriminant, camelCase
 *  variants). */
export interface RuleResult {
  scope: string;
  /** Stabilized record indices where the `when` condition fired. */
  fires: number[];
  apply:
    | { action: "characterStyle"; name: string }
    | { action: "paragraphStyle"; name: string }
    | { action: "tableStyle"; name: string };
  total: number;
}
