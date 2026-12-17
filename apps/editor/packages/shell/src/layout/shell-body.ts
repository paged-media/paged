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

// What the shell hands the body it renders: the work area's layout below
// the providers, the registrations and the worker wiring (PagedShell.tsx).
// The body owns how the chrome is arranged; the shell owns what it does.

import type { ComponentType, ReactNode } from "react";
import type { PanelRailItem } from "../chrome/PanelRail";
import type { ModeContribution } from "../registries/mode";
import type { PanelProps } from "../registries/panel";
import type { DropIntent } from "../state/drop-intent";
import type { ChromeHide } from "../shell/registration/useChromeToggles";
import type { ShellSinks } from "../shell/shell-warning";

/** A file dropped on the canvas or handed to the shell's file input: it
 *  takes File ▸ Open's own path (`openFile`). */
export type ShellFileHandler = (
  file: File,
  at?: { clientX: number; clientY: number },
  intent?: DropIntent,
) => void;

export interface ShellBodyProps {
  onFile: ShellFileHandler;
  /** The worker and load status the header shows. */
  status: string;
  /** The sinks the shell's flows report through (the recovery prompt). */
  sinks: ShellSinks;
  /** The host's own tools — every other rail tool came from a bundle. */
  hostToolIds: ReadonlySet<string>;
  /** The chrome hide (Cmd/Ctrl+\, Tab with its preference on). */
  chromeHide: ChromeHide;
  headerExtras?: ReactNode;
  notices?: ReactNode;
  modes?: ModeContribution[];
  panelRail?: PanelRailItem[];
  canvasComponent: ComponentType<PanelProps>;
  /** The host's integration child: renders nothing. */
  children?: ReactNode;
}
