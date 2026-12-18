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

// The shared controls of the Direct Layout brief's chapter 11 that track
// FC-2 finished, each proven in a real panel over the real engine (the
// panel harness): the study's acceptance test is the test, and its title
// claims the study (editor ADR 1249).

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";

import { PropertiesPanel } from "../../src/panels/inspector/properties-panel";
import { imageScene, type ImageScene } from "./support/frames";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";

beforeEach(() => localStorage.clear());
afterEach(() => {
  unmountAll();
  localStorage.clear();
});

describe("Find a setting (DL-11.24)", () => {
  const search = (h: PanelHarness<unknown>) =>
    h.root.querySelector<HTMLInputElement>("[data-inspector-search-input]")!;
  /** Each section shown, with whether it is open. */
  const layout = (h: PanelHarness<unknown>) =>
    [...h.root.querySelectorAll<HTMLElement>("[data-inspector-section]")]
      .filter((s) => !s.hidden)
      .map(
        (s) =>
          `${s.getAttribute("data-inspector-section")}:${s.getAttribute("data-section-open")}`,
      );
  const matched = (h: PanelHarness<unknown>) =>
    [...h.root.querySelectorAll("[data-search-match]")].map((s) =>
      s.getAttribute("data-inspector-section"),
    );

  test("DL-11.24 — a query typed for the text is dropped when the selection becomes a picture: no character result shows under it, and clearing a picture query restores its sections as they were", async () => {
    covers("panel:paged.properties");
    const h = (await mountPanel(PropertiesPanel, {
      id: "paged.properties",
      scene: imageScene,
    })) as PanelHarness<ImageScene>;
    // The picture's sections as the user left them.
    await h.select([h.scene.imageFrame]);
    const picture = layout(h);
    expect(picture.length).toBeGreaterThan(1);

    // Text: a query typed key by key finds Character's leading.
    await h.select([h.scene.textFrame]);
    await h.caret(h.scene.storyId, 2);
    await h.user.type(search(h), "leading");
    expect(matched(h)).toContain("character");
    expect(h.root.querySelector("[data-search-hit]")).not.toBeNull();

    // The selection becomes the picture before anything else happens.
    await h.leaveText();
    await h.select([h.scene.imageFrame]);
    expect(
      h.root
        .querySelector("[data-properties-panel]")
        ?.getAttribute("data-inspector-kind"),
    ).toBe("image");
    // The text's query is gone with its scope: nothing answers it here.
    expect(search(h).value).toBe("");
    expect(matched(h)).toEqual([]);
    expect(h.root.querySelector("[data-search-hit]")).toBeNull();
    expect(h.root.querySelector("[data-inspector-no-match]")).toBeNull();
    expect(h.root.querySelector('[data-inspector-section="character"]')).toBe(
      null,
    );
    expect(layout(h)).toEqual(picture);

    // A query of the picture's own opens its section for as long as it
    // lasts; clearing it restores the sections as they were.
    await h.user.type(search(h), "fitting");
    expect(matched(h)).toContain("fitting");
    expect(layout(h).length).toBeLessThan(picture.length);
    await h.click(
      h.root.querySelector<HTMLElement>("[data-inspector-search-clear]")!,
    );
    expect(search(h).value).toBe("");
    expect(layout(h)).toEqual(picture);

    // Back on the text, the old query does not come back either.
    await h.select([h.scene.textFrame]);
    await h.caret(h.scene.storyId, 2);
    expect(search(h).value).toBe("");
    expect(matched(h)).toEqual([]);
  });
});
