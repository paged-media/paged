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

// Properties → Anchor (Direct Layout 18.02; the Anchored Object panel,
// `paged.anchored`). A frame anchored in text shows where its marker
// stands (the story, the paragraph and the words before it) with Go to
// anchor, which puts the text cursor at the marker and shows its page; then
// the position, with only the controls its mode uses: inline (the offset
// from the baseline), above the line (its alignment) or custom (the anchor
// point, the reference the offsets are measured from, the offsets, the
// alignment and the spine). Each control is an object-model field on the
// selection (ADR 323): `set` through `host.objects`, one undo step.
//
// A text or graphic frame on a page offers Anchor in story…: the panel
// waits for a text cursor, names the place it would anchor at, and anchors
// the frame there (`anchorFrame`, engine ADR 1394: one undo step, the frame
// keeps its id and look); the engine's refusal (a threaded text frame, a
// group's member, the frame's own story) is shown in its words.
//
// The marker's place is read from the object model (anchored-marker.ts).
// Relative to the spine, a custom position mirrors on a right-hand page as
// InDesign's does (engine ADR 1500). Release puts the object on its page
// where it stands, keeping its id and look (`releaseAnchoredFrame`, one
// undo step); the engine's refusal (an anchored group, overset text) is
// shown in its words.

import { useEffect, useState } from "react";

import {
  CockpitBtn,
  Icon,
  ObjectFieldFrame,
  TEXT_TOOL_ID,
  scopeOf,
  useCanvasClient,
  useContentSelection,
  useObjectBinding,
  usePaged,
  useSelection,
  useTool,
  type ObjectField,
} from "@paged-media/shell";
import { KitSelect, LengthInput } from "@paged-media/ui";
import type {
  ElementId,
  ElementProperties,
  PropertyPath,
  Value,
} from "@paged-media/client";
import { onDocumentChange } from "@paged-media/client";
import {
  LoadFailed,
  Refusal,
  Segment,
  StatusLine,
  refusalText,
} from "@paged-media/panel-kit";

import { defineMessages, useStrings } from "@paged-media/strings";

import { Kicker, Row } from "../concept-kit";
import { pageDoorsOf } from "../../plugins/plugin-pages";
import {
  caretAt,
  findAnchorMarker,
  placeAt,
  type MarkerPlace,
} from "./anchored-marker";

const M = defineMessages("app.conceptAnchoredPanel", {
  optInline: "Inline",
  optAboveLine: "Above line",
  optCustomAnchored: "Custom (anchored)",
  optTopLeft: "Top left",
  optTopCenter: "Top center",
  optTopRight: "Top right",
  optLeftCenter: "Left center",
  optCenter: "Center",
  optRightCenter: "Right center",
  optBottomLeft: "Bottom left",
  optBottomCenter: "Bottom center",
  optBottomRight: "Bottom right",
  optAnchorLocation: "Anchor location",
  optColumnEdge: "Column edge",
  optTextFrame: "Text frame",
  optPageMargin: "Page margin",
  optPageEdge: "Page edge",
  optLineBaseline: "Line baseline",
  optLineAscent: "Line ascent",
  optLineXHeight: "Line x-height",
  optTopOfLeading: "Top of leading",
  optEmBoxBottom: "Em-box bottom",
  optLeft: "Left",
  optRight: "Right",
  optTop: "Top",
  optBottom: "Bottom",
  reading: "Reading selection…",
  selectOne: "Select a single object.",
  anchoredKind: "Anchored {kind}",
  anchoredObject: "Anchored object",
  kindNotAnchored: "{kind} is not anchored",
  objectNotAnchored: "Object is not anchored",
  selectAnchored:
    "Select an object anchored in text to set its position, or a frame on a page to anchor it.",
  onPage: "This frame stands on the page.",
  notEligible: "Only a text frame or a graphic frame can be anchored in text.",
  anchorInStory: "Anchor in story…",
  anchorPick:
    "Click in the text where the frame should stand. The frame stays on its page until you anchor it.",
  anchorHere: "Anchor here",
  cancel: "Cancel",
  anchorAs: "Anchor as",
  anchorRefused: "The frame could not be anchored: {reason}",
  marker: "Anchor",
  markerReading: "Finding the anchor in the text…",
  markerUnknown:
    "Its anchor is not in a story's text this panel can read (a table cell's, for one).",
  markerFailed: "The anchor's place could not be read.",
  markerAt: "Paragraph {n} · after “{words}”",
  markerAtStart: "Paragraph {n} · at its start",
  goToAnchor: "Go to anchor",
  position: "Position",
  mode: "Mode",
  spineRelative: "Spine relative",
  spineNote:
    "On a right-hand page the object mirrors: its anchor point and alignment change sides, so it keeps its place relative to the spine.",
  release: "Release",
  releaseNote:
    "Release puts the object on its page where it stands now; its anchor leaves the text.",
  releaseRefused: "The object could not be released: {reason}",
  lockPosition: "Lock position",
  measuredFrom: "Offsets measured from {h} (horizontal) and {v} (vertical).",
  inlineNote: "The object stands in its line like a character.",
  aboveNote: "The object stands on a line of its own above its line.",
  xOffset: "X offset",
  yOffset: "Y offset",
  anchorPoint: "Anchor point",
  hReference: "H reference",
  vReference: "V reference",
  hAlign: "H align",
  vAlign: "V align",
  alignment: "Alignment",
});

// ── IDML enum option tables ──────────────────────────────────────
// The selects carry the RAW IDML strings the read-side returns, so
// they reflect + round-trip. The fixtures exercise a subset; the full
// InDesign enum sets are listed so an arbitrary document's value
// always has a matching option.

const POSITION_OPTIONS: Array<[string, string]> = [
  ["InlinePosition", M.optInline],
  ["AboveLine", M.optAboveLine],
  ["Anchored", M.optCustomAnchored],
];

const ANCHOR_POINT_OPTIONS: Array<[string, string]> = [
  ["TopLeftAnchor", M.optTopLeft],
  ["TopCenterAnchor", M.optTopCenter],
  ["TopRightAnchor", M.optTopRight],
  ["LeftCenterAnchor", M.optLeftCenter],
  ["CenterAnchor", M.optCenter],
  ["RightCenterAnchor", M.optRightCenter],
  ["BottomLeftAnchor", M.optBottomLeft],
  ["BottomCenterAnchor", M.optBottomCenter],
  ["BottomRightAnchor", M.optBottomRight],
];

const H_REFERENCE_OPTIONS: Array<[string, string]> = [
  ["AnchorLocation", M.optAnchorLocation],
  ["ColumnEdge", M.optColumnEdge],
  ["TextFrame", M.optTextFrame],
  ["PageMargin", M.optPageMargin],
  ["PageEdge", M.optPageEdge],
];

// VerticalReferencePoint — the W1.16 line-ref metric options. The
// renderer resolves these against real line-ref metrics.
const V_REFERENCE_OPTIONS: Array<[string, string]> = [
  ["LineBaseline", M.optLineBaseline],
  ["LineAscent", M.optLineAscent],
  ["LineXheight", M.optLineXHeight],
  ["TopOfLeading", M.optTopOfLeading],
  ["EmBoxBottom", M.optEmBoxBottom],
  ["ColumnEdge", M.optColumnEdge],
  ["TextFrame", M.optTextFrame],
  ["PageMargin", M.optPageMargin],
  ["PageEdge", M.optPageEdge],
  ["AnchorLocation", M.optAnchorLocation],
];

const H_ALIGN_OPTIONS: Array<[string, string]> = [
  ["LeftAlign", M.optLeft],
  ["CenterAlign", M.optCenter],
  ["RightAlign", M.optRight],
];

const V_ALIGN_OPTIONS: Array<[string, string]> = [
  ["TopAlign", M.optTop],
  ["CenterAlign", M.optCenter],
  ["BottomAlign", M.optBottom],
];

const ANCHORED_PATHS: PropertyPath[] = [
  "anchoredPosition",
  "anchorPoint",
  "anchoredXOffset",
  "anchoredYOffset",
  "anchoredHorizontalReference",
  "anchoredVerticalReference",
  "anchoredHorizontalAlignment",
  "anchoredVerticalAlignment",
  "anchoredSpineRelative",
  "anchoredLockPosition",
];

// ADR 323 — every control is an object-model field on the selection:
// writes go through `host.objects` (one batch over the selection = one
// undo step), and each sits in an `ObjectFieldFrame` ("Bind to data…" +
// badge). Reads stay on the snapshot, which also decides "anchored?".
const FIELDS = {
  anchoredPosition: { path: "anchoredPosition" },
  anchorPoint: { path: "anchorPoint" },
  anchoredXOffset: { path: "anchoredXOffset" },
  anchoredYOffset: { path: "anchoredYOffset" },
  anchoredHorizontalReference: { path: "anchoredHorizontalReference" },
  anchoredVerticalReference: { path: "anchoredVerticalReference" },
  anchoredHorizontalAlignment: { path: "anchoredHorizontalAlignment" },
  anchoredVerticalAlignment: { path: "anchoredVerticalAlignment" },
  anchoredSpineRelative: { path: "anchoredSpineRelative" },
  anchoredLockPosition: { path: "anchoredLockPosition" },
} as const;
type AnchoredKey = keyof typeof FIELDS;

interface AnchoredSnapshot {
  /** True when the selected element carries an AnchoredObjectSetting. */
  anchored: boolean;
  values: Partial<Record<PropertyPath, Value>>;
  /** The single element id (for commits) — null when 0 / >1 selected. */
  id: ElementId | null;
  kind: string | null;
  loading: boolean;
}

/** Read the lone selected element's property snapshot and project the
 *  anchored facts. Re-fetches on every Operation-log push so the
 *  panel stays live with gestures / undo / other panels. */
function useAnchored(): AnchoredSnapshot {
  const client = useCanvasClient();
  const { elementSelection } = useSelection();
  const single = elementSelection.length === 1 ? elementSelection[0] : null;
  const [props, setProps] = useState<ElementProperties | null>(null);
  const [loading, setLoading] = useState(false);
  // The element by value, so an equal id in a new object does not refetch.
  const singleKey = single ? JSON.stringify(single) : null;

  // A new element (or client) starts loading, and no element shows
  // nothing: set while rendering, when what the read follows changes.
  const [readFor, setReadFor] = useState<{
    client: typeof client;
    key: string | null;
  } | null>(null);
  if (readFor?.client !== client || readFor.key !== singleKey) {
    setReadFor({ client, key: singleKey });
    if (singleKey === null) {
      setProps(null);
      setLoading(false);
    } else {
      setLoading(true);
    }
  }

  useEffect(() => {
    if (singleKey === null) return;
    const id = JSON.parse(singleKey) as ElementId;
    let cancelled = false;
    const refetch = () => {
      client
        .elementProperties(id)
        .then((p) => {
          if (!cancelled) {
            setProps(p);
            setLoading(false);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setProps(null);
            setLoading(false);
          }
        });
    };
    refetch();
    const off = onDocumentChange(client, refetch);
    return () => {
      cancelled = true;
      off();
    };
  }, [client, singleKey]);

  const values: Partial<Record<PropertyPath, Value>> = {};
  let anchored = false;
  if (props) {
    for (const entry of props.entries) {
      if (ANCHORED_PATHS.includes(entry.path) && entry.value) {
        values[entry.path] = entry.value;
        anchored = true;
      }
    }
  }
  return { anchored, values, id: single, kind: props?.kind ?? null, loading };
}

function unwrapText(v: Value | undefined): string {
  return v && v.type === "text" ? v.value : "";
}
function unwrapLength(v: Value | undefined): number | null {
  return v && v.type === "length" ? (v.value ?? 0) : null;
}
function unwrapBool(v: Value | undefined): boolean {
  return v && v.type === "bool" ? v.value : false;
}

/** Kit select bound to one `Value::Text` anchored path. */
function EnumRow({
  field,
  label,
  testId,
  options,
  value,
  disabled,
  onCommit,
}: {
  field: ObjectField;
  label: string;
  testId: string;
  options: Array<[string, string]>;
  value: string;
  disabled?: boolean;
  onCommit: (next: string) => void;
}) {
  const strings = useStrings();
  return (
    <Row label={label}>
      <ObjectFieldFrame field={field} className="relative w-full">
        <KitSelect
          data-anchored-select={testId}
          value={value}
          disabled={disabled}
          onChange={(e) => onCommit(e.target.value)}
        >
          {/* An unset / unknown value still needs a slot so the native
            select shows it rather than silently snapping to option 0. */}
          {value === "" && <option value="">—</option>}
          {options.map(([v, l]) => (
            <option key={v} value={v}>
              {strings.t(l)}
            </option>
          ))}
        </KitSelect>
      </ObjectFieldFrame>
    </Row>
  );
}

/** A small toggle pill bound to one `Value::Bool` anchored path. */
function BoolRow({
  field,
  label,
  testId,
  on,
  icon,
  disabled,
  onCommit,
}: {
  field: ObjectField;
  label: string;
  testId: string;
  on: boolean;
  icon?: string;
  disabled?: boolean;
  onCommit: (next: boolean) => void;
}) {
  return (
    <Row label={label}>
      <ObjectFieldFrame field={field} className="relative">
        <button
          type="button"
          role="switch"
          aria-checked={on}
          data-anchored-toggle={testId}
          disabled={disabled}
          onClick={() => onCommit(!on)}
          className="relative h-[17px] w-[30px] rounded-full border-0 disabled:opacity-45"
          style={{
            background: on ? "var(--pg-primary)" : "var(--chrome-divider)",
          }}
        >
          {icon && (
            <Icon
              name={icon}
              size={10}
              className="pointer-events-none absolute left-[3px] top-1/2 -translate-y-1/2"
              style={{ color: on ? "white" : "var(--pg-muted-fg)" }}
            />
          )}
          <span
            className="absolute top-[2px] h-[13px] w-[13px] rounded-full bg-white shadow"
            style={{ left: on ? 15 : 2 }}
          />
        </button>
      </ObjectFieldFrame>
    </Row>
  );
}

/** A length field bound to one `Value::Length` anchored path. */
function LengthRow({
  field,
  label,
  testId,
  value,
  onCommit,
}: {
  field: ObjectField;
  label: string;
  testId: string;
  value: number | null;
  onCommit: (pt: number) => void;
}) {
  return (
    <Row label={label}>
      <ObjectFieldFrame field={field} className="relative w-full">
        <span data-anchored-num={testId} className="block w-full">
          <LengthInput
            aria-label={label}
            valuePt={value}
            onChangePt={() => {}}
            onCommitPt={onCommit}
          />
        </span>
      </ObjectFieldFrame>
    </Row>
  );
}

/** The marker of the anchored frame `id`, read again after every change. */
type MarkerRead =
  | { status: "reading" }
  | { status: "found"; place: MarkerPlace }
  | { status: "unknown" }
  | { status: "failed"; detail: string };

function useMarker(id: ElementId | null, anchored: boolean) {
  const client = useCanvasClient();
  const key = id && anchored ? JSON.stringify(id) : null;
  const [read, setRead] = useState<{ key: string | null; value: MarkerRead }>({
    key: null,
    value: { status: "reading" },
  });
  const [attempt, setAttempt] = useState(0);
  if (read.key !== key) setRead({ key, value: { status: "reading" } });

  useEffect(() => {
    if (key === null) return;
    const frame = JSON.parse(key) as ElementId;
    let live = true;
    const run = () => {
      void readMarker(client, frame).then((value) => {
        if (live) setRead({ key, value });
      });
    };
    run();
    const off = onDocumentChange(client, run);
    return () => {
      live = false;
      off();
    };
  }, [client, key, attempt]);

  return {
    marker: read.key === key ? read.value : ({ status: "reading" } as const),
    retry: () => setAttempt((n) => n + 1),
  };
}

/** One read of a marker, as the panel shows it. Outside the component:
 *  the React Compiler does not compile a `try` with a conditional. */
async function readMarker(
  client: ReturnType<typeof useCanvasClient>,
  frame: ElementId,
): Promise<MarkerRead> {
  try {
    const marker = await findAnchorMarker(client, frame);
    if (!marker) return { status: "unknown" };
    const place = await placeAt(client, marker);
    return place ? { status: "found", place } : { status: "unknown" };
  } catch (err) {
    return {
      status: "failed",
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}

/** "The shape of paper" · Paragraph 3 · after “crease”. */
function PlaceLine({ place }: { place: MarkerPlace }) {
  const strings = useStrings();
  return (
    <div className="flex min-w-0 flex-col" data-anchor-place="">
      <span className="truncate text-[12px] font-semibold" data-anchor-story="">
        {place.story}
      </span>
      <span className="text-[11px] text-muted-foreground" data-anchor-where="">
        {place.before
          ? strings.t(M.markerAt, {
              n: place.paragraph + 1,
              words: place.before,
            })
          : strings.t(M.markerAtStart, { n: place.paragraph + 1 })}
      </span>
    </div>
  );
}

/** The anchored frame's marker and Go to anchor. */
function MarkerSection({ id }: { id: ElementId }) {
  const strings = useStrings();
  const client = useCanvasClient();
  const paged = usePaged();
  const tool = useTool();
  const { setContentSelection } = useContentSelection();
  const { marker, retry } = useMarker(id, true);

  const goTo = async (place: MarkerPlace) => {
    const at = {
      storyId: place.storyId,
      start: place.caret,
      end: place.caret,
    };
    tool.setBaseTool(TEXT_TOOL_ID);
    setContentSelection(at);
    const caret = await client.caretGeometry(at).catch(() => null);
    if (caret)
      await pageDoorsOf(scopeOf(paged)).pages.goToPage(
        String(caret.pageId),
        "page",
      );
  };

  return (
    <>
      <Kicker>{strings.t(M.marker)}</Kicker>
      <div data-anchor-marker={marker.status}>
        {marker.status === "reading" ? (
          <div className="text-xs text-muted-foreground">
            {strings.t(M.markerReading)}
          </div>
        ) : marker.status === "failed" ? (
          <LoadFailed
            attr="data-anchor-marker-failed"
            message={strings.t(M.markerFailed)}
            detail={marker.detail}
            onRetry={retry}
          />
        ) : marker.status === "unknown" ? (
          <div className="text-xs text-muted-foreground">
            {strings.t(M.markerUnknown)}
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <Icon name="ui-pin" size={14} style={{ flexShrink: 0 }} />
            <div className="min-w-0 flex-1">
              <PlaceLine place={marker.place} />
            </div>
            <CockpitBtn
              sm
              tone="soft"
              testId="anchored-go-to-anchor"
              onClick={() => void goTo(marker.place)}
            >
              {strings.t(M.goToAnchor)}
            </CockpitBtn>
          </div>
        )}
      </div>
    </>
  );
}

/** Release: the object onto its page where it stands, its anchor gone. */
function ReleaseSection({ id }: { id: ElementId }) {
  const strings = useStrings();
  const client = useCanvasClient();
  const { setElementSelection, setElementGeometry } = useSelection();
  const [refused, setRefused] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const release = async () => {
    setBusy(true);
    setRefused(null);
    const reply = await client
      .mutate({
        op: "releaseAnchoredFrame",
        args: { frameId: String(id.id) },
      })
      .catch((err: unknown) => ({
        kind: "mutationFailed" as const,
        payload: { error: err },
      }));
    setBusy(false);
    if (reply.kind === "mutationFailed") {
      setRefused(
        strings.t(M.releaseRefused, {
          reason: refusalText((reply.payload as { error: unknown }).error),
        }),
      );
      return;
    }
    // The object keeps its id: select it, now on its page.
    const selected = await client
      .setElementSelection([id], "replace")
      .catch(() => [] as ElementId[]);
    setElementSelection(selected);
    setElementGeometry(await client.elementGeometry(selected).catch(() => []));
  };

  return (
    <div className="flex flex-col gap-1.5" data-anchored-release="">
      <div className="text-[11px] text-muted-foreground">
        {strings.t(M.releaseNote)}
      </div>
      <Refusal text={refused} attr="data-anchored-release-refused" />
      <div>
        <CockpitBtn
          sm
          tone="soft"
          testId="anchored-release"
          disabled={busy}
          onClick={() => void release()}
        >
          {strings.t(M.release)}
        </CockpitBtn>
      </div>
    </div>
  );
}

/** The frame waiting to be anchored, and how. */
interface Pending {
  frame: ElementId;
}

/** Anchor in story…: wait for a text cursor, name the place, anchor. */
function AnchorInStory({
  pending,
  onDone,
}: {
  pending: Pending;
  onDone: (anchored: boolean) => void;
}) {
  const strings = useStrings();
  const client = useCanvasClient();
  const { setElementSelection, setElementGeometry } = useSelection();
  const { contentSelection } = useContentSelection();
  const [custom, setCustom] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The place the cursor names, read from its story's text.
  const caretKey =
    contentSelection && !contentSelection.cell
      ? `${contentSelection.storyId}\u0000${contentSelection.start}`
      : null;
  const [place, setPlace] = useState<{
    key: string | null;
    place: MarkerPlace | null;
  }>({ key: null, place: null });
  if (place.key !== caretKey) setPlace({ key: caretKey, place: null });
  useEffect(() => {
    if (caretKey === null) return;
    const [storyId, start] = caretKey.split("\u0000");
    let live = true;
    void caretAt(client, storyId!, Number(start)).then((found) => {
      if (live) setPlace({ key: caretKey, place: found });
    });
    return () => {
      live = false;
    };
  }, [client, caretKey]);
  const at = place.key === caretKey ? place.place : null;

  const anchor = async (target: MarkerPlace) => {
    setBusy(true);
    setRefused(null);
    const reply = await client
      .mutate({
        op: "anchorFrame",
        args: {
          frameId: String(pending.frame.id),
          storyId: target.storyId,
          offset: target.offset,
          paragraph: target.paragraph,
          position: custom ? "custom" : "inline",
        },
      })
      .catch((err: unknown) => ({
        kind: "mutationFailed" as const,
        payload: { error: err },
      }));
    setBusy(false);
    if (reply.kind === "mutationFailed") {
      setRefused(
        strings.t(M.anchorRefused, {
          reason: refusalText((reply.payload as { error: unknown }).error),
        }),
      );
      return;
    }
    // The frame keeps its id: select it, now in the text.
    const selected = await client
      .setElementSelection([pending.frame], "replace")
      .catch(() => [] as ElementId[]);
    setElementSelection(selected);
    setElementGeometry(await client.elementGeometry(selected).catch(() => []));
    onDone(true);
  };

  return (
    <div className="flex flex-col gap-2" data-anchor-in-story="">
      <Kicker>{strings.t(M.anchorInStory)}</Kicker>
      {at ? (
        <div
          className="rounded-[6px] border border-input px-2.5 py-2"
          data-anchor-preview=""
        >
          <PlaceLine place={at} />
        </div>
      ) : (
        <div className="text-xs text-muted-foreground" data-anchor-pick="">
          {strings.t(M.anchorPick)}
        </div>
      )}
      <Row label={strings.t(M.anchorAs)}>
        <div className="inline-flex gap-1" role="group">
          {([false, true] as const).map((c) => (
            <Segment
              key={String(c)}
              pressed={custom === c}
              data-anchor-as={c ? "custom" : "inline"}
              onClick={() => setCustom(c)}
              className="text-xs px-2 h-[24px] rounded-[6px] border"
            >
              {strings.t(c ? M.optCustomAnchored : M.optInline)}
            </Segment>
          ))}
        </div>
      </Row>
      <Refusal text={refused} attr="data-anchor-refused" />
      <div className="flex gap-2">
        <CockpitBtn
          sm
          primary
          testId="anchored-anchor-here"
          disabled={!at || busy}
          onClick={() => {
            if (at) void anchor(at);
          }}
        >
          {strings.t(M.anchorHere)}
        </CockpitBtn>
        <CockpitBtn
          sm
          tone="soft"
          testId="anchored-anchor-cancel"
          onClick={() => onDone(false)}
        >
          {strings.t(M.cancel)}
        </CockpitBtn>
      </div>
    </div>
  );
}

/** The kinds `anchorFrame` takes from a page. */
const ANCHORABLE = new Set(["textFrame", "rectangle"]);

const optionLabel = (
  options: Array<[string, string]>,
  value: string,
  t: (k: string) => string,
) => {
  const hit = options.find(([v]) => v === value);
  return hit ? t(hit[1]) : value;
};

export function AnchoredPanel() {
  const strings = useStrings();
  const { anchored, values, id, kind, loading } = useAnchored();
  const [pending, setPending] = useState<Pending | null>(null);
  const fields = {
    anchoredPosition: useObjectBinding(FIELDS.anchoredPosition),
    anchorPoint: useObjectBinding(FIELDS.anchorPoint),
    anchoredXOffset: useObjectBinding(FIELDS.anchoredXOffset),
    anchoredYOffset: useObjectBinding(FIELDS.anchoredYOffset),
    anchoredHorizontalReference: useObjectBinding(
      FIELDS.anchoredHorizontalReference,
    ),
    anchoredVerticalReference: useObjectBinding(
      FIELDS.anchoredVerticalReference,
    ),
    anchoredHorizontalAlignment: useObjectBinding(
      FIELDS.anchoredHorizontalAlignment,
    ),
    anchoredVerticalAlignment: useObjectBinding(
      FIELDS.anchoredVerticalAlignment,
    ),
    anchoredSpineRelative: useObjectBinding(FIELDS.anchoredSpineRelative),
    anchoredLockPosition: useObjectBinding(FIELDS.anchoredLockPosition),
  };
  const write = (key: AnchoredKey, value: unknown) => {
    void fields[key].commit?.(value);
  };
  const setText = (key: AnchoredKey, value: string) => write(key, value);
  const setLength = (key: AnchoredKey, value: number) => write(key, value);
  const setBool = (key: AnchoredKey, value: boolean) => write(key, value);

  const position = unwrapText(values.anchoredPosition) || "InlinePosition";
  // Each mode shows the controls it uses (InDesign's Anchored Object
  // Options): inline its baseline offset, above line its alignment,
  // custom everything that places it from a reference.
  const custom = position === "Anchored" || position === "Custom";
  const above = position === "AboveLine" || position === "AbovePosition";
  const spine = unwrapBool(values.anchoredSpineRelative);
  const t = (k: string) => strings.t(k);

  if (pending)
    return (
      <div className="flex flex-col gap-2 p-3" data-anchored-panel="pending">
        <AnchorInStory pending={pending} onDone={() => setPending(null)} />
      </div>
    );

  const status = loading
    ? "loading"
    : !id
      ? "none"
      : anchored
        ? "anchored"
        : "not-anchored";
  const eligible = !anchored && id !== null && ANCHORABLE.has(id.kind);

  return (
    <div className="flex flex-col gap-2 p-3" data-anchored-panel="ready">
      <div
        data-anchored-status={status}
        className="flex items-center gap-[7px] rounded-[7px] border border-input bg-background px-2.5 py-2"
      >
        <Icon
          name="ui-pin"
          size={14}
          style={{
            color: anchored ? "var(--pg-primary)" : "var(--pg-muted-fg)",
            flexShrink: 0,
          }}
        />
        <span className="text-[12px]" style={{ color: "var(--pg-fg)" }}>
          {loading
            ? strings.t(M.reading)
            : !id
              ? strings.t(M.selectOne)
              : anchored
                ? kind
                  ? strings.t(M.anchoredKind, { kind })
                  : strings.t(M.anchoredObject)
                : kind
                  ? strings.t(M.kindNotAnchored, { kind })
                  : strings.t(M.objectNotAnchored)}
        </span>
      </div>

      {status === "loading" ? null : !anchored ? (
        <div className="flex flex-col gap-2" data-anchored-empty>
          <div className="text-xs text-muted-foreground">
            {!id
              ? strings.t(M.selectAnchored)
              : eligible
                ? strings.t(M.onPage)
                : strings.t(M.notEligible)}
          </div>
          {eligible && (
            <div>
              <CockpitBtn
                sm
                tone="soft"
                testId="anchored-anchor-in-story"
                onClick={() => setPending({ frame: id })}
              >
                {strings.t(M.anchorInStory)}
              </CockpitBtn>
            </div>
          )}
        </div>
      ) : (
        <>
          <MarkerSection id={id!} />
          <Kicker>{strings.t(M.position)}</Kicker>
          <EnumRow
            field={fields.anchoredPosition}
            label={strings.t(M.mode)}
            testId="position"
            options={POSITION_OPTIONS}
            value={position}
            onCommit={(v) => setText("anchoredPosition", v)}
          />
          {!custom && (
            <div
              className="text-[11px] text-muted-foreground"
              data-anchored-mode-note
            >
              {strings.t(above ? M.aboveNote : M.inlineNote)}
            </div>
          )}
          {above && (
            <EnumRow
              field={fields.anchoredHorizontalAlignment}
              label={strings.t(M.alignment)}
              testId="h-align"
              options={H_ALIGN_OPTIONS}
              value={unwrapText(values.anchoredHorizontalAlignment)}
              onCommit={(v) => setText("anchoredHorizontalAlignment", v)}
            />
          )}
          {!custom && !above && (
            <LengthRow
              field={fields.anchoredYOffset}
              label={strings.t(M.yOffset)}
              testId="y-offset"
              value={unwrapLength(values.anchoredYOffset)}
              onCommit={(n) => setLength("anchoredYOffset", n)}
            />
          )}
          {custom && (
            <>
              <EnumRow
                field={fields.anchorPoint}
                label={strings.t(M.anchorPoint)}
                testId="anchor-point"
                options={ANCHOR_POINT_OPTIONS}
                value={unwrapText(values.anchorPoint)}
                onCommit={(v) => setText("anchorPoint", v)}
              />
              <EnumRow
                field={fields.anchoredHorizontalReference}
                label={strings.t(M.hReference)}
                testId="h-reference"
                options={H_REFERENCE_OPTIONS}
                value={unwrapText(values.anchoredHorizontalReference)}
                onCommit={(v) => setText("anchoredHorizontalReference", v)}
              />
              <EnumRow
                field={fields.anchoredVerticalReference}
                label={strings.t(M.vReference)}
                testId="v-reference"
                options={V_REFERENCE_OPTIONS}
                value={unwrapText(values.anchoredVerticalReference)}
                onCommit={(v) => setText("anchoredVerticalReference", v)}
              />
              <div
                className="text-[11px] text-muted-foreground"
                data-anchored-measured
              >
                {strings.t(M.measuredFrom, {
                  h: optionLabel(
                    H_REFERENCE_OPTIONS,
                    unwrapText(values.anchoredHorizontalReference) ||
                      "AnchorLocation",
                    t,
                  ),
                  v: optionLabel(
                    V_REFERENCE_OPTIONS,
                    unwrapText(values.anchoredVerticalReference) ||
                      "LineBaseline",
                    t,
                  ),
                })}
              </div>
              <LengthRow
                field={fields.anchoredXOffset}
                label={strings.t(M.xOffset)}
                testId="x-offset"
                value={unwrapLength(values.anchoredXOffset)}
                onCommit={(n) => setLength("anchoredXOffset", n)}
              />
              <LengthRow
                field={fields.anchoredYOffset}
                label={strings.t(M.yOffset)}
                testId="y-offset"
                value={unwrapLength(values.anchoredYOffset)}
                onCommit={(n) => setLength("anchoredYOffset", n)}
              />
              <EnumRow
                field={fields.anchoredHorizontalAlignment}
                label={strings.t(M.hAlign)}
                testId="h-align"
                options={H_ALIGN_OPTIONS}
                value={unwrapText(values.anchoredHorizontalAlignment)}
                onCommit={(v) => setText("anchoredHorizontalAlignment", v)}
              />
              <EnumRow
                field={fields.anchoredVerticalAlignment}
                label={strings.t(M.vAlign)}
                testId="v-align"
                options={V_ALIGN_OPTIONS}
                value={unwrapText(values.anchoredVerticalAlignment)}
                onCommit={(v) => setText("anchoredVerticalAlignment", v)}
              />
              <BoolRow
                field={fields.anchoredSpineRelative}
                label={strings.t(M.spineRelative)}
                testId="spine-relative"
                on={spine}
                onCommit={(v) => setBool("anchoredSpineRelative", v)}
              />
              {spine && (
                <StatusLine tone="info" attr="data-anchored-spine-note">
                  {strings.t(M.spineNote)}
                </StatusLine>
              )}
            </>
          )}
          <BoolRow
            field={fields.anchoredLockPosition}
            label={strings.t(M.lockPosition)}
            testId="lock-position"
            icon="ui-lock"
            on={unwrapBool(values.anchoredLockPosition)}
            onCommit={(v) => setBool("anchoredLockPosition", v)}
          />
          <ReleaseSection id={id!} />
        </>
      )}
    </div>
  );
}
