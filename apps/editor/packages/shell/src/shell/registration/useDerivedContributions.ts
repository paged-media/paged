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

import { useEffect, useRef } from "react";
import { installRegistryDerivedContributions } from "../../state/commands/registry-derived";
import { buildToolbarContributions } from "../../state/commands/tool-commands";
import { useRegistries } from "../../state/registries-context";

/** B-15 host-side fix (2026-06-06): tool activation commands + guarded
 *  single-key shortcuts and panel show/hide pairs derive from the
 *  REGISTRIES (live, via onChange) — props-seeded and bundle-registered
 *  contributions get identical treatment. The W screen-preview toggle is
 *  the one prop-independent leftover of the old props-once path. */
export function useDerivedContributions(): void {
  const registries = useRegistries();
  const derivedRegistered = useRef(false);
  useEffect(() => {
    if (derivedRegistered.current) return;
    derivedRegistered.current = true;
    const wToggle = buildToolbarContributions([]);
    const disposables = [
      installRegistryDerivedContributions(registries),
      ...wToggle.commands.map((c) => registries.commands.register(c)),
      ...wToggle.keybindings.map((k) => registries.keybindings.register(k)),
    ];
    return () => {
      for (const d of disposables) d.dispose();
      derivedRegistered.current = false;
    };
  }, [registries]);
}
