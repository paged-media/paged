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

// One permission check, every door (editor ADR 1252; the brief's embed
// rule 1 and 14.10). The host's permissions become feature denials, a
// ceiling no rule lifts, and every door asks the same question — does the
// editor offer this command? — so a withheld permission is refused alike
// by the menu bar, the context menu, a shortcut, command search, a pinned
// item, a bar pin, a script's or plugin's invoke, a drop and the embedding
// API. Each door is checked before the denial (it shows or runs) and after
// (it does not). The engine has no export permission yet (Direct Layout
// EN-3): these are the editor's refusals.

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";
import { useEffect } from "react";

import { CanvasClient, type Role } from "@paged-media/client";
import {
  CanvasContextMenu,
  PAGED_FILE_OPEN_IDML,
  PagedShell,
  REGION_IDS,
  barPinsOf,
  createEditorScope,
  dropFileAs,
  memoryStorage,
  notifyPalette,
  openCanvasContextMenu,
  resolveDropIntent,
  setEditorStorage,
  useOptionalPaged,
  useRegistries,
  type EditorScope,
  type ModeContribution,
  type PagedEditor,
  type ResolvedRegion,
  type ShellRegistries,
} from "@paged-media/shell";

import { createEditor } from "../../src/embed/create-editor";
import { PRESETS } from "../../src/profiles/presets";
import { assertProfileResolves } from "../../src/profiles/refuse";
import { resolveProfile } from "@paged-media/shell";
import { disposeClients, template } from "./template-fixture";
import {
  EXPORT_PDF_COMMAND,
  PERMISSIONS,
  assertPermitted,
  permissionDenials,
} from "../../src/embed/permissions";
import featureIds from "../../feature-ids.json";

/** Every command id the editor and its modules register. */
const COMMAND_IDS = featureIds.features
  .map((f: { id: string }) => f.id)
  .filter((id: string) => id.startsWith("command:"));
import { EngineWorker, headlessEngine } from "../panels/engine-worker";

const MODES: ModeContribution[] = [
  {
    id: "design",
    title: "Design",
    icon: "mode-design",
    order: 0,
    slots: { left: "test.left" },
  },
];

const g = globalThis as { crossOriginIsolated?: unknown };
const isolated = Object.getOwnPropertyDescriptor(
  globalThis,
  "crossOriginIsolated",
);
afterEach(() => {
  cleanup();
  disposeClients();
  if (isolated)
    Object.defineProperty(globalThis, "crossOriginIsolated", isolated);
  else delete g.crossOriginIsolated;
});

async function settle() {
  for (let i = 0; i < 8; i++)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
}

function Capture({
  onReady,
}: {
  onReady(r: ShellRegistries, paged: PagedEditor | null): void;
}) {
  const registries = useRegistries();
  const paged = useOptionalPaged();
  useEffect(() => {
    onReady(registries, paged);
  });
  return null;
}

const regions = (actions: readonly string[]) =>
  Object.fromEntries(
    REGION_IDS.map((id) => [
      id,
      id === "actions-bar"
        ? ({ kind: "list", items: actions } satisfies ResolvedRegion)
        : ({ kind: "all", exclude: [], append: [] } satisfies ResolvedRegion),
    ]),
  ) as Record<(typeof REGION_IDS)[number], ResolvedRegion>;

interface Mounted {
  scope: EditorScope;
  registries: ShellRegistries;
  paged: PagedEditor;
  root: HTMLElement;
  unmount(): void;
}

async function mountShell(
  actions: readonly string[],
  options: {
    bytes?: Uint8Array;
    role?: Role;
    features?: Readonly<Record<string, boolean>>;
  } = {},
): Promise<Mounted & { client: CanvasClient }> {
  const { worker } = await headlessEngine();
  const engine = new EngineWorker(worker);
  const client = new CanvasClient({
    workerFactory: () => engine as unknown as Worker,
  });
  if (options.bytes) await client.loadDocument(options.bytes.slice());
  else await client.newBlankDocument(612, 792);
  if (options.role)
    await client.setSessionPolicy({ role: options.role, overrides: [] });
  const scope = createEditorScope();
  setEditorStorage(scope, memoryStorage());
  const host = document.createElement("div");
  document.body.append(host);
  let registries: ShellRegistries | null = null;
  let paged: PagedEditor | null = null;
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = render(
      <PagedShell
        client={client}
        scope={scope}
        ownsPage={false}
        guardUnload={false}
        regions={regions(actions)}
        {...(options.role
          ? { sessionPolicy: { role: options.role, overrides: [] } }
          : {})}
        {...(options.features ? { features: options.features } : {})}
        panels={[
          { id: "test.left", title: "Left", component: () => <p>left</p> },
        ]}
        modes={MODES}
        initialMode="design"
        canvasComponent={() => <button data-test-canvas>canvas</button>}
      >
        <Capture
          onReady={(r, p) => {
            registries = r;
            paged = p;
          }}
        />
        <CanvasContextMenu
          entries={[
            {
              command: EXPORT_PDF_COMMAND,
              group: "output",
              label: "Export the proof",
            },
          ]}
        />
      </PagedShell>,
      { container: host },
    );
  });
  await settle();
  const root = host.querySelector<HTMLElement>("[data-paged-editor]");
  if (!registries || !paged || !root)
    throw new Error("the shell did not mount");
  return {
    client,
    scope,
    registries,
    paged,
    root,
    unmount: () => {
      view.unmount();
      host.remove();
      client.dispose();
    },
  };
}

/** What each door shows or does for the export command, now. */
async function doors(m: Mounted, ran: string[]) {
  const before = ran.length;
  // A shortcut typed in the editor.
  await act(async () => {
    m.root.querySelector("[data-test-canvas]")!.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "e",
        metaKey: true,
        ctrlKey: true,
        altKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await settle();
  const shortcut = ran.length > before;
  // A script's `paged.invoke` and a plugin's `runCommand` go here.
  const invokedBefore = ran.length;
  await act(async () => {
    await m.registries.commands.invoke(EXPORT_PDF_COMMAND);
  });
  const invoke = ran.length > invokedBefore;
  // The menu bar: the Proofs menu holds only the export.
  const menu = [...m.root.querySelectorAll("[data-menu-trigger]")].some((t) =>
    /Proofs/.test(t.textContent ?? ""),
  );
  // The profile's actions bar (a pinned item).
  const pinned =
    m.root.querySelector(`[data-region-command="${EXPORT_PDF_COMMAND}"]`) !==
    null;
  // The context menu.
  await act(async () => openCanvasContextMenu(m.scope, 20, 20));
  await settle();
  const contextMenu = [...document.querySelectorAll('[role="menuitem"]')].some(
    (el) => /Export the proof/.test(el.textContent ?? ""),
  );
  await act(async () => {
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
  });
  await settle();
  // Command search.
  await act(async () => notifyPalette(m.scope, "open"));
  await settle();
  const title = m.registries.commands.get(EXPORT_PDF_COMMAND)!.title;
  const input = m.root.querySelector<HTMLInputElement>("[cmdk-input]")!;
  await act(async () => {
    fireEvent.change(input, { target: { value: title } });
  });
  await settle();
  const search = [...m.root.querySelectorAll("[cmdk-item]")].some(
    (el) => el.textContent?.includes(title) ?? false,
  );
  await act(async () => notifyPalette(m.scope, "close"));
  await settle();
  // A bar pin of the export.
  const pins = barPinsOf(m.scope);
  const off = pins.register(() => {});
  const pin = pins.pin(
    {
      control: "exportPdf",
      context: "object",
      label: "Export",
      features: [`command:${EXPORT_PDF_COMMAND}`],
    },
    m.registries.features,
  );
  off.dispose();
  // The embedding API.
  let api = true;
  try {
    assertPermitted(m.registries.commands, EXPORT_PDF_COMMAND, "exportPdf");
  } catch {
    api = false;
  }
  return { shortcut, invoke, menu, pinned, contextMenu, search, pin, api };
}

describe("one permission check, every door", () => {
  test("export withheld: the menu bar, context menu, shortcut, search, pinned item, bar pin, invoke and the API all refuse it; no feature rule lifts it", async () => {
    const m = await mountShell([EXPORT_PDF_COMMAND]);
    // The shell's own File ▸ Export PDF; what ran is what `invoke` started.
    const ran: string[] = [];
    const watching = m.registries.commands.observe((e) => {
      if (e.phase === "started" && e.invocation.id === EXPORT_PDF_COMMAND)
        ran.push(e.invocation.id);
    });
    await act(async () => {
      m.registries.keybindings.register({
        key: "cmd+ctrl+alt+e",
        command: EXPORT_PDF_COMMAND,
      });
      // Its menu route moves to a menu of its own, so the bar shows
      // whether the editor offers it without opening File.
      for (const item of m.registries.menus.list())
        if (item.command === EXPORT_PDF_COMMAND)
          m.registries.menus.unregister(item.path);
      m.registries.menus.register({
        command: EXPORT_PDF_COMMAND,
        path: "Proofs/Export the proof",
        label: "Export the proof",
      });
    });
    await settle();
    // Every door shows it and runs it.
    expect(await doors(m, ran)).toEqual({
      shortcut: true,
      invoke: true,
      menu: true,
      pinned: true,
      contextMenu: true,
      search: true,
      pin: true,
      api: true,
    });

    // The host withholds export, as the mount does (use-host-wiring).
    const { denials, diagnostics } = permissionDenials({ export: false });
    expect(diagnostics).toEqual([]);
    await act(async () => m.registries.features.deny?.(denials));
    await settle();
    // A feature rule set afterwards cannot lift the ceiling.
    await act(async () =>
      m.registries.features.enable(`command:${EXPORT_PDF_COMMAND}`),
    );
    await settle();
    const ranBefore = ran.length;
    expect(await doors(m, ran)).toEqual({
      shortcut: false,
      invoke: false,
      menu: false,
      pinned: false,
      contextMenu: false,
      search: false,
      pin: false,
      api: false,
    });
    expect(ran.length).toBe(ranBefore);
    watching.dispose();
    m.unmount();
  });

  test("open withheld: a dropped document is refused when it is resolved and when it lands", async () => {
    const m = await mountShell([]);
    const offered = () =>
      m.registries.commands.offered?.(PAGED_FILE_OPEN_IDML) ?? true;
    const resolve = () =>
      resolveDropIntent({
        files: [{ name: "other.paged", type: "" }],
        target: { kind: "page", pageId: "p" },
        needsSave: false,
        role: "editor",
        importer: () => null,
        canPlace: true,
        canOpen: offered(),
      });
    expect(resolve().intent).toBe("replace-document");
    await act(async () =>
      m.registries.features.deny?.(permissionDenials({ open: false }).denials),
    );
    expect(resolve()).toMatchObject({
      intent: "reject",
      reason: "This editor does not open files.",
    });
    // The executor asks too: a drop that resolved before the denial lands
    // after it, and opens nothing.
    const warnings: string[] = [];
    const docBefore = m.paged.document.handle;
    await dropFileAs(
      m.paged,
      new File([new Uint8Array([80, 75, 3, 4])], "other.paged"),
      { clientX: 10, clientY: 10 },
      {
        intent: "replace-document",
        label: "Open other.paged",
        reason: null,
        provisional: false,
      },
      { setStatus: () => {}, pushWarning: (w) => void warnings.push(w) },
    );
    expect(warnings).toEqual(["This editor does not open files."]);
    expect(m.paged.document.handle).toBe(docBefore);
    m.unmount();
  });

  test("DL-R07 (part) — permissions the editor does not know cannot enlarge it: ignored and reported", async () => {
    const m = await mountShell([]);
    // The profile switched export off as a feature.
    await act(async () =>
      m.registries.features.disable(`command:${EXPORT_PDF_COMMAND}`),
    );
    const offeredNow = () =>
      COMMAND_IDS.filter((id: string) =>
        m.registries.features.isEnabled(id as `command:${string}`),
      );
    const before = offeredNow();
    const { denials, diagnostics } = permissionDenials({
      export: true,
      everything: true,
      "template.author": true,
      open: "yes",
    });
    expect(denials).toEqual([]);
    expect(diagnostics.map((d) => [d.code, d.scope, d.detail])).toEqual([
      ["unknownPermission", "host", { permission: "everything" }],
      ["unknownPermission", "host", { permission: "template.author" }],
      ["unknownPermission", "host", { permission: "open" }],
    ]);
    await act(async () => m.registries.features.deny?.(denials));
    expect(offeredNow()).toEqual(before);
    expect(m.registries.features.allows("command", EXPORT_PDF_COMMAND)).toBe(
      false,
    );
    m.unmount();
  });
});

describe("checking an embedded editor's permissions", () => {
  test("DL-14.10 — a misspelt profile with no role override mounts nothing; corrected, an editable field fills while a locked frame move and an unauthorized export are refused", async () => {
    Object.defineProperty(globalThis, "crossOriginIsolated", {
      value: true,
      configurable: true,
    });
    // Misspelt, no role given: refused before anything mounts, with the
    // correction for the integrator.
    const element = document.createElement("div");
    const refused = await createEditor(element, {
      profile: "template-fil",
      permissions: { export: false },
    }).catch((e: unknown) => e);
    expect(refused).toMatchObject({
      name: "EditorError",
      code: "unknownProfile",
    });
    expect((refused as Error).message).toContain("template-fill");
    expect(element.childElementCount).toBe(0);

    // Corrected: the preset resolves, and its role is the preset's own.
    expect(() =>
      assertProfileResolves({ extends: "template-fill" }),
    ).not.toThrow();
    const { profile } = resolveProfile({ extends: "template-fill" }, PRESETS);
    expect(profile.role).toBe("filler");

    // Mounted as the corrected editor is: the preset's role and features,
    // the host's permissions as denials (use-host-wiring).
    const { bytes, logoId } = await template([{ name: "name", maxLength: 24 }]);
    const m = await mountShell([], {
      bytes,
      role: profile.role,
      features: profile.features,
    });
    await act(async () =>
      m.registries.features.deny?.(
        permissionDenials({ export: false }).denials,
      ),
    );
    // An editable field succeeds.
    const set = await m.client.setTemplateFields([
      { name: "name", value: { kind: "text", text: "Ada Lovelace" } },
    ]);
    expect(set.ok).toBe(true);
    // Moving the locked frame is refused by the engine: the filler's role
    // permits named fields only.
    const move = await m.client.mutate({
      op: "moveFrame",
      args: { frameId: logoId, transform: [1, 0, 0, 1, 40, 40] },
    } as never);
    expect(move).toMatchObject({
      kind: "mutationFailed",
      payload: {
        error: { kind: "notPermitted", details: { permission: "item.move" } },
      },
    });
    // The same move as the template's author is allowed: the refusal is
    // the role's, not a missing frame.
    await m.client.setSessionPolicy({ role: "author", overrides: [] });
    const authored = await m.client.mutate({
      op: "moveFrame",
      args: { frameId: logoId, transform: [1, 0, 0, 1, 40, 40] },
    } as never);
    expect(authored.kind).not.toBe("mutationFailed");
    await m.client.setSessionPolicy({ role: "filler", overrides: [] });
    // The export is refused at the command and at the API.
    const ran: string[] = [];
    const watching = m.registries.commands.observe((e) => {
      if (e.phase === "started") ran.push(e.invocation.id);
    });
    await act(async () => {
      await m.registries.commands.invoke(EXPORT_PDF_COMMAND);
    });
    expect(ran).toEqual([]);
    expect(() =>
      assertPermitted(m.registries.commands, EXPORT_PDF_COMMAND, "exportPdf"),
    ).toThrow(expect.objectContaining({ code: "notPermitted" }));
    watching.dispose();
    m.unmount();
  });
});

describe("what a permission withholds", () => {
  test("export covers every export command the editor registers, and nothing that only edits", () => {
    const commands = COMMAND_IDS;
    const matches = (patterns: readonly string[], id: string) =>
      patterns.some((p) =>
        new RegExp(
          `^${p
            .split("*")
            .map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
            .join(".*")}$`,
        ).test(id),
      );
    const exports = commands.filter((id: string) =>
      /\.(export|assetExport)|exportPdf|saveAsIdml/i.test(id),
    );
    expect(exports.length).toBeGreaterThan(10);
    for (const id of exports)
      expect([id, matches(PERMISSIONS.export, id)]).toEqual([id, true]);
    for (const id of [
      "command:paged.object.delete",
      "command:paged.edit.undo",
      "command:paged.insert.placeImage",
    ])
      expect(matches(PERMISSIONS.export, id)).toBe(false);
    for (const id of [
      "command:paged.file.openIdml",
      "command:paged.file.openRecent",
    ])
      expect(matches(PERMISSIONS.open, id)).toBe(true);
    expect(matches(PERMISSIONS.place, "command:paged.insert.placeImage")).toBe(
      true,
    );
  });
});
