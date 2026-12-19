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

// The editor around an "Edit style…" review (shell
// state/style-edit-review.ts): what it captures when the review opens and
// puts back when it closes (task 1, step 6: the document, the page and
// zoom, the selected words, the dock's tabs and scroll, the field being
// edited), how it shows a page of the review, and how it writes the
// update (one object-model batch, one undo step).

import type {
  CockpitState,
  PagedEditor,
  ShellObjectsSurface,
  StyleReviewHost,
} from "@paged-media/shell";

import { revealPage } from "../issues/reveal-targets";

type Camera = PagedEditor["camera"]["camera"];
type ContentSelection = PagedEditor["contentSelection"]["contentSelection"];

/** The view a review returns to. */
export interface ReviewView {
  readonly docId: string | null;
  readonly camera: Camera;
  readonly elements: PagedEditor["selection"]["elementSelection"];
  readonly words: ContentSelection;
  readonly dock: {
    readonly tabs: string[];
    readonly active: string | null;
  } | null;
  readonly scroll: readonly { readonly panel: string; readonly top: number }[];
  /** The field being edited, with what was typed into it. */
  readonly field: {
    readonly element: HTMLInputElement | HTMLTextAreaElement;
    readonly value: string;
  } | null;
}

export interface ReviewHostDeps {
  /** The editor (read at capture and restore, never kept stale). */
  paged(): PagedEditor;
  objects(): ShellObjectsSurface | null;
  cockpit(): CockpitState | null;
  /** The editor's root element: its dock panels and focused field. */
  root(): HTMLElement | null;
}

export function reviewHost(deps: ReviewHostDeps): StyleReviewHost<ReviewView> {
  return {
    capture() {
      const paged = deps.paged();
      const cockpit = deps.cockpit();
      const root = deps.root();
      const focused = root?.ownerDocument.activeElement;
      const field =
        focused &&
        root?.contains(focused) &&
        (focused instanceof HTMLInputElement ||
          focused instanceof HTMLTextAreaElement)
          ? { element: focused, value: focused.value }
          : null;
      return {
        docId: paged.client.openDocument ?? null,
        camera: { ...paged.camera.camera },
        elements: [...paged.selection.elementSelection],
        words: paged.contentSelection.contentSelection,
        dock: cockpit
          ? { tabs: [...cockpit.rightTabs], active: cockpit.activeTab }
          : null,
        scroll: [
          ...(root?.querySelectorAll<HTMLElement>("[data-dl-content]") ?? []),
        ].map((el) => ({
          panel: el.getAttribute("data-dl-id") ?? "",
          top: el.scrollTop,
        })),
        field,
      };
    },
    restore(view) {
      const paged = deps.paged();
      // Another document is open: nothing of the old view applies.
      if ((paged.client.openDocument ?? null) !== view.docId) return;
      paged.camera.setCamera(view.camera);
      paged.selection.setElementSelection([...view.elements]);
      paged.contentSelection.setContentSelection(view.words);
      const cockpit = deps.cockpit();
      if (cockpit && view.dock) {
        for (const tab of cockpit.rightTabs)
          if (!view.dock.tabs.includes(tab)) cockpit.closeTab(tab);
        for (const tab of view.dock.tabs)
          if (!cockpit.rightTabs.includes(tab))
            cockpit.openPanel(tab, { activate: false });
        if (view.dock.active) cockpit.activateTab(view.dock.active);
      }
      const root = deps.root();
      for (const { panel, top } of view.scroll) {
        const el = root?.querySelector<HTMLElement>(
          `[data-dl-content][data-dl-id="${CSS.escape(panel)}"]`,
        );
        if (el) el.scrollTop = top;
      }
      const field = view.field;
      if (field?.element.isConnected) {
        field.element.focus();
        if (field.element.value !== field.value)
          setNativeValue(field.element, field.value);
      }
    },
    async showPage(pageIndex) {
      await revealPage(deps.paged(), pageIndex);
    },
    async apply(ops, label) {
      const objects = deps.objects();
      if (!objects) return { applied: false, reason: null };
      const result = await objects.batch(ops, { label });
      return { applied: result.applied, reason: result.reason ?? null };
    },
  };
}

/** Put a typed value back into a field React controls: through the
 *  element's own setter, then the event React listens for. */
function setNativeValue(
  el: HTMLInputElement | HTMLTextAreaElement,
  value: string,
): void {
  const proto = Object.getPrototypeOf(el) as object;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}
