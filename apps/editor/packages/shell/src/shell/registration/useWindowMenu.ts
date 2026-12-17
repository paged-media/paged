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

import { useEffect } from "react";
import type { PanelContribution } from "../../registries/panel";
import type { Disposable } from "../../registries/types";
import { useRegistries } from "../../state/registries-context";
import { windowMenuItem } from "./window-menu";

/** Cockpit — the Window menu lists every REGISTERED panel and opens it as a
 *  right-dock tab (`paged.panel.show.*`). Registry-driven so
 *  late-registered plugin/bundle panels appear automatically; this is the
 *  guaranteed reachable home for any custom panel. */
export function useWindowMenu(): void {
  const registries = useRegistries();
  useEffect(() => {
    const items = new Map<string, Disposable>();
    const add = (p: PanelContribution) => {
      if (items.has(p.id)) return;
      // Built before the `try` (the compiler does not lower a conditional
      // inside one, ADR 229); only the registration can throw.
      const item = windowMenuItem(p);
      if (!item) return;
      try {
        items.set(p.id, registries.menus.register(item));
      } catch {
        // Two panels sharing a title — the first one keeps the path.
      }
    };
    for (const p of registries.panels.list()) add(p);
    const sub = registries.panels.onChange((e) => {
      if (e.kind === "registered") add(e.contribution);
      else {
        items.get(e.id)?.dispose();
        items.delete(e.id);
      }
    });
    return () => {
      sub.dispose();
      for (const d of items.values()) d.dispose();
    };
  }, [registries]);
}
