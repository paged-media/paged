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

// Animations in the editor (slide ADR 714): the Animations pane, Preview on
// the canvas, the Animation Painter, their palette commands and menu
// entries, and the typed twins (ADR 323) a script, the CLI or an agent
// uses: add, remove, retime, move and list a slide's animations, preview
// them.

import { documentStays } from "@paged-media/helpers";
import type {
  BundleHost,
  Disposable,
  ElementId,
  TypedCommandContribution,
  ValueType,
} from "@paged-media/plugin-api";
import { parseAddress } from "@paged-media/plugin-sdk";
import { t } from "@paged-media/strings";

import type { SlideEngine } from "../engine.js";
import { ANIM, ANIM_MODEL } from "../messages.js";
import { routeExtras, type SlideMenuRow } from "../menu-routes.js";
import type { DeckModel } from "../model.js";
import type { SlidesStore } from "../slides-model.js";
import { modelled, typed } from "../typed.js";
import { AnimationAuthoring } from "./authoring.js";
import { ANIMATIONS_PANEL_ID, makeAnimationsPanel } from "./pane.js";
import { PreviewModel, previewOverlay } from "./preview.js";
import { MotionPathModel, motionPathOverlay } from "./motion-path.js";
import { idOf } from "./shapes.js";

const PREFIX = "media.paged.slide";
export const ANIM_CMD = {
  pane: `${PREFIX}.command.animationPane`,
  preview: `${PREFIX}.command.previewAnimations`,
  painter: `${PREFIX}.command.animationPainter`,
} as const;

/** The typed twins (ADR 323). */
export const ANIM_TYPED = {
  add: `${PREFIX}.addAnimation`,
  remove: `${PREFIX}.removeAnimation`,
  timing: `${PREFIX}.setAnimationTiming`,
  move: `${PREFIX}.moveAnimation`,
  list: `${PREFIX}.listAnimations`,
  preview: `${PREFIX}.previewAnimations`,
} as const;

/** `[path, command, group, order, formerPaths]`: Plugins ▸ Presentations,
 *  its Animations section (menu-routes.ts). */
export const ANIM_MENU: SlideMenuRow[] = [
  [
    "Presentations/Animation Pane",
    ANIM_CMD.pane,
    "animations",
    310,
    ["Animations/Animation Pane"],
  ],
  [
    "Presentations/Preview Animations",
    ANIM_CMD.preview,
    "animations",
    320,
    ["Animations/Preview Animations"],
  ],
  [
    "Presentations/Animation Painter",
    ANIM_CMD.painter,
    "animations",
    330,
    ["Animations/Animation Painter"],
  ],
];

const SLIDE_REF = { kind: "ref", to: "plugin:media.paged.slide/slide" };
const num = (optional = false) => ({
  kind: "number",
  ...(optional ? { optional } : {}),
});
const text = (optional = false) => ({
  kind: "text",
  ...(optional ? { optional } : {}),
});
const struct = (fields: Record<string, unknown>) =>
  ({ kind: "struct", fields }) as unknown as ValueType;
const EMPTY = struct({});

/** The page a slide reference names (a slide address, a page address or a
 *  bare page id), else the active slide's. */
function pageOf(ref: string | undefined, store: SlidesStore): string {
  if (!ref) {
    const a = store.activeSlide();
    if (!a) throw new Error("unavailable: no slide is active");
    return a.pageId;
  }
  const a = parseAddress(ref) as {
    kind?: string;
    id?: string;
    objectKind?: string;
  } | null;
  const id = a && "id" in a && typeof a.id === "string" ? a.id : ref;
  if (!store.list().some((s) => s.pageId === id))
    throw new Error(`unknownAddress: no slide ${ref}`);
  return id;
}

/** Everything the typed twins need, bound once the store exists. */
export interface AnimBinding {
  store: SlidesStore;
  preview(pageId: string): void;
}

export function animationTypedCommands(
  model: DeckModel,
  binding: () => AnimBinding | null,
): TypedCommandContribution[] {
  const slide = { ...SLIDE_REF, optional: true };
  const flag = { kind: "bool", optional: true };
  return [
    modelled(
      model,
      ANIM_TYPED.add,
      t(ANIM_MODEL.addAnimation),
      struct({
        slide,
        shape: text(),
        effect: text(true),
        presetClass: text(true),
        presetId: num(true),
        direction: text(true),
        start: text(true),
        durationMs: num(true),
        delayMs: num(true),
        byParagraph: flag,
      }),
      struct({ index: num() }),
    ),
    modelled(
      model,
      ANIM_TYPED.remove,
      t(ANIM_MODEL.removeAnimation),
      struct({ slide, index: num() }),
      EMPTY,
    ),
    modelled(
      model,
      ANIM_TYPED.timing,
      t(ANIM_MODEL.setAnimationTiming),
      struct({
        slide,
        index: num(),
        start: text(true),
        durationMs: num(true),
        delayMs: num(true),
        repeat: text(true),
        rewind: flag,
        trigger: text(true),
      }),
      EMPTY,
    ),
    modelled(
      model,
      ANIM_TYPED.move,
      t(ANIM_MODEL.moveAnimation),
      struct({ slide, from: num(), to: num() }),
      EMPTY,
    ),
    modelled(
      model,
      ANIM_TYPED.list,
      t(ANIM_MODEL.listAnimations),
      struct({ slide }),
      struct({
        clicks: num(),
        effects: {
          kind: "list",
          of: struct({
            index: num(),
            name: text(),
            presetClass: text(),
            shape: text(),
            start: text(),
            delayMs: num(),
            durationMs: num(),
            click: num(),
            paragraph: num(),
          }),
        },
      }),
    ),
    typed(
      ANIM_TYPED.preview,
      t(ANIM_MODEL.previewAnimations),
      struct({ slide }),
      EMPTY,
      (args: { slide?: string }) => {
        const b = binding();
        if (!b) throw new Error("unavailable: no slide deck is open");
        b.preview(pageOf(args.slide, b.store));
        return {};
      },
    ),
  ];
}

export interface AnimHandle extends Disposable {
  binding: AnimBinding;
  ids: ReadonlySet<string>;
}

/** Register the Animations pane, the preview overlay, the painter and the
 *  palette commands on `host`. */
export function contributeAnimations(
  host: BundleHost,
  store: SlidesStore,
  engine: () => Promise<SlideEngine>,
  model: DeckModel,
  opts: { overlay: boolean },
): AnimHandle {
  const handles: Disposable[] = [];
  const ids = new Set<string>();
  const authoring = new AnimationAuthoring(host, store, engine, model);
  const preview = new PreviewModel();
  const log = (why: string) => host.log.info(`paged.slide animations: ${why}`);

  // ---- the Animation Painter: armed with a shape, the next shape
  // selected on the same slide gets its effects (the painter command
  // again disarms it). Another document disarms it: its own selection may
  // be heard before it is, and two copies of a deck share their ids.
  let painter: {
    pageId: string;
    from: ElementId;
    stays: () => boolean;
  } | null = null;
  const arm = (pageId: string, from: ElementId) => {
    painter = { pageId, from, stays: documentStays(host) };
    host.log.info(t(ANIM.painterArmed));
  };
  handles.push(
    host.document.onDidOpen(() => {
      painter = null;
      preview.stop();
    }),
  );
  if (typeof host.selection?.onDidChange === "function")
    handles.push(
      host.selection.onDidChange((sel) => {
        const p = painter;
        if (!p) return;
        if (!p.stays()) {
          painter = null;
          return;
        }
        // An empty selection on the way to the next one (a click selects by
        // clearing first) keeps the painter armed; the command again or a
        // painted shape disarms it.
        const to = sel[0];
        if (!to) return;
        if (idOf(to) === idOf(p.from)) return;
        painter = null;
        void authoring.paint(p.pageId, p.from, to).then((out) => {
          if (!out.ok) log(`the painter could not paint (${out.reason})`);
        });
      }),
    );

  const startPreview = (pageId: string) => {
    if (!opts.overlay) {
      log("this host shows no overlays; the preview needs one");
      return;
    }
    preview.start(pageId);
  };

  // The picked effect's motion path on the canvas (slide ADR 714,
  // amendment 2026-10-30).
  const motion = opts.overlay
    ? new MotionPathModel(
        host,
        engine,
        authoring,
        (pageId) =>
          store.list().find((s) => s.pageId === pageId)?.sizePt ?? null,
      )
    : null;
  handles.push(
    host.contribute.panel({
      id: ANIMATIONS_PANEL_ID,
      title: t(ANIM.title),
      component: makeAnimationsPanel(host, store, {
        authoring,
        preview: startPreview,
        painter: arm,
        motionPath: (pageId, effect) => void motion?.show(pageId, effect),
      }),
      defaultDock: "right",
      // A star with motion lines.
      iconSvg:
        '<path d="M14 4l1.6 3.4 3.7.5-2.7 2.6.7 3.7-3.3-1.8-3.3 1.8.7-3.7-2.7-2.6 3.7-.5z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>' +
        '<path d="M3 15h6M5 18.5h6M3 22h5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>',
    }),
  );
  if (opts.overlay) {
    handles.push(
      host.contribute.overlay(previewOverlay(host, engine, store, preview)),
    );
    if (motion) {
      handles.push(host.contribute.overlay(motionPathOverlay(motion)));
      handles.push(motion);
    }
  }

  const deckSlide = () => (store.isDeck() ? store.activeSlide() : null);
  const titles: Record<string, string> = {
    [ANIM_CMD.pane]: t(ANIM.animationPane),
    [ANIM_CMD.preview]: t(ANIM.previewAnimations),
    [ANIM_CMD.painter]: t(ANIM.animationPainter),
  };
  const run: Record<string, () => void> = {
    [ANIM_CMD.pane]: () => {
      if (host.supports("shell.openPanel@1"))
        host.shell.openPanel(ANIMATIONS_PANEL_ID);
    },
    [ANIM_CMD.preview]: () => {
      const s = deckSlide();
      if (s) startPreview(s.pageId);
    },
    [ANIM_CMD.painter]: () => {
      const s = deckSlide();
      const from = host.selection.get()[0];
      if (painter) painter = null;
      else if (s && from) arm(s.pageId, from);
      else log("select a shape with animations first");
    },
  };
  const when: Record<string, () => boolean> = {
    [ANIM_CMD.pane]: () => !!deckSlide(),
    [ANIM_CMD.preview]: () => !!deckSlide()?.state.timing && opts.overlay,
    [ANIM_CMD.painter]: () => !!deckSlide() && host.selection.get().length > 0,
  };
  for (const id of Object.values(ANIM_CMD)) {
    ids.add(id);
    handles.push(
      host.contribute.command({
        id,
        title: titles[id],
        category: "Slide",
        when: when[id],
        handler: () => run[id](),
      }),
    );
  }
  for (const [path, command, group, order, formerPaths] of ANIM_MENU)
    handles.push(
      host.contribute.menu({
        path,
        command,
        group,
        order,
        formerPaths,
        ...routeExtras(path, group, formerPaths),
      }),
    );

  return {
    binding: { store, preview: startPreview },
    ids,
    dispose() {
      for (const h of handles.splice(0).reverse()) h.dispose();
      ids.clear();
    },
  };
}
