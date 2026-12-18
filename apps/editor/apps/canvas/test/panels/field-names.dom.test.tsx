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

// Field labels across open inspectors (Direct Layout DL-11.03; the panel
// kit's FieldScope, wired by the shell's PanelHost): a label two open
// panels repeat names each field with its panel, so a screen reader can
// tell them apart, and the visible label focuses only the control it
// names.

import { afterEach, describe, expect, test } from "bun:test";
import { act, fireEvent, within } from "@testing-library/react";
import { covers } from "@paged-media/test-kit";
import { PanelHost } from "@paged-media/shell";

import { BUILT_IN_PANELS } from "../../src/panels/built-in-panels";
import { richScene } from "./fixtures";
import { mountPanel, unmountAll } from "./harness";

afterEach(unmountAll);

const PARAGRAPH = "paged.paragraph";
const STYLE_OPTIONS = "paged.style-options";
const contribution = (id: string) => BUILT_IN_PANELS.find((p) => p.id === id)!;

/** Two inspectors open side by side, as two dock groups hold them. */
function TwoInspectors() {
  return (
    <>
      <div data-dock-group="left">
        <PanelHost id={PARAGRAPH} />
      </div>
      <div data-dock-group="right">
        <PanelHost id={STYLE_OPTIONS} />
      </div>
    </>
  );
}

const host = (id: string) =>
  document.querySelector<HTMLElement>(`[data-panel-host="${id}"]`)!;
const input = (id: string, path: string) =>
  host(id).querySelector<HTMLInputElement>(
    `[data-property-field="${path}"] input`,
  )!;

describe("Field labels", () => {
  test("DL-11.03 — two open inspectors name their Space before and after fields apart; the Name label focuses only the style name", async () => {
    covers("panel:paged.paragraph");
    covers("panel:paged.style-options");
    const h = await mountPanel(TwoInspectors, {
      id: "test.two-inspectors",
      scene: richScene,
      registries: (r) => {
        r.panels.register(contribution(PARAGRAPH));
        r.panels.register(contribution(STYLE_OPTIONS));
      },
    });
    await h.caret(h.scene.storyId, 2);
    const paragraph = within(host(PARAGRAPH));
    const styleOptions = within(host(STYLE_OPTIONS));
    // Paragraph has a Space before and a Space after beside its alignment
    // and again in its Span columns section, as Style Options' spacing and
    // span sections do.
    await h.click(paragraph.getByRole("button", { name: "Span columns" }));
    const pairs = [
      [
        "Space before",
        "paragraphSpanColumnMinSpaceBefore",
        "paragraphSpaceBefore",
      ],
      ["Space before", "paragraphSpaceBefore", "paragraphSpaceBefore"],
      [
        "Space after",
        "paragraphSpanColumnMinSpaceAfter",
        "paragraphSpaceAfter",
      ],
      ["Space after", "paragraphSpaceAfter", "paragraphSpaceAfter"],
    ] as const;
    // A screen reader hears which inspector each field is in.
    for (const [label, inParagraph, inStyle] of pairs) {
      expect(
        paragraph
          .getAllByRole("spinbutton", { name: `${label} Paragraph` })
          .includes(input(PARAGRAPH, inParagraph)),
      ).toBe(true);
      expect(
        styleOptions
          .getAllByRole("spinbutton", { name: `${label} Style options` })
          .includes(input(STYLE_OPTIONS, inStyle)),
      ).toBe(true);
      // Neither panel's field takes the other's name.
      expect(
        paragraph.queryAllByRole("spinbutton", {
          name: `${label} Style options`,
        }),
      ).toEqual([]);
      expect(
        styleOptions.queryAllByRole("spinbutton", {
          name: `${label} Paragraph`,
        }),
      ).toEqual([]);
    }
    // The visible label focuses the style name input, and nothing else.
    const name = input(STYLE_OPTIONS, "name");
    await act(async () => {
      fireEvent.click(styleOptions.getByText("Name"));
    });
    expect(document.activeElement).toBe(name);
    expect(name.value).toBe("Heading");
    expect(h.mutations()).toEqual([]);
  });
});
