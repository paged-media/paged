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

// An engine's drawing surfaces, as a sheet's components open them.

import type { BundleHost } from "@paged-media/plugin-api";
import { FALLBACK_WIDGETS } from "@paged-media/plugin-sdk";

import {
  makeSheetFrameSurface,
  type SheetFrameSurface,
} from "../src/surface/sheet-frame-surface";
import type { FrameSurfaceSession } from "../src/surface/surface-link";

export type How = "ready" | "unsupported" | "engine";

export interface FakeSurface {
  frames: { width: number; height: number; zoom: number; dpr: number }[];
  cpu: unknown;
  lose(why: string): void;
  retries: boolean[];
  disposed: boolean;
}

/** An engine that answers `how` to each canvas in turn. */
export function fakeHost(...how: How[]) {
  const surfaces: FakeSurface[] = [];
  const saved: unknown[] = [];
  const host = {
    widgets: FALLBACK_WIDGETS,
    shell: { saveFile: async (f: unknown) => (saved.push(f), true) },
    contribute: {
      viewSurface(
        _: unknown,
        options: { cpu?: unknown; onLost(why: string): void },
      ) {
        const made: FakeSurface = {
          frames: [],
          cpu: options.cpu,
          lose: options.onLost,
          retries: [true],
          disposed: false,
        };
        surfaces.push(made);
        return {
          opened: Promise.resolve(how[surfaces.length - 1] ?? "ready"),
          draw: async (f: never) => (made.frames.push(f), true),
          retry: async () => made.retries.shift() ?? false,
          dispose: () => {
            made.disposed = true;
          },
        };
      },
    },
  } as unknown as BundleHost;
  return { host, surfaces, saved };
}

/** The DOM of the tests has no canvas that can be handed over. */
export function handsOverCanvases(): void {
  const canvases = HTMLCanvasElement.prototype as {
    transferControlToOffscreen?: () => unknown;
  };
  canvases.transferControlToOffscreen = () => ({});
}

/** A frame's surface over `session`, its cells drawn by `engine`. */
export function frameSurfaceOf(
  session: FrameSurfaceSession,
  engine = fakeHost(),
): SheetFrameSurface {
  handsOverCanvases();
  return makeSheetFrameSurface(session, engine.host);
}
