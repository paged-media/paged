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

// The style-manager suite shared by Paragraph, Character and Object
// Styles: one surface (style-apply.tsx over the shell's ApplyList), three
// families. Each panel's own file calls it with its family and a `tag`
// that holds that file's literal `covers("panel:<id>")`, called in every
// test next to the assertions.

import { describe, expect, test } from "bun:test";
import type { ComponentType } from "react";

import type { CollectionName, ElementId } from "@paged-media/client";
import { cockpitActionsOf } from "@paged-media/shell";

import { StyleOptionsPanel } from "../../../src/panels/styles/style-options-panel";
import { richScene, type RichScene } from "../fixtures";
import { mountPanel, type PanelHarness } from "../harness";
import { applyAction, applyItem, appliedItem, rowsByName } from "./styles";

type H = PanelHarness<RichScene>;

export interface StyleApplyCase {
  panel: ComponentType<never>;
  id: string;
  collection: CollectionName;
  /** The property the applied style is. */
  path: string;
  scope: "content" | "element";
  createOp: string;
  deleteOp: string;
  newName: string;
  /** The family's root style as the list shows it. */
  rootLabel: string;
  /** The scene's own style of this family. */
  styleOf: (s: RichScene) => string;
  /** The covers() call of the panel's file. */
  tag: () => void;
  /** The text range a text family's style is applied to (default: a
   *  caret at 8, inside "world"). */
  range?: readonly [number, number];
}

const addr = (id: ElementId) => `${id.kind}:${String(id.id)}`;

/** Put the panel's target in place: a caret (text families) or the
 *  rectangle (object styles). Returns the address the style is set on. */
async function target(c: StyleApplyCase, h: H): Promise<string> {
  if (c.scope === "content") {
    const [start, end] = c.range ?? [8, 8];
    await h.selectText(h.scene.storyId, start, end);
    // A caret names its paragraph, the first (extensions ADR 1115).
    const paragraph = start === end ? "#0" : "";
    return `storyRange:${h.scene.storyId}@${start}..${end}${paragraph}`;
  }
  await h.select([h.scene.rect]);
  return addr(h.scene.rect);
}

export function styleApplySuite(c: StyleApplyCase): void {
  const mount = () => mountPanel(c.panel, { id: c.id, scene: richScene });

  describe(`${c.id}: states`, () => {
    test("no document: an empty list, nothing to apply or delete", async () => {
      c.tag();
      const h = await mountPanel(c.panel, { id: c.id, document: "none" });
      expect(h.root.querySelectorAll("[data-apply-item]")).toHaveLength(0);
      // Delete is left out, never shown disabled (ADR 1248, DL-D6).
      expect(h.root.querySelector('[data-apply-action="delete"]')).toBeNull();
      expect(h.engine.errors).toEqual([]);
    });

    test("nothing selected: the styles are listed by display name, none can be applied", async () => {
      c.tag();
      const h = await mount();
      const rows = [
        ...h.root.querySelectorAll<HTMLButtonElement>("[data-apply-item]"),
      ];
      const labels = rows.map((r) => r.textContent ?? "");
      expect(labels).toContain(c.rootLabel);
      expect(labels.some((l) => l.startsWith("$ID/"))).toBe(false);
      for (const row of rows) expect(row.disabled).toBe(true);
      expect(applyAction(h, "new").disabled).toBe(false);
      expect(h.root.querySelector('[data-apply-action="delete"]')).toBeNull();
    });

    test("with a target: the rows apply, and the applied style is marked", async () => {
      c.tag();
      const h = await mount();
      const address = await target(c, h);
      expect(applyItem(h, c.styleOf(h.scene)).disabled).toBe(false);
      const applied = (await h.get(address, c.path)) as {
        value?: string;
      } | null;
      expect(appliedItem(h)).toBe(applied?.value || null);
    });
  });

  describe(`${c.id}: controls`, () => {
    test("a style row applies the style: one set on the target, read back, marked applied", async () => {
      c.tag();
      const h = await mount();
      const address = await target(c, h);
      const style = c.styleOf(h.scene);
      const from = h.mark();
      await h.click(applyItem(h, style));
      expect(h.mutations(from)).toEqual([
        {
          op: "set",
          args: {
            address,
            path: c.path,
            value: { type: "text", value: style },
          },
        },
      ] as never);
      expect(await h.get(address, c.path)).toEqual({
        type: "text",
        value: style,
      });
      expect(appliedItem(h)).toBe(style);
    });

    test("the search narrows the list to the styles it matches", async () => {
      c.tag();
      const h = await mount();
      const style = c.styleOf(h.scene);
      const name = applyItem(h, style).textContent ?? "";
      const search = h.root.querySelector<HTMLInputElement>(
        "[data-style-search]",
      )!;
      const rows = () =>
        [...h.root.querySelectorAll<HTMLElement>("[data-apply-item]")].map(
          (r) => r.getAttribute("data-apply-item"),
        );
      await h.user.type(search, name);
      await h.settle();
      expect(rows()).toContain(style);
      await h.user.clear(search);
      await h.user.type(search, "zzqx");
      await h.settle();
      expect(rows()).toEqual([]);
      expect(h.root.querySelector("[data-style-search-empty]")).not.toBeNull();
    });

    test("one undo takes the applied style back", async () => {
      c.tag();
      const h = await mount();
      const address = await target(c, h);
      const before = await h.get(address, c.path);
      await h.click(applyItem(h, c.styleOf(h.scene)));
      await h.act(() => h.client.undo());
      expect(await h.get(address, c.path)).toEqual(before);
    });

    test("New creates a style with the family's default name and lists it", async () => {
      c.tag();
      const h = await mount();
      const from = h.mark();
      await h.click(applyAction(h, "new"));
      expect(h.mutations(from)).toEqual([
        { op: c.createOp, args: { name: c.newName } },
      ] as never);
      const rows = await rowsByName(h, c.collection);
      const created = rows.get(c.newName);
      expect(created).toBeDefined();
      expect(applyItem(h, created!).textContent).toContain(c.newName);
    });

    test("Delete removes the applied style from the document and the list", async () => {
      c.tag();
      const h = await mount();
      await target(c, h);
      const style = c.styleOf(h.scene);
      await h.click(applyItem(h, style));
      const from = h.mark();
      await h.click(applyAction(h, "delete"));
      expect(h.mutations(from)).toEqual([
        { op: c.deleteOp, args: { styleId: style } },
      ] as never);
      const rows = await rowsByName(h, c.collection);
      expect([...rows.values()]).not.toContain(style);
      expect(
        h.root.querySelector(`[data-apply-item="${CSS.escape(style)}"]`),
      ).toBeNull();
    });

    test("no disabled seams: no Redefine, no Clear override, no applied-style select", async () => {
      c.tag();
      const h = await mount();
      await target(c, h);
      for (const action of ["redefine", "clear-override"])
        expect(
          h.root.querySelector(`[data-apply-action="${action}"]`),
        ).toBeNull();
      expect(h.root.querySelector("[data-apply-select]")).toBeNull();
      expect(
        h.root.querySelector("button[disabled][data-apply-action]"),
      ).toBeNull();
    });

    test("Style Options… brings up the Style Options panel on the applied style", async () => {
      c.tag();
      const h = await mount();
      await target(c, h);
      const style = c.styleOf(h.scene);
      await h.click(applyItem(h, style));
      const button = h.root.querySelector<HTMLButtonElement>(
        '[data-cockpit-action$="-options"]',
      )!;
      expect(button.disabled).toBe(false);
      // The cockpit opens registered panels only; the app registers it.
      h.registries.panels.register({
        id: "paged.style-options",
        title: "Style Options",
        component: StyleOptionsPanel,
      });
      await h.click(button);
      expect(cockpitActionsOf(h.scope).activeTab?.()).toBe(
        "paged.style-options",
      );
      const options = await mountPanel(StyleOptionsPanel, {
        id: "paged.style-options",
        scene: richScene,
        scope: h.scope,
      });
      expect(
        options.root
          .querySelector("[data-style-options-panel]")
          ?.getAttribute("data-style-target"),
      ).toContain(style);
    });
  });
}
