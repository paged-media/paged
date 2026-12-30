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

// The fill shapes on phones and tablets (editor ADR 294): below the
// compact breakpoint `form-first` puts the form first with the preview
// folded away, and `field-sheet` shows the canvas with the tapped field in
// a sheet under it; their controls are touch targets of at least 44 px. A
// desktop editor keeps its layout and sizes at every width.

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { useEffect } from "react";
import { CanvasClient } from "@paged-media/client";
import { covers } from "@paged-media/test-kit";
import {
  COMPACT_MAX_WIDTH_PX,
  REGION_IDS,
  TOUCH_TARGET_PX,
  chromeRegionsOf,
  createEditorScope,
  documentRecordOf,
  useRegistries,
  isCompactWidth,
  widthBand,
  type CompactLayout,
  type RegionId,
  type ResolvedRegion,
} from "@paged-media/shell";

import { TemplateFormPanel } from "../../src/panels/data/template/form-panel";
import { EngineWorker, headlessEngine } from "./engine-worker";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { TestShell, settle } from "../support/test-shell";

const FORM: ResolvedRegion = { kind: "list", items: ["paged.template.form"] };
const ALL: ResolvedRegion = { kind: "all", exclude: [], append: [] };

const FURNITURE = { rulers: false, titleBar: false, thumbnails: false };

/** A fill shape's regions: the form, and everything else. */
function fillRegions(): Record<RegionId, ResolvedRegion | null> {
  const regions = {} as Record<RegionId, ResolvedRegion | null>;
  for (const id of REGION_IDS) regions[id] = ALL;
  regions.form = FORM;
  regions["actions-bar"] = null;
  return regions;
}

const chromeFor = (compact: CompactLayout) =>
  chromeRegionsOf(fillRegions(), FURNITURE, compact);

const realWidth = window.innerWidth;
function setWidth(px: number) {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: px,
  });
}
beforeEach(() => setWidth(390));
afterEach(() => {
  cleanup();
  unmountAll();
  setWidth(realWidth);
});

/** The smallest side a control declares inline. */
function side(el: Element): number {
  const style = (el as HTMLElement).style;
  return Math.min(
    parseFloat(style.minHeight || style.height || "0"),
    parseFloat(style.minWidth || style.width || "0") ||
      parseFloat(style.minHeight || style.height || "0"),
  );
}

async function field(
  h: Filler,
  name: string,
  kind: "text" | "image",
): Promise<unknown> {
  await h.client.setSessionPolicy({ role: "author", overrides: [] });
  const op = kind === "text" ? "insertTextFrame" : "insertFrame";
  const reply = await h.mutate({
    op,
    args: { pageId: h.handle!.pageIds[0], bounds: [100, 40, 160, 300] },
  } as never);
  const id = (reply as { payload: { createdId: unknown } }).payload.createdId;
  await h.mutate({
    op: "setPluginMetadata",
    args: {
      elementId: id,
      key: "x-paged:template",
      value: JSON.stringify({
        v: 1,
        data: { field: { name, kind, label: name.toUpperCase() } },
      }),
    },
  } as never);
  await h.client.setSessionPolicy({ role: "filler", overrides: [] });
  await h.settle();
  return id;
}

const ZOOM_COMMANDS = [
  "paged.view.zoomOut",
  "paged.view.fitPage",
  "paged.view.zoomIn",
];

/** The zoom commands, which the canvas app registers. */
function ZoomCommands() {
  const { commands } = useRegistries();
  useEffect(() => {
    const off = ZOOM_COMMANDS.map((id) =>
      commands.register({ id, title: id, handler: () => {} }),
    );
    return () => off.forEach((r) => r.dispose());
  }, [commands]);
  return null;
}

/** The whole editor in a fill shape (or as a desktop editor), with the
 *  form registered, and the doors of a panel's harness the tests use. */
type Filler = Pick<
  PanelHarness<unknown>,
  "root" | "client" | "handle" | "user" | "act" | "settle" | "mutate" | "click"
>;

async function layout(compact: CompactLayout | null): Promise<Filler> {
  const { worker } = await headlessEngine();
  const engine = new EngineWorker(worker);
  const client = new CanvasClient({
    workerFactory: () => engine as unknown as Worker,
  });
  const handle = await client.newBlankDocument(612, 792);
  // Opened, as the editor's loader leaves it.
  const scope = createEditorScope();
  documentRecordOf(scope).setHandle(handle);
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = render(
      <TestShell
        client={client}
        scope={scope}
        embedded
        panels={[
          {
            id: "paged.template.form",
            title: "Form",
            component: TemplateFormPanel,
          },
        ]}
        sessionPolicy={{ role: "filler", overrides: [] }}
        {...(compact
          ? {
              regions: fillRegions(),
              canvasFurniture: FURNITURE,
              compactLayout: compact,
            }
          : {})}
      >
        <ZoomCommands />
      </TestShell>,
    );
  });
  const run = async (fn: () => unknown) => {
    await act(async () => {
      await fn();
    });
  };
  const wait = () => settle(8);
  await wait();
  return {
    root: view.container,
    client,
    handle,
    user: userEvent.setup(),
    act: run as Filler["act"],
    settle: wait,
    async mutate(m) {
      let reply!: Awaited<ReturnType<CanvasClient["mutate"]>>;
      await run(async () => {
        reply = await client.mutate(m);
      });
      await wait();
      return reply;
    },
    async click(el) {
      await run(() => fireEvent.click(el));
      await wait();
    },
  } as Filler;
}

describe("the compact breakpoint", () => {
  test("is 720 px wide: a phone is compact, a tablet is not", () => {
    expect(COMPACT_MAX_WIDTH_PX).toBe(720);
    expect(isCompactWidth(390)).toBe(true);
    expect(isCompactWidth(719)).toBe(true);
    expect(isCompactWidth(720)).toBe(false);
    expect(isCompactWidth(768)).toBe(false);
    expect(TOUCH_TARGET_PX).toBe(44);
  });
});

describe("the four width bands (ADR 294, amendment of 2026-12-17)", () => {
  test("wide from 960, medium from 720, narrow from 480, phone below", () => {
    expect(
      [1280, 960, 959, 721, 720, 719, 480, 479, 390].map(widthBand),
    ).toEqual([
      "wide",
      "wide",
      "medium",
      "medium",
      "medium",
      "narrow",
      "narrow",
      "phone",
      "phone",
    ]);
  });
});

describe("a name being typed while the editor is resized (the brief's 14.03)", () => {
  async function requiredField(
    h: Filler,
    name: string,
    kind: "text" | "image",
    required: boolean,
    top: number,
  ) {
    await h.client.setSessionPolicy({ role: "author", overrides: [] });
    const reply = await h.mutate({
      op: kind === "text" ? "insertTextFrame" : "insertFrame",
      args: {
        pageId: h.handle!.pageIds[0],
        bounds: [top, 40, top + 60, 300],
      },
    } as never);
    const id = (reply as { payload: { createdId: unknown } }).payload.createdId;
    await h.mutate({
      op: "setPluginMetadata",
      args: {
        elementId: id,
        key: "x-paged:template",
        value: JSON.stringify({
          v: 1,
          data: {
            field: {
              name,
              kind,
              label: name,
              ...(required ? { required: true } : {}),
            },
          },
        }),
      },
    } as never);
    await h.client.setSessionPolicy({ role: "filler", overrides: [] });
    await h.settle();
  }

  test("DL-14.03 — through 721, 720, 719 and 390 px the input, its caret and its focus survive, and empty optional artwork does not block review", async () => {
    covers("panel:paged.template.form");
    setWidth(1024);
    const h = await layout("form-first");
    await requiredField(h, "name", "text", true, 100);
    await requiredField(h, "artwork", "image", false, 200);
    // The buttons keep room around their words.
    expect(
      h.root.querySelector<HTMLElement>("[data-form-next]")!.style.padding,
    ).toMatch(/^0(px)? var\(--space-3(, 12px)?\)$/);
    const input = () =>
      h.root.querySelector<HTMLInputElement>('[data-field-input="name"]')!;
    await h.act(async () => {
      input().focus();
      await h.user.type(input(), "Ada Lovel");
    });
    // The caret back between "Ada" and " Lovel", as a correction would.
    await h.act(async () => {
      await h.user.keyboard("{ArrowLeft}".repeat(6));
    });
    expect([input().selectionStart, input().selectionEnd]).toEqual([3, 3]);
    // An input method is composing the rest of the name while the editor
    // (only the editor: the window stays 1024 px wide) is resized.
    await h.act(async () => {
      input().dispatchEvent(
        new CompositionEvent("compositionstart", { bubbles: true, data: "" }),
      );
      input().dispatchEvent(
        new CompositionEvent("compositionupdate", {
          bubbles: true,
          data: "a",
        }),
      );
    });
    const editor = h.root.querySelector<HTMLElement>("[data-paged-editor]")!;
    expect(editor).not.toBeNull();
    let editorWidth = 1024;
    const measure = editor.getBoundingClientRect.bind(editor);
    editor.getBoundingClientRect = () =>
      ({ ...measure().toJSON(), width: editorWidth }) as DOMRect;
    const bands: string[] = [];
    for (const px of [721, 720, 719, 390]) {
      await h.act(async () => {
        editorWidth = px;
        // What a ResizeObserver on the editor reports; happy-dom has none.
        window.dispatchEvent(new Event("resize"));
      });
      await h.settle();
      const now = input();
      expect([px, now.value]).toEqual([px, "Ada Lovel"]);
      expect([px, document.activeElement === now]).toEqual([px, true]);
      expect([px, now.selectionStart, now.selectionEnd]).toEqual([px, 3, 3]);
      bands.push(
        h.root
          .querySelector("[data-template-form]")
          ?.getAttribute("data-width-band") ?? "",
      );
    }
    // The layout did change: the form moved from beside the preview to
    // first, folded preview and all.
    expect(bands).toEqual(["medium", "medium", "narrow", "phone"]);
    expect(h.root.querySelector("[data-preview-toggle]")).not.toBeNull();
    expect(window.innerWidth).toBe(1024);
    await h.act(async () => {
      input().dispatchEvent(
        new CompositionEvent("compositionend", { bubbles: true, data: "a" }),
      );
    });
    // Nothing was written yet: the draft is still the customer's.
    const before = await h.client.templateFields();
    expect(before.find((r) => r.field.name === "name")!.value).toEqual({
      kind: "text",
      text: "",
    });
    // Review: the name is the only required field, the artwork is
    // optional and empty, and Finish goes through to the review.
    await h.act(async () => {
      await h.user.type(input(), "ace{Enter}");
    });
    await h.settle();
    const rows = await h.client.templateFields();
    expect(rows.find((r) => r.field.name === "name")!.value).toEqual({
      kind: "text",
      text: "Ada Lovelace",
    });
    await h.click(h.root.querySelector("[data-form-finish]")!);
    expect(h.root.querySelector("[data-form-blocked]")).toBeNull();
    expect(h.root.querySelector("[data-form-ready]")).not.toBeNull();
  });
});

describe("form-first below the breakpoint", () => {
  test("the form comes first and the preview folds away behind a 44 px toggle", async () => {
    covers("panel:paged.template.form");
    const h = await layout("form-first");
    const root = h.root;
    expect(root.querySelector('[data-compact-layout="form-first"]')).not.toBe(
      null,
    );
    const toggle = root.querySelector<HTMLButtonElement>(
      "[data-preview-toggle]",
    )!;
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.textContent).toContain("Show preview");
    expect(parseFloat(toggle.style.minHeight)).toBeGreaterThanOrEqual(44);
    // The form column follows the toggle; the preview is hidden.
    expect(root.querySelector("[data-form-column]")).not.toBeNull();
    const pane = root.querySelector<HTMLElement>("[data-preview-pane]")!;
    expect(pane.style.display).toBe("none");
    await h.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(toggle.textContent).toContain("Hide preview");
    expect(pane.style.display).not.toBe("none");
  });

  test("at 720 px and wider the form is a column beside the preview", async () => {
    covers("panel:paged.template.form");
    setWidth(1024);
    const h = await layout("form-first");
    expect(h.root.querySelector("[data-preview-toggle]")).toBeNull();
    expect(h.root.querySelector("[data-form-column]")).not.toBeNull();
    expect(h.root.querySelector("main [data-test-canvas]")).not.toBeNull();
  });
});

describe("field-sheet below the breakpoint", () => {
  test("the canvas carries 44 px zoom buttons and the form is a sheet", async () => {
    covers("panel:paged.template.form");
    const h = await layout("field-sheet");
    const root = h.root;
    expect(root.querySelector('[data-compact-layout="field-sheet"]')).not.toBe(
      null,
    );
    expect(root.querySelector("[data-field-sheet]")).not.toBeNull();
    expect(root.querySelector("[data-form-column]")).toBeNull();
    const zoom = [
      ...root.querySelectorAll<HTMLButtonElement>("[data-touch-zoom-command]"),
    ];
    expect(zoom.map((b) => b.dataset.touchZoomCommand)).toEqual(ZOOM_COMMANDS);
    for (const b of zoom) expect(side(b)).toBeGreaterThanOrEqual(44);
  });

  test("a desktop editor at phone width keeps its layout and has no zoom buttons", async () => {
    const h = await layout(null);
    expect(h.root.querySelector("[data-compact-layout]")).toBeNull();
    expect(h.root.querySelector("[data-touch-zoom]")).toBeNull();
    expect(h.root.querySelector("[data-field-sheet]")).toBeNull();
  });
});

describe("the form as a field sheet", () => {
  const mount = () =>
    mountPanel(TemplateFormPanel, {
      id: "paged.template.form",
      chrome: chromeFor("field-sheet"),
      role: "filler",
    });

  test("asks for a tap until a field is selected, then shows that field at 44 px", async () => {
    covers("panel:paged.template.form");
    const h = await mount();
    const id = await field(h, "headline", "text");
    await field(h, "subline", "text");
    const sheet = h.root.querySelector("[data-template-form-sheet]")!;
    expect(sheet.textContent).toContain("Tap a field on the page");
    expect(h.root.querySelector('[data-field-input="headline"]')).toBeNull();
    const all = h.root.querySelector<HTMLButtonElement>("[data-sheet-all]")!;
    expect(side(all)).toBeGreaterThanOrEqual(44);

    await h.select([id as never]);
    const input = h.root.querySelector<HTMLInputElement>(
      '[data-field-input="headline"]',
    )!;
    expect(input).not.toBeNull();
    expect(h.root.querySelector('[data-field-input="subline"]')).toBeNull();
    expect(parseFloat(input.style.minHeight)).toBeGreaterThanOrEqual(44);
    // 16 px: a phone does not zoom the page into the field.
    expect(input.style.fontSize).toBe("16px");
    await h.act(async () => {
      input.focus();
      await h.user.type(input, "Ada{Enter}");
    });
    const rows = await h.client.templateFields();
    expect(rows.find((r) => r.field.name === "headline")!.value).toEqual({
      kind: "text",
      text: "Ada",
    });

    const done = h.root.querySelector<HTMLButtonElement>("[data-sheet-done]")!;
    expect(side(done)).toBeGreaterThanOrEqual(44);
    await h.click(done);
    expect(h.root.querySelector('[data-field-input="headline"]')).toBeNull();

    await h.click(all);
    expect(
      h.root.querySelector('[data-field-input="headline"]'),
    ).not.toBeNull();
    expect(h.root.querySelector('[data-field-input="subline"]')).not.toBeNull();
  });

  test("a picture field offers the camera and the library as 44 px inputs", async () => {
    covers("panel:paged.template.form");
    const h = await mount();
    const id = await field(h, "photo", "image");
    await h.select([id as never]);
    const camera = h.root.querySelector<HTMLLabelElement>(
      '[data-field-picture-input="camera"]',
    )!;
    const library = h.root.querySelector<HTMLLabelElement>(
      '[data-field-picture-input="library"]',
    )!;
    expect(camera.textContent).toContain("Take photo");
    expect(library.textContent).toContain("Choose picture");
    for (const label of [camera, library])
      expect(side(label)).toBeGreaterThanOrEqual(44);
    const cameraInput = camera.querySelector("input")!;
    expect(cameraInput.accept).toBe("image/*");
    expect(cameraInput.getAttribute("capture")).toBe("environment");
    expect(library.querySelector("input")!.hasAttribute("capture")).toBe(false);
    expect(h.root.querySelector('[data-field-replace="photo"]')).toBeNull();
  });

  test("a wide fill shape keeps the desktop form and its Replace button", async () => {
    covers("panel:paged.template.form");
    setWidth(1280);
    const h = await mount();
    const id = await field(h, "photo", "image");
    expect(h.root.querySelector("[data-template-form-sheet]")).toBeNull();
    await h.select([id as never]);
    expect(h.root.querySelector('[data-field-replace="photo"]')).not.toBeNull();
    expect(h.root.querySelector("[data-field-picture-input]")).toBeNull();
  });
});
