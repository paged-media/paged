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

// The kit's Refusal (Direct Layout 11.33): what was refused and why, that
// nothing changed, the remedy, the technical words behind Details, and
// Dismiss; and useActionFeedback keeps the warning's own words for Details.

import * as React from "react";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "bun:test";

import type { BundleHost } from "@paged-media/plugin-api";

import { Refusal, useActionFeedback } from "../src";

afterEach(cleanup);

describe("Refusal", () => {
  it("says what was refused, that nothing changed, the remedy and Details", () => {
    const remedy = vi.fn();
    const dismiss = vi.fn();
    const view = render(
      <Refusal
        text="Could not move the frame: the Artwork layer is locked."
        unchanged
        remedy={{ label: "Show in Layers", run: remedy }}
        details={'{"kind":"locked","details":{"node":"u1d2"}}'}
        onDismiss={dismiss}
      />,
    );
    const line = view.getByRole("status");
    expect(line.getAttribute("data-tone")).toBe("error");
    expect(line.querySelector("[data-refusal-what]")!.textContent).toBe(
      "Could not move the frame: the Artwork layer is locked.",
    );
    expect(line.querySelector("[data-refusal-unchanged]")!.textContent).toBe(
      "Nothing changed.",
    );
    // The engine's words are not in the sentence, only behind Details.
    expect(line.textContent).not.toContain("u1d2");
    const toggle = line.querySelector<HTMLButtonElement>(
      "[data-refusal-details-toggle]",
    )!;
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(line.querySelector("[data-refusal-details]")!.textContent).toContain(
      "u1d2",
    );
    fireEvent.click(line.querySelector("[data-refusal-remedy]")!);
    expect(remedy).toHaveBeenCalledTimes(1);
    fireEvent.click(line.querySelector("[data-refusal-dismiss]")!);
    expect(dismiss).toHaveBeenCalledTimes(1);
  });

  it("with text alone it stays the one error line", () => {
    const view = render(<Refusal text="Select two objects." />);
    const line = view.getByRole("status");
    expect(line.textContent).toBe("Select two objects.");
    expect(line.querySelector("[data-refusal-what]")).toBeNull();
  });
});

describe("useActionFeedback", () => {
  function Harness(props: { host: BundleHost }) {
    const { refusal, details, run } = useActionFeedback(
      props.host,
      () => {},
      "test panel",
    );
    return (
      <div>
        <button
          type="button"
          onClick={() =>
            void run(async () =>
              props.host.log.warn(
                'media.paged.draw.command.blend: rejected by engine: {"kind":"locked"}',
              ),
            )
          }
        >
          Go
        </button>
        <Refusal text={refusal} unchanged details={details} />
      </div>
    );
  }

  it("keeps the warning's own words for Details", async () => {
    const host = {
      log: { warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
    } as unknown as BundleHost;
    const view = render(<Harness host={host} />);
    await act(async () => {
      fireEvent.click(view.getByRole("button"));
    });
    const line = view.getByRole("status");
    expect(line.querySelector("[data-refusal-unchanged]")).not.toBeNull();
    fireEvent.click(line.querySelector("[data-refusal-details-toggle]")!);
    expect(line.querySelector("[data-refusal-details]")!.textContent).toBe(
      'media.paged.draw.command.blend: rejected by engine: {"kind":"locked"}',
    );
  });
});
