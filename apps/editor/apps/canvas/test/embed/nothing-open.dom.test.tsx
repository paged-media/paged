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

// Before the host's document is there (editor ADR 274, amendment of
// 2026-12-30, item 9): the start screen offers New, Open, the recent files
// and the samples only to somebody who may open a file here; the form says
// nothing about fields it has not read; Submit and Save wait.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";
import {
  createEditorScope,
  setApplication,
  useCanvasClient,
  useEditorScope,
  useRegistries,
} from "@paged-media/shell";

import "../../src/app/strings";
import type { EditorInstance } from "../../src/app/instance";
import { useHostWiring } from "../../src/app/integration/use-host-wiring";
import { createEditorInstance } from "../../src/app/mount";
import {
  buildAppCommands,
  type AppCommandHandlers,
} from "../../src/commands/app";
import {
  hostPermissions,
  type EditorPermissions,
} from "../../src/embed/permissions";
import { EmptyCanvas } from "../../src/panels/canvas/empty-canvas";
import { TemplateFormPanel } from "../../src/panels/data/template/form-panel";
import { mountPanel, unmountAll } from "../panels/harness";

afterEach(unmountAll);

const doors = (root: ParentNode) =>
  ["[data-empty-new]", "[data-empty-open]", "[data-empty-formats]"].map(
    (sel) => root.querySelector(sel) !== null,
  );

describe("the canvas with nothing open", () => {
  /** The canvas of an embedded editor of this preset, wired as
   *  `createEditor` wires its host's permissions. */
  const mount = async (preset: string, permissions?: EditorPermissions) => {
    const { denials } = createEditorInstance({ profile: preset, permissions });
    function Embedded() {
      const registries = useRegistries();
      useHostWiring(
        { actions: {}, scope: useEditorScope(), denials } as never,
        registries as never,
      );
      return <EmptyCanvas />;
    }
    const h = await mountPanel(Embedded, {
      id: "test.empty",
      document: "none",
    });
    expect(h.root.textContent).toContain("No document is open");
    return h.root;
  };

  test("offers New and Open where somebody edits documents", async () => {
    expect(doors(await mount("full"))).toEqual([true, true, true]);
  });

  test("offers a customer and a reader no other document", async () => {
    for (const preset of ["template-fill", "form", "viewer"]) {
      const root = await mount(preset);
      expect(doors(root)).toEqual([false, false, false]);
      expect(root.querySelector("button")).toBeNull();
      unmountAll();
    }
  });

  test("offers what the host allows, and nothing it withholds", async () => {
    expect(doors(await mount("template-fill", { open: true }))).toEqual([
      true,
      true,
      true,
    ]);
    unmountAll();
    expect(doors(await mount("full", { open: false }))).toEqual([
      false,
      false,
      false,
    ]);
  });
});

test("an application with files of its own has its own start screen", async () => {
  const scope = createEditorScope();
  setApplication(scope, { id: "letters", documentKind: "test.letter" });
  const h = await mountPanel(EmptyCanvas, {
    id: "test.empty",
    document: "none",
    scope,
  });
  expect(h.root.querySelector("[data-application-start]")).not.toBeNull();
  expect(doors(h.root)).toEqual([false, false, false]);
});

describe("the host's permissions in a customer's preset", () => {
  test("open is withheld unless it is allowed; the others stay as the host set them", () => {
    const of = (chain: string[], permissions?: unknown) =>
      hostPermissions(chain, permissions);
    expect(of(["full", "viewer"])).toEqual({ open: false });
    expect(of(["full", "form"], { export: false })).toEqual({
      export: false,
      open: false,
    });
    expect(of(["full", "form"], { open: true })).toEqual({ open: true });
    expect(of(["full", "form"], "no")).toEqual({ open: false });
    expect(of(["full"], { place: false })).toEqual({ place: false });
    expect(of(["full"])).toBeUndefined();
  });

  test("the page's own editor opens documents in every preset", () => {
    expect(
      createEditorInstance({ profile: "form", ownsPage: true }).denials,
    ).toEqual([]);
  });
});

let submitted = 0;

/** The form, in an editor whose host gave it a Submit. */
function FormWithHost() {
  const client = useCanvasClient();
  const scope = useEditorScope();
  const registries = useRegistries();
  useHostWiring(
    {
      actions: { submit: () => void submitted++ },
      scope,
      denials: [],
    } as unknown as EditorInstance,
    registries as never,
    client,
  );
  return <TemplateFormPanel />;
}

const SUBMIT = "paged.host.submit";
const SAVE = "paged.file.savePaged";

describe("the form and its buttons", () => {
  const mount = async (document: "none" | "blank") => {
    const h = await mountPanel(FormWithHost, {
      id: "paged.template.form",
      document,
    });
    let saved = 0;
    await h.act(() => {
      for (const command of buildAppCommands({
        savePaged: () => void saved++,
      } as Partial<AppCommandHandlers> as AppCommandHandlers))
        if (command.id === SAVE) h.registries.commands.register(command);
    });
    return { h, saves: () => saved };
  };

  test("while no document is open the form claims nothing about its fields, and Submit and Save wait", async () => {
    covers("panel:paged.template.form");
    submitted = 0;
    const { h, saves } = await mount("none");
    expect(h.root.querySelector("[data-template-form-empty]")).toBeNull();
    expect(h.root.textContent).not.toContain("no fields");
    const { commands } = h.registries;
    expect(commands.applicability!(SUBMIT)).toEqual({
      state: "disabled",
      reason: "The document is not open yet",
    });
    expect(commands.applicability!(SAVE).state).toBe("disabled");
    await h.act(async () => {
      await commands.invoke(SUBMIT);
      await commands.invoke(SAVE);
    });
    expect([submitted, saves()]).toEqual([0, 0]);
  });

  test("a document without fields says so, and both are offered", async () => {
    const { h } = await mount("blank");
    expect(h.root.textContent).toContain("no fields");
    const { commands } = h.registries;
    expect(commands.applicability!(SUBMIT)).toEqual({ state: "here" });
    expect(commands.applicability!(SAVE)).toEqual({ state: "here" });
  });
});
