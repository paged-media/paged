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

// The raster context's Target (image ADR 487; Direct Layout 09.51–09.57):
// "Editing: Pixels", "Editing: Mask · non-destructive", "Editing: Image
// type · non-destructive" — what the next edit inside the image changes,
// read from the session as it changes, and, on a layer with a mask, the
// Pixels | Mask switch. It leads the bar, ahead of the tool in hand's
// options, in the Direct Layout bar and the context toolbar alike.

import type {
  BundleHost,
  ControlBarGroupProps,
  Disposable,
} from "@paged-media/plugin-api";
import { BarSegments } from "@paged-media/panel-kit";
import { t } from "@paged-media/strings";
import { useSyncExternalStore, type ComponentType } from "react";

import { EDIT_KIND, editKindOf, type EditKind } from "../edit-kind";
import type { EditTarget, LayerInfo } from "../engine";
import type { ImageSession } from "../session";
import { EditKindBadge } from "./sections/edit-kind-badge";

export const TARGET_GROUP_ID = "media.paged.image.controlBar.editKind";

export interface TargetReading {
  kind: EditKind;
  layerKind: LayerInfo["kind"] | null;
  index: number;
  hasMask: boolean;
  editTarget: EditTarget;
}

/** What the next edit changes, now. */
export function targetOf(session: ImageSession): TargetReading {
  const layers = session.state().layers;
  const active = layers.layers.find((l) => l.index === layers.active);
  const editTarget = layers.editTarget ?? "pixels";
  return {
    kind: editKindOf(active, editTarget),
    layerKind: active?.kind ?? null,
    index: layers.active,
    hasMask: !!active?.hasMask,
    editTarget,
  };
}

export function makeEditKindGroup(
  session: ImageSession,
): ComponentType<ControlBarGroupProps> {
  const subscribe = (listener: () => void) => {
    const sub = session.onDidChange(listener);
    return () => sub.dispose();
  };
  let key = "";
  let last = targetOf(session);
  const read = () => {
    const next = targetOf(session);
    const k = JSON.stringify(next);
    if (k !== key) {
      key = k;
      last = next;
    }
    return last;
  };
  const TargetGroup = () => {
    const now = useSyncExternalStore(subscribe, read, read);
    return (
      <span
        data-image-target={now.kind}
        style={{ display: "inline-flex", gap: 4, alignItems: "center" }}
      >
        <EditKindBadge kind={now.kind} layerKind={now.layerKind} />
        {now.hasMask && now.layerKind === "pixels" ? (
          <BarSegments<EditTarget>
            id="image.target"
            label={t(EDIT_KIND.target)}
            value={now.editTarget}
            options={[
              { value: "pixels", label: t(EDIT_KIND.pixels) },
              { value: "mask", label: t(EDIT_KIND.mask) },
            ]}
            onChange={(v) => void session.setEditTarget(now.index, v)}
          />
        ) : null}
      </span>
    );
  };
  return TargetGroup;
}

/** Register the Target: first in the image's bar, never folded. */
export function contributeTargetGroup(
  host: BundleHost,
  session: ImageSession,
): Disposable | null {
  if (!host.supports("contribute.controlBarGroup@1")) return null;
  return host.contribute.controlBarGroup({
    id: TARGET_GROUP_ID,
    title: t(EDIT_KIND.target),
    scope: { editContext: "rasterImage" },
    order: 0,
    priority: 100,
    collapse: "never",
    render: makeEditKindGroup(session),
  });
}
