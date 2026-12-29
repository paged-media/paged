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

// Preview as customer (the brief's 14.02; editor ADR 1253, amendment of
// 2026-12-18): the template tested as its customer will meet it, in a
// second editor engine. The author's document is copied (`exportPaged`)
// into an engine of its own, which takes the filler's role; the form and
// a proof of the copy run against it at the width a customer's device
// has. What is typed, placed, moved or ordered there stays there: the
// copy is disposed of when the preview closes, and the form's export,
// save and submit are kept as test orders instead of reaching the host.
//
// The proof takes the keyboard and the pointer as a canvas would: a press
// on it picks the item under it, the arrow keys and a drag ask the engine
// to move that item, and the engine refuses what the template locks, so
// the logo and the frames stay where the author put them.

import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactElement,
} from "react";

import type {
  CanvasClient,
  ElementId,
  PageSummary,
  TemplateFieldSummary,
} from "@paged-media/client";
import {
  FieldSelect,
  StatusLine,
  refusalText,
  space,
} from "@paged-media/panel-kit";
import {
  CanvasClientProvider,
  EditorWidthOverride,
  useCanvasClient,
  useEditorScope,
} from "@paged-media/shell";
import { defineMessages, useStrings } from "@paged-media/strings";

import { translated } from "../../../commands/object/plans/translation";
import {
  openSideDocument,
  type SideDocument,
} from "../../../compare/side-engine";
import { TemplateFormPanel } from "./form-panel";
import { PreviewSandboxProvider } from "./preview-sandbox";
import { hasSeveralTargets, targetsOf } from "./fit";

export const PREVIEW = defineMessages("templatePreview", {
  title: "Preview as customer",
  start: "Preview as customer",
  startTitle:
    "Test the template as its customer on a copy, at a device's width",
  opening: "Opening a copy for the preview…",
  noEngine: "This editor cannot open a second copy for the preview.",
  failed: "The copy could not be opened: {error}",
  width: "Test width",
  phone: "{px} px · Phone",
  tablet: "{px} px · Tablet",
  desktop: "{px} px · Desktop",
  role: "Customer role",
  filler: "Filler",
  controls: "Visible controls",
  formAndProof: "Form + proof",
  changes: "Allowed changes",
  fields: "{count, plural, one {# field} other {# fields}}",
  locked: "Logo and frames",
  lockedValue: "Locked",
  situation: "Test a situation",
  longPlain: "Long {field}",
  longName: "Long {field} ({fit})",
  fitsWhere: "{place} fits",
  overflowsWhere: "{place} overflows",
  cameraDeclined: "Camera access declined",
  test: "Test this case",
  exit: "Exit preview",
  note: "Test orders and saves stay inside this preview.",
  proof: "Proof of the copy",
  lockedHere: "The template keeps this in place.",
  orders:
    "{count, plural, one {# test order kept in the preview} other {# test orders kept in the preview}}",
});

/** The widths a customer's device has (CSS px). */
const WIDTHS: readonly [number, typeof PREVIEW.phone][] = [
  [390, PREVIEW.phone],
  [768, PREVIEW.tablet],
  [1280, PREVIEW.desktop],
];

type Situation = { kind: "long"; field: string } | { kind: "camera" };

/** A long value for `row`: as long as the field allows, else a long name. */
function longValue(row: TemplateFieldSummary): string {
  const max = row.field.constraints?.maxLength ?? 40;
  const base = "Alexandra Winterbauer-Lindqvist Montgomery";
  return [...base].slice(0, max).join("").trimEnd();
}

/** The fields a long value tests: text fields set in more than one place
 *  first. */
function longCandidates(rows: readonly TemplateFieldSummary[]) {
  const text = rows.filter((r) => r.field.kind === "text");
  return [
    ...text.filter(hasSeveralTargets),
    ...text.filter((r) => !hasSeveralTargets(r)),
  ];
}

/** The proof: the copy's first page as the engine renders it, refreshed
 *  when the copy changes, with the keyboard and the pointer a canvas
 *  takes. */
function Proof({
  side,
  width,
  onRefused,
}: {
  side: SideDocument;
  width: number;
  onRefused(message: string | null): void;
}): ReactElement {
  const strings = useStrings();
  const [page, setPage] = useState<PageSummary | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [picked, setPicked] = useState<ElementId | null>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const box = useRef<HTMLDivElement | null>(null);
  const client = side.client;
  const px = Math.max(160, Math.min(width - 32, 640));

  useEffect(() => {
    let live = true;
    let shown: string | null = null;
    const render = async () => {
      const pages = (await client.collection("pages")) as PageSummary[];
      const first = pages[0] ?? null;
      if (!live || !first) return;
      setPage(first);
      try {
        const snap = await client.requestSnapshot(first.selfId, px);
        if (!live) return;
        const next = URL.createObjectURL(
          new Blob([Uint8Array.from(snap.pngBytes)], { type: "image/png" }),
        );
        if (shown) URL.revokeObjectURL(shown);
        shown = next;
        setUrl(next);
      } catch {
        /* the form still works without a picture of the page */
      }
    };
    void render();
    const off = client.subscribe((m) => {
      if (m.kind === "mutationApplied" || m.kind === "undoApplied")
        void render();
    });
    return () => {
      live = false;
      off();
      if (shown) URL.revokeObjectURL(shown);
    };
  }, [client, px]);

  /** Page points under a client point. */
  const pointAt = (
    clientX: number,
    clientY: number,
  ): [number, number] | null => {
    const r = box.current?.getBoundingClientRect();
    if (!r || !page || r.width <= 0) return null;
    const k = page.sizePt[0] / r.width;
    return [(clientX - r.left) * k, (clientY - r.top) * k];
  };

  const move = async (id: ElementId, dx: number, dy: number) => {
    const [g] = await client.elementGeometry([id]);
    if (!g) return;
    const reply = await client.mutate({
      op: "moveFrame",
      args: {
        frameId: String(id.id),
        transform: translated(g.itemTransform, dx, dy),
      },
    } as never);
    onRefused(
      reply.kind === "mutationFailed"
        ? `${strings.t(PREVIEW.lockedHere)} ${refusalText(reply.payload.error)}`
        : null,
    );
  };

  const pick = async (e: PointerEvent) => {
    const at = pointAt(e.clientX, e.clientY);
    if (!at || !page) return;
    const [x, y] = at;
    const [hit] = await client.marqueeHits(
      page.selfId,
      [y - 1, x - 1, y + 1, x + 1],
      {
        scope: { kind: "document" },
      },
    );
    setPicked(hit ?? null);
    drag.current = hit ? { x: e.clientX, y: e.clientY } : null;
  };

  const drop = (e: PointerEvent) => {
    const from = drag.current;
    drag.current = null;
    if (!from || !picked || !page) return;
    const r = box.current?.getBoundingClientRect();
    const k = r && r.width > 0 ? page.sizePt[0] / r.width : 1;
    const dx = (e.clientX - from.x) * k;
    const dy = (e.clientY - from.y) * k;
    if (Math.abs(dx) + Math.abs(dy) >= 1) void move(picked, dx, dy);
  };

  const onKey = (e: KeyboardEvent) => {
    if (!picked) return;
    const step = e.shiftKey ? 10 : 1;
    const delta = (
      {
        ArrowLeft: [-step, 0],
        ArrowRight: [step, 0],
        ArrowUp: [0, -step],
        ArrowDown: [0, step],
      } as Record<string, [number, number]>
    )[e.key];
    if (!delta) return;
    e.preventDefault();
    e.stopPropagation();
    void move(picked, delta[0], delta[1]);
  };

  const aspect = page ? `${page.sizePt[0]} / ${page.sizePt[1]}` : "3 / 4";
  return (
    <div
      ref={box}
      data-customer-preview-proof
      data-page={page?.selfId}
      data-picked={picked ? `${picked.kind}:${String(picked.id)}` : undefined}
      tabIndex={0}
      role="application"
      aria-label={strings.t(PREVIEW.proof)}
      onPointerDown={(e) => void pick(e)}
      onPointerUp={drop}
      onKeyDown={onKey}
      style={{
        width: "100%",
        aspectRatio: aspect,
        background: url
          ? `center / contain no-repeat url(${url})`
          : "var(--pg-muted)",
        border: "1px solid var(--pg-border)",
        touchAction: "none",
      }}
    />
  );
}

/** The preview: its settings, the copy's form and proof, and Exit. */
export function CustomerPreview({ onExit }: { onExit(): void }): ReactElement {
  const strings = useStrings();
  const client = useCanvasClient();
  const scope = useEditorScope();
  const [side, setSide] = useState<SideDocument | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [rows, setRows] = useState<readonly TemplateFieldSummary[]>([]);
  const [width, setWidth] = useState(WIDTHS[0]![0]);
  const [situation, setSituation] = useState<string>("");
  const [cameraDeclined, setCameraDeclined] = useState(false);
  const [orders, setOrders] = useState<readonly string[]>([]);
  const [refusal, setRefusal] = useState<string | null>(null);

  // The copy: made once, disposed of with the preview.
  useEffect(() => {
    let live = true;
    let made: SideDocument | null = null;
    const open = async () => {
      const bytes = await client.exportPaged();
      const doc = await openSideDocument(scope, bytes);
      if (!doc) {
        if (live) setProblem(strings.t(PREVIEW.noEngine));
        return;
      }
      made = doc;
      if (!live) {
        doc.dispose();
        return;
      }
      await doc.client.setSessionPolicy({ role: "filler", overrides: [] });
      setRows(await doc.client.templateFields());
      setSide(doc);
    };
    open().catch((error: unknown) => {
      if (live)
        setProblem(
          strings.t(PREVIEW.failed, {
            error: error instanceof Error ? error.message : String(error),
          }),
        );
    });
    return () => {
      live = false;
      made?.dispose();
    };
  }, [client, scope, strings]);

  const candidates = longCandidates(rows);
  const situationOf = (value: string): Situation | null =>
    value === "camera"
      ? { kind: "camera" }
      : value.startsWith("long:")
        ? { kind: "long", field: value.slice(5) }
        : null;

  const testCase = async () => {
    const chosen = situationOf(situation);
    if (!side || !chosen) return;
    if (chosen.kind === "camera") {
      setCameraDeclined(true);
      return;
    }
    const row = rows.find((r) => r.field.name === chosen.field);
    if (!row) return;
    const result = await side.client.setTemplateFields([
      { name: row.field.name, value: { kind: "text", text: longValue(row) } },
    ]);
    setRefusal(result.ok ? null : strings.t(PREVIEW.failed, { error: "" }));
    setRows(await side.client.templateFields());
  };

  /** "Long name (Front fits · Back overflows)", from the copy's own fit
   *  after the long value. */
  const longLabel = (row: TemplateFieldSummary) => {
    const field = (row.field.label ?? row.field.name).toLocaleLowerCase();
    const tested =
      row.value?.kind === "text" && row.value.text === longValue(row);
    if (!tested) return strings.t(PREVIEW.longPlain, { field });
    const places = targetsOf(row);
    const fit = places
      .map((t, i) =>
        strings.t(t.fits ? PREVIEW.fitsWhere : PREVIEW.overflowsWhere, {
          place: t.place ?? String(i + 1),
        }),
      )
      .join(" · ");
    return strings.t(PREVIEW.longName, { field, fit: fit || "—" });
  };

  const setting = (label: string, value: ReactElement | string) => (
    <div
      style={{
        display: "flex",
        justifyContent: "space-between",
        gap: space[2],
        fontSize: "var(--dock-text-2)",
      }}
    >
      <span style={{ fontWeight: 600 }}>{label}</span>
      <span>{value}</span>
    </div>
  );

  return (
    <section
      data-customer-preview={width}
      aria-label={strings.t(PREVIEW.title)}
      style={{ display: "grid", gap: space[2] }}
    >
      <h3 className="pg-panel-heading">{strings.t(PREVIEW.title)}</h3>
      {setting(
        strings.t(PREVIEW.width),
        <FieldSelect
          data-customer-preview-width
          aria-label={strings.t(PREVIEW.width)}
          value={width}
          onChange={(e) => setWidth(Number(e.currentTarget.value))}
        >
          {WIDTHS.map(([px, title]) => (
            <option key={px} value={px}>
              {strings.t(title, { px })}
            </option>
          ))}
        </FieldSelect>,
      )}
      {setting(strings.t(PREVIEW.role), strings.t(PREVIEW.filler))}
      {setting(strings.t(PREVIEW.controls), strings.t(PREVIEW.formAndProof))}
      {setting(
        strings.t(PREVIEW.changes),
        strings.t(PREVIEW.fields, { count: rows.length }),
      )}
      {setting(strings.t(PREVIEW.locked), strings.t(PREVIEW.lockedValue))}
      <label
        style={{
          display: "grid",
          gap: space[1],
          fontSize: "var(--dock-text-2)",
        }}
      >
        <span style={{ fontWeight: 600 }}>{strings.t(PREVIEW.situation)}</span>
        <FieldSelect
          data-customer-preview-situation
          value={situation}
          onChange={(e) => setSituation(e.currentTarget.value)}
        >
          <option value="">—</option>
          {candidates.map((r) => (
            <option key={r.field.name} value={`long:${r.field.name}`}>
              {longLabel(r)}
            </option>
          ))}
          <option value="camera">{strings.t(PREVIEW.cameraDeclined)}</option>
        </FieldSelect>
      </label>
      <div
        style={{ color: "var(--pg-muted-fg)", fontSize: "var(--dock-text-2)" }}
      >
        {strings.t(PREVIEW.note)}
      </div>
      <div style={{ display: "flex", gap: space[2] }}>
        <button
          type="button"
          data-customer-preview-test
          disabled={!side || !situation}

          onClick={() => void testCase()}
        >
          {strings.t(PREVIEW.test)}
        </button>
        <button type="button" data-customer-preview-exit onClick={onExit}>
          {strings.t(PREVIEW.exit)}
        </button>
      </div>
      <StatusLine tone="error" attr="data-customer-preview-problem">
        {problem}
      </StatusLine>
      {side ? null : problem ? null : (
        <div style={{ fontSize: "var(--dock-text-2)" }}>
          {strings.t(PREVIEW.opening)}
        </div>
      )}
      {side ? (
        <div
          data-customer-preview-frame
          style={{
            width,
            maxWidth: "100%",
            overflow: "auto",
            display: "grid",
            gap: space[2],
            border: "1px solid var(--pg-border)",
            borderRadius: "var(--radius-md)",
          }}
        >
          <CanvasClientProvider client={side.client as CanvasClient}>
            <PreviewSandboxProvider
              value={{
                record: (action) => setOrders((o) => [...o, action]),
                cameraDeclined,
              }}
            >
              <EditorWidthOverride px={width}>
                <Proof side={side} width={width} onRefused={setRefusal} />
                <StatusLine tone="warn" attr="data-customer-preview-refused">
                  {refusal}
                </StatusLine>
                <TemplateFormPanel />
              </EditorWidthOverride>
            </PreviewSandboxProvider>
          </CanvasClientProvider>
        </div>
      ) : null}
      {orders.length > 0 ? (
        <div
          data-customer-preview-orders={orders.length}
          style={{ fontSize: "var(--dock-text-2)" }}
        >
          {strings.t(PREVIEW.orders, { count: orders.length })}
        </div>
      ) : null}
    </section>
  );
}
