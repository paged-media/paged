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

// The one numeric field (packages/ui inputs/NumericField.tsx): a scrub is
// one commit with live previews under one coalesce key, Escape restores, a
// mixed selection reads "Mixed", a refused value says why, a relative entry
// over a mixed selection goes to each object, the bound badge, a decimal
// comma in every locale and no thousands grouping (Direct Layout R03).

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { useState } from "react";

import {
  BUILT_IN_LOCALES,
  createStrings,
  setActiveStrings,
  StringsProvider,
} from "@paged-media/strings";
import {
  NumericField,
  POINTS_PER_UNIT,
  type NumericCommitMeta,
} from "@paged-media/ui";

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  // A StringsProvider makes its strings the active ones; back to English.
  setActiveStrings(createStrings());
});

const input = (c: HTMLElement) => c.querySelector("input")!;
const handle = (c: HTMLElement) =>
  c.querySelector<HTMLElement>("[data-scrub-handle]")!;

/** A scrub on the handle: down at x0, a move to each x, then up (or a
 *  pointer cancel). */
async function scrub(
  c: HTMLElement,
  xs: number[],
  end: "up" | "cancel" = "up",
  x0 = 100,
) {
  const h = handle(c);
  await act(async () => {
    fireEvent.pointerDown(h, { button: 0, pointerId: 1, clientX: x0 });
  });
  for (const x of xs)
    await act(async () => {
      fireEvent.pointerMove(h, { pointerId: 1, clientX: x });
    });
  await act(async () => {
    if (end === "up") fireEvent.pointerUp(h, { pointerId: 1, clientX: x0 });
    else fireEvent.pointerCancel(h, { pointerId: 1 });
  });
}

describe("UXI-PNL-005 — the one numeric field commits by input type @uxi:UXI-PNL-002", () => {
  test("a scrub previews live and commits once, every value under one key", async () => {
    const onPreview = mock((_v: number, _m: NumericCommitMeta) => {});
    const onCommit = mock((_v: number, _m: NumericCommitMeta) => {});
    const { container } = render(
      <NumericField
        value={10}
        label="W"
        onPreview={onPreview}
        onCommit={onCommit}
      />,
    );
    await scrub(container, [103, 106, 109]);
    expect(onPreview.mock.calls.map(([v]) => v)).toEqual([13, 16, 19]);
    expect(onCommit).toHaveBeenCalledTimes(1);
    const [value, meta] = onCommit.mock.calls[0]!;
    expect(value).toBe(19);
    expect(meta.source).toBe("scrub");
    expect(meta.coalesceKey).toBeTruthy();
    for (const [, m] of onPreview.mock.calls)
      expect(m.coalesceKey).toBe(meta.coalesceKey);
  });

  test("two scrubs carry two keys", async () => {
    const keys: (string | null)[] = [];
    const { container } = render(
      <NumericField
        value={0}
        label="X"
        onPreview={() => {}}
        onCommit={(_v, m) => keys.push(m.coalesceKey)}
      />,
    );
    await scrub(container, [110]);
    await scrub(container, [120]);
    expect(keys).toHaveLength(2);
    expect(keys[0]).not.toBe(keys[1]);
  });

  test("a cancelled scrub commits nothing and puts back the preview", async () => {
    const onCommit = mock(() => {});
    const onCancelPreview = mock(() => {});
    const { container } = render(
      <NumericField
        value={10}
        label="W"
        onPreview={() => {}}
        onCommit={onCommit}
        onCancelPreview={onCancelPreview}
      />,
    );
    await scrub(container, [130], "cancel");
    expect(onCommit).not.toHaveBeenCalled();
    expect(onCancelPreview).toHaveBeenCalledTimes(1);
    expect(input(container).value).toBe("10");
  });

  test("a scrub released where it began closes its preview without a commit", async () => {
    const onCommit = mock(() => {});
    const onCancelPreview = mock(() => {});
    const { container } = render(
      <NumericField
        value={10}
        label="W"
        onPreview={() => {}}
        onCommit={onCommit}
        onCancelPreview={onCancelPreview}
      />,
    );
    await scrub(container, [130, 100]);
    expect(onCommit).not.toHaveBeenCalled();
    expect(onCancelPreview).toHaveBeenCalledTimes(1);
  });

  test("without a preview the scrub shows its number and commits on release only", async () => {
    const onCommit = mock((_v: number) => {});
    const { container } = render(
      <NumericField value={5} label="R" onCommit={onCommit} />,
    );
    const h = handle(container);
    await act(async () => {
      fireEvent.pointerDown(h, { button: 0, pointerId: 1, clientX: 0 });
    });
    await act(async () => {
      fireEvent.pointerMove(h, { pointerId: 1, clientX: 7 });
    });
    expect(input(container).value).toBe("12");
    expect(onCommit).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.pointerUp(h, { pointerId: 1 });
    });
    expect(onCommit.mock.calls.map(([v]) => v)).toEqual([12]);
  });

  test("Enter commits a typed expression; Escape restores and commits nothing", async () => {
    const user = userEvent.setup();
    const onCommit = mock((_v: number, _m: NumericCommitMeta) => {});
    const { container, rerender } = render(
      <NumericField
        value={10 * POINTS_PER_UNIT.mm}
        length
        unit="mm"
        onCommit={onCommit}
      />,
    );
    expect(input(container).value).toBe("10 mm");
    await user.click(input(container));
    await user.clear(input(container));
    await user.type(input(container), "50{Escape}");
    expect(onCommit).not.toHaveBeenCalled();
    expect(input(container).value).toBe("10 mm");

    await user.click(input(container));
    await user.clear(input(container));
    await user.type(input(container), "10 mm + 2 pt{Enter}");
    expect(onCommit).toHaveBeenCalledTimes(1);
    // 10 mm + 2 pt is 10.7056 mm, committed at full precision: the shown
    // digits never become the value (ADR 1216, amended by ADR 1248).
    expect(onCommit.mock.calls[0]![0]).toBeCloseTo(
      10 * POINTS_PER_UNIT.mm + 2,
      9,
    );
    expect(onCommit.mock.calls[0]![1].source).toBe("type");
    rerender(
      <NumericField
        value={onCommit.mock.calls[0]![0]}
        length
        unit="mm"
        onCommit={onCommit}
      />,
    );
    expect(input(container).value).toBe("10.71 mm");
  });

  test("blur commits typed text once (Enter's blur is not a second commit)", async () => {
    const user = userEvent.setup();
    const onCommit = mock((_v: number) => {});
    const { container } = render(
      <>
        <NumericField value={1} onCommit={onCommit} />
        <button type="button">elsewhere</button>
      </>,
    );
    await user.click(input(container));
    await user.clear(input(container));
    await user.type(input(container), "2{Enter}");
    await user.click(container.querySelector("button")!);
    expect(onCommit.mock.calls.map(([v]) => v)).toEqual([2]);
    await user.click(input(container));
    await user.clear(input(container));
    await user.type(input(container), "3*3");
    await user.click(container.querySelector("button")!);
    expect(onCommit.mock.calls.map(([v]) => v)).toEqual([2, 9]);
  });

  test("an arrow key steps by the step (Shift ×10) and commits as a step", async () => {
    const user = userEvent.setup();
    const onCommit = mock((_v: number, _m: NumericCommitMeta) => {});
    const { container } = render(
      <NumericField value={4} step={0.5} onCommit={onCommit} />,
    );
    await user.click(input(container));
    await user.keyboard("{ArrowUp}");
    await user.keyboard("{Shift>}{ArrowDown}{/Shift}");
    expect(onCommit.mock.calls.map(([v]) => v)).toEqual([4.5, -0.5]);
    expect(onCommit.mock.calls[0]![1].source).toBe("step");
  });
});

describe("UXI-PNL-008 — mixed, empty and zero are different states @uxi:UXI-SEL-016", () => {
  test("a mixed selection reads Mixed, never 0", () => {
    const { container } = render(
      <NumericField value={null} mixed onCommit={() => {}} />,
    );
    expect(input(container).value).toBe("Mixed");
    const root = container.querySelector("[data-numeric-field]")!;
    expect(root.getAttribute("data-field-state")).toBe("mixed");
    expect(root.hasAttribute("data-mixed")).toBe(true);
  });

  test("no value reads the em-dash; zero reads 0; an unset value its name", () => {
    const none = render(<NumericField value={null} />).container;
    expect(input(none).value).toBe("—");
    expect(
      none
        .querySelector("[data-numeric-field]")!
        .getAttribute("data-field-state"),
    ).toBe("none");
    cleanup();
    expect(input(render(<NumericField value={0} />).container).value).toBe("0");
    cleanup();
    expect(
      input(render(<NumericField value={null} unsetText="Auto" />).container)
        .value,
    ).toBe("Auto");
  });

  test("a bar's field without a value is muted by its text's colour, never faded", () => {
    const field = (value: number | null) => {
      const { container } = render(
        <NumericField variant="bar" value={value} suffix="pt" />,
      );
      return container.querySelector<HTMLElement>("label")!;
    };
    const empty = field(null);
    expect(empty.style.color).toBe("var(--pg-muted-fg)");
    expect(empty.style.opacity).toBe("");
    const whole = field(12);
    expect(whole.style.color).toBe("var(--pg-text-primary)");
    expect(whole.style.opacity).toBe("");
  });

  test("the field reads Gemischt in German", () => {
    const { container } = render(
      <StringsProvider strings={createStrings("de", BUILT_IN_LOCALES.de)}>
        <NumericField value={null} mixed />
      </StringsProvider>,
    );
    expect(input(container).value).toBe("Gemischt");
  });
});

describe("UXI-PNL-010 — a relative entry over a mixed selection applies to each", () => {
  test("+=5 mm goes to each object as an edit in points", async () => {
    const user = userEvent.setup();
    const onCommit = mock(() => {});
    const onCommitRelative = mock(() => {});
    const { container } = render(
      <NumericField
        value={null}
        mixed
        length
        unit="mm"
        onCommit={onCommit}
        onCommitRelative={onCommitRelative}
      />,
    );
    await user.click(input(container));
    await user.type(input(container), "+=5 mm{Enter}");
    expect(onCommit).not.toHaveBeenCalled();
    const [edit] = onCommitRelative.mock.calls[0] as unknown as [
      { op: string; operand: number; percent: boolean },
    ];
    expect(edit.op).toBe("+");
    expect(edit.operand).toBeCloseTo(5 * POINTS_PER_UNIT.mm, 6);
    await user.click(input(container));
    await user.type(input(container), "*110%{Enter}");
    expect(
      (onCommitRelative.mock.calls[1] as unknown as [{ operand: number }])[0]
        .operand,
    ).toBeCloseTo(1.1, 9);
  });

  test("without a per-object write a relative entry over Mixed is refused in words", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <NumericField value={null} mixed onCommit={() => {}} />,
    );
    await user.click(input(container));
    await user.type(input(container), "+=5{Enter}");
    expect(input(container).getAttribute("aria-invalid")).toBe("true");
    expect(container.querySelector('[role="alert"]')!.textContent).toContain(
      "+=5",
    );
  });
});

describe("UXI-PNL-009 — a refused value says why", () => {
  test("invalid syntax, out of range and an unsupported unit, each in words", async () => {
    const user = userEvent.setup();
    const onCommit = mock(() => {});
    const { container } = render(
      <NumericField
        value={50}
        suffix="%"
        min={0}
        max={100}
        onCommit={onCommit}
      />,
    );
    const alert = () => container.querySelector('[role="alert"]');
    const typed = async (text: string) => {
      await user.click(input(container));
      await user.clear(input(container));
      await user.type(input(container), `${text}{Enter}`);
    };
    await typed("10 +");
    expect(input(container).getAttribute("aria-invalid")).toBe("true");
    expect(alert()!.getAttribute("data-numeric-error")).toBe("syntax");
    expect(input(container).getAttribute("aria-describedby")).toBe(alert()!.id);
    await user.keyboard("{Escape}");
    expect(alert()).toBeNull();

    await typed("150");
    expect(alert()!.textContent).toBe("Between 0 % and 100 %");
    await user.keyboard("{Escape}");

    await typed("10 mm");
    expect(alert()!.textContent).toBe("This field does not take mm");
    expect(onCommit).not.toHaveBeenCalled();
    await user.keyboard("{Escape}");
    expect(input(container).value).toBe("50 %");
  });

  test("German reads the decimal comma", async () => {
    const user = userEvent.setup();
    const onCommit = mock((_v: number) => {});
    const { container } = render(
      <StringsProvider strings={createStrings("de", BUILT_IN_LOCALES.de)}>
        <NumericField value={1} onCommit={onCommit} />
      </StringsProvider>,
    );
    await user.click(input(container));
    await user.clear(input(container));
    await user.type(input(container), "12,5{Enter}");
    expect(onCommit.mock.calls.map(([v]) => v)).toEqual([12.5]);
  });
});

describe("UXI-PNL-011 — a data-bound value shows its binding", () => {
  test("the bound badge names the source", () => {
    const { container } = render(
      <NumericField value={3} bound="Products" onCommit={() => {}} />,
    );
    const badge = container.querySelector('[data-badge="bound"]')!;
    expect(badge.getAttribute("title")).toBe("Bound to Products");
    expect(
      container
        .querySelector("[data-numeric-field]")!
        .hasAttribute("data-bound"),
    ).toBe(true);
  });
});

// Direct Layout R03 (editor ADR 1248, amending ADR 1216): A4's width shown
// in inches is 8.268. Stepped in de-AT, in en-US and after a pasted comma
// decimal, the stored width moves by exactly one step, and neither 8.268
// nor 8,268 is read as a thousands value.

/** A4's width, 210 mm, in points. */
const A4_WIDTH_PT = (210 / 25.4) * 72;
/** One step of the width field in inches: an inch, in points. */
const ONE_INCH_PT = POINTS_PER_UNIT.in;

/** A width field as the inspector and the control bar mount it: a length
 *  shown in inches whose owner stores each commit and hands it back. */
function WidthField({
  onCommit,
}: {
  onCommit: (v: number, m: NumericCommitMeta) => void;
}) {
  const [pt, setPt] = useState(A4_WIDTH_PT);
  return (
    <NumericField
      length
      unit="in"
      label="W"
      value={pt}
      onCommit={(v, m) => {
        onCommit(v, m);
        setPt(v);
      }}
    />
  );
}

/** `text` as `locale` writes it: German with a decimal comma (12.14). */
const written = (locale: string, text: string) =>
  locale.startsWith("de") ? text.replace(".", ",") : text;

function widthIn(locale: string) {
  const onCommit = mock((_v: number, _m: NumericCommitMeta) => {});
  const view = render(
    <StringsProvider
      strings={createStrings(
        locale,
        locale.startsWith("de") ? BUILT_IN_LOCALES.de : {},
      )}
    >
      <WidthField onCommit={onCommit} />
    </StringsProvider>,
  );
  return { field: input(view.container), commits: onCommit.mock.calls };
}

describe("DL-R03 — numeric entry never groups thousands", () => {
  for (const locale of ["de-AT", "en-US"])
    test(`${locale}: one arrow step moves A4's width in inches by one step`, async () => {
      const user = userEvent.setup();
      const { field, commits } = widthIn(locale);
      expect(field.value).toBe(written(locale, "8.268 in"));
      await user.click(field);
      await user.keyboard("{ArrowUp}");
      expect(commits).toHaveLength(1);
      expect(commits[0]![1].source).toBe("step");
      // From the stored width, not from the rounded "8.268" (which moved
      // it by the rounding too) nor from 8268 (a thousands reading).
      expect(commits[0]![0]).toBeCloseTo(A4_WIDTH_PT + ONE_INCH_PT, 6);
      expect(field.value).toBe(written(locale, "9.268"));
      await user.keyboard("{ArrowDown}");
      expect(commits[1]![0]).toBeCloseTo(A4_WIDTH_PT, 6);
    });

  for (const [locale, pasted] of [
    ["en-US", "8,268"],
    ["en-US", "8.268"],
    ["de-AT", "8.268"],
    ["de-AT", "8,268"],
  ] as const)
    test(`${locale}: a pasted "${pasted}" is 8.268 in, and a step moves it by one step`, async () => {
      const user = userEvent.setup();
      const { field, commits } = widthIn(locale);
      await user.click(field);
      await user.clear(field);
      await user.paste(pasted);
      await user.keyboard("{Enter}");
      expect(commits).toHaveLength(1);
      expect(commits[0]![0]).toBeCloseTo(8.268 * ONE_INCH_PT, 9);
      expect(field.value).toBe(written(locale, "8.268 in"));
      await user.click(field);
      await user.keyboard("{ArrowUp}");
      expect(commits[1]![0]).toBeCloseTo(9.268 * ONE_INCH_PT, 6);
    });

  // Direct Layout 12.14: a pasted number a reader of the locale could take
  // as thousands offers both readings; Enter takes the decimal one (above),
  // the other is one press away, and a plain decimal offers nothing.
  for (const [locale, pasted, decimal, grouped] of [
    ["de-AT", "1.250", "1,25 in", "1250 in"],
    ["en-US", "1,250", "1.25 in", "1250 in"],
  ] as const)
    test(`${locale}: a pasted "${pasted}" offers ${decimal} and ${grouped}`, async () => {
      const user = userEvent.setup();
      const { field, commits } = widthIn(locale);
      await user.click(field);
      await user.clear(field);
      await user.paste(pasted);
      const offer = field
        .closest("[data-numeric-field]")!
        .querySelector("[data-numeric-paste-readings]")!;
      const reading = (kind: string) =>
        offer.querySelector<HTMLButtonElement>(
          `[data-numeric-paste-reading="${kind}"]`,
        )!;
      expect(reading("decimal").textContent).toBe(decimal);
      expect(reading("decimal").getAttribute("aria-pressed")).toBe("true");
      expect(reading("grouped").textContent).toBe(grouped);
      expect(commits).toHaveLength(0);
      await user.click(reading("grouped"));
      expect(commits).toHaveLength(1);
      expect(commits[0]![0]).toBeCloseTo(1250 * ONE_INCH_PT, 6);
      expect(field.value).toBe("1250 in");
      expect(
        field
          .closest("[data-numeric-field]")!
          .querySelector("[data-numeric-paste-readings]"),
      ).toBeNull();
    });

  for (const [locale, pasted] of [
    ["de-AT", "1,250"],
    ["en-US", "1.250"],
    ["de-AT", "0.125"],
  ] as const)
    test(`${locale}: a pasted "${pasted}" reads one way and offers nothing`, async () => {
      const user = userEvent.setup();
      const { field } = widthIn(locale);
      await user.click(field);
      await user.clear(field);
      await user.paste(pasted);
      expect(
        field
          .closest("[data-numeric-field]")!
          .querySelector("[data-numeric-paste-readings]"),
      ).toBeNull();
    });

  test("a value with two separators is refused and the typed text kept", async () => {
    const user = userEvent.setup();
    const { field, commits } = widthIn("en-US");
    await user.click(field);
    await user.clear(field);
    await user.paste("8,268.5");
    await user.keyboard("{Enter}");
    expect(commits).toHaveLength(0);
    expect(field.value).toBe("8,268.5");
    expect(field.getAttribute("aria-invalid")).toBe("true");
  });

  test("two quick steps before the owner's re-read add up from the stored value", async () => {
    const user = userEvent.setup();
    const onCommit = mock((_v: number, _m: NumericCommitMeta) => {});
    // An owner that does not hand the value back between the two presses.
    const { container } = render(
      <NumericField length unit="in" value={A4_WIDTH_PT} onCommit={onCommit} />,
    );
    await user.click(input(container));
    await user.keyboard("{ArrowUp}{ArrowUp}");
    expect(onCommit.mock.calls.map(([v]) => v)[1]).toBeCloseTo(
      A4_WIDTH_PT + 2 * ONE_INCH_PT,
      6,
    );
  });
});
