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

// The `tools` surface of the bundle host (`BundleHost.tools`): the values
// the host's tool-options UI holds for a bundle's tools, and the readouts a
// tool writes (extensions ADR 348).

import type { Disposable } from "./host.js";

/** A tool-option value as the host's tool-options UI stores it. */
export type ToolSettingValue = number | boolean | string;

/** Read access to the values the host's tool-options UI holds for this
 *  bundle's tools (the fields declared in `ToolContribution.options`).
 *  `toolId` must be one of this bundle's own tool ids. Probe
 *  `supports("tools.settings@1")`: without a host backend `settings`
 *  answers `{}` and `onDidChangeSettings` never fires. */
export interface ToolsSurface {
  settings(toolId: string): Readonly<Record<string, ToolSettingValue>>;
  onDidChangeSettings(
    toolId: string,
    listener: (settings: Readonly<Record<string, ToolSettingValue>>) => void,
  ): Disposable;
  /**
   * Extensions ADR 348, amendment 3 (Direct Layout CB-2c) — write the
   * value of one of this tool's READOUT fields (`ToolOptionField.readout`:
   * the distance a measure reads, the page a page tool is over). The host
   * shows it on the control bar and never lets the user edit it. Only a
   * key the tool's options declare `readout: true` is written; any other
   * key throws, so a readout cannot set an option the user chose. Probe
   * `supports("tools.readouts@1")`: without it the call does nothing.
   */
  setReadout(toolId: string, key: string, value: ToolSettingValue): void;
}
