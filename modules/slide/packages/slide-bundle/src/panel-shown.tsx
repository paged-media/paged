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

// Whether a panel is on screen. The host opens and closes panels and does not
// say which are open; a hidden tab's effects are unmounted (editor ADR 240),
// so the panel can say it itself.

import type { PanelProps } from "@paged-media/plugin-api";
import { useEffect, type ComponentType } from "react";

export class PanelShown {
  private on = false;
  private readonly listeners = new Set<() => void>();

  get(): boolean {
    return this.on;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  set(on: boolean): void {
    this.on = on;
    for (const listener of [...this.listeners]) listener();
  }
}

/** `Panel`, saying in `shown` while it is on screen. */
export function trackPanel(
  shown: PanelShown,
  Panel: ComponentType<PanelProps>,
): ComponentType<PanelProps> {
  function Tracked(props: PanelProps) {
    useEffect(() => {
      shown.set(true);
      return () => shown.set(false);
    }, []);
    return <Panel {...props} />;
  }
  return Tracked;
}
