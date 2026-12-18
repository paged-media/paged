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

// The control bar for a placed picture (CB-2a). Three targets kept apart:
// the frame (its path and its place on the page), the placement (the
// picture inside it), and the pixels (the image module's Edit level).
//
//   paged.layout.picture   the frame (09.23): Enter Placement, Fit image
//                          and Fill frame (the engine's fitting: the frame
//                          keeps its size), the effective resolution of
//                          this placement (it opens Links on it) and Edit
//                          pixels; the frame's own X/Y/W/H are the
//                          Transform group beside it
//   paged.imageContent     the placement (09.24): Back to the frame, the
//                          picture's scale and its offsets from the frame's
//                          edge, in the frame's own space
//                          (`imageContentTransform`), the focal
//                          point fitting keeps (`frameFittingReferencePoint`),
//                          the resolution, and Replace this placement,
//                          which says how many other frames keep the link

import type { CanvasClient, ElementId } from "@paged-media/client";
import {
  IMAGE_CONTENT_CONTEXT,
  frameLevelDepth,
  useCanvasClient,
  useEditContextEntry,
  useEditContextStack,
  useObjectModel,
  useObjectProperty,
  useRegistries,
  useSelection,
  type ControlContribution,
  type ControlGroupContribution,
} from "@paged-media/shell";
import { BAR_CONTEXT } from "@paged-media/shell/control-bar-ui";
import { t, useStrings } from "@paged-media/strings";

import { PICTURE_COMMAND_IDS } from "../../commands/target-commands/picture";
import { NumField } from "../fields";
import { BarButton, BarChoice } from "./kit";
import { OB } from "./messages";
import { useDocumentRead } from "./reads";
import { barContribution, type BarContribution } from "./types";

const PICTURE = [BAR_CONTEXT.picture] as const;
const PLACEMENT = [IMAGE_CONTENT_CONTEXT] as const;

/** The frame level only: inside the frame the placement's controls
 *  stand instead. */
const atFrameLevel = (s: { editContext?: string | null }) =>
  s.editContext === IMAGE_CONTENT_CONTEXT
    ? { available: false as const, reason: "" }
    : { available: true as const };

/** The picture frame the bar is about: the content level's frame, else
 *  the one selected frame. */
function usePictureFrame(): ElementId | null {
  const contexts = useEditContextStack();
  const { elementSelection } = useSelection();
  const root =
    contexts.active?.type === IMAGE_CONTENT_CONTEXT
      ? (contexts.active.scopeRoot ?? null)
      : null;
  return root ?? (elementSelection.length === 1 ? elementSelection[0]! : null);
}

/** This placement's link facts, read again on every document change. */
function useLinkFacts(frame: ElementId | null) {
  const client = useCanvasClient();
  return useDocumentRead(JSON.stringify(frame), () =>
    frame ? linkFactsOf(client, frame) : Promise.resolve(null),
  );
}

async function linkFactsOf(client: CanvasClient, frame: ElementId) {
  const e = await client.explain(frame);
  return e.link ?? null;
}

function useInvoke() {
  const registries = useRegistries();
  return (command: string, payload?: unknown) =>
    void registries.commands.invoke(command, payload).catch(() => {});
}

// ── 09.23 ────────────────────────────────────────────────────────────

/** Enter the placement: the frame's Content level, as a double-click,
 *  Adjust crop and the Frame · Content · Edit control enter it. */
function EnterPlacement() {
  const strings = useStrings();
  const frame = usePictureFrame();
  const { enterFrameLevel } = useEditContextEntry();
  return (
    <BarButton
      testId="enter-placement"
      title={strings.t(OB.placementTitle)}
      disabled={!frame}
      onClick={() => {
        if (frame) void enterFrameLevel(frame, "content");
      }}
    >
      {strings.t(OB.placement)}
    </BarButton>
  );
}

function FitImage() {
  const strings = useStrings();
  const invoke = useInvoke();
  return (
    <BarButton
      testId="fit-image"
      title={strings.t(OB.fitImageTitle)}
      onClick={() => invoke(PICTURE_COMMAND_IDS.fitImage)}
    >
      {strings.t(OB.fitImage)}
    </BarButton>
  );
}

function FillFrame() {
  const strings = useStrings();
  const invoke = useInvoke();
  return (
    <BarButton
      testId="fill-frame"
      title={strings.t(OB.fillFrameTitle)}
      onClick={() => invoke(PICTURE_COMMAND_IDS.fillFrame)}
    >
      {strings.t(OB.fillFrame)}
    </BarButton>
  );
}

/** The effective resolution of this placement; a press shows it in
 *  Links. */
function Resolution() {
  const strings = useStrings();
  const invoke = useInvoke();
  const frame = usePictureFrame();
  const link = useLinkFacts(frame);
  const ppi = link?.effectivePpi ?? null;
  return (
    <BarButton
      testId="picture-resolution"
      title={strings.t(OB.resolutionTitle)}
      disabled={!link}
      onClick={() => invoke(PICTURE_COMMAND_IDS.showInLinks)}
    >
      <span data-ppi={ppi === null ? undefined : Math.round(ppi)}>
        {ppi === null
          ? "—"
          : strings.t(OB.resolutionValue, { ppi: Math.round(ppi) })}
      </span>
    </BarButton>
  );
}

function EditPixels() {
  const strings = useStrings();
  const invoke = useInvoke();
  return (
    <BarButton
      testId="edit-pixels"
      title={strings.t(OB.editPixelsTitle)}
      onClick={() => invoke(PICTURE_COMMAND_IDS.editImage)}
    >
      {strings.t(OB.editPixels)}
    </BarButton>
  );
}

// ── 09.24 ────────────────────────────────────────────────────────────

/** Back to the frame level: the placement's edit context left. */
function BackToFrame() {
  const strings = useStrings();
  const contexts = useEditContextStack();
  const frame = usePictureFrame();
  return (
    <BarButton
      testId="placement-back"
      title={strings.t(OB.backTitle)}
      keys="Escape"
      disabled={!frame}
      onClick={() => {
        if (frame)
          void contexts.leaveTo(
            frameLevelDepth(contexts.stack, frame),
            "breadcrumb",
          );
      }}
    >
      {strings.t(OB.backToFrame)}
    </BarButton>
  );
}

type Matrix = [number, number, number, number, number, number];

const isUnset = (value: unknown) =>
  value === null ||
  (typeof value === "object" &&
    !Array.isArray(value) &&
    (value as { value?: unknown }).value === null);

/** A transform as the object model reads it: the six numbers, bare or
 *  in their typed wrapper. */
function matrixOf(value: unknown): Matrix | null {
  const v =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as { value?: unknown }).value
      : value;
  return Array.isArray(v) &&
    v.length === 6 &&
    v.every((n) => typeof n === "number")
    ? (v as Matrix)
    : null;
}

/** The placement's matrix in the frame's own space: the frame's
 *  `imageContentTransform`. Unset (the picture as placed) reads as the
 *  identity. `edge` is the frame's own top-left corner, which the offsets
 *  are measured from. */
function usePlacement() {
  const model = useObjectModel();
  const frame = usePictureFrame();
  const { elementGeometry } = useSelection();
  const geometry = frame
    ? elementGeometry.find(
        (g) => JSON.stringify(g.id) === JSON.stringify(frame),
      )
    : undefined;
  const edge: [number, number] = geometry
    ? [geometry.bounds[1], geometry.bounds[0]]
    : [0, 0];
  const field = useObjectProperty({
    path: "imageContentTransform",
    targets: frame && model ? [model.addressOf(frame)] : [],
  });
  const s = field.state;
  // No transform of its own is the identity, as the engine's content
  // gestures and its renderer read it.
  const m =
    s.state === "value"
      ? (matrixOf(s.value) ??
        (isUnset(s.value) ? ([1, 0, 0, 1, 0, 0] as Matrix) : null))
      : s.state === "absent"
        ? ([1, 0, 0, 1, 0, 0] as Matrix)
        : null;
  return { m, edge, commit: field.commit, state: s.state };
}

/** The picture's scale (its x axis's length, as InDesign reads it). */
export const placementScale = (m: Matrix) => Math.hypot(m[0], m[1]);

/** `m` scaled to `scale` about its own origin (the offsets kept). */
export function withScale(m: Matrix, scale: number): Matrix {
  const k = scale / (placementScale(m) || 1);
  return [m[0] * k, m[1] * k, m[2] * k, m[3] * k, m[4], m[5]];
}

function PlacementScale() {
  const strings = useStrings();
  const { m, commit } = usePlacement();
  return (
    <NumField
      bareLabel
      label={strings.t(OB.placementScale)}
      title={strings.t(OB.placementScaleTitle)}
      value={m ? Math.round(placementScale(m) * 1000) / 10 : null}
      unit="%"
      min={1}
      max={10000}
      onCommit={
        m && commit
          ? (n) => void commit(withScale(m, n / 100)).catch(() => {})
          : null
      }
      testId="placement-scale"
    />
  );
}

function PlacementOffset({ axis }: { axis: "x" | "y" }) {
  const strings = useStrings();
  const { m, edge, commit } = usePlacement();
  const i = axis === "x" ? 4 : 5;
  const from = axis === "x" ? edge[0] : edge[1];
  return (
    <NumField
      bareLabel
      length
      label={strings.t(axis === "x" ? OB.offsetX : OB.offsetY)}
      title={strings.t(axis === "x" ? OB.offsetXTitle : OB.offsetYTitle)}
      value={m ? m[i] - from : null}
      unit="pt"
      onCommit={
        m && commit
          ? (n) => {
              const next = [...m] as Matrix;
              next[i] = from + n;
              void commit(next).catch(() => {});
            }
          : null
      }
      onStep={
        m && commit
          ? (delta) => {
              const next = [...m] as Matrix;
              next[i] = m[i] + delta;
              void commit(next).catch(() => {});
            }
          : undefined
      }
      testId={`placement-offset-${axis}`}
    />
  );
}

function OffsetX() {
  return <PlacementOffset axis="x" />;
}

function OffsetY() {
  return <PlacementOffset axis="y" />;
}

const ANCHORS = [
  ["TopLeftAnchor", OB.anchorTopLeft],
  ["TopCenterAnchor", OB.anchorTopCenter],
  ["TopRightAnchor", OB.anchorTopRight],
  ["LeftCenterAnchor", OB.anchorLeftCenter],
  ["CenterAnchor", OB.anchorCenter],
  ["RightCenterAnchor", OB.anchorRightCenter],
  ["BottomLeftAnchor", OB.anchorBottomLeft],
  ["BottomCenterAnchor", OB.anchorBottomCenter],
  ["BottomRightAnchor", OB.anchorBottomRight],
] as const;
type Anchor = (typeof ANCHORS)[number][0];

function FocalPoint() {
  const strings = useStrings();
  const model = useObjectModel();
  const frame = usePictureFrame();
  const field = useObjectProperty({
    path: "frameFittingReferencePoint",
    targets: frame && model ? [model.addressOf(frame)] : [],
  });
  const s = field.state;
  const raw =
    s.state === "value"
      ? s.value
      : s.state === "absent"
        ? (field.row?.default ?? "CenterAnchor")
        : null;
  const value = ANCHORS.some(([a]) => a === raw) ? (raw as Anchor) : null;
  return (
    <BarChoice
      testId="focal-point"
      label={strings.t(OB.focalPointTitle)}
      value={value}
      disabled={!field.commit}
      options={ANCHORS.map(([a, m]) => [a, strings.t(m)] as const)}
      onChange={(a) => void field.commit?.(a).catch(() => {})}
    />
  );
}

/** Replace the picture of this frame only; the other placements of the
 *  same link are counted and keep theirs. */
function ReplaceThisPlacement() {
  const strings = useStrings();
  const invoke = useInvoke();
  const frame = usePictureFrame();
  const link = useLinkFacts(frame);
  const others = link?.sameLink.length ?? 0;
  return (
    <BarButton
      testId="replace-placement"
      title={strings.t(OB.thisPlacementTitle, { count: others })}
      disabled={!frame || link?.replacePermitted === false}
      onClick={() =>
        invoke(PICTURE_COMMAND_IDS.replace, frame ? { targets: [frame] } : {})
      }
    >
      <span data-same-link={others}>{strings.t(OB.thisPlacement)}</span>
    </BarButton>
  );
}

export function pictureContribution(): BarContribution {
  const { g, c } = barContribution();
  const frameOnly = { availability: atFrameLevel };
  const groups: ControlGroupContribution[] = [
    g("picture", t(OB.image), PICTURE, 13, {
      priority: 70,
      detail: { panel: "paged.links" },
      compact: { hides: ["paged.layout.editPixels"] },
    }),
    g("placement", t(OB.placement), PLACEMENT, 10, {
      priority: 90,
      collapse: "never",
      detail: { panel: "paged.links" },
      compact: { hides: ["paged.layout.focalPoint"] },
    }),
  ];
  const controls: ControlContribution[] = [
    c("enterPlacement", "picture", t(OB.enter), PICTURE, {
      type: "action",
      command: PICTURE_COMMAND_IDS.crop,
      minWidth: 80,
      render: EnterPlacement,
      ...frameOnly,
    }),
    c("fitImage", "picture", t(OB.fit), PICTURE, {
      type: "action",
      command: PICTURE_COMMAND_IDS.fitImage,
      minWidth: 72,
      render: FitImage,
      ...frameOnly,
    }),
    c("fillFrame", "picture", t(OB.crop), PICTURE, {
      type: "action",
      command: PICTURE_COMMAND_IDS.fillFrame,
      minWidth: 72,
      render: FillFrame,
      ...frameOnly,
    }),
    c("pictureResolution", "picture", t(OB.resolution), PICTURE, {
      type: "readout",
      minWidth: 64,
      render: Resolution,
      ...frameOnly,
    }),
    c("editPixels", "picture", t(OB.image), PICTURE, {
      type: "action",
      command: PICTURE_COMMAND_IDS.editImage,
      minWidth: 80,
      render: EditPixels,
      ...frameOnly,
    }),
    c("placementBack", "placement", t(OB.back), PLACEMENT, {
      type: "action",
      minWidth: 56,
      render: BackToFrame,
    }),
    c("placementScale", "placement", t(OB.placementScale), PLACEMENT, {
      type: "percent",
      property: "imageContentTransform",
      minWidth: 72,
      render: PlacementScale,
    }),
    c("placementOffsetX", "placement", t(OB.offsetX), PLACEMENT, {
      type: "length",
      property: "imageContentTransform",
      minWidth: 80,
      render: OffsetX,
    }),
    c("placementOffsetY", "placement", t(OB.offsetY), PLACEMENT, {
      type: "length",
      property: "imageContentTransform",
      minWidth: 80,
      render: OffsetY,
    }),
    c("focalPoint", "placement", t(OB.focalPoint), PLACEMENT, {
      type: "select",
      property: "frameFittingReferencePoint",
      minWidth: 104,
      render: FocalPoint,
    }),
    c("placementResolution", "placement", t(OB.resolution), PLACEMENT, {
      type: "readout",
      minWidth: 64,
      render: Resolution,
    }),
    c("replacePlacement", "placement", t(OB.replace), PLACEMENT, {
      type: "action",
      command: PICTURE_COMMAND_IDS.replace,
      minWidth: 96,
      render: ReplaceThisPlacement,
    }),
  ];
  return { groups, controls };
}
