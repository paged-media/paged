/*
 * This file is part of paged (https://paged.media).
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

// The artboard at the foot of the window (draw ADR 385): which one is on
// screen, by its name, and the way to the one before and after it in the
// order of the artboards, which goes round.

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";

import type { BundleHost } from "@paged-media/plugin-api";
import { ARTBOARD_LABEL } from "@paged-media/helpers";

import { boardStatus } from "../src/document/board-status";

afterEach(cleanup);

interface Board {
  selfId: string;
  pluginMetadata?: { key: string; value: string }[];
}

const board = (selfId: string, name?: string): Board => ({
  selfId,
  pluginMetadata: name
    ? [
        {
          key: ARTBOARD_LABEL,
          value: JSON.stringify({ v: 1, data: { name } }),
        },
      ]
    : [],
});

async function setUp(boards: Board[]) {
  const listeners = new Set<() => void>();
  const listen = (l: () => void) => {
    listeners.add(l);
    return { dispose: () => listeners.delete(l) };
  };
  const doc = { boards, active: boards[0]!.selfId };
  const changed = () =>
    act(async () => {
      for (const l of listeners) l();
      await new Promise((r) => setTimeout(r, 20));
    });
  const host = {
    document: {
      collection: async () => doc.boards,
      onDidChange: listen,
      onDidOpen: listen,
    },
    viewport: {
      activePage: () => doc.active,
      onDidChangeActivePage: listen,
      goToPage: (id: string) => void (doc.active = id),
    },
  } as unknown as BundleHost;
  const Status = boardStatus(host);
  const view = render(<Status />);
  await changed();
  return {
    doc,
    changed,
    said: () => view.container.querySelector("output")?.textContent ?? null,
    async step(label: string) {
      fireEvent.click(view.getByRole("button", { name: label }));
      await changed();
    },
  };
}

describe("the artboard at the foot of the window", () => {
  it("is not there for one artboard", async () => {
    const foot = await setUp([board("a", "Poster")]);
    expect(foot.said()).toBeNull();
    foot.doc.boards = [board("a", "Poster"), board("b")];
    await foot.changed();
    expect(foot.said()).toBe("Poster, 1 of 2");
  });

  it("goes through them in their order, and round", async () => {
    const foot = await setUp([
      board("a", "Poster"),
      board("b"),
      board("c", "Card"),
    ]);
    await foot.step("Next artboard");
    expect(foot.said()).toBe("Artboard 2 of 3");
    await foot.step("Next artboard");
    expect(foot.said()).toBe("Card, 3 of 3");
    await foot.step("Next artboard");
    expect(foot.said()).toBe("Poster, 1 of 3");
    await foot.step("Previous artboard");
    expect(foot.said()).toBe("Card, 3 of 3");
    // Another place in the order is another place here.
    const [a, b, c] = foot.doc.boards;
    foot.doc.boards = [c!, a!, b!];
    await foot.changed();
    expect(foot.said()).toBe("Card, 1 of 3");
  });
});
