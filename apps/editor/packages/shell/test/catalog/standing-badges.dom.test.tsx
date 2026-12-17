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

// The standing beside a field's label (catalog/object-field.tsx `Badges`):
// a widget that is not the numeric field (a select, a colour, a switch)
// shows its value's standing there, and a local value's reset. The numeric
// field shows both in the field itself (ui NumericField).

import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";

import { Badges } from "../../src/catalog/object-field";

afterEach(cleanup);

describe("standing badges", () => {
  test("a local value says what it overrides and resets with one press", () => {
    let resets = 0;
    const { container } = render(
      <Badges
        bound={false}
        inferred={false}
        standing={{ state: "local", inherited: "Newsreader", source: "Body" }}
        onReset={() => (resets += 1)}
      />,
    );
    expect(container.querySelector("[data-badge='local']")).not.toBeNull();
    expect(
      container.querySelector("[data-field-state-text]")!.textContent,
    ).toBe("Local override of Newsreader from Body");
    const reset = container.querySelector<HTMLButtonElement>(
      "[data-property-reset]",
    )!;
    expect(reset.getAttribute("aria-label")).toBe("Reset to Newsreader");
    fireEvent.click(reset);
    expect(resets).toBe(1);
  });

  test("an inherited value names its source; a lock its owner; neither resets", () => {
    const inherited = render(
      <Badges
        bound={false}
        inferred={false}
        standing={{ state: "inherited", source: "Feature title" }}
        onReset={() => {}}
      />,
    );
    expect(
      inherited.container.querySelector("[data-field-state-text]")!.textContent,
    ).toBe("From Feature title");
    expect(
      inherited.container.querySelector("[data-property-reset]"),
    ).toBeNull();
    cleanup();
    const locked = render(
      <Badges
        bound={false}
        inferred={false}
        standing={{ state: "locked", owner: "Layer Artwork" }}
      />,
    );
    expect(locked.container.querySelector("[data-badge='locked']")).not.toBe(
      null,
    );
    expect(
      locked.container.querySelector("[data-field-state-text]")!.textContent,
    ).toBe("Locked: Layer Artwork");
  });

  test("no standing, no binding, no inference: nothing", () => {
    const { container } = render(<Badges bound={false} inferred={false} />);
    expect(container.innerHTML).toBe("");
  });
});
