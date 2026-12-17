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

// The anchored popover (components/ui/popover.tsx; Direct Layout DL-11.35)
// in two editors embedded on one page: it opens beside the field that
// invoked it and flips inward at the viewport's edge; Escape closes only
// the uppermost transient surface of the editor it was typed in, discards
// the preview the popover showed and hands the focus back to the field;
// the other editor's popover stays open whatever happens in this one.

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { useState } from "react";

import {
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverTrigger,
} from "../../src/components/ui/popover";
import { EditorRoot } from "../../src/state/editor-root";
import {
  createEditorScope,
  EditorScopeProvider,
} from "../../src/state/editor-scope";

// happy-dom lays nothing out: the viewport's size, the popover's measured
// size and the field's place are given, so the popper's collision logic
// has something to read.
const proto = HTMLElement.prototype;
const html = document.documentElement;
const saved = {
  h: Object.getOwnPropertyDescriptor(proto, "offsetHeight"),
  w: Object.getOwnPropertyDescriptor(proto, "offsetWidth"),
};
const popperSize = (el: HTMLElement, n: number) =>
  el.hasAttribute("data-radix-popper-content-wrapper") ? n : 0;
beforeEach(() => {
  Object.defineProperty(html, "clientWidth", {
    configurable: true,
    get: () => window.innerWidth,
  });
  Object.defineProperty(html, "clientHeight", {
    configurable: true,
    get: () => window.innerHeight,
  });
  Object.defineProperty(proto, "offsetHeight", {
    configurable: true,
    get(this: HTMLElement) {
      return popperSize(this, 200);
    },
  });
  Object.defineProperty(proto, "offsetWidth", {
    configurable: true,
    get(this: HTMLElement) {
      return popperSize(this, 288);
    },
  });
});
afterEach(() => {
  cleanup();
  delete (html as { clientWidth?: number }).clientWidth;
  delete (html as { clientHeight?: number }).clientHeight;
  if (saved.h) Object.defineProperty(proto, "offsetHeight", saved.h);
  if (saved.w) Object.defineProperty(proto, "offsetWidth", saved.w);
});

/** Put `el` at `top` (CSS px) in the viewport, 120 × 28. */
function placeAt(el: HTMLElement, top: number) {
  el.getBoundingClientRect = () =>
    ({
      x: 100,
      y: top,
      left: 100,
      top,
      right: 220,
      bottom: top + 28,
      width: 120,
      height: 28,
      toJSON() {},
    }) as DOMRect;
}

/** The specimen: Leading, a local 106 pt over the style's 112 pt. Its
 *  popover compares the two and previews the style's value in the field;
 *  a nested "More" popover sits inside it. */
function Leading(props: { editor: string; top: number }) {
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState(false);
  const [more, setMore] = useState(false);
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        // Cancelling the popover discards its preview.
        if (!next) setPreview(false);
      }}
    >
      <PopoverAnchor asChild>
        <span
          data-anchor={props.editor}
          ref={(el) => {
            if (el) placeAt(el, props.top);
          }}
        >
          <PopoverTrigger asChild>
            <input
              readOnly
              aria-label="Leading"
              data-field={props.editor}
              value={preview ? "112 pt" : "106 pt"}
            />
          </PopoverTrigger>
        </span>
      </PopoverAnchor>
      <PopoverContent data-popover={props.editor}>
        <button
          type="button"
          data-preview={props.editor}
          aria-pressed={preview}
          onClick={() => setPreview(!preview)}
        >
          Preview style value
        </button>
        <Popover open={more} onOpenChange={setMore}>
          <PopoverTrigger data-more={props.editor}>More</PopoverTrigger>
          <PopoverContent data-nested={props.editor}>Compare</PopoverContent>
        </Popover>
      </PopoverContent>
    </Popover>
  );
}

function Editor(props: { editor: string; top: number }) {
  return (
    <EditorScopeProvider scope={createEditorScope()}>
      <EditorRoot>
        <Leading editor={props.editor} top={props.top} />
      </EditorRoot>
    </EditorScopeProvider>
  );
}

async function settle() {
  for (let i = 0; i < 6; i++)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 5));
    });
}
const q = (sel: string) => document.querySelector<HTMLElement>(sel);
const escapeOn = (target: Element) =>
  act(async () => {
    fireEvent.keyDown(target, { key: "Escape" });
  });

describe("Anchored popover (DL-11.35)", () => {
  test("DL-11.35 — near the bottom edge of an embedded editor it flips inward; Escape closes only the uppermost surface of that editor, discards the preview and returns to the field; the neighbouring editor's popover stays open", async () => {
    // Editor A's field sits near the bottom of the viewport, B's near the
    // top.
    render(
      <>
        <Editor editor="a" top={window.innerHeight - 40} />
        <Editor editor="b" top={80} />
      </>,
    );
    await settle();

    // B's popover is open: it opens below its field.
    await act(async () => {
      fireEvent.click(q("[data-field=b]")!);
    });
    await settle();
    expect(q("[data-popover=b]")?.getAttribute("data-side")).toBe("bottom");

    // A's popover, opened from A's field near the bottom edge, flips above
    // it; B's stays open.
    await act(async () => {
      fireEvent.pointerDown(q("[data-field=a]")!);
      q("[data-field=a]")!.focus();
      fireEvent.click(q("[data-field=a]")!);
    });
    await settle();
    const a = q("[data-popover=a]")!;
    expect(a.getAttribute("data-side")).toBe("top");
    expect(q("[data-popover=b]")).not.toBeNull();
    // Both portal inside their own editor.
    expect(a.closest("[data-paged-editor]")).toBe(
      q("[data-field=a]")!.closest("[data-paged-editor]"),
    );

    // The popover previews the style's value in the field.
    await act(async () => {
      q("[data-preview=a]")!.focus();
      fireEvent.click(q("[data-preview=a]")!);
    });
    await settle();
    expect((q("[data-field=a]") as HTMLInputElement).value).toBe("112 pt");
    // A nested surface opens on top of it.
    await act(async () => {
      fireEvent.click(q("[data-more=a]")!);
    });
    await settle();
    expect(q("[data-nested=a]")).not.toBeNull();

    // Escape in A: the uppermost surface only.
    await escapeOn(q("[data-nested=a]")!);
    await settle();
    expect(q("[data-nested=a]")).toBeNull();
    expect(q("[data-popover=a]")).not.toBeNull();
    expect(q("[data-popover=b]")).not.toBeNull();

    // Escape again: the popover closes, its preview is gone (106 pt) and
    // the focus is back on the field that opened it.
    await escapeOn(q("[data-preview=a]")!);
    await settle();
    expect(q("[data-popover=a]")).toBeNull();
    expect((q("[data-field=a]") as HTMLInputElement).value).toBe("106 pt");
    expect(document.activeElement).toBe(q("[data-field=a]"));
    // The neighbouring editor's popover was never touched.
    expect(q("[data-popover=b]")).not.toBeNull();

    // The other order: A's popover open, then B's opened after it (the
    // page's newest layer). Escape typed in A is still A's.
    await escapeOn(q("[data-preview=b]")!);
    await settle();
    expect(q("[data-popover=b]")).toBeNull();
    await act(async () => {
      fireEvent.pointerDown(q("[data-field=a]")!);
      q("[data-field=a]")!.focus();
      fireEvent.click(q("[data-field=a]")!);
    });
    await settle();
    expect(q("[data-popover=a]")).not.toBeNull();
    await act(async () => {
      fireEvent.click(q("[data-field=b]")!);
    });
    await settle();
    await act(async () => {
      fireEvent.pointerDown(q("[data-preview=b]")!);
      q("[data-preview=b]")!.focus();
    });
    await settle();
    expect(q("[data-popover=a]")).not.toBeNull();
    expect(q("[data-popover=b]")).not.toBeNull();
    await escapeOn(q("[data-field=a]")!);
    await settle();
    expect(q("[data-popover=a]")).toBeNull();
    expect(q("[data-popover=b]")).not.toBeNull();
  });
});
