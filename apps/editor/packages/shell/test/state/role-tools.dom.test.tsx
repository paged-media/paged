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

// Which tools a session's role is offered (state/role-tools.ts; editor ADR
// 274, amendment of 2026-12-30). Who fills a template in has no Pen and no
// Rectangle at any door, unless the template's author lets them add objects;
// an editor keeps every tool; a module's own tools stay the module's.

import { act, cleanup, render } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import type { CanvasClient, Role } from "@paged-media/client";

import { ObjectModelProvider } from "../../src/catalog/object-model";
import type { ShellObjectModelHost } from "../../src/catalog/object-model-types";
import { ToolRail } from "../../src/chrome/rail/ToolRail";
import type { ToolContribution } from "../../src/registries/tool";
import { CanvasClientProvider } from "../../src/state/canvas-client-context";
import { installRegistryDerivedContributions } from "../../src/state/commands/registry-derived";
import { EditContextStackProvider } from "../../src/state/edit-context-stack";
import {
  RegistriesProvider,
  useRegistries,
  type ShellRegistries,
} from "../../src/state/registries-context";
import {
  openedByTemplate,
  roleUsesTool,
  useRoleTools,
} from "../../src/state/role-tools";
import {
  SessionPolicyProvider,
  useSetSessionRole,
} from "../../src/state/session-role";
import { ToolProvider, useTool } from "../../src/state/tool-context";
import { ToolSettingsProvider } from "../../src/state/tool-settings-context";

const tool = (
  id: string,
  section: ToolContribution["section"],
  needs?: ToolContribution["needs"],
): ToolContribution => ({
  id,
  title: id,
  icon: "tool-rectangle",
  group: id,
  section,
  isGroupDefault: true,
  ...(needs ? { needs } : {}),
});

const HOST: ToolContribution[] = [
  tool("paged.tool.select", "selection"),
  tool("paged.tool.type", "drawType", "text.edit"),
  tool("paged.tool.pen", "drawType", "document.add-item"),
  tool("paged.tool.scale", "transform", "item.resize"),
  tool("paged.tool.hand", "modNav"),
  tool("paged.tool.zoom", "modNav"),
];
const HOST_IDS = new Set(HOST.map((t) => t.id));

let registries: ShellRegistries | null = null;
let hand: ReturnType<typeof useTool> | null = null;
let setRole: ((role: Role) => void) | null = null;

function Grab() {
  const r = useRegistries();
  const t = useTool();
  const s = useSetSessionRole();
  useRoleTools(HOST_IDS);
  useEffect(() => {
    registries = r;
    hand = t;
    setRole = s;
  });
  return null;
}

async function mount(role: Role, defaults: readonly string[] = []) {
  const client = {
    subscribe: () => () => {},
    setSessionPolicy: async () => {},
  } as unknown as CanvasClient;
  const model = {
    objects: {
      get: async () => ({
        kind: "value",
        value: {
          "x-paged:template": JSON.stringify({ v: 1, data: { defaults } }),
        },
      }),
    },
  } as unknown as ShellObjectModelHost;
  render(
    <CanvasClientProvider client={client}>
      <SessionPolicyProvider policy={{ role }}>
        <RegistriesProvider getEditor={() => null}>
          <ToolSettingsProvider>
            <ToolProvider>
              <EditContextStackProvider>
                <ObjectModelProvider host={model}>
                  <Grab />
                  <ToolRail hostToolIds={HOST_IDS} />
                </ObjectModelProvider>
              </EditContextStackProvider>
            </ToolProvider>
          </ToolSettingsProvider>
        </RegistriesProvider>
      </SessionPolicyProvider>
    </CanvasClientProvider>,
  );
  await act(async () => {
    for (const t of HOST) registries!.tools.register(t);
    registries!.tools.register(tool("t.anchor", "drawType"));
    installRegistryDerivedContributions(registries!);
  });
}

const rail = () =>
  [...document.querySelectorAll("[data-tool-slot]")]
    .map((el) => el.getAttribute("data-tool"))
    .sort();
const offered = (id: string) =>
  registries!.commands.offered?.(`paged.tool.activate.${id}`) !== false;

const FILLS = [
  "paged.tool.hand",
  "paged.tool.select",
  "paged.tool.type",
  "paged.tool.zoom",
];
const EVERY = [...HOST_IDS, "t.anchor"].sort();

beforeEach(() => {
  localStorage.clear();
  registries = null;
});
afterEach(cleanup);

describe("the tools a role is offered", () => {
  test("a filler's rail and keys have the tools that fill a template in", async () => {
    await mount("filler");
    expect(rail()).toEqual(FILLS);
    expect(offered("paged.tool.pen")).toBe(false);
    expect(offered("t.anchor")).toBe(false);
    expect(offered("paged.tool.type")).toBe(true);
  });

  test("a template that lets everybody add objects brings the drawing tools back", async () => {
    await mount("filler", ["document.add-item"]);
    expect(rail()).toEqual([...FILLS, "paged.tool.pen", "t.anchor"].sort());
    expect(offered("paged.tool.pen")).toBe(true);
  });

  test("an editor keeps every tool, and a session that becomes a filler puts the Pen down", async () => {
    await mount("editor");
    expect(rail()).toEqual(EVERY);
    act(() => hand!.setBaseTool("paged.tool.pen"));
    await act(async () => setRole!("filler"));
    expect(hand!.effectiveTool).toBe("paged.tool.select");
    expect(rail()).toEqual(FILLS);
    await act(async () => setRole!("editor"));
    expect(rail()).toEqual(EVERY);
  });

  test("a tool held for a moment brings no slot with it", async () => {
    await mount("filler");
    act(() => hand!.pushOverride("paged.tool.scale"));
    expect(rail()).toEqual(FILLS);
  });
});

test("a module's own tools are the module's; a viewer has the ones you look with", () => {
  const brush = { section: "drawType" } as const;
  const here = { host: false, claimed: true };
  expect(roleUsesTool("filler", brush, [], here)).toBe(true);
  expect(roleUsesTool("filler", brush, [], { ...here, claimed: false })).toBe(
    false,
  );
  const host = { host: true, claimed: false };
  const type = { section: "drawType", needs: "text.edit" } as const;
  expect(roleUsesTool("filler", type, [], host)).toBe(true);
  expect(roleUsesTool("viewer", type, [], host)).toBe(false);
  expect(roleUsesTool("viewer", { section: "modNav" }, [], host)).toBe(true);
});

test("a template's label opens what its author set and nothing when it cannot be read", () => {
  const label = (raw: unknown) => ({ "x-paged:template": raw });
  expect(
    openedByTemplate(
      label(JSON.stringify({ v: 1, data: { defaults: ["document.pages"] } })),
    ),
  ).toEqual(["document.pages"]);
  for (const bad of [null, {}, label("{"), label("[]"), label(7)])
    expect(openedByTemplate(bad)).toEqual([]);
});
