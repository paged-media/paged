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

// The Speaker notes panel's drafts (Direct Layout 28.02): what was typed and
// is not in the document yet, kept by the slide's page id, so a draft never
// follows the panel to another slide. A draft is written when the field
// loses focus, before the panel shows another slide and before a
// presentation starts; a write that fails keeps the draft, marked failed,
// until a retry writes it or the user reverts it. One store per panel
// registration (the bundle's activation), so drafts outlive the panel's
// mount: closing and reopening the panel shows a failed draft again.

import type { BundleHost } from "@paged-media/plugin-api";

import { setStateMutation, type SlidesStore } from "../slides-model.js";

export type DraftState = "editing" | "saving" | "failed";

export interface NotesDraft {
  pageId: string;
  text: string;
  state: DraftState;
}

export class NotesDrafts {
  private drafts = new Map<string, NotesDraft>();
  /** The slide whose notes were written last (the inline "Saved"). */
  private savedPage: string | null = null;
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly host: BundleHost,
    private readonly store: SlidesStore,
  ) {}

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** The draft of `pageId`, if it has one. */
  get(pageId: string): NotesDraft | null {
    return this.drafts.get(pageId) ?? null;
  }

  /** The drafts whose write failed, in deck order. */
  failed(): NotesDraft[] {
    const order = this.store.list().map((s) => s.pageId);
    return [...this.drafts.values()]
      .filter((d) => d.state === "failed")
      .sort((a, b) => order.indexOf(a.pageId) - order.indexOf(b.pageId));
  }

  /** Whether `pageId`'s notes were the last ones written (and not edited since). */
  saved(pageId: string): boolean {
    return this.savedPage === pageId && !this.drafts.has(pageId);
  }

  /** The user typed `text` into `pageId`'s notes. */
  edit(pageId: string, text: string): void {
    const saved = this.notesOf(pageId);
    if (text === saved && this.drafts.get(pageId)?.state !== "failed") {
      this.drafts.delete(pageId);
    } else {
      this.drafts.set(pageId, { pageId, text, state: "editing" });
    }
    if (this.savedPage === pageId) this.savedPage = null;
    this.emit();
  }

  /** Drop `pageId`'s draft: the document's notes show again. */
  revert(pageId: string): void {
    if (!this.drafts.delete(pageId)) return;
    this.emit();
  }

  /** Write `pageId`'s draft into its slide, one undo step. Whether the
   *  document now holds it (true with nothing to write). */
  async save(pageId: string): Promise<boolean> {
    const draft = this.drafts.get(pageId);
    if (!draft || draft.state === "saving") return draft === undefined;
    const slide = this.store.list().find((s) => s.pageId === pageId);
    if (!slide) {
      // The slide is gone (deleted, another document): nothing to keep.
      this.drafts.delete(pageId);
      this.emit();
      return false;
    }
    if ((slide.state.notes ?? "") === draft.text) {
      this.drafts.delete(pageId);
      this.emit();
      return true;
    }
    const text = draft.text;
    this.drafts.set(pageId, { ...draft, state: "saving" });
    this.emit();
    let ok = false;
    try {
      const out = await this.host.document.mutate(
        setStateMutation(pageId, { ...slide.state, notes: text }),
      );
      ok = out.applied;
    } catch (e) {
      this.host.log.warn(`paged.slide notes: ${String(e)}`);
    }
    const now = this.drafts.get(pageId);
    if (ok) {
      // Typed on while it was written: the newer text stays a draft.
      if (now && now.text !== text)
        this.drafts.set(pageId, { ...now, state: "editing" });
      else {
        this.drafts.delete(pageId);
        this.savedPage = pageId;
      }
    } else if (now) {
      this.drafts.set(pageId, { ...now, state: "failed" });
    }
    this.emit();
    return ok;
  }

  /** Write every draft that is being edited (before a presentation). */
  async flush(): Promise<void> {
    for (const d of [...this.drafts.values()])
      if (d.state === "editing") await this.save(d.pageId);
  }

  private notesOf(pageId: string): string {
    return (
      this.store.list().find((s) => s.pageId === pageId)?.state.notes ?? ""
    );
  }

  private emit(): void {
    for (const l of [...this.listeners]) l();
  }
}
