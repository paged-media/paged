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

// The crop sheet (the brief's 14.04; engine ADR 1399): a picture field's
// picture positioned in its frame, full width under the field. The zoom
// slider stays within the bounds the template sets (the engine refuses any
// other zoom from a filler), the arrows and the arrow keys move the
// picture, Reset covers the frame again, and the resolution it would print
// at is said as it changes. Nothing reaches the document until Use this
// crop, so Cancel leaves the picture and its crop as they were.
//
// The camera is offered where the browser has one and starts only when the
// customer asks for it. A refusal is remembered for the editor: the sheet
// offers the device's pictures instead and never asks again by itself.

import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactElement,
} from "react";

import type { TemplateFieldSummary } from "@paged-media/client";
import { Slider, StatusLine, refusalText, space } from "@paged-media/panel-kit";
import {
  scoped,
  touchTargetStyle,
  useCanvasClient,
  useEditorScope,
  useTouchSized,
} from "@paged-media/shell";
import { defineMessages, useStrings } from "@paged-media/strings";

import {
  DEFAULT_ZOOM,
  clampDraft,
  draftOf,
  nudge,
  ppiAt,
  transformOf,
  type CropDraft,
  type CropGeometry,
  type Direction,
  type Matrix,
} from "./crop";
import type { FieldTarget } from "./fit";
import { usePreviewSandbox } from "./preview-sandbox";

export const CROP = defineMessages("templateCrop", {
  open: "Position artwork",
  title: "Position artwork",
  file: "File",
  zoom: "Zoom",
  left: "Move left",
  right: "Move right",
  up: "Move up",
  down: "Move down",
  reset: "Reset",
  fills: "The picture fills the print area at {ppi} ppi.",
  low: "The picture prints at {ppi} ppi, below the {min} ppi this template asks for.",
  choose: "Choose another picture",
  device: "Device",
  camera: "Take photo",
  capture: "Use this photo",
  declined:
    "Camera access was declined. Choose a picture from the device instead.",
  cameraFailed: "The camera could not start. Choose a picture from the device.",
  note: "Move the picture within the crop. The rest of the design stays in place.",
  apply: "Use this crop",
  cancel: "Cancel",
  bounds: "The template allows {min} % to {max} %.",
});

/** Per editor: the customer declined the camera, so it is not asked for
 *  again by itself. */
const CAMERA = scoped("templateCrop.camera", () => {
  let declined = false;
  return {
    declined: () => declined,
    decline() {
      declined = true;
    },
  };
});

const IMAGE_ACCEPT = "image/*";

type Camera = "idle" | "asking" | "live" | "declined" | "failed";

function hasCamera(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getUserMedia === "function"
  );
}

function geometryOf(target: FieldTarget): CropGeometry | null {
  const frame = target.frameBounds;
  if (!frame) return null;
  const pixels = target.pixels ?? [
    Math.max(1, frame[3] - frame[1]),
    Math.max(1, frame[2] - frame[0]),
  ];
  return {
    frame: [frame[0], frame[1], frame[2], frame[3]],
    pixels: [pixels[0], pixels[1]],
  };
}

export interface CropSheetProps {
  row: TemplateFieldSummary;
  target: FieldTarget;
  /** Places a chosen picture in the field, as the form does; false when
   *  it was refused (the form says why). */
  place(file: File): Promise<boolean>;
  onClose(): void;
}

export function CropSheet({
  row,
  target,
  place,
  onClose,
}: CropSheetProps): ReactElement {
  const strings = useStrings();
  const client = useCanvasClient();
  const scope = useEditorScope();
  const camera = scope.get(CAMERA);
  // The customer preview tests a customer who declined the camera.
  const declinedInPreview = usePreviewSandbox()?.cameraDeclined === true;
  const touch = useTouchSized();
  const touchStyle = touchTargetStyle(touch);
  const bounds = row.field.constraints?.zoom ?? DEFAULT_ZOOM;
  const geometry = geometryOf(target);
  const start: CropDraft = geometry
    ? clampDraft(
        geometry,
        draftOf(geometry, (target.transform ?? null) as Matrix | null),
        bounds,
      )
    : { zoom: 100, dx: 0, dy: 0 };
  const [draft, setDraft] = useState<CropDraft>(start);
  const [file, setFile] = useState<File | null>(null);
  const [cameraState, setCameraState] = useState<Camera>(
    camera.declined() || declinedInPreview ? "declined" : "idle",
  );
  const [message, setMessage] = useState<string | null>(null);
  const video = useRef<HTMLVideoElement | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const deviceInput = useRef<HTMLInputElement | null>(null);

  // The camera stops with the sheet.
  useEffect(
    () => () => {
      for (const track of stream.current?.getTracks() ?? []) track.stop();
      stream.current = null;
    },
    [],
  );

  const move = (direction: Direction, big: boolean) => {
    if (geometry) setDraft((d) => nudge(geometry, d, direction, big, bounds));
  };
  const setZoom = (zoom: number) => {
    if (geometry) setDraft((d) => clampDraft(geometry, { ...d, zoom }, bounds));
    else
      setDraft((d) => ({
        ...d,
        zoom: Math.min(bounds.max, Math.max(bounds.min, zoom)),
      }));
  };
  const reset = () =>
    setDraft({ zoom: Math.max(100, bounds.min), dx: 0, dy: 0 });

  const onKey = (e: KeyboardEvent) => {
    const direction = (
      {
        ArrowLeft: "left",
        ArrowRight: "right",
        ArrowUp: "up",
        ArrowDown: "down",
      } as const
    )[e.key as "ArrowLeft"];
    if (!direction) return;
    e.preventDefault();
    e.stopPropagation();
    move(direction, e.shiftKey);
  };

  const chose = (next: File) => {
    setFile(next);
    setDraft({ zoom: Math.max(100, bounds.min), dx: 0, dy: 0 });
  };

  const startCamera = async () => {
    if (camera.declined() || declinedInPreview || !hasCamera()) return;
    setCameraState("asking");
    try {
      const media = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
      });
      stream.current = media;
      setCameraState("live");
      if (video.current) video.current.srcObject = media;
    } catch (error) {
      const name = (error as { name?: string } | null)?.name;
      if (name === "NotAllowedError" || name === "SecurityError") {
        camera.decline();
        setCameraState("declined");
      } else setCameraState("failed");
      deviceInput.current?.focus();
    }
  };

  const capture = async () => {
    const v = video.current;
    if (!v) return;
    const canvas = document.createElement("canvas");
    canvas.width = v.videoWidth || 1;
    canvas.height = v.videoHeight || 1;
    canvas.getContext("2d")?.drawImage(v, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.92),
    );
    for (const track of stream.current?.getTracks() ?? []) track.stop();
    stream.current = null;
    setCameraState("idle");
    if (blob) chose(new File([blob], "camera.jpg", { type: "image/jpeg" }));
  };

  const use = async () => {
    setMessage(null);
    let at = target;
    if (file) {
      if (!(await place(file))) return;
      const rows = await client.templateFields();
      const fresh = rows
        .find((r) => r.field.name === row.field.name)
        ?.targets?.find((t) => t.itemId === target.itemId);
      if (fresh) at = fresh;
    }
    const g = geometryOf(at);
    if (g && at.elementId) {
      const id = at.elementId as { kind: string; id: unknown };
      const reply = await client.mutate({
        op: "set",
        args: {
          address: `${id.kind}:${String(id.id)}`,
          path: "imageContentTransform",
          value: {
            type: "transform",
            value: [...transformOf(g, clampDraft(g, draft, bounds))],
          },
        },
      });
      if (reply.kind === "mutationFailed") {
        setMessage(refusalText(reply.payload.error));
        return;
      }
    }
    onClose();
  };

  const ppi =
    target.ppi != null && target.zoom != null && !file
      ? Math.round(ppiAt({ ppi: target.ppi, zoom: target.zoom }, draft))
      : null;
  const min = row.field.constraints?.minPpi ?? null;
  const frameW = geometry ? geometry.frame[3] - geometry.frame[1] : 4;
  const frameH = geometry ? geometry.frame[2] - geometry.frame[0] : 3;
  const scale = draft.zoom / 100;
  const pictureAspect = geometry
    ? geometry.pixels[0] / geometry.pixels[1]
    : frameW / frameH;
  const coverW = Math.max(frameW, frameH * pictureAspect);
  const picW = (coverW / frameW) * 100 * scale;
  const picH = (coverW / pictureAspect / frameH) * 100 * scale;
  const tool = (direction: Direction, label: string, glyph: string) => (
    <button
      type="button"
      aria-label={label}
      title={label}
      data-crop-move={direction}
      style={touchStyle}
      onClick={() => move(direction, false)}
    >
      {glyph}
    </button>
  );

  return (
    <section
      data-crop-sheet={row.field.name}
      aria-label={strings.t(CROP.title)}
      style={{
        display: "grid",
        gap: space[2],
        padding: space[2],
        border: "1px solid var(--pg-border)",
        borderRadius: "var(--radius-md)",
        width: "100%",
        boxSizing: "border-box",
      }}
    >
      <div style={{ fontWeight: 600 }}>{strings.t(CROP.title)}</div>
      <div
        data-crop-preview
        tabIndex={0}
        role="application"
        aria-label={strings.t(CROP.note)}
        onKeyDown={onKey}
        style={{
          position: "relative",
          width: "100%",
          aspectRatio: `${frameW} / ${frameH}`,
          overflow: "hidden",
          background: "var(--pg-muted)",
          outline: "1px solid var(--pg-border)",
        }}
      >
        <div
          data-crop-picture
          style={{
            position: "absolute",
            width: `${picW}%`,
            height: `${picH}%`,
            left: `${50 - picW / 2 + (draft.dx / frameW) * 100}%`,
            top: `${50 - picH / 2 + (draft.dy / frameH) * 100}%`,
            background:
              "linear-gradient(135deg, var(--pg-primary) 0%, var(--pg-muted-fg) 100%)",
            opacity: 0.55,
          }}
        />
        {cameraState === "live" ? (
          <video
            ref={video}
            data-crop-video
            autoPlay
            playsInline
            muted
            style={{ position: "absolute", inset: 0, width: "100%" }}
          />
        ) : null}
      </div>
      <div
        style={{
          display: "flex",
          gap: space[2],
          fontSize: "var(--dock-text-2)",
        }}
      >
        <span style={{ fontWeight: 600 }}>{strings.t(CROP.file)}</span>
        <span data-crop-file-name style={{ flex: 1, minWidth: 0 }}>
          {file?.name ?? fileNameOf(row)}
        </span>
      </div>
      <label
        style={{
          display: "grid",
          gap: space[1],
          fontSize: "var(--dock-text-2)",
        }}
      >
        <span style={{ display: "flex", justifyContent: "space-between" }}>
          <span style={{ fontWeight: 600 }}>{strings.t(CROP.zoom)}</span>
          <span data-crop-zoom-value>{Math.round(draft.zoom)}%</span>
        </span>
        <Slider
          data-crop-zoom
          min={bounds.min}
          max={bounds.max}
          step={1}
          value={Math.round(draft.zoom)}
          valueText={`${Math.round(draft.zoom)} %`}
          onChange={setZoom}
        />
        <span style={{ color: "var(--pg-muted-fg)" }}>
          {strings.t(CROP.bounds, { min: bounds.min, max: bounds.max })}
        </span>
      </label>
      <div style={{ display: "flex", gap: space[1], flexWrap: "wrap" }}>
        {tool("left", strings.t(CROP.left), "←")}
        {tool("up", strings.t(CROP.up), "↑")}
        {tool("down", strings.t(CROP.down), "↓")}
        {tool("right", strings.t(CROP.right), "→")}
        <button
          type="button"
          data-crop-reset
          style={touchStyle}
          onClick={reset}
        >
          {strings.t(CROP.reset)}
        </button>
      </div>
      {ppi !== null ? (
        <StatusLine
          tone={min !== null && ppi < min ? "warn" : "info"}
          attr="data-crop-ppi"
        >
          {min !== null && ppi < min
            ? strings.t(CROP.low, { ppi, min })
            : strings.t(CROP.fills, { ppi })}
        </StatusLine>
      ) : null}
      <div style={{ display: "flex", gap: space[2], flexWrap: "wrap" }}>
        <label
          data-crop-device
          style={{
            ...touchStyle,
            display: "inline-flex",
            alignItems: "center",
            gap: space[1],
            cursor: "pointer",
          }}
        >
          {strings.t(CROP.choose)}{" "}
          <span style={{ color: "var(--pg-muted-fg)" }}>
            {strings.t(CROP.device)}
          </span>
          <input
            ref={deviceInput}
            type="file"
            accept={IMAGE_ACCEPT}
            data-crop-file={row.field.name}
            style={{ position: "absolute", width: 1, height: 1, opacity: 0 }}
            onChange={(e) => {
              const next = e.currentTarget.files?.[0];
              e.currentTarget.value = "";
              if (next) chose(next);
            }}
          />
        </label>
        {hasCamera() && cameraState !== "declined" ? (
          cameraState === "live" ? (
            <button
              type="button"
              data-crop-capture
              style={touchStyle}
              onClick={() => void capture()}
            >
              {strings.t(CROP.capture)}
            </button>
          ) : (
            <button
              type="button"
              data-crop-camera
              disabled={cameraState === "asking"}
              style={touchStyle}
              onClick={() => void startCamera()}
            >
              {strings.t(CROP.camera)}
            </button>
          )
        ) : null}
      </div>
      {cameraState === "declined" || cameraState === "failed" ? (
        <StatusLine tone="warn" attr="data-crop-camera-declined">
          {strings.t(
            cameraState === "declined" ? CROP.declined : CROP.cameraFailed,
          )}
        </StatusLine>
      ) : null}
      <div
        style={{ color: "var(--pg-muted-fg)", fontSize: "var(--dock-text-2)" }}
      >
        {strings.t(CROP.note)}
      </div>
      <StatusLine tone="error" attr="data-crop-problem">
        {message}
      </StatusLine>
      <div style={{ display: "flex", gap: space[2] }}>
        <button
          type="button"
          data-crop-use
          style={{ ...touchStyle, fontWeight: 600 }}
          onClick={() => void use()}
        >
          {strings.t(CROP.apply)}
        </button>
        <button
          type="button"
          data-crop-cancel
          style={touchStyle}
          onClick={onClose}
        >
          {strings.t(CROP.cancel)}
        </button>
      </div>
    </section>
  );
}

function fileNameOf(row: TemplateFieldSummary): string {
  const uri = row.value?.kind === "image" ? row.value.uri : "";
  const tail = uri.split(/[\\/]/).pop() ?? uri;
  try {
    return decodeURIComponent(tail);
  } catch {
    return tail;
  }
}
