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
import type { OverlayContribution } from "../../registries/overlay";
import type { PanelContribution } from "../../registries/panel";
import type { ToolContribution } from "../../registries/tool";
import { useRegistries } from "../../state/registries-context";

/** Register the panels, overlays and tools the host supplied as
 *  `PagedShell` props, for the shell's lifetime. Each is ref-guarded for
 *  StrictMode's double mount. */
export function useSuppliedContributions(
  panels: PanelContribution[],
  overlays: OverlayContribution[] | undefined,
  tools: ToolContribution[] | undefined,
): void {
  const registries = useRegistries();

  // Register the supplied panels. Show/hide command pairs are NOT
  // built here anymore — the registry-derived installer (B-15 fix,
  // useDerivedContributions) generates them for EVERY panel registration
  // path, props and bundles alike.
  const panelsRegistered = useRef(false);
  useEffect(() => {
    if (panelsRegistered.current) return;
    panelsRegistered.current = true;
    const disposables = panels.map((p) => registries.panels.register(p));
    return () => {
      for (const d of disposables) d.dispose();
      panelsRegistered.current = false;
    };
  }, [registries, panels]);

  // Register the supplied overlay contributions. Same ref guard
  // for StrictMode double-mount; OverlayHost re-renders when the
  // registry fires its onChange events.
  const overlaysRegistered = useRef(false);
  useEffect(() => {
    if (overlaysRegistered.current) return;
    if (!overlays || overlays.length === 0) return;
    overlaysRegistered.current = true;
    const disposables = overlays.map((o) => registries.overlays.register(o));
    return () => {
      for (const d of disposables) d.dispose();
      overlaysRegistered.current = false;
    };
  }, [registries, overlays]);

  // Register the supplied tool contributions (the rail renders the
  // ToolRegistry). Same ref guard; the ToolRail subscribes to the
  // registry's onChange so it picks these up. Tool single-key
  // shortcuts + chrome keys are registered by `useToolKeybindings`,
  // installed by the canvas-app integration child.
  const toolsRegistered = useRef(false);
  useEffect(() => {
    if (toolsRegistered.current) return;
    if (!tools || tools.length === 0) return;
    toolsRegistered.current = true;
    const disposables = tools.map((t) => registries.tools.register(t));
    return () => {
      for (const d of disposables) d.dispose();
      toolsRegistered.current = false;
    };
  }, [registries, tools]);
}
