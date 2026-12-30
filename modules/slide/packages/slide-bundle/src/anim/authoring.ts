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
// Authoring a slide's animations (slide ADR 714). Every change is an edit
// of the slide's timing by the deck's model (slide ADR 729; `slide-anim`
// rebuilds PowerPoint's own structure), written back into the slide's page
// label in one undoable step. The Animations pane, the motion path and the
// Animation Painter all come through here; the typed commands ask the model
// themselves.

import type { BundleHost, ElementId } from "@paged-media/plugin-api";
import { hostHere } from "@paged-media/helpers";
import { ModelRefusal } from "@paged-media/helpers/module-model";
import { fromElementId } from "@paged-media/plugin-sdk";

import type { SlideEngine } from "../engine.js";
import type { DeckModel } from "../model.js";
import type { SlidesStore } from "../slides-model.js";
import type {
  EffectList,
  EffectStart,
  GalleryPreset,
  TimingEdit,
} from "./model.js";
import { idOf, pageShapes, type PageShapes } from "./shapes.js";

export type EditOutcome = { ok: true } | { ok: false; reason: string };

export class AnimationAuthoring {
  private gallery: GalleryPreset[] | null = null;

  constructor(
    private readonly host: BundleHost,
    private readonly store: SlidesStore,
    private readonly engine: () => Promise<SlideEngine>,
    private readonly model: DeckModel,
  ) {}

  /** A slide's effects as the Animation Pane lists them. */
  async effects(pageId: string): Promise<EffectList> {
    const slide = this.store.list().find((s) => s.pageId === pageId);
    return (await this.engine()).effects(slide?.state.timing ?? null);
  }

  /** Every preset by class (cached for the session). */
  async presets(): Promise<GalleryPreset[]> {
    if (!this.gallery) this.gallery = (await this.engine()).animationGallery();
    return this.gallery;
  }

  /** The shapes on a page (targets, triggers). */
  async shapes(pageId: string): Promise<PageShapes | undefined> {
    return (await pageShapes(this.host)).get(pageId);
  }

  /** Make `edit` on the slide's timing: one undo step. */
  edit(
    pageId: string,
    edit: TimingEdit,
    here?: BundleHost,
  ): Promise<EditOutcome> {
    return this.change("editAnimations", { slide: pageId, edit }, here);
  }

  /** Add a preset to `element` (the selection's shape). */
  add(
    pageId: string,
    element: ElementId,
    preset: {
      presetClass: string;
      presetId: number;
      presetSubtype?: number;
      start?: EffectStart;
      byParagraph?: boolean;
    },
  ): Promise<EditOutcome> {
    const shape = fromElementId(element);
    return this.change("addAnimation", { ...preset, slide: pageId, shape });
  }

  /** The Animation Painter: `to` gets `from`'s effects. */
  paint(pageId: string, from: ElementId, to: ElementId): Promise<EditOutcome> {
    const edit = { kind: "paint", from: idOf(from), to: idOf(to) };
    return this.change("editAnimations", { slide: pageId, edit });
  }

  private async change(
    command: string,
    args: object,
    here = hostHere(this.host),
  ): Promise<EditOutcome> {
    try {
      await this.model.run(command, args, here);
    } catch (e) {
      const why = e instanceof ModelRefusal ? e.reason : String(e);
      return { ok: false, reason: why };
    }
    await this.store.refresh();
    return { ok: true };
  }
}
