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

// Commands say why they do not apply (editor ADR 1218): the registry's one
// answer (unknown and not offered are absent; then the command's needs;
// then its `when`), the needs' fixed order, and `invoke` running only
// what applies.

import { describe, expect, test } from "bun:test";

import { createCommandRegistry } from "../../src/registries/command";
import {
  commandNeeds,
  unmetNeed,
  whenNeeds,
} from "../../src/registries/command-reasons";
import { entryApplicability } from "../../src/registries/types";

const docOpen = { document: { handle: { pageCount: 2 } } };

describe("UXI-CMD-002 — a command's applicability and its reason @uxi:UXI-PNL-004", () => {
  test("unknown, not offered, needs, when, here", () => {
    let state: unknown = {};
    const features = {
      allows: (_kind: string, id: string) => id !== "t.hidden",
      onChange: () => ({ dispose() {} }),
    };
    const r = createCommandRegistry(() => state, features as never);
    r.register({ id: "t.hidden", title: "Hidden", handler: () => {} });
    r.register({
      id: "t.group",
      title: "Group",
      when: whenNeeds("document", "selection"),
      applicability: commandNeeds("document", "selection"),
      handler: () => {},
    });
    r.register({
      id: "t.plain",
      title: "Plain",
      when: () => false,
      handler: () => {},
    });
    r.register({ id: "t.free", title: "Free", handler: () => {} });

    expect(r.applicability!("t.nope")).toEqual({
      state: "absent",
      reason: "No such command.",
    });
    expect(r.applicability!("t.hidden")).toEqual({
      state: "absent",
      reason: "This editor does not offer it.",
    });
    expect(r.applicability!("t.group")).toEqual({
      state: "disabled",
      reason: "Open a document first.",
    });
    state = { ...docOpen, selection: { elementSelection: [] } };
    expect(r.applicability!("t.group")).toEqual({
      state: "disabled",
      reason: "Select an object first.",
    });
    state = { ...docOpen, selection: { elementSelection: [{}] } };
    expect(r.applicability!("t.group")).toEqual({ state: "here" });
    expect(r.applicability!("t.plain")).toEqual({
      state: "disabled",
      reason: "Does not apply here.",
    });
    expect(r.applicability!("t.free")).toEqual({ state: "here" });
  });

  test("a panel the editor does not offer takes its Show and Hide commands with it", () => {
    const features = {
      allows: (kind: string, id: string) =>
        !(kind === "panel" && id === "t.assistant"),
      onChange: () => ({ dispose() {} }),
    };
    const r = createCommandRegistry(() => ({}), features as never);
    for (const id of [
      "paged.panel.show.t.assistant",
      "paged.panel.hide.t.assistant",
      "paged.panel.show.t.layers",
    ]) {
      r.register({ id, title: id, handler: () => {} });
    }
    expect(r.offered!("paged.panel.show.t.assistant")).toBe(false);
    expect(r.offered!("paged.panel.hide.t.assistant")).toBe(false);
    expect(r.applicability!("paged.panel.show.t.assistant").state).toBe(
      "absent",
    );
    expect(r.offered!("paged.panel.show.t.layers")).toBe(true);
  });

  test("the first unmet need is the reason: the edit context before the selection", () => {
    const inContext = {
      ...docOpen,
      editContext: { type: "webFrame" },
      selection: { elementSelection: [] },
    };
    expect(
      unmetNeed(inContext, ["document", "outsideContext", "selection"]),
    ).toEqual({
      state: "elsewhere",
      reason: "Not while editing the web frame: press Esc to leave it.",
    });
    expect(
      unmetNeed(
        {
          ...docOpen,
          contentSelection: { contentSelection: { storyId: "s" } },
        },
        ["outsideContext", "noText", "selection"],
      ),
    ).toEqual({
      state: "disabled",
      reason: "Not while typing: press Esc to leave the text.",
    });
    expect(
      unmetNeed({ selection: { pathEditMode: true, elementSelection: [{}] } }, [
        "noPathEdit",
        "selection",
      ])?.reason,
    ).toBe("Not while editing points: press Esc first.");
    const points = (selectedAnchors: number[]) =>
      unmetNeed({ selection: { pathEditMode: true, selectedAnchors } }, [
        "noPoint",
      ]);
    expect(points([])).toBeNull();
    expect(points([2])?.reason).toBe(
      "Not while editing points: press Esc first.",
    );
    expect(unmetNeed(docOpen, ["document"])).toBeNull();
  });

  test("invoke runs only what applies here", async () => {
    let ran = 0;
    let state: unknown = docOpen;
    const r = createCommandRegistry(() => state);
    r.register({
      id: "t.sel",
      title: "Needs a selection",
      applicability: commandNeeds("selection"),
      handler: () => void ran++,
    });
    await r.invoke("t.sel");
    expect(ran).toBe(0);
    state = { ...docOpen, selection: { elementSelection: [{}] } };
    await r.invoke("t.sel");
    expect(ran).toBe(1);
  });

  test("a menu entry: its own when, then the command's answer", () => {
    const r = createCommandRegistry(() => ({}));
    r.register({
      id: "t.sel",
      title: "Needs a selection",
      applicability: commandNeeds("selection"),
      handler: () => {},
    });
    expect(
      entryApplicability(
        () => false,
        "t.sel",
        r,
        () => ({}),
      ),
    ).toEqual({
      state: "disabled",
      reason: "Does not apply here.",
    });
    expect(entryApplicability(undefined, "t.sel", r, () => ({}))).toEqual({
      state: "disabled",
      reason: "Select an object first.",
    });
  });

  test("a surface asking while it renders is answered about the editor it renders with", () => {
    // The registry's own editor is the last commit's (none yet here: it
    // throws, as before the editor mounts); a menu or the palette passes
    // the handle it renders with, and its entry hands it on.
    const r = createCommandRegistry(() => {
      throw new Error("PagedEditor accessed before mount");
    });
    r.register({
      id: "t.group",
      title: "Group",
      when: whenNeeds("selection"),
      applicability: commandNeeds("selection"),
      handler: () => {},
    });
    const selected = { ...docOpen, selection: { elementSelection: [{}] } };
    expect(r.applicability!("t.group", selected)).toEqual({ state: "here" });
    expect(entryApplicability(undefined, "t.group", r, () => selected)).toEqual(
      { state: "here" },
    );
    // Without one (or with null), the registry's own: not mounted, so the
    // command does not apply.
    expect(r.applicability!("t.group").state).toBe("disabled");
    expect(r.applicability!("t.group", null).state).toBe("disabled");
  });

  test("an answer that lands late is announced: the views ask again, until the command goes", () => {
    // Extensions ADR 348, amendment 5: a bundle reads its answer from the
    // document after the selection changes, then says it changed.
    const r = createCommandRegistry(() => docOpen);
    let verdict: { state: "here" | "disabled"; reason?: string } = {
      state: "here",
    };
    const tell = new Set<() => void>();
    let views = 0;
    r.onChange(() => views++);
    const handle = r.register({
      id: "t.late",
      title: "Late",
      applicability: () => verdict,
      onDidChangeApplicability: (listener) => {
        tell.add(listener);
        return { dispose: () => void tell.delete(listener) };
      },
      handler: () => {},
    });
    expect(r.applicability!("t.late").state).toBe("here");
    const afterRegister = views;
    verdict = { state: "disabled", reason: "Not a placed PDF." };
    for (const l of tell) l();
    expect(views).toBe(afterRegister + 1);
    expect(r.applicability!("t.late")).toEqual(verdict);

    // Gone: its subscription goes with it.
    handle.dispose();
    expect(tell.size).toBe(0);
    r.register({
      id: "t.late2",
      title: "Late",
      onDidChangeApplicability: (listener) => {
        tell.add(listener);
        return { dispose: () => void tell.delete(listener) };
      },
      handler: () => {},
    });
    r.unregister("t.late2");
    expect(tell.size).toBe(0);
  });
});
