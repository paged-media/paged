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
// Template field outlines on the canvas (docs/composable-editor.md §7.9,
// §7.10; plan task D3): for an author and a filler, every field's frame is
// outlined with its label, so the open parts of a template are visible at a
// glance, and a picture field carries a Replace button. An editor and a
// viewer see the document as it prints.
//
// The outline is drawn in document space inside the overlay host's camera
// group; the label and the button are scaled by 1 / zoom so they keep their
// size on screen, and stand where field-label-layout.ts finds room: a label
// covers no other field, a button stays in its picture's frame. The button
// is the one interactive part of the overlay. Both are drawn for paper, as
// the page under them is, in every theme.

import { useEffect, useState, type ReactElement } from "react";

import type {
  ElementGeometryItem,
  TemplateFieldSummary,
  TemplateFinding,
} from "@paged-media/client";
import {
  applyAffine,
  chooseFiles,
  Icon,
  useCanvasClient,
  useCollection,
  useSessionRole,
  useTouchSized,
  TOUCH_TARGET_PX,
  type OverlayContribution,
  type OverlayProps,
} from "@paged-media/shell";
import { defineMessages, useStrings } from "@paged-media/strings";

import { PREFLIGHT, findingText } from "../panels/data/template/messages";
import {
  LABEL_FONT_PX,
  LABEL_PAD,
  placeLabels,
  placeReplace,
  type Box,
} from "./field-label-layout";

const M = defineMessages("app.overlaysTemplateFields", {
  replaceLabel: "Replace {label}",
  replace: "Replace…",
  alternate: "{label}: {member}",
});

const IMAGE_TYPES = [
  ".jpg",
  ".jpeg",
  ".png",
  ".gif",
  ".tif",
  ".tiff",
  ".psd",
  ".webp",
];

const ICON_PX = 16;

/** The box around `points` (document pt), in screen px at 1 / `k`. */
function screenBox(
  points: ReadonlyArray<readonly [number, number]>,
  k: number,
): Box {
  const xs = points.map(([x]) => x / k);
  const ys = points.map(([, y]) => y / k);
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

function TemplateFieldsRender(props: OverlayProps): ReactElement | null {
  const role = useSessionRole();
  const strings = useStrings();
  const client = useCanvasClient();
  const rows = useCollection<TemplateFieldSummary>("templateFields");
  // Plan F4: an author sees which fields have a problem (F3's preflight).
  const findings = useCollection<TemplateFinding>("templateFindings");
  const [geometry, setGeometry] = useState<readonly ElementGeometryItem[]>([]);
  const shown = role === "author" || role === "filler";
  // On a touch screen the Replace button is a 44 px target (editor ADR 294).
  const touch = useTouchSized();
  const buttonSize = touch ? TOUCH_TARGET_PX : 28;
  const ids = (rows ?? []).flatMap((r) => (r.elementId ? [r.elementId] : []));
  const idsKey = JSON.stringify(ids);

  useEffect(() => {
    if (!shown) return;
    let cancelled = false;
    const wanted = JSON.parse(idsKey) as typeof ids;
    // No fields: the render returns before it reads any geometry.
    if (wanted.length === 0) return;
    // Refetched whenever the field list is, which `useCollection` does
    // after every change to the document.
    void client.elementGeometry(wanted).then((items) => {
      if (!cancelled) setGeometry(items);
    });
    return () => {
      cancelled = true;
    };
  }, [client, idsKey, shown, rows]);

  if (!shown || !rows || rows.length === 0) return null;
  const k = 1 / Math.max(props.camera.scale, 1e-6);

  const replace = async (elementId: string) => {
    const [file] = await chooseFiles({ accept: IMAGE_TYPES });
    if (!file) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    await client.mutateWithBytes(
      { op: "replaceImageBytes", args: { elementId, bytes: [] } },
      bytes,
      true,
    );
  };

  const fields = rows.flatMap((row) => {
    // Matched by kind and id: the two replies spell the id's keys in a
    // different order, so the objects do not compare as strings.
    const g = geometry.find(
      (item) =>
        row.elementId !== null &&
        row.elementId !== undefined &&
        item.id.kind === row.elementId.kind &&
        JSON.stringify(item.id.id) === JSON.stringify(row.elementId.id),
    );
    const pr = g?.pageId ? props.pageRects.get(g.pageId) : undefined;
    if (!g || !pr) return [];
    const [top, left, bottom, right] = g.bounds;
    const corners = (
      [
        [left, top],
        [right, top],
        [right, bottom],
        [left, bottom],
      ] as const
    ).map(([x, y]) => {
      const [px, py] = applyAffine(g.itemTransform, x, y);
      return [pr.x + px, pr.y + py] as const;
    });
    const label = row.field.label ?? row.field.name;
    // Engine ADR 1017: an alternates field is outlined on the member it
    // shows, and says which one.
    const active =
      row.field.kind === "alternates"
        ? (row.members?.find((m) => m.visible)?.name ?? null)
        : null;
    const caption =
      active !== null
        ? strings.t(M.alternate, { label, member: active })
        : label;
    return [
      {
        row,
        corners,
        label,
        active,
        // The layout is in screen px from the document's origin.
        box: screenBox(corners, k),
        page: screenBox(
          [
            [pr.x, pr.y],
            [pr.x + pr.w, pr.y + pr.h],
          ],
          k,
        ),
        text: row.field.required ? `${caption} *` : caption,
      },
    ];
  });
  const labels = placeLabels(fields);

  const out = fields.map(({ row, corners, label, active, box }, i) => {
    const problems =
      role === "author"
        ? (findings ?? []).filter((f) => f.item === row.targetId)
        : [];
    const [rx, ry] = corners[1]!;
    const tag = labels[i];
    const button =
      row.field.kind === "image"
        ? placeReplace(box, strings.t(M.replace), buttonSize)
        : null;
    return (
      <g
        key={row.field.name}
        data-template-field-outline={row.field.name}
        data-template-field-alternate={active ?? undefined}
      >
        <polygon
          points={corners.map(([x, y]) => `${x},${y}`).join(" ")}
          fill="none"
          style={{
            stroke: problems.length
              ? "var(--status-error, #d92d20)"
              : "var(--paper-selection)",
          }}
          strokeWidth={1.25}
          strokeDasharray="5 3"
          vectorEffect="non-scaling-stroke"
          pointerEvents="none"
        />
        {problems.length ? (
          <g
            data-template-field-problem={row.field.name}
            transform={`translate(${rx} ${ry}) scale(${k})`}
          >
            <title>
              {strings.t(PREFLIGHT.marker, {
                message: problems.map((f) => findingText(strings, f)).join(" "),
              })}
            </title>
            <circle r={8} style={{ fill: "var(--status-error, #d92d20)" }} />
            <text
              y={4}
              textAnchor="middle"
              fontSize={11}
              fontWeight={700}
              style={{ fill: "white", fontFamily: "var(--font-sans)" }}
            >
              !
            </text>
          </g>
        ) : null}
        <g transform={`scale(${k})`}>
          {tag ? (
            <g
              data-template-field-label={row.field.name}
              data-label-side={tag.side}
              transform={`translate(${tag.x} ${tag.y})`}
              pointerEvents="none"
            >
              <rect
                width={tag.w}
                height={tag.h}
                rx={3}
                style={{ fill: "var(--paper)", fillOpacity: 0.92 }}
              />
              <text
                x={tag.side === "left" ? tag.w - LABEL_PAD : LABEL_PAD}
                y={tag.h / 2 + 4}
                textAnchor={tag.side === "left" ? "end" : "start"}
                fontSize={LABEL_FONT_PX}
                style={{
                  fill: "var(--paper-selection)",
                  fontFamily: "var(--font-sans)",
                }}
              >
                {tag.text}
              </text>
            </g>
          ) : null}
          {button ? (
            <g
              data-template-field-replace={row.field.name}
              role="button"
              aria-label={strings.t(M.replaceLabel, { label })}
              tabIndex={0}
              pointerEvents="all"
              style={{ cursor: "pointer" }}
              transform={`translate(${button.x} ${button.y})`}
              onClick={() => void replace(row.targetId)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ")
                  void replace(row.targetId);
              }}
            >
              <title>{strings.t(M.replaceLabel, { label })}</title>
              <rect
                width={button.w}
                height={button.h}
                rx={touch ? 8 : 6}
                style={{ fill: "var(--pg-tool-active)" }}
              />
              {button.words ? (
                <text
                  x={button.w / 2}
                  y={button.h / 2 + 4.5}
                  textAnchor="middle"
                  fontSize={touch ? 14 : 12}
                  style={{
                    fill: "var(--pg-tool-active-fg)",
                    fontFamily: "var(--font-sans)",
                  }}
                >
                  {strings.t(M.replace)}
                </text>
              ) : (
                <g
                  data-replace-icon=""
                  transform={`translate(${(button.w - ICON_PX) / 2} ${(button.h - ICON_PX) / 2})`}
                  style={{ color: "var(--pg-tool-active-fg)" }}
                >
                  <Icon name="ui-image" size={ICON_PX} aria-hidden />
                </g>
              )}
            </g>
          ) : null}
        </g>
      </g>
    );
  });
  return <>{out}</>;
}

/** Outlines, labels and Replace buttons for a template's fields. */
export const templateFieldsContribution: OverlayContribution = {
  id: "paged.template-fields",
  render: TemplateFieldsRender,
  z: 190,
};
