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

// The Direct Layout workspace in one module: its state, docking and body.
// PagedShell loads it only when the workspace's flag is on (editor ADR
// 1251), so an editor that runs the cockpit never fetches it.

import type { ReactNode } from "react";

import type { ShellBodyProps } from "../shell-body";
import { DirectBody } from "./DirectBody";
import { DirectLayoutProvider } from "./direct-layout-state";
import { DockingProvider } from "./DockDrag";

export default function DirectWorkspace({
  services,
  children,
  ...body
}: ShellBodyProps & { services: ReactNode; children?: ReactNode }) {
  return (
    <DirectLayoutProvider>
      {services}
      <DockingProvider>
        <DirectBody {...body}>{children}</DirectBody>
      </DockingProvider>
    </DirectLayoutProvider>
  );
}
