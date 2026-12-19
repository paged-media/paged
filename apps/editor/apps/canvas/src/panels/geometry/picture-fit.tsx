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

// Direct Layout 18.07 — fitting once, at the frame's focal point.
//
//   Fit once      Fill and crop / Fit whole image, each drawn small on the
//                 selected picture itself, and Fit now: the engine's
//                 `fitFrame` (engine ADR 1397) over every selected picture
//                 frame, one undo step. It writes the picture's placement
//                 and no rule: a later resize keeps that placement.
//   Focal point   the whole picture with the part the frame shows outlined
//                 and the point on it. Dragging it takes the nearest of the
//                 nine points a frame can keep (`FittingAlignment`); the
//                 nine-point picker beside it is the same value.
//
// The drawings use the engine's own fit (`paged_model::fitting`): one scale
// on both axes, the slack or the overhang shared out at the focal point.
// That is CSS `object-fit` at `object-position`, so they need no render.

import { useEffect, useState, type PointerEvent, type ReactNode } from "react";

import {
  ReferencePointGrid,
  mutateReported,
  useCanvasClient,
  useObjectBinding,
  useSelection,
} from "@paged-media/shell";
import { useOriginName } from "@paged-media/shell/control-bar";
import type {
  CanvasClient,
  ElementGeometryItem,
  Mutation,
} from "@paged-media/client";
import { defineMessages, useStrings } from "@paged-media/strings";

const M = defineMessages("app.pictureFit", {
  fitOnce: "Fit once",
  fillAndCrop: "Fill and crop",
  trimsTopBottom: "Cover the frame, trim top and bottom",
  trimsLeftRight: "Cover the frame, trim left and right",
  trims: "Cover the frame, trim what hangs over",
  trimsNothing: "Cover the frame; nothing is trimmed",
  wholeImage: "Fit whole image",
  wholeImageHint: "Keep every edge visible",
  fitNow: "Fit now",
  fitNowHint: "Fits the picture now; resizing the frame later keeps it",
  noPicture: "Select a frame with a picture to fit it.",
  focalPoint: "Focal point",
  focalPreview: "Drag the focal point on the picture",
  fitAction: "fit the picture",
});

/** The two one-time fits, in the engine's words. */
type OneFit = "FillProportionally" | "Proportionally";

/** A picture or a frame: its width and height in any one unit. */
interface Size {
  width: number;
  height: number;
}

/** The part of a picture a frame shows when the picture fills it, as
 *  fractions of the picture. `at` is the focal point, row-major. */
export function shownPart(picture: Size, frame: Size, at: number) {
  const ratio =
    picture.width / picture.height / (frame.width / frame.height) || 1;
  const width = Math.min(1, 1 / ratio);
  const height = Math.min(1, ratio);
  const focal = focalFraction(at);
  return {
    left: focal.x * (1 - width),
    top: focal.y * (1 - height),
    width,
    height,
  };
}

/** Where focal point `at` (0 = top left … 8 = bottom right) lies. */
export function focalFraction(at: number): { x: number; y: number } {
  return { x: (at % 3) / 2, y: Math.floor(at / 3) / 2 };
}

/** The nearest of the nine focal points to a place on the picture. */
export function nearestFocal(x: number, y: number): number {
  const third = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 2);
  return third(y) * 3 + third(x);
}

type Picture = Size & { url: string };

/** The placed picture of `elementId`, or null: none is selected, or its
 *  bytes cannot be read here (a link whose file is elsewhere). `source`
 *  names the picture, so a replaced one is read again. */
function usePicture(
  client: Pick<CanvasClient, "placedAssetBytesBinary">,
  elementId: string | null,
  source: string,
): Picture | null {
  const key = `${elementId ?? ""} ${source}`;
  const [read, setRead] = useState<{ key: string; picture: Picture } | null>(
    null,
  );
  useEffect(() => {
    if (elementId === null) return;
    let live = true;
    let url: string | null = null;
    client.placedAssetBytesBinary(elementId).then(
      (asset) => {
        if (!live || !asset || !(asset.width > 0 && asset.height > 0)) return;
        url = URL.createObjectURL(new Blob([asset.encoded.slice()]));
        const { width, height } = asset;
        setRead({ key, picture: { url, width, height } });
      },
      () => {
        /* no bytes: the drawings show the frame alone */
      },
    );
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [client, elementId, key]);
  return read?.key === key ? read.picture : null;
}

/** `size` scaled into a `max` box, in px. */
function inside(size: Size, max: Size): Size {
  const s = Math.min(max.width / size.width, max.height / size.height);
  return {
    width: Math.max(8, Math.round(size.width * s)),
    height: Math.max(8, Math.round(size.height * s)),
  };
}

function Miniature({
  picture,
  frame,
  fit,
  at,
}: {
  picture: Picture | null;
  frame: Size;
  fit: OneFit;
  at: number;
}) {
  const focal = focalFraction(at);
  return (
    <span
      aria-hidden
      data-fit-preview={fit}
      className="block shrink-0 overflow-hidden border border-input"
      style={{
        ...inside(frame, { width: 64, height: 48 }),
        background: "var(--pg-muted)",
      }}
    >
      {picture && (
        <img
          src={picture.url}
          alt=""
          draggable={false}
          className="block h-full w-full"
          style={{
            objectFit: fit === "FillProportionally" ? "cover" : "contain",
            objectPosition: `${focal.x * 100}% ${focal.y * 100}%`,
          }}
        />
      )}
    </span>
  );
}

function FocalPreview({
  picture,
  frame,
  at,
  onPick,
}: {
  picture: Picture;
  frame: Size;
  at: number;
  onPick: ((at: number) => void) | null;
}) {
  const strings = useStrings();
  const [dragged, setDragged] = useState<number | null>(null);
  const shown = dragged ?? at;
  const part = shownPart(picture, frame, shown);
  const focal = focalFraction(shown);
  const pct = (v: number) => `${v * 100}%`;
  const under = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    return nearestFocal(
      (e.clientX - box.left) / (box.width || 1),
      (e.clientY - box.top) / (box.height || 1),
    );
  };
  return (
    <div
      data-focal-preview={shown}
      title={onPick ? strings.t(M.focalPreview) : undefined}
      className="relative touch-none select-none overflow-hidden border border-input"
      style={{
        ...inside(picture, { width: 132, height: 110 }),
        cursor: onPick ? "crosshair" : "default",
      }}
      onPointerDown={(e) => {
        if (!onPick || e.button !== 0) return;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        setDragged(under(e));
      }}
      onPointerMove={(e) => {
        if (dragged !== null) setDragged(under(e));
      }}
      onPointerUp={(e) => {
        if (dragged === null) return;
        const next = under(e);
        setDragged(null);
        if (next !== at) onPick?.(next);
      }}
      onPointerCancel={() => setDragged(null)}
    >
      <img
        src={picture.url}
        alt=""
        draggable={false}
        className="pointer-events-none block h-full w-full"
      />
      {/* What the frame cuts off is dimmed; the outline is what it shows. */}
      <span
        aria-hidden
        data-shown-part=""
        className="pointer-events-none absolute"
        style={{
          left: pct(part.left),
          top: pct(part.top),
          width: pct(part.width),
          height: pct(part.height),
          outline: "1px solid var(--pg-primary)",
          boxShadow: "0 0 0 999px rgb(0 0 0 / 0.45)",
        }}
      />
      <span
        aria-hidden
        data-focal-point=""
        className="pointer-events-none absolute h-[10px] w-[10px] rounded-full border-2 border-white"
        style={{
          left: `calc(${pct(focal.x)} - ${focal.x * 10}px)`,
          top: `calc(${pct(focal.y)} - ${focal.y * 10}px)`,
          background: "var(--pg-primary)",
        }}
      />
    </div>
  );
}

const IMAGE_URI = { scope: "element" as const, path: "imageUri" };

const sizeOf = (g: ElementGeometryItem): Size => {
  const [top, left, bottom, right] = g.bounds;
  return {
    width: Math.max(1, Math.abs(right - left)),
    height: Math.max(1, Math.abs(bottom - top)),
  };
};

const heading = "text-[10px] uppercase tracking-wide text-muted-foreground";

/** Fit once and the focal point. `at` is the frames' focal point (null:
 *  they disagree); `onPick` writes it, null where it cannot be. */
export function PictureFit({
  at,
  onPick,
  children,
}: {
  at: number | null;
  onPick: ((at: number) => void) | null;
  /** The nine-point picker's field, given the picker. */
  children: (picker: ReactNode) => ReactNode;
}) {
  const strings = useStrings();
  const client = useCanvasClient();
  const originName = useOriginName();
  const { elementSelection, elementGeometry } = useSelection();
  const uri = useObjectBinding(IMAGE_URI);
  const [fit, setFit] = useState<OneFit>("FillProportionally");

  const frames = elementGeometry.filter(
    (g) =>
      g.hasImage === true &&
      elementSelection.some(
        (id) => id.kind === g.id.kind && String(id.id) === String(g.id.id),
      ),
  );
  const first = frames[0] ?? null;
  const picture = usePicture(
    client,
    first ? String(first.id.id) : null,
    uri.value?.type === "text" ? String(uri.value.value ?? "") : "",
  );
  const frame = first ? sizeOf(first) : { width: 4, height: 3 };
  const focal = at ?? 4;

  const trims = () => {
    if (!picture) return M.trims;
    const part = shownPart(picture, frame, focal);
    if (part.width > 0.999 && part.height > 0.999) return M.trimsNothing;
    return part.width < part.height ? M.trimsLeftRight : M.trimsTopBottom;
  };
  const choices = [
    {
      fit: "FillProportionally" as const,
      name: strings.t(M.fillAndCrop),
      hint: strings.t(trims()),
    },
    {
      fit: "Proportionally" as const,
      name: strings.t(M.wholeImage),
      hint: strings.t(M.wholeImageHint),
    },
  ];
  const fitNow = () => {
    const ops = frames.map(
      (g) =>
        ({
          op: "fitFrame",
          args: { elementId: String(g.id.id), fit },
        }) as Mutation,
    );
    if (ops.length === 0) return;
    void mutateReported(
      client,
      ops.length === 1 ? ops[0]! : ({ op: "batch", args: { ops } } as Mutation),
      { action: strings.t(M.fitAction) },
    );
  };

  return (
    <>
      <section className="flex flex-col gap-[6px]" data-fit-once="">
        <div className={heading} id="paged-fit-once">
          {strings.t(M.fitOnce)}
        </div>
        <div
          role="radiogroup"
          aria-labelledby="paged-fit-once"
          className="flex flex-col gap-1"
        >
          {choices.map((c) => (
            <label
              key={c.fit}
              data-fit-choice={c.fit}
              className="flex items-center gap-2 rounded-[6px] border p-[6px] text-[11px]"
              style={{
                borderColor:
                  fit === c.fit
                    ? "var(--pg-primary)"
                    : "var(--pg-control-border)",
                opacity: first ? 1 : 0.55,
              }}
            >
              <input
                type="radio"
                name="paged-fit-once"
                value={c.fit}
                checked={fit === c.fit}
                disabled={!first}
                onChange={() => setFit(c.fit)}
              />
              <Miniature
                picture={picture}
                frame={frame}
                fit={c.fit}
                at={focal}
              />
              <span className="flex min-w-0 flex-col">
                <span>{c.name}</span>
                <span className="text-[10.5px] text-muted-foreground">
                  {c.hint}
                </span>
              </span>
            </label>
          ))}
        </div>
        <button
          type="button"
          data-fit-now=""
          disabled={!first}
          title={strings.t(first ? M.fitNowHint : M.noPicture)}
          className="h-[28px] rounded-[6px] border border-input px-[10px] text-[11px] font-semibold disabled:opacity-55"
          onClick={fitNow}
        >
          {strings.t(M.fitNow)}
        </button>
      </section>
      <section className="flex flex-col gap-[6px]" data-focal-section="">
        <div className={heading}>{strings.t(M.focalPoint)}</div>
        {picture && (
          <FocalPreview
            picture={picture}
            frame={frame}
            at={focal}
            onPick={onPick}
          />
        )}
        {children(
          <>
            <ReferencePointGrid
              value={focal}
              disabled={onPick === null}
              onChange={(i) => onPick?.(i)}
            />
            <span
              className="text-[10.5px]"
              style={{ color: "var(--pg-muted-fg)" }}
              data-focal-name=""
            >
              {at === null ? "—" : originName(at)}
            </span>
          </>,
        )}
      </section>
    </>
  );
}
