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

// Properties → Wrap (Direct Layout 18.23; the Text Wrap panel,
// `paged.text-wrap`). The wrap mode, the offsets (linked or each its own)
// and the switches are schema-driven fields (text-wrap.composition.ts).
// Around them the panel shows:
//
// - the contour on the canvas: while it is open, each selected item's wrap
//   outline as the engine computes it (the `wrapContour` lookup, engine
//   ADR 1394), with the item's bounds, so the offsets read as the gap;
// - "Wrap to", the side text flows on, as the document sets it: the
//   engine honours it and no path writes it, so it is a readout;
// - the contour types the engine draws: every contour is the item's own
//   path, so Graphic frame is offered and a type read from InDesign
//   (Detect edges, Alpha channel, Photoshop path, Same as clipping) is
//   shown as kept with the document, not offered;
// - what the change did: the stories around the items that reflowed and
//   those newly overset, with the first new overflow one click away, and
//   Revert, which puts back the wrap the selection had (wrap-consequence).
//
// Invert and Include inside edges are kept with the document for InDesign;
// the engine keeps text outside a contour and wraps one span per line, so
// the panel says so when either is on.

import { useEffect, useRef, useState, type ReactNode } from "react";

import {
  CatalogRegistryProvider,
  CockpitBtn,
  CompositionRenderer,
  ObjectFieldFrame,
  mutateReported,
  useCanvasClient,
  useEditorScope,
  useObjectBinding,
  usePaged,
  useRegistries,
  useSelection,
} from "@paged-media/shell";
import { KitSelect } from "@paged-media/ui";
import { onDocumentChange, type ElementId } from "@paged-media/client";
import { StatusLine } from "@paged-media/panel-kit";
import { defineMessages, useStrings } from "@paged-media/strings";

import { appCatalogRegistry } from "../catalog-registry";
import { revealItems } from "../../issues/reveal-targets";
import { textWrapComposition, textWrapSwitch } from "./text-wrap.composition";
import { wrapContourKey, type WrapOutline } from "./wrap-contour-state";
import {
  measure,
  revertMutation,
  takeBaseline,
  type Baseline,
  type Consequence,
} from "./wrap-consequence";

const M = defineMessages("app.textWrapPanel", {
  wrapTo: "Wrap to",
  bothSides: "Both sides",
  leftSide: "Left side",
  rightSide: "Right side",
  towardsSpine: "Side towards spine",
  awayFromSpine: "Side away from spine",
  largestArea: "Largest area",
  mixed: "Mixed",
  wrapToNote:
    "As the document sets it; this build reads it and cannot change it.",
  contour: "Contour",
  graphicFrame: "Graphic frame",
  sameAsClip: "Same as clipping",
  detectEdges: "Detect edges",
  alphaChannel: "Alpha channel",
  photoshopPath: "Photoshop path",
  boundingBox: "Bounding box",
  userPath: "User-modified path",
  contourKept:
    "{type} is kept with the document for InDesign. This build wraps round the frame's own path.",
  invertNote:
    "Kept with the document for InDesign. This build keeps text outside the contour; it does not flow text inside it.",
  insideNote:
    "Kept with the document for InDesign. This build wraps one span per line and does not open the contour's holes to text.",
  noReflow: "No story reflowed.",
  reflowed: "Reflowed: {names}",
  overset: "Now overset: {names}",
  showOverflow: "Show overflow",
  revert: "Revert",
});

const SIDES: Record<string, string> = {
  BothSides: M.bothSides,
  LeftSide: M.leftSide,
  RightSide: M.rightSide,
  SideTowardsSpine: M.towardsSpine,
  SideAwayFromSpine: M.awayFromSpine,
  LargestArea: M.largestArea,
};

const CONTOURS: Record<string, string> = {
  GraphicFrame: M.graphicFrame,
  SameAsClipping: M.sameAsClip,
  DetectEdges: M.detectEdges,
  AlphaChannel: M.alphaChannel,
  PhotoshopPath: M.photoshopPath,
  BoundingBox: M.boundingBox,
  UserModifiedPath: M.userPath,
};

/** The engine's wire value of a field, unwrapped. */
const valueOf = (v: unknown): unknown =>
  v && typeof v === "object" && "value" in v
    ? (v as { value: unknown }).value
    : null;

interface ContourRead {
  key: string;
  outlines: WrapOutline[];
  sides: Array<string | null>;
}

/** Each selected item's wrap outline and side, read again after every
 *  change. Outside the component: the compiler does not compile a `try`
 *  with a conditional. */
async function readContours(
  client: ReturnType<typeof useCanvasClient>,
  ids: readonly ElementId[],
): Promise<Omit<ContourRead, "key">> {
  const geometry = await client.elementGeometry([...ids]).catch(() => []);
  const outlines: WrapOutline[] = [];
  const sides: Array<string | null> = [];
  for (const id of ids) {
    const reply = await client
      .lookup({ kind: "wrapContour", itemId: String(id.id) })
      .catch(() => null);
    const c = reply?.kind === "wrapContour" ? reply.answer : null;
    if (!c) continue;
    sides.push(c.side);
    if (!c.pageId || c.polygons.length === 0) continue;
    const g = geometry.find(
      (x) => x.id.kind === id.kind && String(x.id.id) === String(id.id),
    );
    outlines.push({
      item: c.item,
      pageId: c.pageId,
      mode: c.mode,
      polygons: c.polygons,
      bounds: g && !g.itemTransform ? g.bounds : null,
    });
  }
  return { outlines, sides };
}

/** Read the contours of `items` now and after every change; the last
 *  read wins. Returns the unsubscribe. */
function followContours(
  client: ReturnType<typeof useCanvasClient>,
  items: readonly ElementId[],
  onRead: (r: Omit<ContourRead, "key">) => void,
): () => void {
  const state = { live: true, seq: 0 };
  const run = () => {
    state.seq += 1;
    const mine = state.seq;
    if (items.length === 0) {
      onRead({ outlines: [], sides: [] });
      return;
    }
    void readContours(client, items).then((r) => {
      if (state.live && mine === state.seq) onRead(r);
    });
  };
  run();
  const off = onDocumentChange(client, run);
  return () => {
    state.live = false;
    off();
  };
}

/** Take the baseline of `items`, then measure after every change; the
 *  last measure wins. Returns the unsubscribe. */
function followConsequence(
  client: ReturnType<typeof useCanvasClient>,
  items: readonly ElementId[],
  onBaseline: (b: Baseline) => void,
  onResult: (c: Consequence) => void,
): () => void {
  const state: { live: boolean; seq: number; base: Baseline | null } = {
    live: true,
    seq: 0,
    base: null,
  };
  if (items.length === 0) return () => {};
  void takeBaseline(client, items).then((b) => {
    if (!state.live) return;
    state.base = b;
    onBaseline(b);
  });
  const off = onDocumentChange(client, () => {
    const base = state.base;
    if (!base) return;
    state.seq += 1;
    const mine = state.seq;
    void measure(client, items, base).then((result) => {
      if (state.live && mine === state.seq) onResult(result);
    });
  });
  return () => {
    state.live = false;
    off();
  };
}

/** The selection's contours: published to the canvas overlay while the
 *  panel is open, and their sides for "Wrap to". */
function useWrapContours(ids: readonly ElementId[]) {
  const client = useCanvasClient();
  const store = useEditorScope().get(wrapContourKey);
  const key = JSON.stringify(ids);
  const [read, setRead] = useState<ContourRead>({
    key: "",
    outlines: [],
    sides: [],
  });
  useEffect(
    () =>
      followContours(client, JSON.parse(key) as ElementId[], (r) =>
        setRead({ key, ...r }),
      ),
    [client, key],
  );
  const current = read.key === key ? read : null;
  const outlines = current?.outlines ?? [];
  const published = JSON.stringify(outlines);
  useEffect(() => {
    store.set(JSON.parse(published) as WrapOutline[]);
  }, [store, published]);
  useEffect(() => () => store.set([]), [store]);
  return current;
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[80px_1fr] items-center gap-2">
      <span className="pg-label">{label}</span>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/** "Wrap to": the side the document sets, read through the contour. */
function WrapSide({ sides }: { sides: Array<string | null> }) {
  const strings = useStrings();
  if (sides.length === 0) return null;
  const names = new Set(sides.map((s) => s ?? "BothSides"));
  const one = names.size === 1 ? [...names][0]! : null;
  const label = one
    ? SIDES[one]
      ? strings.t(SIDES[one])
      : one
    : strings.t(M.mixed);
  return (
    <div className="flex flex-col gap-1" data-wrap-side={one ?? "mixed"}>
      <Row label={strings.t(M.wrapTo)}>
        <span className="text-[12px]">{label}</span>
      </Row>
      <div className="text-[11px] text-muted-foreground">
        {strings.t(M.wrapToNote)}
      </div>
    </div>
  );
}

/** Contour type: the frame's own path is what the engine draws. */
function ContourType() {
  const strings = useStrings();
  const field = useObjectBinding({ path: "frameTextWrapContourType" });
  const raw = valueOf(field.value);
  const value = typeof raw === "string" ? raw : "";
  const kept = value !== "" && value !== "GraphicFrame";
  const label = (v: string) => (CONTOURS[v] ? strings.t(CONTOURS[v]) : v);
  return (
    <div className="flex flex-col gap-1">
      <Row label={strings.t(M.contour)}>
        <ObjectFieldFrame field={field} className="relative w-full">
          <KitSelect
            data-wrap-contour-type=""
            value={kept ? value : "GraphicFrame"}
            disabled={field.onCommit == null}
            onChange={(e) =>
              field.onCommit?.({ type: "text", value: e.target.value } as never)
            }
          >
            <option value="GraphicFrame">{label("GraphicFrame")}</option>
            {kept && <option value={value}>{label(value)}</option>}
          </KitSelect>
        </ObjectFieldFrame>
      </Row>
      {kept && (
        <StatusLine tone="info" attr="data-wrap-contour-kept">
          {strings.t(M.contourKept, { type: label(value) })}
        </StatusLine>
      )}
    </div>
  );
}

/** The stories the change reflowed or overset, and Revert. */
function WrapConsequence({ ids }: { ids: readonly ElementId[] }) {
  const strings = useStrings();
  const client = useCanvasClient();
  const paged = usePaged();
  const registries = useRegistries();
  const key = JSON.stringify(ids);
  const [state, setState] = useState<{
    key: string;
    result: Consequence | null;
  }>({ key: "", result: null });
  const baseline = useRef<{ key: string; value: Baseline } | null>(null);

  useEffect(
    () =>
      followConsequence(
        client,
        JSON.parse(key) as ElementId[],
        (b) => {
          baseline.current = { key, value: b };
        },
        (result) => setState({ key, result }),
      ),
    [client, key],
  );

  const result = state.key === key ? state.result : null;
  if (!result || !result.changed) return null;

  const revert = async () => {
    const b = baseline.current;
    if (!b || b.key !== key) return;
    const mutation = await revertMutation(client, ids, b.value);
    if (mutation)
      await mutateReported(client, mutation, { label: strings.t(M.revert) });
  };
  const first = result.overset[0];
  const names = (list: typeof result.reflowed) =>
    list.map((s) => `“${s.name}”`).join(", ");

  return (
    <div className="flex flex-col gap-2" data-wrap-consequence="">
      <StatusLine tone="info" attr="data-wrap-reflowed">
        {result.reflowed.length === 0
          ? strings.t(M.noReflow)
          : strings.t(M.reflowed, { names: names(result.reflowed) })}
      </StatusLine>
      {first && (
        <StatusLine tone="warn" attr="data-wrap-overset">
          {strings.t(M.overset, { names: names(result.overset) })}
        </StatusLine>
      )}
      <div className="flex gap-2">
        {first?.lastFrame && (
          <CockpitBtn
            sm
            tone="soft"
            testId="wrap-show-overflow"
            onClick={() =>
              void revealItems(
                paged,
                { invoke: (id, p) => registries.commands.invoke(id, p) },
                [first.lastFrame!],
              )
            }
          >
            {strings.t(M.showOverflow)}
          </CockpitBtn>
        )}
        <CockpitBtn
          sm
          tone="soft"
          testId="wrap-revert"
          onClick={() => void revert()}
        >
          {strings.t(M.revert)}
        </CockpitBtn>
      </div>
    </div>
  );
}

export function TextWrapPanel() {
  const strings = useStrings();
  const { elementSelection } = useSelection();
  // A panel over many items reads the first few for the canvas and the
  // consequence; the fields write every selected item.
  const ids = elementSelection.slice(0, 24);
  const contours = useWrapContours(ids);
  const mode = valueOf(useObjectBinding({ path: "frameTextWrapMode" }).value);
  const invert = valueOf(useObjectBinding({ path: "textWrapInvert" }).value);
  const inside = valueOf(
    useObjectBinding({ path: "frameTextWrapContourIncludeInside" }).value,
  );
  const wrapping = mode === "BoundingBoxTextWrap" || mode === "Contour";
  return (
    <CatalogRegistryProvider registry={appCatalogRegistry()}>
      <div className="flex flex-col gap-2 p-3" data-text-wrap-panel="ready">
        <CompositionRenderer composition={textWrapComposition(strings)} />
        {wrapping && contours && <WrapSide sides={contours.sides} />}
        <CompositionRenderer composition={textWrapSwitch(strings, "invert")} />
        {invert === true && (
          <StatusLine tone="info" attr="data-wrap-invert-note">
            {strings.t(M.invertNote)}
          </StatusLine>
        )}
        {mode === "Contour" && (
          <>
            <ContourType />
            <CompositionRenderer
              composition={textWrapSwitch(strings, "inside")}
            />
            {inside === true && (
              <StatusLine tone="info" attr="data-wrap-inside-note">
                {strings.t(M.insideNote)}
              </StatusLine>
            )}
          </>
        )}
        <WrapConsequence key={JSON.stringify(ids)} ids={ids} />
      </div>
    </CatalogRegistryProvider>
  );
}
