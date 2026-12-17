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

// The one numeric field against the Direct Layout brief's numeric rules
// (§04, studies 11.13 to 11.16; editor ADR 1216 as amended by ADR 1248): a
// spinbutton with its value in words, full precision until display with
// adaptive digits, the Unicode minus, an input method's Enter, the steps of
// one burst under one coalesce key, the preview of an entry over several
// objects, the explicit relative-entry mode, divide by zero and "Restore x",
// and the field's states beside its value.

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

import { createStrings, setActiveStrings } from "@paged-media/strings";
import {
  adaptiveDigits,
  asRelativeEntry,
  formatNumber,
  NumericField,
  POINTS_PER_UNIT,
  previewTargets,
  STEP_BURST_MS,
  type NumericCommitMeta,
} from "@paged-media/ui";

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  setActiveStrings(createStrings());
});

const input = (c: HTMLElement) => c.querySelector("input")!;
const MM = POINTS_PER_UNIT.mm;

describe("the field is a spinbutton", () => {
  test("role, value, bounds and the value in words", () => {
    const { container } = render(
      <NumericField value={112} suffix="pt" min={0.1} max={1296} />,
    );
    const field = input(container);
    expect(field.getAttribute("role")).toBe("spinbutton");
    expect(field.getAttribute("aria-valuenow")).toBe("112");
    expect(field.getAttribute("aria-valuemin")).toBe("0.1");
    expect(field.getAttribute("aria-valuemax")).toBe("1296");
    expect(field.getAttribute("aria-valuetext")).toBe("112 pt");
  });

  test("a mixed field has no number, and says Mixed", () => {
    const { container } = render(<NumericField value={null} mixed />);
    const field = input(container);
    expect(field.hasAttribute("aria-valuenow")).toBe(false);
    expect(field.getAttribute("aria-valuetext")).toBe("Mixed");
  });

  test("a length's bounds are in the shown unit", () => {
    const { container } = render(
      <NumericField value={10 * MM} length unit="mm" min={0} max={100 * MM} />,
    );
    const field = input(container);
    expect(Number(field.getAttribute("aria-valuenow"))).toBeCloseTo(10, 9);
    expect(Number(field.getAttribute("aria-valuemax"))).toBeCloseTo(100, 9);
    expect(field.getAttribute("aria-valuetext")).toBe("10 mm");
  });
});

describe("full precision until display", () => {
  test("adaptive digits: a fine step is never rounded away, a converted value is", () => {
    expect(adaptiveDigits(112.05, 1, 0.5)).toBe(2);
    expect(adaptiveDigits(112, 1, 0.5)).toBe(1);
    // 37.4 mm in points: shown at the field's two places, not fifteen.
    expect(adaptiveDigits((37.4 * 72) / 25.4, 2, 1)).toBe(2);
    expect(formatNumber(112.05, adaptiveDigits(112.05, 1, 0.5))).toBe("112.05");
  });

  test("the Unicode minus is shown, and read back", async () => {
    const user = userEvent.setup();
    const onCommit = mock((_v: number, _m: NumericCommitMeta) => {});
    const { container, rerender } = render(
      <NumericField
        value={-3.125 * MM}
        length
        unit="mm"
        precision={3}
        onCommit={onCommit}
      />,
    );
    expect(input(container).value).toBe("\u22123.125 mm");
    await user.click(input(container));
    expect(input(container).value).toBe("\u22123.125");
    await user.clear(input(container));
    await user.type(input(container), "\u22124.5{Enter}");
    expect(onCommit.mock.calls[0]![0]).toBeCloseTo(-4.5 * MM, 9);
    rerender(
      <NumericField
        value={onCommit.mock.calls[0]![0]}
        length
        unit="mm"
        precision={3}
        onCommit={onCommit}
      />,
    );
    expect(input(container).value).toBe("\u22124.5 mm");
  });

  test("a typed value is committed as computed, not as shown", async () => {
    const user = userEvent.setup();
    const onCommit = mock((_v: number, _m: NumericCommitMeta) => {});
    const { container } = render(
      <NumericField
        value={36 * MM}
        length
        unit="mm"
        precision={1}
        onCommit={onCommit}
      />,
    );
    await user.click(input(container));
    await user.clear(input(container));
    await user.type(input(container), "12.345{Enter}");
    // Shown to the field's one place, committed exactly: 12.345 mm in
    // points, never 12.3 mm.
    expect(onCommit.mock.calls[0]![0]).toBeCloseTo(12.345 * MM, 12);
    expect(input(container).value).toBe("12.3 mm");
  });
});

describe("an input method composes", () => {
  test("Enter while composing completes the composition: nothing commits", () => {
    const onCommit = mock(() => {});
    const { container } = render(
      <NumericField value={5} onCommit={onCommit} />,
    );
    const field = input(container);
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: "7" } });
    fireEvent.keyDown(field, { key: "Enter", isComposing: true, keyCode: 229 });
    expect(onCommit).not.toHaveBeenCalled();
    expect(field.value).toBe("7");
    fireEvent.keyDown(field, { key: "Enter" });
    expect(onCommit).toHaveBeenCalledTimes(1);
  });
});

describe("one burst of arrow steps is one coalesce key", () => {
  test("the steps of a burst share a key; a pause, a blur or typing starts another", async () => {
    const user = userEvent.setup();
    const onCommit = mock((_v: number, _m: NumericCommitMeta) => {});
    const { container } = render(
      <NumericField value={10} onCommit={onCommit} />,
    );
    await user.click(input(container));
    await user.keyboard("{ArrowUp}{ArrowUp}{ArrowUp}");
    const keys = onCommit.mock.calls.map(([, m]) => m.coalesceKey);
    expect(keys).toHaveLength(3);
    expect(keys[0]).not.toBeNull();
    expect(new Set(keys).size).toBe(1);
    expect(onCommit.mock.calls.map(([, m]) => m.source)).toEqual([
      "step",
      "step",
      "step",
    ]);

    // A pause longer than the burst window: a new key.
    await act(async () => {
      await new Promise((r) => setTimeout(r, STEP_BURST_MS + 50));
    });
    await user.keyboard("{ArrowUp}");
    expect(onCommit.mock.calls[3]![1].coalesceKey).not.toBe(keys[0]);

    // Leaving the field ends the burst too.
    await user.tab();
    await user.click(input(container));
    await user.keyboard("{ArrowUp}");
    expect(onCommit.mock.calls[4]![1].coalesceKey).not.toBe(
      onCommit.mock.calls[3]![1].coalesceKey,
    );
  });

  test("a typed commit carries no key", async () => {
    const user = userEvent.setup();
    const onCommit = mock((_v: number, _m: NumericCommitMeta) => {});
    const { container } = render(
      <NumericField value={10} onCommit={onCommit} />,
    );
    await user.click(input(container));
    await user.clear(input(container));
    await user.type(input(container), "12{Enter}");
    expect(onCommit.mock.calls[0]![1].coalesceKey).toBeNull();
  });
});

describe("the preview of an entry over several objects", () => {
  const weights = [
    { id: "fold", name: "Fold", value: 0.5 },
    { id: "edge", name: "Edge", value: 1 },
    { id: "trim", name: "Trim", value: 1.5 },
  ];

  test("previewTargets: each before and after, the count, the skipped and the invalid", () => {
    const p = previewTargets(
      [
        ...weights,
        { id: "folio", name: "Folio", value: 2, locked: "Folio layer" },
      ],
      (v) => v + 0.25,
      0,
      1000,
    );
    expect(p.rows.map((r) => r.after)).toEqual([0.75, 1.25, 1.75]);
    expect(p.changes).toBe(3);
    expect(p.skipped.map((s) => s.name)).toEqual(["Folio"]);
    expect(p.invalid).toBeNull();
    expect(previewTargets(weights, (v) => v - 1, 0).invalid).toEqual({
      name: "Fold",
      value: -0.5,
    });
  });

  test("+=0.25 pt previews three paths and commits one relative edit", async () => {
    const user = userEvent.setup();
    const onCommit = mock(() => {});
    const onCommitRelative = mock(
      (_e: { op: string; operand: number }, _m: NumericCommitMeta) => {},
    );
    const { container } = render(
      <NumericField
        value={null}
        mixed
        suffix="pt"
        min={0}
        targets={weights}
        onCommit={onCommit}
        onCommitRelative={onCommitRelative}
      />,
    );
    await user.click(input(container));
    await user.type(input(container), "+=0.25");
    const preview = container.querySelector("[data-numeric-preview]")!;
    expect(preview.textContent).toContain("3 objects change");
    expect(
      [...container.querySelectorAll("[data-numeric-preview-row]")].map(
        (r) => r.textContent,
      ),
    ).toEqual([
      "Fold · 0.5 pt → 0.75 pt",
      "Edge · 1 pt → 1.25 pt",
      "Trim · 1.5 pt → 1.75 pt",
    ]);
    expect(input(container).getAttribute("aria-describedby")).toContain(
      preview.id,
    );
    await user.keyboard("{Enter}");
    expect(onCommit).not.toHaveBeenCalled();
    expect(onCommitRelative).toHaveBeenCalledTimes(1);
    expect(onCommitRelative.mock.calls[0]![0]).toEqual({
      op: "+",
      operand: 0.25,
      percent: false,
    });
  });

  test("a result out of range refuses the entry, and the preview says which", async () => {
    const user = userEvent.setup();
    const onCommitRelative = mock(() => {});
    const { container } = render(
      <NumericField
        value={null}
        mixed
        suffix="pt"
        min={0}
        targets={weights}
        onCommitRelative={onCommitRelative}
      />,
    );
    await user.click(input(container));
    await user.type(input(container), "-=0.75");
    expect(
      container.querySelector("[data-numeric-preview-invalid]")!.textContent,
    ).toContain("Fold");
    await user.keyboard("{Enter}");
    expect(onCommitRelative).not.toHaveBeenCalled();
    expect(input(container).getAttribute("aria-invalid")).toBe("true");
    expect(input(container).value).toBe("-=0.75");
  });

  test("a locked object is skipped by name, and the commit says which", async () => {
    const user = userEvent.setup();
    const onCommit = mock((_v: number, _m: NumericCommitMeta) => {});
    const { container } = render(
      <NumericField
        value={null}
        mixed
        suffix="pt"
        targets={[
          ...weights,
          { id: "folio", name: "Folio", value: 2, locked: true },
        ]}
        onCommit={onCommit}
      />,
    );
    await user.click(input(container));
    await user.type(input(container), "2");
    expect(
      container.querySelector("[data-numeric-preview-skipped]")!.textContent,
    ).toBe("Skipped, locked: Folio");
    expect(
      container.querySelector("[data-numeric-preview-count]")!.textContent,
    ).toBe("3 objects change");
    await user.keyboard("{Enter}");
    expect(onCommit.mock.calls[0]![0]).toBe(2);
    expect(onCommit.mock.calls[0]![1].skipped).toEqual(["folio"]);
  });

  test("the explicit relative-entry mode reads a bare number as a change", async () => {
    expect(asRelativeEntry("5")).toBe("+=5");
    expect(asRelativeEntry("\u22125")).toBe("-=5");
    expect(asRelativeEntry("*2")).toBe("*2");
    expect(asRelativeEntry("+=1")).toBe("+=1");
    const user = userEvent.setup();
    const onCommitRelative = mock(
      (_e: { op: string; operand: number }, _m: NumericCommitMeta) => {},
    );
    const { container } = render(
      <NumericField
        value={10 * MM}
        length
        unit="mm"
        targets={[
          { id: "a", name: "A", value: 10 * MM },
          { id: "b", name: "B", value: 10 * MM },
        ]}
        onCommit={() => {}}
        onCommitRelative={onCommitRelative}
      />,
    );
    const toggle = container.querySelector<HTMLButtonElement>(
      "[data-numeric-relative-toggle]",
    )!;
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    await user.click(input(container));
    await user.click(toggle);
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    expect(document.activeElement).toBe(input(container));
    await user.clear(input(container));
    await user.type(input(container), "-2{Enter}");
    expect(onCommitRelative.mock.calls[0]![0].op).toBe("-");
    expect(onCommitRelative.mock.calls[0]![0].operand).toBeCloseTo(2 * MM, 9);
  });

  test("a signed absolute value says what it sets, and how to type a change", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <NumericField value={10 * MM} length unit="mm" onCommit={() => {}} />,
    );
    await user.click(input(container));
    await user.clear(input(container));
    await user.type(input(container), "-5");
    expect(
      container.querySelector("[data-numeric-signed-hint]")!.textContent,
    ).toBe("Sets \u22125 mm. To change it by an amount, type -=5.");
  });
});

describe("a refused value says why, and Restore puts the last valid one back", () => {
  test("divide by zero names the range; Restore keeps focus and restores", async () => {
    const user = userEvent.setup();
    const onCommit = mock(() => {});
    const { container } = render(
      <NumericField
        value={80}
        suffix="%"
        min={0}
        max={100}
        onCommit={onCommit}
      />,
    );
    await user.click(input(container));
    await user.clear(input(container));
    await user.type(input(container), "80 / 0{Enter}");
    const alert = container.querySelector('[role="alert"]')!;
    expect(alert.textContent).toBe(
      "Cannot divide by zero. Enter a value from 0 % to 100 %.",
    );
    expect(input(container).getAttribute("aria-describedby")).toContain(
      alert.id,
    );
    const restore = container.querySelector<HTMLButtonElement>(
      "[data-numeric-restore]",
    )!;
    expect(restore.textContent).toBe("Restore 80 %");
    await user.click(restore);
    expect(document.activeElement).toBe(input(container));
    expect(input(container).value).toBe("80");
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(onCommit).not.toHaveBeenCalled();
  });

  test("Restore is reachable from the keyboard: leaving the field for it keeps the draft", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <NumericField
        value={80}
        suffix="%"
        min={0}
        max={100}
        onCommit={() => {}}
      />,
    );
    await user.click(input(container));
    await user.clear(input(container));
    await user.type(input(container), "120{Enter}");
    await user.tab();
    expect(document.activeElement?.hasAttribute("data-numeric-restore")).toBe(
      true,
    );
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    await user.keyboard("{Enter}");
    expect(input(container).value).toBe("80");
  });
});

describe("the field's states beside its value", () => {
  test("inherited, local with a reset, locked and unavailable each say so", async () => {
    const user = userEvent.setup();
    const inherited = render(
      <NumericField
        value={112}
        suffix="pt"
        state={{ state: "inherited", source: "Feature title" }}
      />,
    ).container;
    expect(
      inherited
        .querySelector("[data-numeric-field]")!
        .getAttribute("data-field-state"),
    ).toBe("inherited");
    expect(
      inherited.querySelector("[data-field-state-text]")!.textContent,
    ).toBe("From Feature title");
    cleanup();

    const onReset = mock(() => {});
    const local = render(
      <NumericField
        value={106}
        suffix="pt"
        state={{ state: "local", inherited: "112 pt", source: "Feature title" }}
        onReset={onReset}
      />,
    ).container;
    const reset = local.querySelector<HTMLButtonElement>(
      "[data-numeric-reset]",
    )!;
    expect(reset.getAttribute("aria-label")).toBe("Reset to 112 pt");
    await user.click(reset);
    expect(onReset).toHaveBeenCalledTimes(1);
    cleanup();

    const locked = render(
      <NumericField
        value={10}
        suffix="pt"
        state={{ state: "locked", owner: "Master A" }}
        onCommit={() => {}}
      />,
    ).container;
    expect(input(locked).readOnly).toBe(true);
    expect(input(locked).value).toBe("10 pt");
    expect(locked.querySelector("[data-badge=locked]")).not.toBeNull();
    expect(locked.querySelector("[data-field-state-text]")!.textContent).toBe(
      "Locked: Master A",
    );
    cleanup();

    const unavailable = render(
      <NumericField
        value={null}
        state={{ state: "unavailable", reason: "the image has no profile" }}
      />,
    ).container;
    expect(input(unavailable).value).toBe("Unavailable");
    expect(input(unavailable).readOnly).toBe(true);
    expect(
      unavailable
        .querySelector("[data-numeric-field]")!
        .getAttribute("data-field-state"),
    ).toBe("unavailable");
  });

  test("mixed over a count says how many values differ", () => {
    const { container } = render(
      <NumericField value={null} state={{ state: "mixed", count: 3 }} />,
    );
    expect(input(container).value).toBe("Mixed");
    expect(input(container).getAttribute("aria-valuetext")).toBe(
      "Mixed: 3 different values",
    );
  });
});
