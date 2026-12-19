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

// The Paragraph section (Direct Layout 17.11), as the Paragraph panel and
// the Properties inspector host it: the style and the alignment lead, the
// indents and the spacing are open, every other section says in its heading
// what it holds (mixed keeps stay visible there), the pin keeps the open
// fields on the control bar, and "Check breaks" opens the Typography
// debugger. Over the real engine.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";
import { barPinsOf, getViewToggle, type BarPin } from "@paged-media/shell";

import { ParagraphPanel } from "../../src/panels/type/paragraph-panel";
import { textScene, type TextScene } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { choosePanelMenu } from "./support/panel-menu";

afterEach(unmountAll);

type H = PanelHarness<TextScene>;

const mount = () =>
  mountPanel(ParagraphPanel, { id: "paged.paragraph", scene: textScene });

/** A caret's address in the story: "Hello world" is the first paragraph,
 *  "Second paragraph" starts at 12. */
const at = (h: H, offset: number) =>
  `storyRange:${h.scene.storyId}@${offset}..${offset}`;

const value = async (h: H, offset: number, path: string) =>
  ((await h.get(at(h, offset), path)) as { value: unknown } | null)?.value;

const keepSummary = (h: H) =>
  h.root.querySelector('[data-section="Keep options"] [data-section-summary]')
    ?.textContent ?? "";

describe("Paragraph section", () => {
  test("DL-17.11 — two paragraphs with different keeps take Space after 12 pt together and keep their own keeps", async () => {
    covers("panel:paged.paragraph");
    const h = await mount();
    // Different keep settings: the first keeps with the next 2 lines, the
    // second keeps its lines together.
    await h.mutate({
      op: "set",
      args: {
        address: at(h, 2),
        path: "paragraphKeepWithNext",
        value: { type: "length", value: 2 },
      },
    } as never);
    await h.mutate({
      op: "set",
      args: {
        address: at(h, 14),
        path: "paragraphKeepLinesTogether",
        value: { type: "bool", value: true },
      },
    } as never);
    const keeps = async () => ({
      first: [
        await value(h, 2, "paragraphKeepWithNext"),
        await value(h, 2, "paragraphKeepLinesTogether"),
      ],
      second: [
        await value(h, 14, "paragraphKeepWithNext"),
        await value(h, 14, "paragraphKeepLinesTogether"),
      ],
    });
    const before = await keeps();
    expect(before.first[0]).toBe(2);
    expect(before.second[1]).toBe(true);

    // Both paragraphs selected: the closed keep summary says they differ.
    await h.selectText(h.scene.storyId, 0, 20);
    expect(keepSummary(h)).toContain("Mixed");

    const from = h.mark();
    await h.typeInto("paragraphSpaceAfter", "12");
    const sent = h.mutations(from) as unknown as Array<{
      op: string;
      args: { path: string; value: { value: unknown } };
    }>;
    expect(sent).toHaveLength(1);
    expect(sent[0]!.args.path).toBe("paragraphSpaceAfter");

    // Both show the new spacing…
    expect(await value(h, 2, "paragraphSpaceAfter")).toBe(12);
    expect(await value(h, 14, "paragraphSpaceAfter")).toBe(12);
    expect(
      h.field("paragraphSpaceAfter").getAttribute("data-binding-state"),
    ).toBe("value");
    expect(h.field("paragraphSpaceAfter").querySelector("input")!.value).toBe(
      "12 pt",
    );
    // …and each keeps its own keeps, still told apart in the summary.
    expect(await keeps()).toEqual(before);
    expect(keepSummary(h)).toContain("Mixed");
  });

  test("the alignment leads, then the indents and the spacing, open; the rest is closed", async () => {
    covers("panel:paged.paragraph");
    const h = await mount();
    await h.caret(h.scene.storyId, 2);
    const order = [
      ...h.root.querySelectorAll<HTMLElement>("[data-property-field]"),
    ].map((e) => e.getAttribute("data-property-field"));
    const i = (p: string) => order.indexOf(p);
    expect(i("paragraphJustification")).toBeLessThan(i("paragraphLeftIndent"));
    expect(i("paragraphRightIndent")).toBeLessThan(i("paragraphSpaceBefore"));
    expect(i("paragraphSpaceAfter")).toBeLessThan(i("paragraphKeepWithNext"));
    const open = [
      ...h.root.querySelectorAll<HTMLElement>("[data-section-toggle]"),
    ].map((t) => [
      t.closest("[data-section]")!.getAttribute("data-section"),
      t.getAttribute("aria-expanded"),
    ]);
    expect(open).toEqual([
      ["Indents and spacing", "true"],
      ["Keep options", "false"],
      ["First and last line", "false"],
      ["Rules and drop caps", "false"],
      ["Span columns", "false"],
      ["Justification", "false"],
    ]);
  });

  const brief = (h: H, section: string) =>
    h.root.querySelector(
      `[data-section="${section}"] > [data-section-toggle] [data-section-brief]`,
    )?.textContent;

  test("a closed section's heading shows what is set, and lists every value as its description", async () => {
    covers("panel:paged.paragraph");
    const h = await mount();
    // No text: nothing to say.
    expect(brief(h, "Keep options")).toBeUndefined();
    await h.caret(h.scene.storyId, 2);
    expect(brief(h, "Keep options")).toBe("Off");
    expect(brief(h, "First and last line")).toBe("None");
    expect(brief(h, "Rules and drop caps")).toBe("None");
    expect(brief(h, "Span columns")).toBe("Single column");
    expect(brief(h, "Justification")).toBe("Standard");

    const set = (path: string, value: unknown) =>
      h.mutate({
        op: "set",
        args: { address: at(h, 2), path, value },
      } as never);
    await set("paragraphKeepWithNext", { type: "length", value: 2 });
    await set("paragraphKeepLinesTogether", { type: "bool", value: true });
    await h.settle();
    expect(brief(h, "Keep options")).toBe(
      "With next 2 lines · Keep lines together",
    );
    expect(keepSummary(h)).toContain("Keep with next 2 lines");
    expect(keepSummary(h)).toContain("All lines in paragraph Off");
    await h.click(h.root.querySelector('[data-toggle-switch="rule-above"]')!);
    expect(brief(h, "Rules and drop caps")).toBe("Rule above");
  });

  test("the pin keeps the open section's four fields on the control bar", async () => {
    covers("panel:paged.paragraph");
    const h = await mount();
    const pin = () =>
      h.root.querySelector<HTMLElement>('[data-section-pin="text"]');
    // No bar takes pins here: no pin.
    expect(pin()).toBeNull();
    const asked: BarPin[] = [];
    await h.act(() => {
      barPinsOf(h.scope).register((p) => void asked.push(p));
    });
    for (let i = 0; i < 20 && pin() === null; i++) await h.settle();
    expect(pin()!.getAttribute("aria-pressed")).toBe("false");
    expect(pin()!.getAttribute("aria-label")).toBe(
      "Keep Indents and spacing on the control bar",
    );
    await h.click(pin()!);
    expect(asked.map((p) => [p.context, p.control, p.label])).toEqual([
      ["text", "paragraphLeftIndent", "Left indent"],
      ["text", "paragraphRightIndent", "Right indent"],
      ["text", "paragraphSpaceBefore", "Space before"],
      ["text", "paragraphSpaceAfter", "Space after"],
    ]);
  });

  test("a low dock's align menu says the alignment and writes it", async () => {
    covers("panel:paged.paragraph");
    const h = await mount();
    await h.caret(h.scene.storyId, 2);
    const menu = () => h.root.querySelector<HTMLElement>("[data-align-menu]")!;
    expect(menu().textContent).toBe("Left");
    await h.click(menu());
    await h.click(document.querySelector('[data-align-option="RightAlign"]')!);
    expect(await value(h, 2, "paragraphJustification")).toBe("RightAlign");
    expect(menu().textContent).toBe("Right");
  });

  test("the panel's menu has Edit style and Check breaks, which need text", async () => {
    covers("panel:paged.paragraph");
    const h = await mount();
    await h.caret(h.scene.storyId, 2);
    await choosePanelMenu(h, '[data-paragraph-menu="check-breaks"]');
    expect(getViewToggle(h.scope, "typography")).toBe(true);
  });

  test("the paragraph style leads the section", async () => {
    covers("panel:paged.paragraph");
    const h = await mount();
    await h.caret(h.scene.storyId, 2);
    const row = h.root.querySelector("[data-paragraph-style-row]");
    expect(row).not.toBeNull();
    expect(
      h.root.querySelector("[data-paragraph-section]")!.firstElementChild,
    ).toBe(row);
  });

  test("the indent diagram marks the line's start and end for its direction", async () => {
    covers("panel:paged.paragraph");
    const h = await mount();
    await h.caret(h.scene.storyId, 2);
    const diagram = () => h.root.querySelector("[data-indent-diagram]")!;
    expect(diagram().getAttribute("data-indent-diagram")).toBe("ltr");
    expect(
      diagram().querySelector('[data-indent-edge="start"]')!
        .previousElementSibling,
    ).toBeNull();
    await h.mutate({
      op: "set",
      args: {
        address: at(h, 2),
        path: "paragraphDirection",
        value: { type: "text", value: "rtl" },
      },
    } as never);
    await h.settle();
    expect(diagram().getAttribute("data-indent-diagram")).toBe("rtl");
    // Right to left: the line starts on the right.
    expect(
      diagram().querySelector('[data-indent-edge="start"]')!.nextElementSibling,
    ).toBeNull();
  });

  test("Check breaks opens the Typography debugger on the story", async () => {
    covers("panel:paged.paragraph");
    const h = await mount();
    await h.caret(h.scene.storyId, 2);
    await h.click(
      h.root.querySelector('[data-cockpit-action="paragraph-check-breaks"]')!,
    );
    expect(getViewToggle(h.scope, "typography")).toBe(true);
  });
});
