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

// Generate Image (paged.generate-image, editor ADR 313; Direct Layout
// 18.08). Before the prompt the panel says where the picture goes (the
// selected frame, its size and whether it holds artwork, or a new frame on
// a page), its shape, and whether the local image model answers. Generate
// preview makes the picture and writes nothing; the designer then replaces
// the frame's picture or places it in a new frame. The destination is
// fixed when the preview starts: when the selection moves on before the
// picture is placed, the panel asks which destination it goes to, and
// nothing changes until the designer chooses and places it. A cancelled or
// refused run keeps the prompt. The model is the ML doors' (`ml.generate@1`):
// never bundled or downloaded by this panel, and a refusal is the
// registry's own sentence, shown as it came.

import { useEffect, useRef, useState } from "react";

import { defineMessages, useStrings } from "@paged-media/strings";
import {
  FocusScope,
  itemKey,
  useCanvasClient,
  usePaged,
  useSelection,
} from "@paged-media/shell";
import { bytesToBase64 } from "@paged-media/helpers";
import { formatLengthPair, useDocumentUnit } from "@paged-media/ui";
import { FieldSelect, FieldTextarea } from "@paged-media/panel-kit";

import {
  aspectFor,
  failureText,
  generationRequest,
  imageDestination,
  pageDestination,
  placeGeneratedImage,
  type ImageDestination,
} from "../../ml/generate-image";
import { useMlService, useMlSnapshot } from "../../ml/scope";
import type { GeneratedImage, MlService } from "../../ml/service";
import { objectNames } from "../output/object-names";

const M = defineMessages("app.generateImagePanel", {
  noService: "The ML service does not run in this editor.",
  destination: "Destination",
  destSelected: "Selected frame",
  destNew: "New frame on page {page}",
  frameLine: "{size} · {content} · page {page}",
  existing: "Existing artwork",
  emptyFrame: "Empty frame",
  frame: "Frame",
  newOnPage: "New frame on page {page}",
  onPage: "page {page}",
  prompt: "Prompt",
  promptHint: "A lighthouse at dusk, oil painting",
  negative: "Leave out",
  shape: "Shape",
  matchFrame: "Match frame · {w}∶{h}",
  square: "Square (1:1)",
  landscape: "Landscape (16:9)",
  portrait: "Portrait (9:16)",
  wide: "Wide (4:3)",
  tall: "Tall (3:4)",
  modelReady: "Local image model ready.",
  modelMissing:
    "No local image model answers yet. Set one up in Settings ▸ Models; the prompt stays here.",
  note: "Preview first. Replace the picture or place a copy in a new frame.",
  generatePreview: "Generate preview",
  generating: "Generating…",
  cancel: "Cancel",
  step: "Step {step} of {total}",
  previewAlt: "The generated preview",
  previewFor: "For {target}",
  replace: "Replace picture",
  place: "Place in new frame",
  discard: "Discard",
  moved:
    "The selection changed while the preview was made. Choose where the picture goes.",
  keepOriginal: "{target}, where the preview started",
  useCurrent: "{target}, selected now",
  done: "Placed. Generated with {provider}. One undo step.",
});

type Shape = "fit" | "square" | "landscape" | "portrait" | "wide" | "tall";

const ASPECTS: Record<Exclude<Shape, "fit">, [number, number]> = {
  square: [1, 1],
  landscape: [16, 9],
  portrait: [9, 16],
  wide: [4, 3],
  tall: [3, 4],
};

function aspectOf(shape: Exclude<Shape, "fit">) {
  const [width, height] = ASPECTS[shape];
  return { width, height };
}

/** A frame's sides as a small ratio ("4∶3"), or the rounded sides. */
function ratioOf(width: number, height: number): { w: number; h: number } {
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const w = Math.round(width);
  const h = Math.round(height);
  const g = gcd(w, h) || 1;
  return w / g <= 32 && h / g <= 32 ? { w: w / g, h: h / g } : { w, h };
}

const sectionTitle =
  "text-[10px] uppercase tracking-wide text-muted-foreground";
const button =
  "text-xs border border-input rounded px-2 py-1 disabled:opacity-50";

type RunState =
  | { kind: "idle" }
  | { kind: "running"; step?: number; total?: number }
  | { kind: "previewed"; made: GeneratedImage }
  | { kind: "done"; provider: string }
  | { kind: "error"; message: string };

/** One destination as a key: a frame by id, a page by id. */
const destKey = (d: ImageDestination | null) =>
  d === null ? "" : d.kind === "frame" ? itemKey(d.id) : `page:${d.pageId}`;

export function GenerateImagePanel() {
  const strings = useStrings();
  const service = useMlService();
  // Re-read when the service changes (a model starts or stops answering).
  useMlSnapshot(service);
  const paged = usePaged();
  const client = useCanvasClient();
  const unit = useDocumentUnit();
  const selection = useSelection();
  const [prompt, setPrompt] = useState("");
  const [negative, setNegative] = useState("");
  const [shape, setShape] = useState<Shape | null>(null);
  /** Into the selected frame, or a new frame on its page. */
  const [into, setInto] = useState<"frame" | "new">("frame");
  const [run, setRun] = useState<RunState>({ kind: "idle" });
  /** Where the picture goes: fixed when the preview starts. */
  const [pinned, setPinned] = useState<ImageDestination | null>(null);
  /** The designer's answer when the selection moved on: the destination
   *  key chosen. */
  const [confirmed, setConfirmed] = useState<string | null>(null);
  const [current, setCurrent] = useState<ImageDestination | null>(null);
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map());
  const abort = useRef<AbortController | null>(null);

  // Where a picture made now would go, read again when the selection does.
  const selectionKey = JSON.stringify(selection.elementSelection);
  useEffect(() => {
    let live = true;
    void imageDestination(paged).then(async (d) => {
      if (!live) return;
      setCurrent(d);
      if (d?.kind === "frame") {
        const found = await objectNames(client, [d.id]).catch(
          () => new Map<string, string>(),
        );
        if (live) setNames((prev) => new Map([...prev, ...found]));
      }
    });
    return () => {
      live = false;
    };
  }, [paged, client, selectionKey]);

  if (!service)
    return (
      <div
        className="p-3 text-xs text-muted-foreground"
        data-generate-panel="none"
      >
        {strings.t(M.noService)}
      </div>
    );

  const pageOf = (pageId: string | null) =>
    (paged.document.handle?.pageIds.indexOf(pageId as never) ?? -1) + 1;
  /** The destination `into` makes of `d`: a frame, or a new frame on the
   *  frame's (or the current) page. */
  const effective = (d: ImageDestination | null): ImageDestination | null =>
    d?.kind !== "frame" || into === "frame"
      ? d
      : (pageDestination(paged, d.pageId) ?? d);
  const describe = (d: ImageDestination | null): string => {
    if (!d) return "";
    if (d.kind === "page")
      return strings.t(M.newOnPage, { page: pageOf(d.pageId) });
    return `${names.get(itemKey(d.id)) ?? strings.t(M.frame)} · ${strings.t(
      M.onPage,
      { page: pageOf(d.pageId) },
    )}`;
  };

  const running = run.kind === "running";
  const previewed = run.kind === "previewed" ? run.made : null;
  const frame = current?.kind === "frame" ? current : null;
  const chosenShape: Shape = shape ?? (frame ? "fit" : "square");
  const moved =
    pinned !== null &&
    (running || previewed !== null) &&
    destKey(effective(current)) !== destKey(pinned);
  const target: ImageDestination | null = !pinned
    ? null
    : !moved
      ? pinned
      : confirmed === destKey(pinned)
        ? pinned
        : confirmed === destKey(effective(current))
          ? effective(current)
          : null;
  const ready = service.canGenerate();

  const start = async () => {
    const at = effective(await imageDestination(paged));
    if (!at) return;
    const aspect =
      chosenShape !== "fit" ? aspectOf(chosenShape) : aspectFor(at);
    const negativePrompt = negative.trim();
    const request = generationRequest(
      { prompt, aspect, ...(negativePrompt ? { negativePrompt } : {}) },
      at,
    );
    const controller = new AbortController();
    abort.current = controller;
    setPinned(at);
    setConfirmed(null);
    setRun({ kind: "running" });
    const answer = await previewOf(service, request, {
      signal: controller.signal,
      onProgress: (p) =>
        setRun({ kind: "running", step: p.step, total: p.total }),
    });
    abort.current = null;
    if ("made" in answer) {
      setRun({ kind: "previewed", made: answer.made });
      return;
    }
    setPinned(null);
    // Cancelled: back to the prompt, as it was.
    setRun(
      controller.signal.aborted
        ? { kind: "idle" }
        : { kind: "error", message: failureText(answer.error) },
    );
  };

  const placeAt = async (mode: "replace" | "place") => {
    if (!previewed || !target) return;
    let failure: string | null = null;
    const outcome = await placeGeneratedImage(
      paged,
      (severity, message) => {
        if (severity === "error") failure = message;
      },
      previewed,
      target,
      mode,
    );
    setPinned(null);
    setConfirmed(null);
    if (outcome.applied)
      setRun({ kind: "done", provider: outcome.provider ?? "" });
    else if (failure) setRun({ kind: "error", message: failure });
    else setRun({ kind: "idle" });
  };

  const discard = () => {
    setRun({ kind: "idle" });
    setPinned(null);
    setConfirmed(null);
  };

  const shown = pinned && (running || previewed) ? pinned : effective(current);
  const ratio = frame ? ratioOf(frame.width, frame.height) : null;

  return (
    <FocusScope>
      <div
        className="p-3 text-sm flex flex-col gap-3"
        data-generate-panel="ready"
      >
        <div
          className="text-xs flex flex-col gap-0.5"
          data-generate-destination={destKey(shown)}
        >
          {frame ? (
            <>
              <strong data-generate-frame-name>
                {names.get(itemKey(frame.id)) ?? strings.t(M.frame)}
              </strong>
              <span className="text-muted-foreground">
                {strings.t(M.frameLine, {
                  size: formatLengthPair(frame.width, frame.height, unit),
                  content: strings.t(
                    frame.hasImage ? M.existing : M.emptyFrame,
                  ),
                  page: pageOf(frame.pageId),
                })}
              </span>
            </>
          ) : current?.kind === "page" ? (
            <strong>
              {strings.t(M.newOnPage, { page: pageOf(current.pageId) })}
            </strong>
          ) : null}
        </div>
        {frame ? (
          <label className="flex flex-col gap-0.5 text-xs">
            <span className={sectionTitle}>{strings.t(M.destination)}</span>
            <FieldSelect
              className="border border-input rounded"
              data-generate-into
              value={into}
              disabled={running || previewed !== null}
              onChange={(e) => setInto(e.target.value as "frame" | "new")}
            >
              <option value="frame">{strings.t(M.destSelected)}</option>
              <option value="new">
                {strings.t(M.destNew, { page: pageOf(frame.pageId) })}
              </option>
            </FieldSelect>
          </label>
        ) : null}
        <label className="flex flex-col gap-0.5 text-xs">
          <span className={sectionTitle}>{strings.t(M.shape)}</span>
          <FieldSelect
            className="border border-input rounded"
            data-generate-shape
            value={chosenShape}
            disabled={running || previewed !== null}
            onChange={(e) => setShape(e.target.value as Shape)}
          >
            {frame && ratio ? (
              <option value="fit">{strings.t(M.matchFrame, ratio)}</option>
            ) : null}
            <option value="square">{strings.t(M.square)}</option>
            <option value="landscape">{strings.t(M.landscape)}</option>
            <option value="portrait">{strings.t(M.portrait)}</option>
            <option value="wide">{strings.t(M.wide)}</option>
            <option value="tall">{strings.t(M.tall)}</option>
          </FieldSelect>
        </label>
        <div
          className="text-xs"
          data-generate-model={ready ? "ready" : "missing"}
          style={ready ? undefined : { color: "var(--pg-muted-fg)" }}
        >
          {strings.t(ready ? M.modelReady : M.modelMissing)}
        </div>
        <label className="flex flex-col gap-0.5 text-xs">
          <span className={sectionTitle}>{strings.t(M.prompt)}</span>
          <FieldTextarea
            className="border border-input rounded px-1"
            data-generate-prompt
            rows={3}
            value={prompt}
            placeholder={strings.t(M.promptHint)}
            onChange={(e) => setPrompt(e.target.value)}
          />
        </label>
        <label className="flex flex-col gap-0.5 text-xs">
          <span className={sectionTitle}>{strings.t(M.negative)}</span>
          <input
            className="border border-input rounded px-1"
            data-generate-negative
            value={negative}
            onChange={(e) => setNegative(e.target.value)}
          />
        </label>
        <div className="text-xs text-muted-foreground" data-generate-note>
          {strings.t(M.note)}
        </div>
        {previewed ? (
          <PreviewImage
            made={previewed}
            alt={strings.t(M.previewAlt)}
            caption={strings.t(M.previewFor, { target: describe(pinned) })}
          />
        ) : null}
        {moved ? (
          <div
            className="flex flex-col gap-1 text-xs"
            role="radiogroup"
            aria-label={strings.t(M.destination)}
            data-generate-moved=""
          >
            <span>{strings.t(M.moved)}</span>
            {[pinned, effective(current)].map((d, i) => (
              <label key={destKey(d)} className="flex items-center gap-1">
                <input
                  type="radio"
                  name="generate-destination"
                  data-generate-confirm={i === 0 ? "original" : "current"}
                  checked={confirmed === destKey(d)}
                  onChange={() => setConfirmed(destKey(d))}
                />
                {strings.t(i === 0 ? M.keepOriginal : M.useCurrent, {
                  target: describe(d),
                })}
              </label>
            ))}
          </div>
        ) : null}
        <div className="flex gap-2 flex-wrap">
          {previewed ? (
            <>
              {target?.kind === "frame" ? (
                <button
                  type="button"
                  className={button}
                  data-action="generate-replace"
                  disabled={!target}
                  onClick={() => void placeAt("replace")}
                >
                  {strings.t(M.replace)}
                </button>
              ) : null}
              <button
                type="button"
                className={button}
                data-action="generate-place"
                disabled={!target}
                onClick={() => void placeAt("place")}
              >
                {strings.t(M.place)}
              </button>
              <button
                type="button"
                className={button}
                data-action="generate-discard"
                onClick={discard}
              >
                {strings.t(M.discard)}
              </button>
            </>
          ) : (
            <button
              type="button"
              className={button}
              data-action="generate-image"
              disabled={running || !prompt.trim() || !current}
              onClick={() => void start()}
            >
              {strings.t(running ? M.generating : M.generatePreview)}
            </button>
          )}
          {running && (
            <button
              type="button"
              className={button}
              data-action="generate-cancel"
              onClick={() => abort.current?.abort()}
            >
              {strings.t(M.cancel)}
            </button>
          )}
        </div>
        {run.kind === "running" && run.step !== undefined && (
          <div className="text-xs text-muted-foreground" data-generate-progress>
            {strings.t(M.step, { step: run.step, total: run.total ?? 0 })}
          </div>
        )}
        {run.kind === "done" && (
          <div className="text-xs" data-generate-status="done">
            {strings.t(M.done, { provider: run.provider })}
          </div>
        )}
        {run.kind === "error" && (
          <div
            role="alert"
            className="text-xs"
            data-generate-status="error"
            style={{ color: "var(--status-error)" }}
          >
            {run.message}
          </div>
        )}
      </div>
    </FocusScope>
  );
}

/** The model's picture for `request`, or what went wrong (outside the
 *  component: the compiler leaves a try/catch with branches uncompiled). */
async function previewOf(
  service: NonNullable<ReturnType<typeof useMlService>>,
  request: Parameters<MlService["generateImage"]>[0],
  options: Parameters<MlService["generateImage"]>[1],
): Promise<{ made: GeneratedImage } | { error: unknown }> {
  try {
    return { made: await service.generateImage(request, options) };
  } catch (error) {
    return { error };
  }
}

/** PNG bytes as a data URL (no object URL to revoke). */
function pngDataUrl(png: Uint8Array): string {
  return `data:image/png;base64,${bytesToBase64(png)}`;
}

/** The generated picture, shown from its own bytes. */
function PreviewImage({
  made,
  alt,
  caption,
}: {
  made: GeneratedImage;
  alt: string;
  caption: string;
}) {
  return (
    <figure className="m-0 flex flex-col gap-1" data-generate-preview="">
      <img
        src={pngDataUrl(made.png)}
        alt={alt}
        className="max-w-full rounded border border-input"
        style={{ aspectRatio: `${made.width} / ${made.height}` }}
      />
      <figcaption className="text-xs text-muted-foreground">
        {caption}
      </figcaption>
    </figure>
  );
}
