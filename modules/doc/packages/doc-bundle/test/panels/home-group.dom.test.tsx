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

// Doc ADR 608 — the Home group and the status items, RENDERED (happy-dom)
// over a word store: the buttons light from the selection's effective
// format, a click runs the command, the style box lists the document's
// styles first and applies the chosen one, and the status items read the
// page and word counts.

import { afterEach, describe, expect, it } from "bun:test";

import { cleanup, fireEvent, render } from "@testing-library/react";

import type { WordCommandName } from "../../src/word/commands";
import {
  makeHomeGroups,
  type HomeGroupActions,
} from "../../src/word/home-group";
import { makePageStatus } from "../../src/word/status-items";
import type { WordSnapshot, WordStore } from "../../src/word/word-state";

afterEach(() => cleanup());

function store(snap: Partial<WordSnapshot>): WordStore {
  const full: WordSnapshot = {
    format: {},
    hasSelection: true,
    tabIsListLevel: false,
    showHidden: false,
    focusStyleBox: 0,
    styles: [],
    fonts: [],
    swatches: [],
    page: null,
    words: null,
    ...snap,
  };
  return {
    get: () => full,
    subscribe: () => () => {},
    refreshFormat: async () => {},
    refreshDocument: async () => {},
    refreshPage: async () => {},
    refreshWords: async () => {},
    refreshShowHidden: async () => {},
    requestStyleBoxFocus: () => {},
  };
}

/** The whole strip: its groups one after the other, as a long bar has them. */
function makeHome(
  store: WordStore,
  actions: HomeGroupActions,
  application = false,
) {
  const groups = makeHomeGroups(store, actions, application);
  return function Home(props: { editContext: string }) {
    return groups.map(({ key, Group }) => <Group key={key} {...props} />);
  };
}

describe("the Word Home group (doc ADR 608)", () => {
  it("lights the selection's format and runs a command on click", () => {
    const ran: WordCommandName[] = [];
    const Home = makeHome(
      store({
        format: {
          characterFontStyle: "Bold Italic",
          characterUnderline: false,
          paragraphJustification: "CenterAlign",
          paragraphListType: "BulletList",
        },
      }),
      {
        run: (n) => ran.push(n),
        applyParagraphStyle() {},
        setFontFamily() {},
        setFontSize() {},
        setTextColor() {},
        setHighlight() {},
        setShading() {},
      },
    );
    const { container } = render(<Home editContext="wordDocument" />);
    const button = (id: string) =>
      container.querySelector<HTMLButtonElement>(`[data-word-button="${id}"]`)!;
    expect(button("bold").getAttribute("aria-pressed")).toBe("true");
    expect(button("italic").getAttribute("aria-pressed")).toBe("true");
    expect(button("underline").getAttribute("aria-pressed")).toBe("false");
    expect(button("alignCenter").getAttribute("aria-pressed")).toBe("true");
    expect(button("bullets").getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(button("underline"));
    fireEvent.click(button("justify"));
    expect(ran).toEqual(["underline", "justify"]);
  });

  it("lists the document's styles first and applies the chosen one", () => {
    const applied: string[] = [];
    const Home = makeHome(
      store({
        format: { appliedParagraphStyle: "ParagraphStyle/docx-Normal" },
        styles: [
          {
            selfId: "ParagraphStyle/docx-auto-p1",
            name: "docx direct format 1",
          },
          { selfId: "ParagraphStyle/docx-Default", name: "docx defaults" },
          { selfId: "ParagraphStyle/docx-Normal", name: "Normal" },
          { selfId: "ParagraphStyle/docx-Heading1", name: "heading 1" },
        ],
      }),
      {
        run() {},
        applyParagraphStyle: (id) => applied.push(id),
        setFontFamily() {},
        setFontSize() {},
        setTextColor() {},
        setHighlight() {},
        setShading() {},
      },
    );
    const { container } = render(<Home editContext="wordDocument" />);
    const box =
      container.querySelector<HTMLSelectElement>("[data-word-style]")!;
    expect([...box.options].map((o) => o.textContent)).toEqual([
      "Normal",
      "heading 1",
      "Document defaults",
    ]);
    expect(box.value).toBe("ParagraphStyle/docx-Normal");
    fireEvent.change(box, {
      target: { value: "ParagraphStyle/docx-Heading1" },
    });
    expect(applied).toEqual(["ParagraphStyle/docx-Heading1"]);
  });

  it("is disabled without a text selection", () => {
    const Home = makeHome(store({ hasSelection: false }), {
      run() {},
      applyParagraphStyle() {},
      setFontFamily() {},
      setFontSize() {},
      setTextColor() {},
      setHighlight() {},
      setShading() {},
    });
    const { container } = render(<Home editContext="wordDocument" />);
    expect(
      container.querySelector<HTMLButtonElement>('[data-word-button="bold"]')!
        .disabled,
    ).toBe(true);
  });
});

describe("the bar of an application of Word files (doc ADR 633)", () => {
  const actions: HomeGroupActions = {
    run() {},
    applyParagraphStyle() {},
    setFontFamily() {},
    setFontSize() {},
    setTextColor() {},
    setHighlight() {},
    setShading() {},
  };
  const text = (select: HTMLSelectElement) =>
    [...select.options].map((o) => o.textContent);

  it("has the standard colours and fonts, and nothing a saved file loses", () => {
    const picked: string[] = [];
    const Home = makeHome(
      store({
        fonts: ["Georgia"],
        format: {
          characterFontFamily: "Calibri",
          characterFontSize: 11,
          characterLeading: 14.49,
          characterFillColor: "Color/Black",
        },
        swatches: [
          { selfId: "Swatch/None", name: "$ID/None" },
          { selfId: "Color/Black", name: "Black" },
          { selfId: "Color/Paper", name: "Paper" },
          { selfId: "Color/docx-0563C1", name: "docx 0563C1" },
        ],
      }),
      { ...actions, setTextColor: (id) => picked.push(id) },
      true,
    );
    const { container } = render(<Home editContext="wordDocument" />);
    const q = <E extends Element>(selector: string) =>
      container.querySelector<E>(selector);
    const color = q<HTMLSelectElement>("[data-word-color]")!;
    expect(
      color.closest("[data-word-home]")?.getAttribute("data-word-home"),
    ).toBe("emphasis");
    expect(text(color)).toEqual([
      "Black",
      "White",
      "Dark red",
      "Red",
      "Orange",
      "Yellow",
      "Light green",
      "Green",
      "Light blue",
      "Blue",
      "Dark blue",
      "Purple",
      "#0563C1",
    ]);
    expect(color.value).toBe("Color/Black");
    fireEvent.change(color, { target: { value: "Color/docx-FF0000" } });
    expect(picked).toEqual(["Color/docx-FF0000"]);
    expect(text(q<HTMLSelectElement>("[data-word-font]")!)).toEqual([
      "Arial",
      "Calibri",
      "Calibri Light",
      "Georgia",
    ]);
    // A new document's lines are neither single nor one and a half.
    expect(container.textContent).toContain("1.1");
    for (const gone of ["highlight", "doubleUnderline", "hidden", "showHidden"])
      expect(q(`[data-word-button="${gone}"]`)).toBeNull();
    expect(q("[data-word-highlight]")).toBeNull();
    expect(q("[data-word-multilevel]")).toBeNull();
  });
});

describe("the Home group's wave-1 additions (doc ADR 608 amendment 1)", () => {
  it("lights highlight, double underline, hidden, shading, borders and Show ¶", () => {
    const ran: WordCommandName[] = [];
    const picked: Array<[string, string]> = [];
    const Home = makeHome(
      store({
        format: {
          characterHighlightColor: "Color/u9",
          characterUnderlineType: "double",
          characterHidden: true,
          paragraphShadingOn: true,
          paragraphRuleBelow: { on: true },
          paragraphBorderOn: false,
        },
        showHidden: true,
        swatches: [
          { selfId: "Swatch/None", name: "$ID/None" },
          { selfId: "Color/u9", name: "Yellow" },
        ],
      }),
      {
        run: (n) => ran.push(n),
        applyParagraphStyle() {},
        setFontFamily() {},
        setFontSize() {},
        setTextColor() {},
        setHighlight: (id) => picked.push(["highlight", id]),
        setShading: (id) => picked.push(["shading", id]),
      },
    );
    const { container } = render(<Home editContext="wordDocument" />);
    const button = (id: string) =>
      container.querySelector<HTMLButtonElement>(`[data-word-button="${id}"]`)!;
    for (const id of [
      "highlight",
      "doubleUnderline",
      "hidden",
      "shading",
      "showHidden",
    ]) {
      expect(button(id).getAttribute("aria-pressed")).toBe("true");
    }
    const sel = (attr: string) =>
      container.querySelector<HTMLSelectElement>(`[${attr}]`)!;
    expect(sel("data-word-borders").value).toBe("bottom");
    fireEvent.change(sel("data-word-borders"), { target: { value: "box" } });
    fireEvent.change(sel("data-word-highlight"), {
      target: { value: "Color/u9" },
    });
    fireEvent.change(sel("data-word-shading"), {
      target: { value: "Color/u9" },
    });
    fireEvent.change(sel("data-word-multilevel"), {
      target: { value: "listLegal" },
    });
    fireEvent.change(sel("data-word-styles-menu"), {
      target: { value: "styleUpdate" },
    });
    fireEvent.click(button("clearParagraph"));
    fireEvent.click(button("highlight"));
    expect(ran).toEqual([
      "borderBox",
      "listLegal",
      "styleUpdate",
      "clearParagraph",
      "highlight",
    ]);
    expect(picked).toEqual([
      ["highlight", "Color/u9"],
      ["shading", "Color/u9"],
    ]);
    // The Styles menu offers Word's four style actions.
    expect(
      [...sel("data-word-styles-menu").options].map((o) => o.value),
    ).toEqual(["", "styleUpdate", "styleModify", "styleNew", "applyStyles"]);
  });

  it("Apply Styles puts the focus in the style box", () => {
    const Home = makeHome(store({ focusStyleBox: 1 }), {
      run() {},
      applyParagraphStyle() {},
      setFontFamily() {},
      setFontSize() {},
      setTextColor() {},
      setHighlight() {},
      setShading() {},
    });
    const { container } = render(<Home editContext="wordDocument" />);
    expect(document.activeElement).toBe(
      container.querySelector("[data-word-style]"),
    );
  });
});

describe("the Word status items", () => {
  it("read page X of Y", () => {
    const s = store({
      page: { index: 1, count: 3 },
    });
    const Page = makePageStatus(s);
    const { container } = render(
      <>
        <Page editContext="wordDocument" />
      </>,
    );
    expect(
      container.querySelector('[data-word-status="page"]')!.textContent,
    ).toBe("Page 2 of 3");
  });
});
