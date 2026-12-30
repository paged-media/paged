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

// The rail of an editor that fills in or looks at a document (editor ADR
// 274, amendment of 2026-12-30): All tools and Settings each go by a
// `chrome:` feature, and a rail rules off nothing it does not draw.

import { act, cleanup, render } from "@testing-library/react";
import { useEffect, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import {
  RailSettings,
  useRailSettingsShown,
} from "../../../src/chrome/rail/RailSettings";
import { ToolRail } from "../../../src/chrome/rail/ToolRail";
import {
  DEFAULT_TOOLS,
  type ToolContribution,
} from "../../../src/registries/tool";
import { SETTINGS_COMMAND } from "../../../src/settings/settings-command";
import { EditContextStackProvider } from "../../../src/state/edit-context-stack";
import {
  RegistriesProvider,
  useRegistries,
  type ShellRegistries,
} from "../../../src/state/registries-context";
import { ToolProvider } from "../../../src/state/tool-context";
import { ToolSettingsProvider } from "../../../src/state/tool-settings-context";

const TOOLS: ToolContribution[] = [
  ...DEFAULT_TOOLS,
  ...["one", "two"].map((name): ToolContribution => ({
    id: `t.${name}`,
    title: name,
    icon: "tool-rectangle",
    group: `t.${name}`,
    section: "drawType",
    isGroupDefault: true,
  })),
];

let registries: ShellRegistries | null = null;

function Grab() {
  const r = useRegistries();
  useEffect(() => {
    registries = r;
  });
  return null;
}

function Rail({ foot, height }: { foot?: ReactNode; height?: number }) {
  const settings = useRailSettingsShown();
  return (
    <ToolRail
      foot={foot}
      footEnd={settings ? <RailSettings /> : null}
      height={height}
    />
  );
}

function mount(props: { foot?: ReactNode; height?: number } = {}) {
  const view = render(
    <RegistriesProvider getEditor={() => null}>
      <ToolSettingsProvider>
        <ToolProvider>
          <EditContextStackProvider>
            <Grab />
            <Rail {...props} />
          </EditContextStackProvider>
        </ToolProvider>
      </ToolSettingsProvider>
    </RegistriesProvider>,
  );
  act(() => {
    for (const t of TOOLS) registries!.tools.register(t);
    registries!.commands.register({
      id: SETTINGS_COMMAND,
      title: "Settings…",
      category: "Edit",
      handler: () => {},
    });
  });
  return view;
}

const allTools = () => document.querySelector("[data-all-tools-open]");
const settings = () => document.querySelector("[data-rail-settings]");
const slots = () => document.querySelectorAll("[data-tool-slot]").length;
/** The toolbars of the rail: the tools, and the foot when there is one. */
const toolbars = () =>
  document.querySelectorAll('[data-tool-rail] [role="toolbar"]').length;

beforeEach(() => {
  localStorage.clear();
  registries = null;
});
afterEach(cleanup);

describe("the rail's chrome features", () => {
  test("All tools and Settings end the rail until a feature removes them, each on its own", () => {
    mount();
    expect(allTools()).not.toBeNull();
    expect(settings()).not.toBeNull();

    act(() => registries!.features.disable("chrome:all-tools"));
    expect(allTools()).toBeNull();
    expect(settings()).not.toBeNull();

    act(() => registries!.features.disable("chrome:settings"));
    expect(settings()).toBeNull();

    // A host switches one on again.
    act(() => registries!.features.enable("chrome:all-tools"));
    expect(allTools()).not.toBeNull();
    expect(settings()).toBeNull();
  });

  test("a rail with nothing under its tools has no foot, so no divider around nothing", () => {
    mount();
    expect(toolbars()).toBe(2);
    act(() => registries!.features.disable("chrome:settings"));
    expect(toolbars()).toBe(1);
    // The tools have the whole rail.
    expect(
      document.querySelector<HTMLElement>("[data-tool-rail]")!.style
        .gridTemplateRows,
    ).toBe("minmax(0, 1fr)");
  });

  test("without All tools a short rail keeps every tool: nothing else would list it", () => {
    mount({ height: 60 });
    const all = TOOLS.length;
    expect(slots()).toBeLessThan(all);
    act(() => registries!.features.disable("chrome:all-tools"));
    expect(slots()).toBe(all);
  });
});
