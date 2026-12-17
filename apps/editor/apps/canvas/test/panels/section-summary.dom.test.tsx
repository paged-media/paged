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

// A closed section says what it holds (Direct Layout DL-11.02; the panel
// kit's SectionValue, reported by the shell's PropertyField and listed by
// the catalog's collapsible section): the heading button carries the
// expanded state, the closed heading's description lists the values, and
// reopening with Enter keeps the focus on the heading with every value
// as it was.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";
import { documentUnitStore } from "@paged-media/shell";

import { ParagraphPanel } from "../../src/panels/type/paragraph-panel";
import { richScene } from "./fixtures";
import { mountPanel, unmountAll } from "./harness";

afterEach(unmountAll);

describe("Section disclosure", () => {
  test("DL-11.02 — the closed Span columns section's summary includes Space after 12 pt; Enter reopens it, the focus stays on the heading and the values stay", async () => {
    covers("panel:paged.paragraph");
    const h = await mountPanel(ParagraphPanel, {
      id: "paged.paragraph",
      scene: richScene,
    });
    await h.act(() => documentUnitStore(h.scope).set("pt"));
    await h.caret(h.scene.storyId, 2);
    const at = `storyRange:${h.scene.storyId}@2..2`;
    const heading = h.view.getByRole("button", { name: "Span columns" });
    expect(heading.getAttribute("aria-expanded")).toBe("false");
    const region = () =>
      document.getElementById(heading.getAttribute("aria-controls")!)!;
    expect(region().hidden).toBe(true);

    // Open it and set Space after to 12 pt.
    await h.click(heading);
    expect(heading.getAttribute("aria-expanded")).toBe("true");
    expect(region().hidden).toBe(false);
    await h.typeInto("paragraphSpanColumnMinSpaceAfter", "12");
    expect(
      (
        (await h.get(at, "paragraphSpanColumnMinSpaceAfter")) as {
          value: unknown;
        }
      ).value,
    ).toBe(12);

    // Collapse it: the heading's description lists the values, Space
    // after 12 pt among them; its name stays the section's title.
    await h.click(heading);
    expect(heading.getAttribute("aria-expanded")).toBe("false");
    expect(region().hidden).toBe(true);
    const summary = document.getElementById(
      heading.getAttribute("aria-describedby")!,
    )!;
    // An unset value (Space before, the gutters) is not listed.
    expect(summary.textContent).toBe(
      "Paragraph layout Single column · Columns [Style default] · Space after 12 pt",
    );
    expect(
      h.view.getByRole("button", {
        name: "Span columns",
        description: /Space after 12 pt/,
      }),
    ).toBe(heading);

    // Reopen with Enter: the focus stays on the heading, the values stay.
    heading.focus();
    await h.act(() => h.user.keyboard("{Enter}"));
    expect(heading.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(heading);
    expect(heading.hasAttribute("aria-describedby")).toBe(false);
    const after = h
      .field("paragraphSpanColumnMinSpaceAfter")
      .querySelector("input")!;
    expect(after.value).toBe("12 pt");
    expect(
      (
        (await h.get(at, "paragraphSpanColumnMinSpaceAfter")) as {
          value: unknown;
        }
      ).value,
    ).toBe(12);
  });
});
