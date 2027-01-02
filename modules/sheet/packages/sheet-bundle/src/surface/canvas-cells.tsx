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

// The cells on a canvas of this thread, over a frame of the page.

import { useLayoutEffect, useMemo, useRef } from "react";

import { paintGridScene } from "../../../sheet-host-model/src";
import { useDocStyleLooks, withDocumentStyles } from "./doc-style-looks";
import {
  DOCUMENT_DEFAULT_SIZE_PT,
  useDocumentFaces,
  useDocumentTextDefault,
  useSwatchColors,
  withSwatchColors,
} from "./document-faces";
import { REF_COLORS, formulaRefs } from "./formula-refs";
import { cellRect, rangeRect } from "./grid-geometry";
import { usePictureImages } from "./picture-images";
import type { CellsProps } from "./surface-link";

export function CanvasCells({
  session,
  scene: shown,
  headW,
  headH,
  edit,
  guide,
  circles,
  ...props
}: CellsProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textDefault = useDocumentTextDefault(session);
  // ADR 524 — cells in document styles draw in those styles' looks.
  const docLooks = useDocStyleLooks(session, shown);
  const scene = useMemo(
    () => withDocumentStyles(shown, docLooks),
    [shown, docLooks],
  );
  const swatchColors = useSwatchColors(session, scene);
  const facesLoaded = useDocumentFaces(
    session,
    scene,
    textDefault?.family ?? null,
  );
  // W2.3 — the pictures' decoded images (a repaint when one arrives).
  const pictures = usePictureImages(
    scene,
    session.pictureBytes,
    session.adjustPicture,
  );

  // The grid, at screen resolution, and the formula's reference boxes.
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    // (Repainted when a document face arrives: `facesLoaded` moves.)
    if (!canvas || facesLoaded < 0) return;
    const dpr =
      typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
    const scale = Math.min(props.pxPerPt * dpr, 8);
    const w = Math.max(1, Math.ceil(props.widthPt * scale));
    const h = Math.max(1, Math.ceil(props.heightPt * scale));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    paintGridScene(ctx, withSwatchColors(scene, swatchColors), {
      // P7 — un-styled cells in the face the page prints them in. A
      // document whose basic paragraph style sets no size composes at the
      // engine's default, 12 pt (InDesign's).
      grid: {
        ...(textDefault
          ? { fontFamily: `"${textDefault.family}", sans-serif` }
          : {}),
        fontSizePt: textDefault?.sizePt ?? DOCUMENT_DEFAULT_SIZE_PT,
      },
      headings: true,
      rowHeadingWidthPt: headW,
      widthPt: props.widthPt,
      heightPt: props.heightPt,
      pictureImage: pictures.imageOf,
    });
    // The other areas of a multi-area selection (the current one is the
    // scene's own selection).
    const areas = session.selectionAreas();
    if (areas.length > 1) {
      ctx.save();
      ctx.translate(headW, headH);
      for (const a of areas.slice(0, -1)) {
        const box = rangeRect(
          scene,
          a.anchorRow,
          a.anchorCol,
          a.anchorRow + a.rows - 1,
          a.anchorCol + a.cols - 1,
        );
        if (!box) continue;
        ctx.fillStyle = "rgba(31, 79, 138, 0.14)";
        ctx.fillRect(box[0], box[1], box[2] - box[0], box[3] - box[1]);
        ctx.strokeStyle = "rgba(31, 79, 138, 0.8)";
        ctx.lineWidth = 1;
        ctx.strokeRect(box[0], box[1], box[2] - box[0], box[3] - box[1]);
      }
      ctx.restore();
    }
    // Excel colours each reference of the formula being typed.
    if (edit?.text.startsWith("=")) {
      ctx.save();
      ctx.translate(headW, headH);
      for (const r of formulaRefs(edit.text)) {
        const box = rangeRect(scene, r.top, r.left, r.bottom, r.right);
        if (!box) continue;
        const color = REF_COLORS[r.color]!;
        ctx.fillStyle = `${color}22`;
        ctx.fillRect(box[0], box[1], box[2] - box[0], box[3] - box[1]);
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.25;
        ctx.strokeRect(box[0], box[1], box[2] - box[0], box[3] - box[1]);
      }
      ctx.restore();
    }
    // Circle invalid data: a red ellipse around each cell breaking its rule.
    if (circles && circles.length > 0) {
      ctx.save();
      ctx.translate(headW, headH);
      ctx.strokeStyle = "#d62020";
      ctx.lineWidth = 1.25;
      for (const c of circles) {
        const box = cellRect(scene, c.row, c.col);
        if (!box) continue;
        const rx = (box[2] - box[0]) / 2 + 2;
        const ry = (box[3] - box[1]) / 2 + 1.5;
        ctx.beginPath();
        ctx.ellipse(
          box[0] + rx - 2,
          box[1] + ry - 1.5,
          rx,
          ry,
          0,
          0,
          2 * Math.PI,
        );
        ctx.stroke();
      }
      ctx.restore();
    }
    // Full screen shows more than the frame: a dashed outline marks the
    // frame-sized window that lands on the page when the frame is left.
    if (props.presentation === "fullscreen") {
      ctx.save();
      ctx.strokeStyle = "#2b6cb0";
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 4]);
      // Where the page window lands on leaving (one per chain frame); a
      // frame that is no window keeps the frame-sized box at the origin.
      const windows = session.pageWindowsOnLeave();
      if (windows.length === 0) {
        ctx.strokeRect(
          headW,
          headH,
          props.frameBoxPt.widthPt,
          props.frameBoxPt.heightPt,
        );
      } else {
        ctx.translate(headW, headH);
        for (const w of windows) {
          const box = rangeRect(scene, w.top, w.left, w.bottom, w.right);
          if (box)
            ctx.strokeRect(box[0], box[1], box[2] - box[0], box[3] - box[1]);
        }
      }
      ctx.restore();
    }
    if (guide) {
      ctx.strokeStyle = "#2b6cb0";
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 2]);
      ctx.beginPath();
      if (guide.axis === "col") {
        ctx.moveTo(guide.at, 0);
        ctx.lineTo(guide.at, props.heightPt);
      } else {
        ctx.moveTo(0, guide.at);
        ctx.lineTo(props.widthPt, guide.at);
      }
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }, [
    scene,
    pictures,
    headH,
    props.presentation,
    props.frameBoxPt.widthPt,
    props.frameBoxPt.heightPt,
    props.pxPerPt,
    props.widthPt,
    props.heightPt,
    headW,
    edit?.text,
    guide,
    circles,
    facesLoaded,
    textDefault,
    swatchColors,
    session,
  ]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      style={{
        display: "block",
        width: props.widthPt,
        height: props.heightPt,
      }}
    />
  );
}
