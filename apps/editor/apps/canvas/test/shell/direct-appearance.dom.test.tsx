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

// DL-R09 without a browser: the Direct Layout shell over the real engine in
// happy-dom, its presentation changed every way a person or a host can, and
// the press facts (press-facts.ts) read before and after. The browser half
// (real fonts, browser zoom, the host's `setTheme`, the Export dialog) is
// `appearance.spec.ts`.

import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";

import { CanvasClient } from "@paged-media/client";
import {
  createEditorScope,
  memoryStorage,
  PagedShell,
  setContrastPreference,
  setDensity,
  setEditorStorage,
  setTextSize,
  setThemePreference,
} from "@paged-media/shell";
import {
  BUILT_IN_LOCALES,
  createStrings,
  setActiveStrings,
  StringsProvider,
  type Strings,
} from "@paged-media/strings";
import { buildFixtureIdml, rect, textFrame } from "@paged-media/test-kit";
import { BUILT_IN_TOOLS } from "@paged-media/tools";

import {
  PRESS_PROFILE,
  pressFacts,
} from "../../tests/e2e/direct-layout/stop-release/press-facts";
import { EngineWorker, headlessEngine } from "../panels/engine-worker";

afterEach(() => {
  cleanup();
  setActiveStrings(createStrings());
});

const file = async (path: string) =>
  new Uint8Array(await Bun.file(new URL(path, import.meta.url)).arrayBuffer());
const PROFILE = await file("../../demos/assets/demo-cmyk.icc");
const INTER = await file("../../public/fonts/Inter.ttf");

const SENTENCE =
  "The press run starts at six, and the sheets are checked by hand before the second colour is laid down. ";

/** Two pages: a story threaded through both, justified, with a frame too
 *  short for it at the end, and two filled shapes. */
const PUBLICATION = buildFixtureIdml({
  name: "appearance",
  pages: [
    {
      id: "p1",
      items: [
        textFrame("uone", [72, 72, 300, 320], "ustory", { next: "utwo" }),
        rect("ublack", [400, 72, 460, 200], { fill: "Color/Black" }),
      ],
    },
    {
      id: "p2",
      items: [
        textFrame("utwo", [72, 72, 180, 260], "ustory", { previous: "uone" }),
        rect("ugray", [400, 72, 460, 200], { fill: "Color/Gray" }),
      ],
    },
  ],
  stories: [
    {
      id: "ustory",
      paragraphs: [1, 2, 3, 4].map((n) => ({
        text: `${n}. ${SENTENCE.repeat(4)}`,
        paragraphAttrs: 'Justification="LeftJustified"',
        characterAttrs: 'AppliedFont="Inter" PointSize="12"',
      })),
    },
  ],
});

/** What the client posts that can write a document or its history. */
const WRITES =
  /^(mutate|mutateCoalesced|amendMutation|undo|redo|undoTo|redoTo|restoreTo|beginGesture|beginGestureAt|commitGesture|executeScript|setTemplateFields|writePagedPart|deletePagedPart|submitSceneLayer|submitPixelLayer)$/;

async function open() {
  const { worker } = await headlessEngine();
  const engine = new EngineWorker(worker);
  const client = new CanvasClient({
    workerFactory: () => engine as unknown as Worker,
  });
  await client.registerFont("Inter", INTER.slice());
  await client.loadDocument(PUBLICATION.slice());
  await client.registerColorProfile(PRESS_PROFILE, PROFILE.slice());
  const scope = createEditorScope();
  setEditorStorage(scope, memoryStorage());
  const show = async (strings: Strings) => {
    cleanup();
    setActiveStrings(strings);
    let view!: ReturnType<typeof render>;
    await act(async () => {
      view = render(
        <StringsProvider strings={strings}>
          <PagedShell
            client={client}
            scope={scope}
            ownsPage={false}
            guardUnload={false}
            panels={[
              {
                id: "paged.pages",
                title: "Pages",
                component: () => <p>pages</p>,
              },
            ]}
            tools={BUILT_IN_TOOLS}
            modes={[
              {
                id: "design",
                title: "Design",
                icon: "panel-canvas",
                order: 0,
                slots: { left: "paged.pages" },
              },
            ]}
            initialMode="design"
            canvasComponent={() => <div />}
            directLayout={{ preview: true, url: true }}
          />
        </StringsProvider>,
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    const root = view.container.querySelector<HTMLElement>(
      "[data-paged-editor]",
    );
    if (!root?.querySelector('[data-shell-body="direct"]'))
      throw new Error("the Direct Layout shell did not mount");
    return root;
  };
  return {
    client,
    scope,
    show,
    facts: () => pressFacts(client, { profile: PRESS_PROFILE }),
    writes: () =>
      engine.sent.map((m) => m.kind).filter((kind) => WRITES.test(kind)),
  };
}

describe("the interface's appearance is not the publication's", () => {
  test("DL-R09 — theme, contrast, density, text size, host tokens and the interface language change no page, line break, frame, swatch or output byte, and write nothing", async () => {
    const e = await open();
    const root = await e.show(createStrings());
    const before = await e.facts();
    // The document holds what the claim is about: two pages, text that
    // breaks over both and past the last frame, frames and swatches.
    expect(before.pages).toEqual(["p1", "p2"]);
    expect(before.lines.ustory!.length).toBeGreaterThan(20);
    expect(before.overset).toEqual(["ustory"]);
    expect(Object.keys(before.frames)).toHaveLength(4);
    expect(Object.keys(before.swatches)).toContain("Color/Gray");

    const look = () => [
      root.className,
      root.getAttribute("style"),
      ...[...root.attributes].map((a) => `${a.name}=${a.value}`),
    ];
    const changes: Record<string, () => void> = {
      "dark theme": () => setThemePreference(e.scope, "dark"),
      "light theme": () => setThemePreference(e.scope, "light"),
      "more contrast": () => setContrastPreference(e.scope, "more"),
      "comfortable density": () => setDensity(e.scope, "comfortable"),
      "compact density": () => setDensity(e.scope, "compact"),
      "15 px text": () => setTextSize(e.scope, 15),
      // As `EditorHandle.setTheme` writes a host's tokens.
      "a host's accent": () => {
        root.style.setProperty("--paged-primary", "24 95% 45%");
        root.style.setProperty("--paged-ring", "24 95% 45%");
      },
    };
    for (const [name, change] of Object.entries(changes)) {
      const was = look();
      await act(async () => change());
      // It took effect: the shell looks different now.
      expect({ name, look: look() }).not.toEqual({ name, look: was });
      expect({ name, facts: await e.facts() }).toEqual({
        name,
        facts: before,
      });
    }

    const english = root.textContent;
    const german = await e.show(createStrings("de", BUILT_IN_LOCALES.de));
    expect(german.textContent).not.toBe(english);
    expect(await e.facts()).toEqual(before);
    expect(e.writes()).toEqual([]);
  }, 60_000);

  test("the comparison sees a change: one frame moved 3 pt alters its bounds, the revision and every output", async () => {
    const e = await open();
    await e.show(createStrings());
    const before = await e.facts();
    await act(async () => {
      await e.client.mutate({
        op: "moveFrame",
        args: { frameId: "ugray", transform: [1, 0, 0, 1, 3, 0] },
      } as never);
    });
    const moved = await e.facts();
    expect(moved.frames["rectangle:ugray"]).not.toBe(
      before.frames["rectangle:ugray"],
    );
    expect(moved.revision).not.toBe(before.revision);
    for (const format of ["pdf17", "pdfx4", "idml", "paged"] as const)
      expect({ format, hash: moved.output[format] }).not.toEqual({
        format,
        hash: before.output[format],
      });
    expect(moved.lines).toEqual(before.lines);
    expect(e.writes()).toEqual(["mutate"]);
  }, 60_000);
});
