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

// What the image bar's controls share: the session read as React state,
// the contexts they are scoped to and a percent field.

import type { BundleHost } from "@paged-media/plugin-api";
import { useSyncExternalStore } from "react";

import type { LayerInfo } from "../engine";
import type { ImageSession } from "../session";
import type { BarValue } from "./state";

/** The image's edit context (registered in `activate`). */
export const RASTER_CONTEXT = "rasterImage";

/** The bar context of the image tool `<name>`. */
export const toolContext = (name: string): string =>
  `paged.layout.tool:media.paged.image.tool.${name}`;

/** A session read, followed: `read` is asked on every session change and
 *  its answer kept while it is the same, so the snapshot is stable. */
export interface Followed<T> {
  get(): T;
  subscribe(listener: () => void): () => void;
}

export function follow<T>(session: ImageSession, read: () => T): Followed<T> {
  let key: string | null = null;
  let last: T;
  return {
    get() {
      const next = read();
      const k = JSON.stringify(next) ?? "undefined";
      if (k !== key) {
        key = k;
        last = next;
      }
      return last;
    },
    subscribe(listener) {
      const sub = session.onDidChange(listener);
      return () => sub.dispose();
    },
  };
}

export const useFollowed = <T,>(f: Followed<T>): T =>
  useSyncExternalStore(f.subscribe, f.get, f.get);

export const useValue = <T,>(v: BarValue<T>): T =>
  useSyncExternalStore(v.subscribe, v.get, v.get);

/** The layer edits land in, or null. */
export function activeLayer(session: ImageSession): LayerInfo | null {
  const s = session.state().layers;
  return s.layers.find((l) => l.index === s.active) ?? null;
}

/** A 0…1 value as a percent field. */
export function Percent({
  host,
  id,
  label,
  value,
  onCommit,
}: {
  host: BundleHost;
  id: string;
  label: string;
  value: number;
  onCommit(v: number): void;
}) {
  const { NumericField } = host.widgets;
  return (
    <span data-image-bar-field={id}>
      <NumericField
        value={Math.round(value * 100)}
        min={0}
        max={100}
        suffix="%"
        ariaLabel={label}
        onCommit={(v) => onCommit(Math.min(100, Math.max(0, v)) / 100)}
      />
    </span>
  );
}
