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

// The Perspective Crop bar (Direct Layout 09.50): how many corners are
// placed, the upright size the quad will be cropped to in image px and
// its ratio, and Apply (✓, the tool's Enter) or Cancel (✗, its Escape).
// Cancel clears the quad and leaves the image, its pixel size and the
// frame as they were.

import type {
  ControlContribution,
  ControlGroupContribution,
} from "@paged-media/plugin-api";
import { BarButton, BarReadout } from "@paged-media/panel-kit";
import { t, formatFixed } from "@paged-media/strings";
import { useSyncExternalStore, type ReactElement } from "react";

import {
  commitPerspectiveCropOf,
  perspectiveCropSize,
  type PerspectiveCropMachine,
} from "../perspective-crop-tool";
import type { ImageSession } from "../session";
import { toolContext } from "./kit";
import { IMG_BAR } from "./messages";

const GROUP = "media.paged.image.bar.perspectiveCrop";
const id = (k: string) => `media.paged.image.bar.crop.${k}`;

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/** "3∶4" for 960 × 1280; a size with no small ratio reads as decimals. */
export function ratioText(width: number, height: number): string {
  const g = gcd(width, height);
  const w = width / g;
  const h = height / g;
  if (w <= 32 && h <= 32) return `${w}∶${h}`;
  return `${formatFixed(width / height, 2)}∶1`;
}

interface CropReading {
  corners: number;
  width: number | null;
  height: number | null;
}

function reading(machine: PerspectiveCropMachine): CropReading {
  const q = machine.quad();
  if (!q) return { corners: 0, width: null, height: null };
  const { width, height } = perspectiveCropSize(q);
  return { corners: 4, width, height };
}

export function cropBar(
  session: ImageSession,
  machine: PerspectiveCropMachine,
): { groups: ControlGroupContribution[]; controls: ControlContribution[] } {
  const contexts = [toolContext("perspectiveCrop")];
  let key = "";
  let last: CropReading = reading(machine);
  const get = () => {
    const next = reading(machine);
    const k = `${next.corners}:${next.width}:${next.height}`;
    if (k !== key) {
      key = k;
      last = next;
    }
    return last;
  };
  const useCrop = () => useSyncExternalStore(machine.onChange, get, get);
  const Corners = () => {
    const now = useCrop();
    return (
      <BarReadout
        id="image.crop.corners"
        text={
          now.corners === 0
            ? t(IMG_BAR.cornersNone)
            : t(IMG_BAR.cornersOf, { count: now.corners })
        }
      />
    );
  };
  const Size = ({ axis }: { axis: "width" | "height" }) => {
    const now = useCrop();
    const v = now[axis];
    return (
      <BarReadout
        id={`image.crop.${axis}`}
        text={v === null ? "–" : `${v} px`}
      />
    );
  };
  const Ratio = () => {
    const now = useCrop();
    return (
      <BarReadout
        id="image.crop.ratio"
        text={now.width && now.height ? ratioText(now.width, now.height) : "–"}
      />
    );
  };
  const Confirm = () => {
    const now = useCrop();
    const none = now.corners === 0 ? t(IMG_BAR.cropNone) : null;
    return (
      <span style={{ display: "inline-flex", gap: 4 }}>
        <BarButton
          id="image.crop.apply"
          label={`✓ ${t(IMG_BAR.apply)}`}
          unavailable={none}
          onClick={() => void commitPerspectiveCropOf(machine, session)}
        />
        <BarButton
          id="image.crop.cancel"
          label={`✗ ${t(IMG_BAR.cancel)}`}
          unavailable={none}
          onClick={() => machine.clear()}
        />
      </span>
    );
  };
  const control = (
    k: string,
    label: string,
    priority: number,
    minWidth: number,
    render: () => ReactElement,
  ): ControlContribution => ({
    id: id(k),
    label,
    contexts,
    group: GROUP,
    type: "custom",
    priority,
    minWidth,
    render,
  });
  return {
    groups: [
      {
        id: GROUP,
        label: t(IMG_BAR.cropGroup),
        contexts,
        order: 5,
        priority: 90,
        collapse: "never",
      },
    ],
    controls: [
      control("corners", t(IMG_BAR.corners), 80, 72, () => <Corners />),
      control("width", t(IMG_BAR.width), 85, 56, () => <Size axis="width" />),
      control("height", t(IMG_BAR.height), 85, 56, () => (
        <Size axis="height" />
      )),
      control("ratio", t(IMG_BAR.ratio), 70, 40, () => <Ratio />),
      control("confirm", t(IMG_BAR.apply), 95, 140, () => <Confirm />),
    ],
  };
}
