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

// Slide Show, Presenter View, Rehearse Timings and the Slide Sorter as the
// editor offers them (slide ADR 716): one presentation (extensions ADR 345)
// that draws a single-screen show, a presenter console or an audience
// window by the role the host gives it; the palette commands with their
// typed twins (ADR 323); F5, Shift+F5 and Alt+F5; the Slide Show menu and
// Presentations ▸ Slide sorter (a module view in place of the canvas).

import type {
  BundleHost,
  Disposable,
  ElementId,
  MutationInput,
  PresentationContext,
  TypedCommandContribution,
  ValueType,
} from "@paged-media/plugin-api";
import { t } from "@paged-media/strings";

import { hasAnimations } from "../anim/model.js";
import { pageMedia, showMediaOf } from "../media.js";
import { pageShapes } from "../anim/shapes.js";
import type { ImportReport, SlideEngine } from "../engine.js";
import { SHOW } from "../messages.js";
import { routeExtras, type SlideMenuRow } from "../menu-routes.js";
import {
  deckHere,
  setStateMutation,
  type DeckHere,
  type Slide,
  type SlidesStore,
} from "../slides-model.js";
import type { Player } from "./animation.js";
import { createFrameSource, createSceneSource } from "./frames.js";
import { planScene } from "./scene.js";
import type { SlideScene } from "./scene-source.js";
import { mountConsole } from "./presenter.js";
import type { ShowSlide } from "./show-model.js";
import { mountAudience, mountShow, ShowController } from "./slide-show.js";

export const SHOW_PRESENTATION = "media.paged.slide.show";
export const SORTER_VIEW = "media.paged.slide.view.sorter";

const PREFIX = "media.paged.slide.command";
export const SHOW_CMD = {
  fromBeginning: `${PREFIX}.slideShowFromBeginning`,
  fromCurrent: `${PREFIX}.slideShowFromCurrent`,
  presenterView: `${PREFIX}.presenterView`,
  rehearseTimings: `${PREFIX}.rehearseTimings`,
  slideSorter: `${PREFIX}.slideSorter`,
} as const;

/** PowerPoint's keys: F5 from the beginning, Shift+F5 from the current
 *  slide, Alt+F5 the presenter view. */
export const SHOW_KEYBINDINGS = [
  ["f5", SHOW_CMD.fromBeginning],
  ["shift+f5", SHOW_CMD.fromCurrent],
  ["alt+f5", SHOW_CMD.presenterView],
] as const;

/** `[path, command, group, order, formerPaths]`: Presentations'
 *  Presenting section (menu-routes.ts; it was the Slide Show menu), and
 *  Presentations ▸ Slide sorter (it was View ▸ Slide Sorter). */
export const SHOW_MENU: SlideMenuRow[] = [
  [
    "Presentations/From Beginning",
    SHOW_CMD.fromBeginning,
    "start",
    410,
    ["Slide Show/From Beginning"],
  ],
  [
    "Presentations/From Current Slide",
    SHOW_CMD.fromCurrent,
    "start",
    420,
    ["Slide Show/From Current Slide"],
  ],
  [
    "Presentations/Presenter View",
    SHOW_CMD.presenterView,
    "start",
    430,
    ["Slide Show/Presenter View"],
  ],
  [
    "Presentations/Rehearse Timings",
    SHOW_CMD.rehearseTimings,
    "setup",
    440,
    ["Slide Show/Rehearse Timings"],
  ],
  [
    "Presentations/Slide sorter",
    SHOW_CMD.slideSorter,
    "views",
    190,
    ["View/Slide Sorter"],
  ],
];

/** What a show is asked to be (the presentation's options). */
export interface ShowOptions {
  /** Start at this slide (an index into the deck); absent, the first
   *  slide shown. */
  from?: number;
  presenter?: boolean;
  rehearse?: boolean;
  loop?: boolean;
  /** Play this custom show's slides, in its order (slide ADR 720). */
  customShow?: string;
  /** A transition preview (Direct Layout 09.67): the show starts on the
   *  slide before this page's, moves into it after a beat, and on exit
   *  the editor is back on this page, wherever the show ended. */
  previewOf?: string;
}

/** How long the slide before shows in a transition preview. */
export const PREVIEW_BEAT_MS = 400;

/** A custom show's slides as the show plays them: the deck's slides by
 *  page, in the show's order (a page that is gone is left out). */
export function customShowSlides(
  all: readonly ShowSlide[],
  pages: readonly string[],
): ShowSlide[] {
  const byPage = new Map(all.map((s) => [s.pageId, s]));
  return pages.flatMap((p) => {
    const s = byPage.get(p);
    return s ? [s] : [];
  });
}

/** The deck's slides as the show plays them: hidden flags, notes, the
 *  transition INTO each slide and its automatic advance (the page label's,
 *  else the deck's own as the import read it). */
export function showSlides(
  slides: readonly Slide[],
  report: ImportReport | null,
): ShowSlide[] {
  const byPart = new Map(report?.slides.map((s) => [s.part, s]) ?? []);
  return slides.map((s) => {
    const tr = s.state.transition;
    const fromReport = s.state.part
      ? byPart.get(s.state.part)?.transition
      : undefined;
    const after =
      tr?.advanceAfterMs !== undefined
        ? tr.advanceAfterMs
        : (fromReport?.advance_after_ms ?? null);
    return {
      pageId: s.pageId,
      number: s.number,
      hidden: s.state.hidden === true,
      advanceAfterMs: typeof after === "number" && after >= 0 ? after : null,
      transition: tr
        ? {
            kind: tr.kind ?? null,
            dir: tr.dir ?? null,
            speed: tr.speed ?? null,
            durationMs: tr.durationMs ?? null,
            xml: tr.xml ?? null,
          }
        : null,
      notes: s.state.notes ?? "",
      sizePt: s.sizePt,
    };
  });
}

/** Rehearsed timings as one batch (one undo step): each timed slide
 *  advances after the time spent on it, rounded to 10 ms, and still on a
 *  click. Null when nothing was timed. */
export function timingsMutation(
  slides: readonly Slide[],
  timings: ReadonlyMap<string, number>,
): MutationInput | null {
  const ops: MutationInput[] = [];
  for (const s of slides) {
    const ms = timings.get(s.pageId);
    if (ms === undefined) continue;
    ops.push(
      setStateMutation(s.pageId, {
        ...s.state,
        transition: {
          ...(s.state.transition ?? {}),
          advanceOnClick: s.state.transition?.advanceOnClick ?? true,
          advanceAfterMs: Math.round(ms / 10) * 10,
        },
      }),
    );
  }
  if (ops.length === 0) return null;
  return { op: "batch", args: { ops } } as MutationInput;
}

/** Give each animated slide its effects, its build clicks and how its page
 *  splits into layers (slide ADR 714). A slide whose timing the engine
 *  cannot read plays without animations. */
export async function attachAnimations(
  host: BundleHost,
  engine: SlideEngine,
  slides: ShowSlide[],
  timings: ReadonlyMap<string, unknown>,
): Promise<void> {
  const animated = slides.filter((s) =>
    hasAnimations(timings.get(s.pageId) as never),
  );
  if (animated.length === 0) return;
  const pages = await pageShapes(host);
  for (const s of animated) {
    const timing = timings.get(s.pageId) as Parameters<
      SlideEngine["effects"]
    >[0];
    try {
      const list = engine.effects(timing);
      s.clicks = list.clicks;
      s.anim = {
        timing: timing!,
        effects: list.effects,
        plan: planScene(pages.get(s.pageId), s.pageId, list.effects),
      };
    } catch (err) {
      host.log.warn(
        `paged.slide show: slide ${s.number}'s animations do not play (${err instanceof Error ? err.message : String(err)})`,
      );
    }
  }
}

/** Give each slide its video and audio (slide ADR 718): the movie and
 *  sound frames on its page, when each starts (after attachAnimations, so
 *  a slide's `mediacall` effects decide), and the frames hidden while they
 *  do not play, left out of the slide image (and an animated slide's
 *  background). */
export async function attachMedia(
  host: BundleHost,
  slides: ShowSlide[],
): Promise<void> {
  const found = await pageMedia(host, await pageShapes(host));
  for (const s of slides) {
    const list = found.get(s.pageId);
    if (!list || list.length === 0) continue;
    s.media = showMediaOf(list, s.anim?.effects);
    s.hide = s.media
      .filter((m) => m.media.hideWhileNotPlaying)
      .map((m) => String(m.element.id));
    if (s.anim && s.hide.length > 0) {
      const ids = s.media
        .filter((m) => m.media.hideWhileNotPlaying)
        .map((m) => m.element);
      s.anim.plan.hide = [...s.anim.plan.hide, ...ids];
    }
  }
}

/** The player of an animated slide's timing, for its drawn layers. */
export function playerFor(
  engine: () => Promise<SlideEngine>,
): (slide: ShowSlide, scene: SlideScene) => Promise<Player | null> {
  return async (slide, scene) => {
    if (!slide.anim) return null;
    try {
      const e = await engine();
      return e.animPlayer({
        timing: slide.anim.timing,
        slide: { w: slide.sizePt[0], h: slide.sizePt[1] },
        boxes: scene.boxes,
      });
    } catch {
      return null;
    }
  };
}

export interface ShowDeps {
  /** The slide engine (animations; slide ADR 714). */
  engine?: () => Promise<SlideEngine>;
  store: SlidesStore;
  /** The import report (the deck's own timings), if the deck of `host` (the
   *  open one's without) kept one. */
  readReport(host?: BundleHost): Promise<ImportReport | null>;
  /** A custom show's pages by name, or null when the deck of `host` has
   *  none so named (slide ADR 720). */
  customShowPages?(name: string, host?: BundleHost): Promise<string[] | null>;
}

const NO_ARGS: ValueType = { kind: "struct", fields: {} } as ValueType;
const PRESENTED: ValueType = {
  kind: "struct",
  fields: { presented: { kind: "bool" } },
} as ValueType;

export interface ShowHandle extends Disposable {
  /** The command ids this host got (the menu offers only those). */
  ids: ReadonlySet<string>;
  /** The typed twins of the commands (ADR 323), for the object model. */
  typedCommands: readonly TypedCommandContribution[];
}

/** The typed twins only, without a host (the object model registers them
 *  before the store exists; `run` is bound once the show is contributed). */
export function showTypedCommands(
  run: (id: string) => Promise<boolean>,
): TypedCommandContribution[] {
  const titles: Record<string, string> = {
    [SHOW_CMD.fromBeginning]: t(SHOW.fromBeginning),
    [SHOW_CMD.fromCurrent]: t(SHOW.fromCurrent),
    [SHOW_CMD.presenterView]: t(SHOW.presenterView),
    [SHOW_CMD.rehearseTimings]: t(SHOW.rehearseTimings),
    [SHOW_CMD.slideSorter]: t(SHOW.slideSorter),
  };
  return Object.values(SHOW_CMD).map(
    (id) =>
      ({
        id,
        title: titles[id],
        args: NO_ARGS,
        result: PRESENTED,
        handler: async () => {
          const presented = await run(id);
          if (!presented)
            throw new Error(
              `unavailable: ${id} needs an open deck and a host that presents`,
            );
          return { presented };
        },
      }) as TypedCommandContribution,
  );
}

/** Register the show on `host`. */
export function contributeShow(
  host: BundleHost,
  deps: ShowDeps,
  sorter: () => Disposable,
): ShowHandle & {
  run(id: string): Promise<boolean>;
  /** Play a custom show from its first slide. */
  playCustomShow(name: string): Promise<boolean>;
  /** Preview the transition into the active slide, from the slide before
   *  it (Direct Layout 09.67); false on the first slide. */
  previewTransition(): Promise<boolean>;
} {
  const handles: Disposable[] = [];
  const ids = new Set<string>();
  const store = deps.store;
  const log = (why: string) => host.log.info(`paged.slide show: ${why}`);
  const presenting = () =>
    host.supports("shell.present@1") && host.shell.presentation() !== null;
  const deckOpen = () => store.isDeck() && store.list().length > 0;
  const caretActive = () =>
    host.supports("text.caret@1") && host.text.caret() !== null;

  // ---- the presentation: one render, three roles.
  handles.push(
    host.contribute.presentation({
      id: SHOW_PRESENTATION,
      title: t(SHOW.title),
      render: (el, ctx) => renderShow(el, ctx),
    }),
  );

  /** The slides as the show needs them, read when it starts. */
  let slides: ShowSlide[] = [];
  /** The deck they are of: the show draws it, and writes to it, whichever
   *  document is on screen behind the show by then. */
  let deck: DeckHere | null = null;

  /** Write the times a rehearsal of `of` measured into its slides. */
  async function keepTimings(
    of: DeckHere,
    timings: ReadonlyMap<string, number>,
  ): Promise<void> {
    const m = timingsMutation(await of.slides(), timings);
    if (!m) return;
    const out = await of.host.document.mutate(m);
    if (!out.applied) log(`the timings were refused (${String(out.error)})`);
  }

  function renderShow(el: HTMLElement, ctx: PresentationContext): () => void {
    const opts = ctx.options as ShowOptions;
    const shown = deck ?? deckHere(host, store);
    const frames = createFrameSource(shown.host);
    const scenes = createSceneSource(shown.host);
    const player = deps.engine ? playerFor(deps.engine) : undefined;
    // Slide ADR 718: the show and the audience play the media; the
    // presenter console does not (one sound, from the audience).
    const media = (id: ElementId) => shown.host.media.read(id);
    if (ctx.role === "audience") {
      const off = mountAudience(el, ctx.window, ctx.channel, frames, {
        scenes,
        player,
        media,
      });
      return () => {
        off();
        frames.dispose();
        scenes.dispose();
      };
    }
    const ctl = new ShowController({
      slides,
      from: opts.from,
      loop: opts.loop,
      rehearse: opts.rehearse,
    });
    const surface = {
      frames,
      scenes,
      player,
      media,
      thumbnail: (pageId: string) =>
        shown.stays() ? store.thumbnail(pageId) : null,
      exit: () => ctx.exit(),
    };
    const off =
      ctx.role === "console" || opts.presenter
        ? mountConsole(el, ctx.window, ctl, {
            ...surface,
            subscribeThumbnails: (fn) => store.subscribe(fn),
            channel: ctx.channel,
            audience: ctx.role === "console" && ctx.target === "secondary",
          })
        : mountShow(el, ctx.window, ctl, surface);
    // A transition preview moves into the previewed slide after a beat.
    const into = opts.previewOf
      ? slides.findIndex((s) => s.pageId === opts.previewOf)
      : -1;
    const beat =
      into >= 0
        ? ctx.window.setTimeout(
            () => ctl.dispatch({ type: "goto", index: into }),
            PREVIEW_BEAT_MS,
          )
        : null;
    return () => {
      if (beat !== null) ctx.window.clearTimeout(beat);
      const s = ctl.state();
      const endedOn = s.slides[s.index]?.pageId ?? null;
      const timings = ctl.rehearsed();
      off();
      ctl.dispose();
      frames.dispose();
      scenes.dispose();
      // Back in the editor on the slide the show ended on; after a
      // transition preview, on the slide it previewed.
      const back = opts.previewOf ?? endedOn;
      if (back && shown.stays() && host.supports("viewport.pages@1"))
        void host.viewport.goToPage(back);
      if (ctl.rehearse && timings.size > 0)
        keepTimings(shown, timings).catch((err: unknown) =>
          log(`the timings were not kept (${String(err)})`),
        );
    };
  }

  async function start(opts: ShowOptions, target: "screen" | "secondary") {
    if (!deckOpen()) {
      log("the open document is not a slide deck");
      return false;
    }
    if (!host.supports("shell.present@1")) {
      log("this host cannot present");
      return false;
    }
    const asked = deckHere(host, store);
    const here = asked.host;
    const list = store.list();
    let played = showSlides(list, await deps.readReport(here));
    if (opts.customShow !== undefined) {
      const pages = await deps.customShowPages?.(opts.customShow, here);
      if (!pages) {
        log(`the deck has no custom show "${opts.customShow}"`);
        return false;
      }
      played = customShowSlides(played, pages);
      if (played.length === 0) {
        log(`the custom show "${opts.customShow}" has no slides`);
        return false;
      }
    }
    if (deps.engine) {
      try {
        await attachAnimations(
          here,
          await deps.engine(),
          played,
          new Map(list.map((s) => [s.pageId, s.state.timing])),
        );
      } catch (err) {
        log(
          `animations do not play (${err instanceof Error ? err.message : String(err)})`,
        );
      }
    }
    // Video and audio (slide ADR 718): each slide's media, when they start,
    // and the frames hidden while they do not play.
    try {
      await attachMedia(here, played);
    } catch (err) {
      log(
        `video and audio do not play (${err instanceof Error ? err.message : String(err)})`,
      );
    }
    if (!asked.stays()) {
      log("another document was opened before the show began");
      return false;
    }
    slides = played;
    deck = asked;
    const out = await host.shell.present({
      id: SHOW_PRESENTATION,
      target,
      options: { ...opts },
    });
    if (!out.presented) log(`not presented: ${out.reason ?? "refused"}`);
    else if (out.reason) log(out.reason);
    return out.presented;
  }

  const activeIndex = () => {
    const a = store.activeSlide();
    return a ? a.number - 1 : 0;
  };

  async function run(id: string): Promise<boolean> {
    switch (id) {
      case SHOW_CMD.fromBeginning:
        return start({}, "screen");
      case SHOW_CMD.fromCurrent:
        return start({ from: activeIndex() }, "screen");
      case SHOW_CMD.presenterView:
        return start({ from: activeIndex(), presenter: true }, "secondary");
      case SHOW_CMD.rehearseTimings:
        return start({ rehearse: true }, "screen");
      case SHOW_CMD.slideSorter: {
        if (!host.supports("shell.views@1")) return false;
        const shown = host.shell.activeView() === SORTER_VIEW;
        host.shell.showView(shown ? null : SORTER_VIEW);
        return true;
      }
    }
    return false;
  }

  // ---- the sorter view
  handles.push(sorter());

  // ---- palette commands, keys, menu
  const titles: Record<string, string> = {
    [SHOW_CMD.fromBeginning]: t(SHOW.fromBeginning),
    [SHOW_CMD.fromCurrent]: t(SHOW.fromCurrent),
    [SHOW_CMD.presenterView]: t(SHOW.presenterView),
    [SHOW_CMD.rehearseTimings]: t(SHOW.rehearseTimings),
    [SHOW_CMD.slideSorter]: t(SHOW.slideSorter),
  };
  const canPresent = () =>
    deckOpen() && host.supports("shell.present@1") && !presenting();
  for (const id of Object.values(SHOW_CMD)) {
    ids.add(id);
    handles.push(
      host.contribute.command({
        id,
        title: titles[id],
        category: "Slide",
        when: () =>
          id === SHOW_CMD.slideSorter
            ? deckOpen() && host.supports("shell.views@1")
            : canPresent(),
        handler: async () => {
          try {
            await run(id);
          } catch (err) {
            host.log.warn(
              `paged.slide ${id}: ${err instanceof Error ? err.message : String(err)}`,
            );
          }
        },
      }),
    );
  }
  for (const [key, command] of SHOW_KEYBINDINGS) {
    if (!ids.has(command)) continue;
    handles.push(
      host.contribute.keybinding({
        key,
        command,
        when: () => !caretActive() && canPresent(),
      }),
    );
  }
  for (const [path, command, group, order, formerPaths] of SHOW_MENU) {
    if (!ids.has(command)) continue;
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
  }

  return {
    ids,
    typedCommands: showTypedCommands(run),
    run,
    playCustomShow: (name) => start({ customShow: name }, "screen"),
    async previewTransition() {
      const a = store.activeSlide();
      if (!a || a.number < 2) return false;
      return start({ from: a.number - 2, previewOf: a.pageId }, "screen");
    },
    dispose() {
      for (const h of handles.splice(0).reverse()) h.dispose();
      ids.clear();
    },
  };
}
