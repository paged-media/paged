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

// The host's widgets as a plug-in reaches them (`host.widgets`): the
// checkbox, select and slider are the editor's own controls, and the
// numeric field carries the field states through the contract.

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, mock, test } from "bun:test";

import type {
  CheckboxProps,
  NumericFieldProps,
  SelectProps,
  SliderProps,
} from "@paged-media/plugin-api";

import {
  HostCheckbox,
  HostSelect,
  HostSlider,
} from "../../../src/plugins/plugin-field-widgets";
import { HostNumericField } from "../../../src/plugins/plugin-numeric-field";

afterEach(cleanup);

describe("host.widgets through the editor", () => {
  test("Checkbox: Mixed in words, one press sets on, Show differences", () => {
    const onChange = mock((_: boolean) => {});
    const props: CheckboxProps = {
      checked: "mixed",
      label: "Hyphenate",
      onChange,
      differences: [
        { name: "Lead", checked: true },
        { name: "Caption", checked: false },
      ],
    };
    const view = render(<HostCheckbox {...props} />);
    const box = view.getByRole("checkbox", { name: "Hyphenate" });
    expect(box.getAttribute("aria-checked")).toBe("mixed");
    // It knows each target's value, so it counts them (Direct Layout §32, Mixed).
    expect(view.getByText("Mixed: 1 of 2 on")).not.toBeNull();
    fireEvent.click(view.getByRole("button", { name: "Show differences" }));
    expect(
      [...view.container.querySelectorAll("li")].map((li) => li.textContent),
    ).toEqual(["Lead: On", "Caption: Off"]);
    fireEvent.click(box);
    expect(onChange.mock.calls).toEqual([[true]]);
  });

  test("Select: an unknown imported value stays chosen and visible; Mixed is shown, never offered", () => {
    const onChange = mock((_: string) => {});
    const options: SelectProps["options"] = [
      { value: "FillProportionally", label: "Fill frame proportionally" },
      { value: "FitProportionally", label: "Fit content proportionally" },
    ];
    const view = render(
      <HostSelect
        value="CenterContentLegacy"
        options={options}
        onChange={onChange}
        ariaLabel="Fitting"
      />,
    );
    const select = view.getByRole("combobox", {
      name: "Fitting",
    }) as HTMLSelectElement;
    expect(select.value).toBe("CenterContentLegacy");
    expect(select.selectedOptions[0]!.textContent).toBe("CenterContentLegacy");
    // The first familiar option is not chosen; each keeps its identifier
    // in its details.
    const familiar = [...select.options].filter(
      (o) => o.dataset.unknown === undefined,
    );
    expect(familiar.every((o) => !o.selected)).toBe(true);
    expect(familiar[0]!.title).toBe(
      "Fill frame proportionally (FillProportionally)",
    );
    // Looked at and dismissed: nothing is written.
    fireEvent.focus(select);
    fireEvent.blur(select);
    expect(onChange).not.toHaveBeenCalled();

    view.rerender(
      <HostSelect value={null} mixed options={options} ariaLabel="Fitting" />,
    );
    expect(select.selectedOptions[0]!.textContent).toBe("Mixed");
    expect(select.selectedOptions[0]!.disabled).toBe(true);
  });

  test("Slider: the name on both controls, a drag committed once on release", () => {
    const onCommit = mock(
      (
        _: number,
        __: Parameters<NonNullable<SliderProps["onCommit"]>>[1],
      ) => {},
    );
    const view = render(
      <HostSlider
        label="Shadow opacity"
        value={42}
        min={0}
        max={100}
        suffix="%"
        onCommit={onCommit}
      />,
    );
    const thumb = view.getByRole("slider", { name: "Shadow opacity" });
    expect(view.getByRole("spinbutton", { name: "Shadow opacity" })).not.toBe(
      null,
    );
    act(() => {
      for (const v of ["50", "60", "68"])
        fireEvent.change(thumb, { target: { value: v } });
    });
    expect(onCommit).not.toHaveBeenCalled();
    act(() => {
      fireEvent.pointerUp(thumb);
    });
    expect(onCommit.mock.calls.length).toBe(1);
    expect(onCommit.mock.calls[0]![0]).toBe(68);
    expect(onCommit.mock.calls[0]![1].source).toBe("scrub");
  });

  test("NumericField: the field state passes through; locked takes no edit", () => {
    const onCommit = mock((_: number) => {});
    const props: NumericFieldProps = {
      value: 12,
      suffix: "pt",
      state: { state: "locked", owner: "Folio layer" },
      onCommit,
      ariaLabel: "Leading",
    };
    const view = render(<HostNumericField {...props} />);
    const field = view.getByRole("spinbutton", { name: "Leading" });
    expect(view.getByText("Locked: Folio layer")).not.toBeNull();
    expect((field as HTMLInputElement).readOnly).toBe(true);
    view.rerender(
      <HostNumericField
        {...props}
        state={{ state: "inherited", source: "Body" }}
      />,
    );
    expect(view.getByText("From Body")).not.toBeNull();
  });
});
