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

// The data workspace's steps in a narrow dock (Direct Layout 30.01): one
// step selector names the step and where it stands, moves to the previous
// and next step and picks any step; a wide workspace keeps the six tabs.

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  setDefaultTimeout,
} from "bun:test";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { createElement } from "react";

import { covers } from "@paged-media/test-kit";

import {
  compactSteps,
  StepSelector,
  STEPS_MIN_WIDTH,
} from "../src/panels/step-selector";
import { workflowStates, type WorkflowStepId } from "../src/workflow";
import { readiness, unitEnv, type DataEnv } from "./conformance/env";
import { PANEL } from "./conformance/scenarios";

const q = (root: ParentNode, sel: string): HTMLElement => {
  const el = root.querySelector(sel);
  if (!el) throw new Error(`no ${sel}`);
  return el as HTMLElement;
};

const STATES = workflowStates({
  sources: 1,
  records: 24,
  bindings: 0,
  previewed: false,
  problems: null,
  published: false,
});

afterEach(cleanup);

describe("the step selector", () => {
  it("a narrow workspace takes the selector, a wide one (or one not measured) the tabs", () => {
    expect(compactSteps(STEPS_MIN_WIDTH - 1)).toBe(true);
    expect(compactSteps(STEPS_MIN_WIDTH)).toBe(false);
    expect(compactSteps(null)).toBe(false);
  });

  it("names the step and its place, steps back and on, and picks any step", () => {
    const went: WorkflowStepId[] = [];
    const { container } = render(
      createElement(StepSelector, {
        states: STATES,
        selected: "records",
        onGo: (s: WorkflowStepId) => went.push(s),
      }),
    );
    expect(q(container, "[data-data-step-position]").textContent).toBe(
      "Step · 2 of 6",
    );
    const select = q(container, "[data-data-step-select]") as HTMLSelectElement;
    expect(select.value).toBe("records");
    expect(
      [...select.options].map((o) => o.textContent?.split(" · ")[0]),
    ).toEqual([
      "1. Connect source",
      "2. Choose records",
      "3. Bind fields",
      "4. Preview variants",
      "5. Validate",
      "6. Publish",
    ]);
    // The state of each step reads in its option.
    expect(select.options[0]!.textContent).toBe("1. Connect source · done");
    fireEvent.click(q(container, "[data-data-step-previous]"));
    fireEvent.click(q(container, "[data-data-step-next]"));
    fireEvent.change(select, { target: { value: "publish" } });
    expect(went).toEqual(["connect", "bind", "publish"]);
  });

  it("the first step has no previous, the last no next", () => {
    const { container, rerender } = render(
      createElement(StepSelector, {
        states: STATES,
        selected: "connect",
        onGo: () => undefined,
      }),
    );
    expect(
      (q(container, "[data-data-step-previous]") as HTMLButtonElement).disabled,
    ).toBe(true);
    rerender(
      createElement(StepSelector, {
        states: STATES,
        selected: "publish",
        onGo: () => undefined,
      }),
    );
    expect(
      (q(container, "[data-data-step-next]") as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(q(container, "[data-data-step-position]").textContent).toBe(
      "Step · 6 of 6",
    );
  });
});

const gate = readiness(false);

describe.skipIf(!gate.ready)("the data workspace in a narrow dock", () => {
  setDefaultTimeout(60_000);
  let env: DataEnv;
  let width = 320;
  const Real = globalThis.ResizeObserver;
  beforeEach(async () => {
    // The dock's width, as a ResizeObserver reports it.
    globalThis.ResizeObserver = class {
      constructor(private readonly cb: ResizeObserverCallback) {}
      observe() {
        this.cb(
          [{ contentRect: { width } } as ResizeObserverEntry],
          this as unknown as ResizeObserver,
        );
      }
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    env = await unitEnv();
  });
  afterEach(() => {
    cleanup();
    globalThis.ResizeObserver = Real;
    env.dispose();
  });

  const mount = () =>
    render(
      createElement(env.panel(PANEL.workspace).component as never, {
        paged: env.host.editor,
        api: {},
      }),
    ).container;

  it("collapses the six steps to one selector that moves between them", async () => {
    covers("panel:media.paged.data.panel.workspace");
    width = 320;
    const root = mount();
    const ws = q(root, "[data-data-workspace]");
    expect(ws.dataset.dataSteps).toBe("selector");
    expect(root.querySelector("[data-data-step]")).toBeNull();
    expect(ws.dataset.dataWorkspace).toBe("connect");
    expect(q(root, "[data-data-step-position]").textContent).toBe(
      "Step · 1 of 6",
    );
    await act(async () => {
      fireEvent.click(q(root, "[data-data-step-next]"));
    });
    expect(ws.dataset.dataWorkspace).toBe("records");
    expect(q(root, "[data-data-step-position]").textContent).toBe(
      "Step · 2 of 6",
    );
    await act(async () => {
      fireEvent.change(q(root, "[data-data-step-select]"), {
        target: { value: "publish" },
      });
    });
    expect(ws.dataset.dataWorkspace).toBe("publish");
    // The step body is labelled by the selector.
    const body = q(root, '[role="group"][aria-labelledby]');
    expect(body.getAttribute("aria-labelledby")).toBe(
      q(root, "[data-data-step-select]").id,
    );
  });

  it("a wide workspace keeps the six tabs", () => {
    width = 900;
    const root = mount();
    expect(q(root, "[data-data-workspace]").dataset.dataSteps).toBe("tabs");
    expect(root.querySelectorAll("[data-data-step]").length).toBe(6);
    expect(root.querySelector("[data-data-step-selector]")).toBeNull();
  });
});
