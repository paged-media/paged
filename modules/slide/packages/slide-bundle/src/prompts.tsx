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

// What an empty placeholder asks for on screen (slide ADR 731): PowerPoint's
// "Click to add title", or the layout's own words, in the type and place the
// text will have, until something is typed. It is the editor's: no text of
// the document, and in no export, thumbnail or show. A click on it puts the
// caret there, whatever the Selection tool would have selected.

import type {
  BundleHost,
  Disposable,
  ElementId,
  OverlayContribution,
  OverlayProps,
  PageId,
} from "@paged-media/plugin-api";
import { subscribeOf, useLive } from "@paged-media/react-live";
import { t, useStrings } from "@paged-media/strings";
import * as React from "react";

import { PROMPTS } from "./messages.js";
import type { DeckModel } from "./model.js";

export const PROMPTS_OVERLAY_ID = "media.paged.slide.overlay.prompts";

/** An empty placeholder, as the model's `prompts` lists them. */
export interface Prompt {
  item: ElementId;
  story: string;
  type: string;
  /** The layout's own words. */
  text?: string;
  /** `[top, left, bottom, right]` of the frame, and its place on the page. */
  bounds: [number, number, number, number];
  transform: [number, number, number, number, number, number] | null;
  size: number | null;
  font: string | null;
  align: string | null;
  anchor: string | null;
  /** `[top, left, bottom, right]`. */
  inset: readonly number[] | null;
}

/** Below this the words could not be read. */
const MIN_SCALE = 0.1;
/** The edge of a placeholder that is its frame's to press, in screen px. */
const EDGE_PX = 6;
const SELECT_TOOL = "paged.tool.select";

/** The prompts of the slides on screen. */
export class Prompts implements Disposable {
  private readonly pages = new Map<PageId, readonly Prompt[]>();
  private readonly asked = new Map<PageId, number>();
  private shown: readonly PageId[] = [];
  private typing: string | null = null;
  private readonly listeners = new Set<() => void>();
  private readonly subs: Disposable[];
  private turn = 0;

  constructor(
    private readonly host: BundleHost,
    private readonly model: Pick<DeckModel, "run">,
  ) {
    this.subs = [
      host.document.onDidChange((e) => this.again(e.pageIds)),
      host.document.onDidOpen(() => {
        this.pages.clear();
        this.again(null);
      }),
      ...(host.supports("text.selection@1")
        ? [host.text.onDidChangeSelection(() => this.caretMoved())]
        : []),
    ];
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  /** The prompts of a page; none of the one that is being typed into. */
  on(page: PageId): readonly Prompt[] {
    const all = this.pages.get(page) ?? [];
    return this.typing ? all.filter((p) => p.story !== this.typing) : all;
  }

  /** The pages on screen: theirs are read when they are not known. */
  show(pages: readonly PageId[]): void {
    this.shown = pages;
    for (const page of pages) if (!this.asked.has(page)) void this.read(page);
  }

  dispose(): void {
    for (const sub of this.subs) sub.dispose();
    this.listeners.clear();
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }

  /** The document changed, on `pages` or anywhere. */
  private again(pages: readonly PageId[] | null | undefined): void {
    if (pages) for (const page of pages) this.asked.delete(page);
    else this.asked.clear();
    this.show(this.shown);
  }

  /** The caret past the start of a placeholder that was empty: it is not any
   *  more, and its prompt goes before the document has said so. */
  private caretMoved(): void {
    const at = this.host.text.selection();
    const typing = at && at.end > 0 ? at.storyId : null;
    if (typing === this.typing) return;
    this.typing = typing;
    this.emit();
  }

  private async read(page: PageId): Promise<void> {
    const turn = ++this.turn;
    this.asked.set(page, turn);
    const answer = await this.model
      .run<{ prompts: Prompt[] }>("prompts", { slide: page }, this.host)
      .catch(() => null);
    // A later change of the page asked again.
    if (this.asked.get(page) !== turn) return;
    const prompts = answer?.prompts ?? [];
    if (prompts.length === 0 && !this.pages.get(page)?.length) return;
    this.pages.set(page, prompts);
    this.emit();
  }
}

const WORDS: Record<string, string> = {
  title: PROMPTS.title,
  subTitle: PROMPTS.subtitle,
};

/** The words of a prompt: the layout's own, else PowerPoint's. */
export const promptText = (p: Pick<Prompt, "type" | "text">): string =>
  p.text ?? t(WORDS[p.type] ?? PROMPTS.text);

const ACROSS: Record<string, React.CSSProperties["textAlign"]> = {
  CenterAlign: "center",
  CenterJustified: "center",
  RightAlign: "right",
  RightJustified: "right",
};
const DOWN: Record<string, React.CSSProperties["justifyContent"]> = {
  CenterAlign: "center",
  BottomAlign: "flex-end",
};

/** The pages that can be on screen: those in the browser's window, seen from
 *  the canvas's corner. */
export function pagesInView(
  { camera, pageRects }: Pick<OverlayProps, "camera" | "pageRects">,
  window: { width: number; height: number },
): PageId[] {
  const { scale, tx, ty } = camera;
  const out: PageId[] = [];
  for (const [page, r] of pageRects) {
    const [x, y] = [r.x * scale + tx, r.y * scale + ty];
    const [w, h] = [r.w * scale, r.h * scale];
    if (x < window.width && y < window.height && x + w > 0 && y + h > 0)
      out.push(page);
  }
  return out;
}

export function promptsOverlay(
  host: BundleHost,
  prompts: Prompts,
): OverlayContribution {
  function PromptsOverlay(props: OverlayProps) {
    useStrings();
    const live = useLive(prompts, subscribeOf);
    const { camera, pageRects } = props;
    const view = {
      width: globalThis.innerWidth,
      height: globalThis.innerHeight,
    };
    const pages = camera.scale < MIN_SCALE ? [] : pagesInView(props, view);
    const key = pages.join(" ");
    React.useEffect(() => {
      prompts.show(key ? key.split(" ") : []);
    }, [key]);
    const tool = (props.paged as { tool?: { effectiveTool?: string } } | null)
      ?.tool?.effectiveTool;
    const selecting = tool === SELECT_TOOL;

    const draw = (p: Prompt) => {
      const [top, left, bottom, right] = p.bounds;
      const inset = p.inset ?? [0, 0, 0, 0];
      const [w, h] = [right - left, bottom - top];
      const edge = Math.min(EDGE_PX / camera.scale, w / 4, h / 4);
      const take = (e: React.SyntheticEvent) => e.stopPropagation();
      return (
        <g
          key={p.story}
          data-slide-prompt={p.type}
          transform={
            p.transform ? `matrix(${p.transform.join(" ")})` : undefined
          }
        >
          <rect
            x={left}
            y={top}
            width={w}
            height={h}
            fill="none"
            stroke="#767676"
            strokeDasharray="4 3"
            strokeWidth={1}
            vectorEffect="non-scaling-stroke"
            pointerEvents="none"
          />
          <foreignObject
            x={left}
            y={top}
            width={w}
            height={h}
            style={{ pointerEvents: "none", overflow: "visible" }}
          >
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                boxSizing: "border-box",
                width: w,
                height: h,
                padding: inset.map((n) => `${n}px`).join(" "),
                justifyContent: DOWN[p.anchor ?? ""] ?? "flex-start",
                textAlign: ACROSS[p.align ?? ""] ?? "left",
                fontFamily: p.font ? `"${p.font}", sans-serif` : "sans-serif",
                fontSize: p.size ?? 24,
                lineHeight: 1.1,
                whiteSpace: "pre-wrap",
                color: "#767676",
              }}
            >
              {promptText(p)}
            </div>
          </foreignObject>
          {selecting && (
            <rect
              data-slide-prompt-press=""
              x={left + edge}
              y={top + edge}
              width={w - 2 * edge}
              height={h - 2 * edge}
              fill="transparent"
              style={{ pointerEvents: "all", cursor: "text" }}
              onPointerDown={(e) => {
                if (e.button !== 0 || e.shiftKey || e.metaKey || e.ctrlKey)
                  return;
                e.stopPropagation();
                void host.viewport.revealText(
                  { storyId: p.story, start: 0, end: 0 },
                  { move: false },
                );
              }}
              onPointerUp={take}
              onDoubleClick={take}
            />
          )}
        </g>
      );
    };
    return (
      <g data-slide-prompts="">
        {pages.map((page) => {
          const rect = pageRects.get(page);
          const own = live.on(page);
          return rect && own.length > 0 ? (
            <g
              key={page}
              data-slide-prompts-of={page}
              transform={`translate(${rect.x} ${rect.y})`}
            >
              {own.map(draw)}
            </g>
          ) : null;
        })}
      </g>
    );
  }
  return { id: PROMPTS_OVERLAY_ID, render: PromptsOverlay, z: 20 };
}
