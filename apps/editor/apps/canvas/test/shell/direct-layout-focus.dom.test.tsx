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

// The Direct Layout's Focus workspace (the brief's 07.12; editor ADR 1208,
// amendment of 2026-12-17), its panel-hide chord (ADR 1201 D-03, amendment
// of 2026-12-17): the whole PagedShell in happy-dom over the real engine, in
// the Direct Layout body. Focus clears the regions the user chose, shows
// its exit with the platform's shortcut, and on leaving brings the docks
// back at their widths and the keyboard focus to its owner; Preview, print
// simulation and the proof profile are never Focus's. The chord the user
// adds hides the panels beside the host-reserved Cmd/Ctrl+\, and a chord
// that would type, that the host or the browser keeps, or that another
// command uses is refused.

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import { useEffect } from "react";

import { CanvasClient } from "@paged-media/client";
import {
  CHROME_CHORD_COMMAND,
  CHROME_CHORD_KEY,
  createEditorScope,
  FOCUS_OPTIONS_COMMAND,
  FOCUS_REGIONS_KEY,
  FOCUS_WORKSPACE_COMMAND,
  isFocusWorkspace,
  memoryStorage,
  nativeKey,
  PagedShell,
  prettyKey,
  setEditorStorage,
  useRegistries,
  useScreenMode,
  type ModeContribution,
  type ShellRegistries,
  type StorageAdapter,
} from "@paged-media/shell";
import { BUILT_IN_TOOLS } from "@paged-media/tools";
import { covers } from "@paged-media/test-kit";

import { EngineWorker, headlessEngine } from "../panels/engine-worker";

const MODES: ModeContribution[] = [
  {
    id: "design",
    title: "Design",
    icon: "panel-canvas",
    order: 0,
    slots: { left: "paged.pages" },
  },
];

const REGISTERED = [
  "paged.pages",
  "paged.layers",
  "paged.paragraph-styles",
  "paged.swatches",
  "paged.color",
  "paged.preflight",
];

/** The smallest bytes that read as an ICC profile (the Color settings
 *  panel's test makes the same). */
function iccBytes(): Uint8Array<ArrayBuffer> {
  const b = new Uint8Array(new ArrayBuffer(132));
  b[3] = 132;
  b.set([0x61, 0x63, 0x73, 0x70], 36);
  return b;
}

interface Captured {
  registries: ShellRegistries;
  screenMode: string;
}

function Capture({ onCapture }: { onCapture(c: Captured): void }) {
  const registries = useRegistries();
  const { screenMode } = useScreenMode();
  useEffect(() => {
    onCapture({ registries, screenMode });
  }, [registries, screenMode, onCapture]);
  return null;
}

afterEach(() => cleanup());

const settle = async () => {
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
};

/** In the document and not inside a subtree hidden by style. */
function shown(el: Element | null): boolean {
  for (let n: Element | null = el; n; n = n.parentElement) {
    if ((n as HTMLElement).style?.display === "none") return false;
  }
  return el !== null;
}

async function mount(options: { storage?: StorageAdapter } = {}) {
  const { worker } = await headlessEngine();
  const engine = new EngineWorker(worker);
  const client = new CanvasClient({
    workerFactory: () => engine as unknown as Worker,
  });
  await client.newBlankDocument(612, 792);
  const scope = createEditorScope();
  const storage = options.storage ?? memoryStorage();
  setEditorStorage(scope, storage);
  let captured: Captured | null = null;
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = render(
      <PagedShell
        client={client}
        scope={scope}
        ownsPage={false}
        guardUnload={false}
        panels={REGISTERED.map((id) => ({
          id,
          title: id.replace("paged.", ""),
          component: () => <p data-test-panel={id}>{id}</p>,
        }))}
        tools={BUILT_IN_TOOLS}
        modes={MODES}
        initialMode="design"
        canvasComponent={() => <div data-test-canvas />}
        directLayout={{ preview: true, url: true }}
      >
        <Capture
          onCapture={(c) => {
            captured = c;
          }}
        />
      </PagedShell>,
    );
  });
  await settle();
  const root = view.container;
  const q = (selector: string) => root.querySelector<HTMLElement>(selector);
  return {
    root,
    scope,
    client,
    storage,
    q,
    registries: () => captured!.registries,
    screenMode: () => captured!.screenMode,
    region: (id: string) => q(`[data-dl-region="${id}"]`),
    async invoke(id: string, payload?: unknown) {
      let out: unknown;
      await act(async () => {
        out = await captured!.registries.commands.invoke(id, payload);
      });
      await settle();
      return out;
    },
    async key(target: Element, init: KeyboardEventInit) {
      await act(async () => {
        fireEvent.keyDown(target, init);
      });
      await settle();
    },
    async click(target: Element) {
      await act(async () => {
        fireEvent.click(target);
      });
      await settle();
    },
  };
}

describe("the Focus workspace in the Direct Layout body (07.12)", () => {
  test("DL-07.12 — with print simulation and paper white on, Focus and W turn Preview on; leaving brings the docks back at their widths and the focus to its owner, and Preview, paper white and the proof profile stay", async () => {
    covers("command:paged.view.focusWorkspace");
    const shell = await mount();
    // Print simulation with paper white, in the engine's document.
    await act(async () => {
      await shell.client.registerColorProfile("PSO Coated v3", iccBytes());
      await shell.client.mutate({
        op: "setProofSetup",
        args: {
          profileName: "PSO Coated v3",
          simulatePaperWhite: true,
          intent: null,
        },
      } as never);
    });
    await settle();
    // The right dock narrowed by its divider: a width of the user's.
    await shell.key(shell.q('[data-dock-splitter="right"]')!, {
      key: "ArrowRight",
    });
    const widths = {
      left: shell.region("left-dock")!.style.width,
      right: shell.region("right-dock")!.style.width,
    };
    expect(widths.right).not.toBe("314px");
    // The keyboard focus is on a tab of the right dock; Cmd+. from there.
    const owner = shell.q('[role="tab"][data-dl-id="paged.swatches"]')!;
    owner.focus();
    expect(document.activeElement).toBe(owner);
    await shell.key(owner, { key: ".", metaKey: true });
    expect(isFocusWorkspace(shell.scope)).toBe(true);
    // The brief's regions: the bar and the page controls stay, the tools
    // and the docks clear, the header and the document row always do.
    expect({
      header: shown(shell.region("header")),
      documentRow: shown(shell.region("document-row")),
      bar: shown(shell.region("bar")),
      toolRail: shown(shell.region("tool-rail")),
      left: shown(shell.region("left-dock")),
      right: shown(shell.region("right-dock")),
      shelf: shown(shell.region("shelf")),
      canvas: shown(shell.q("[data-test-canvas]")),
    }).toEqual({
      header: false,
      documentRow: false,
      bar: true,
      toolRail: false,
      left: false,
      right: false,
      shelf: true,
      canvas: true,
    });
    // The exit names the shortcut this platform runs Focus with.
    const bound = shell
      .registries()
      .keybindings.list()
      .filter((b) => b.command === FOCUS_WORKSPACE_COMMAND)
      .map((b) => b.key);
    expect(shell.q("[data-focus-exit-key]")?.textContent).toBe(
      prettyKey(nativeKey(bound)),
    );
    // W on the canvas: Preview, which Focus does not own.
    expect(shell.screenMode()).toBe("normal");
    await shell.key(shell.region("canvas")!, { key: "w" });
    expect(shell.screenMode()).toBe("preview");
    // Leave by the exit control (the user moved the focus to it).
    const exit = shell.q("[data-focus-exit]")!;
    exit.focus();
    await shell.click(exit);
    expect(isFocusWorkspace(shell.scope)).toBe(false);
    // The docks return at the widths they had.
    expect(shown(shell.region("left-dock"))).toBe(true);
    expect(shown(shell.region("right-dock"))).toBe(true);
    expect(shell.region("left-dock")!.style.width).toBe(widths.left);
    expect(shell.region("right-dock")!.style.width).toBe(widths.right);
    expect(shown(shell.region("header"))).toBe(true);
    expect(shown(shell.region("tool-rail"))).toBe(true);
    // The focus is back with its owner.
    expect(document.activeElement).toBe(owner);
    // Preview, paper white and the proof profile are as they were set.
    expect(shell.screenMode()).toBe("preview");
    const meta = await shell.client.documentMeta();
    expect(meta.proofProfileName).toBe("PSO Coated v3");
    expect(meta.proofSimulatePaperWhite).toBe(true);
  });

  test("the options: the regions chosen stay while focused, kept per editor; Cancel keeps the last choice", async () => {
    covers(
      "command:paged.view.focusWorkspaceOptions",
      "setting:paged.workspace.focusRegions",
    );
    const storage = memoryStorage();
    const shell = await mount({ storage });
    const menu = shell
      .registries()
      .menus.list()
      .find((m) => m.command === FOCUS_OPTIONS_COMMAND);
    expect(menu?.path).toBe("View/Focus workspace options…");
    await shell.invoke(FOCUS_OPTIONS_COMMAND);
    const dialog = () => document.querySelector("[data-focus-options]");
    expect(dialog()).not.toBeNull();
    // Preview and print simulation are shown, not Focus's to change.
    expect(
      dialog()!.querySelector('[data-focus-independent="preview"]')
        ?.textContent,
    ).toContain("Off");
    expect(dialog()!.querySelector("[data-focus-return-key]")).not.toBeNull();
    const toggle = (region: string) =>
      dialog()!.querySelector<HTMLInputElement>(
        `[data-focus-region="${region}"]`,
      )!;
    expect(toggle("docks").checked).toBe(false);
    expect(toggle("shelf").checked).toBe(true);
    await shell.click(toggle("docks"));
    await shell.click(toggle("shelf"));
    await shell.click(dialog()!.querySelector("[data-focus-enter]")!);
    expect(dialog()).toBeNull();
    expect(isFocusWorkspace(shell.scope)).toBe(true);
    expect(shown(shell.region("right-dock"))).toBe(true);
    expect(shell.region("shelf")).toBeNull();
    expect(JSON.parse(storage.getItem(FOCUS_REGIONS_KEY)!)).toEqual({
      contextToolbar: true,
      toolRail: false,
      docks: true,
      shelf: false,
    });
    await shell.invoke(FOCUS_WORKSPACE_COMMAND);
    expect(isFocusWorkspace(shell.scope)).toBe(false);
    // Cancel changes nothing.
    await shell.invoke(FOCUS_OPTIONS_COMMAND);
    await shell.click(toggle("docks"));
    const cancel = [...dialog()!.querySelectorAll("button")].find(
      (b) => b.textContent === "Cancel",
    )!;
    await shell.click(cancel);
    expect(JSON.parse(storage.getItem(FOCUS_REGIONS_KEY)!).docks).toBe(true);
    cleanup();
    // The next editor over the same storage reads them back.
    const next = await mount({ storage });
    await next.invoke(FOCUS_WORKSPACE_COMMAND);
    expect(shown(next.region("right-dock"))).toBe(true);
    expect(next.region("shelf")).toBeNull();
  });
});

describe("the panel-hide chord (ADR 1201 D-03, amended)", () => {
  test("a chord of the user's own hides the panels beside the host-reserved Cmd/Ctrl+\\, kept per editor", async () => {
    covers(
      "command:paged.preferences.chromeToggleChord",
      "setting:paged.keyboard.chromeToggleChord",
    );
    const shell = await mount();
    const canvas = shell.region("canvas")!;
    const answer = await shell.invoke(CHROME_CHORD_COMMAND, {
      key: "cmd+shift+h",
    });
    expect(answer).toEqual({ ok: true, key: "cmd+shift+h" });
    expect(shell.storage.getItem(CHROME_CHORD_KEY)).toBe("cmd+shift+h");
    // The chord, either Primary twin.
    await shell.key(canvas, { key: "h", ctrlKey: true, shiftKey: true });
    expect(shown(shell.region("right-dock"))).toBe(false);
    await shell.key(canvas, { key: "h", metaKey: true, shiftKey: true });
    expect(shown(shell.region("right-dock"))).toBe(true);
    // The default still works beside it.
    await shell.key(canvas, { key: "\\", metaKey: true });
    expect(shown(shell.region("right-dock"))).toBe(false);
    await shell.key(canvas, { key: "\\", ctrlKey: true });
    expect(shown(shell.region("right-dock"))).toBe(true);
    // Back to the default alone: the chord is gone, the default stays.
    await shell.invoke(CHROME_CHORD_COMMAND, { key: null });
    expect(shell.storage.getItem(CHROME_CHORD_KEY)).toBeNull();
    await shell.key(canvas, { key: "h", ctrlKey: true, shiftKey: true });
    expect(shown(shell.region("right-dock"))).toBe(true);
    expect(
      shell
        .registries()
        .keybindings.list()
        .filter((b) => b.command === "paged.view.toggleChrome")
        .map((b) => b.key)
        .filter((k) => k.includes("\\")),
    ).toEqual(["cmd+\\", "ctrl+\\"]);
  });

  test("a chord that would type, that the host or the browser keeps, or that another command uses is refused and nothing is kept", async () => {
    const shell = await mount();
    const taken = shell
      .registries()
      .keybindings.list()
      .find(
        (b) =>
          b.key.startsWith("cmd+") &&
          b.command !== "paged.view.toggleChrome" &&
          !["cmd+s", "cmd+p", "cmd+shift+p"].includes(b.key),
      )!;
    for (const [key, reason] of [
      ["h", "unmodified"],
      ["cmd+s", "reserved"],
      ["cmd+w", "browser"],
      [taken.key, "taken"],
    ] as const) {
      const answer = (await shell.invoke(CHROME_CHORD_COMMAND, { key })) as {
        ok: boolean;
        reason?: string;
      };
      expect({ key, ok: answer.ok, reason: answer.reason }).toEqual({
        key,
        ok: false,
        reason,
      });
    }
    expect(shell.storage.getItem(CHROME_CHORD_KEY)).toBeNull();
  });

  test("the dialog takes the next key press, says why one is refused, and keeps an accepted one", async () => {
    const shell = await mount();
    const menu = shell
      .registries()
      .menus.list()
      .find((m) => m.command === CHROME_CHORD_COMMAND);
    expect(menu?.path).toBe("Edit/Settings/Panel-hide shortcut…");
    await shell.invoke(CHROME_CHORD_COMMAND);
    const dialog = () => document.querySelector("[data-chrome-chord]");
    const field = () =>
      dialog()!.querySelector<HTMLInputElement>("[data-chrome-chord-field]")!;
    const save = () =>
      dialog()!.querySelector<HTMLButtonElement>("[data-chrome-chord-save]")!;
    await shell.key(field(), { key: "s", metaKey: true });
    expect(
      dialog()!
        .querySelector("[data-chrome-chord-refusal]")
        ?.getAttribute("data-chrome-chord-refusal"),
    ).toBe("reserved");
    expect(save().disabled).toBe(true);
    // The press did not save the document or reach another binding.
    expect(dialog()).not.toBeNull();
    await shell.key(field(), { key: "F9" });
    expect(dialog()!.querySelector("[data-chrome-chord-refusal]")).toBeNull();
    expect(save().disabled).toBe(false);
    await shell.click(save());
    expect(dialog()).toBeNull();
    expect(shell.storage.getItem(CHROME_CHORD_KEY)).toBe("f9");
    await shell.key(shell.region("canvas")!, { key: "F9" });
    expect(shown(shell.region("right-dock"))).toBe(false);
  });
});
