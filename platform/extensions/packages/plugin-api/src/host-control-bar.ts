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

// The control bar's doors of `host.contribute` (extensions ADR 348; its
// amendment 2 is Direct Layout C1): a control-bar group per edit context, a
// control and a labelled group of controls the host allocates. Re-exported
// from host.ts, whose ContributionSurface extends them.

import type {
  ControlBarGroupContribution,
  ControlContribution,
  ControlGroupContribution,
  Disposable,
} from "./editor.js";

/** The control bar's doors of {@link ContributionSurface}. */
export interface ControlBarDoors {
  /**
   * Register a CONTROL-BAR GROUP (extensions ADR 348, C1): a segment of
   * the host's control bar shown while the edit context `scope` names is
   * active. See {@link ControlBarGroupContribution}. The id is
   * namespaced; the scope borrows the context's declaration
   * (`contributes.editContexts[]`) and the context must be registered by
   * this bundle. Probe `supports("contribute.controlBarGroup@1")` for the
   * door and `supports("controlBar.groups@1")` for a host that renders
   * it (without one the door warns and registers nothing).
   */
  controlBarGroup(contribution: ControlBarGroupContribution): Disposable;
  /**
   * Register a CONTROL of the host's control bar (extensions ADR 348,
   * amendment 2; Direct Layout C1): a field, toggle or action the host
   * allocates, moves into More, lets the user pin and reorder, and finds
   * by search. See {@link ControlContribution}. The id is namespaced. Each
   * of its `contexts` is one of the host's layout contexts
   * (`paged.layout.*`) or an edit context this bundle registered (it
   * borrows the context's declaration, as {@link controlBarGroup} does).
   * It needs `property`, `command` or `render`, and not both `property`
   * and `command`; `custom` needs `render`. Probe
   * `supports("contribute.control@1")` for the door and
   * `supports("controlBar.controls@1")` for a host that draws it (without
   * one the door warns and registers nothing).
   */
  control(contribution: ControlContribution): Disposable;
  /**
   * Register a labelled GROUP of controls (extensions ADR 348, amendment
   * 2): its label, ↗ detail, priority and how it collapses. Same gates as
   * {@link control}.
   */
  controlGroup(contribution: ControlGroupContribution): Disposable;
}
