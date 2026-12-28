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

// The panel kit's controls, rendered in happy-dom: the confirmation, the
// disclosures, the refusal line and the action feedback, and the named
// icon button and pressed segment.

import * as React from "react";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "bun:test";

import type { BundleHost } from "@paged-media/plugin-api";
import {
  BUILT_IN_LOCALES,
  createStrings,
  setActiveStrings,
} from "@paged-media/strings";

import {
  About,
  ConfirmButton,
  Disclosure,
  IconButton,
  FieldInput,
  FieldSelect,
  FieldTextarea,
  LabelledBy,
  NamedAs,
  Refusal,
  Segment,
  StatusLine,
  Tab,
  status,
  useActionFeedback,
  useConfirm,
  useDisclosure,
  useFieldName,
} from "../src";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("ConfirmButton", () => {
  it("the first click asks, with focus on Cancel; only the confirmation's own button runs the action", () => {
    const onConfirm = vi.fn();
    const view = render(
      <ConfirmButton
        label="Delete"
        question="Delete the symbol Arrow?"
        details="Its 3 instances become plain artwork."
        onConfirm={onConfirm}
      />,
    );
    const button = view.getByRole("button", { name: "Delete" });
    expect(button.getAttribute("data-armed")).toBe("false");
    fireEvent.click(button);
    const dialog = view.getByRole("alertdialog");
    expect(dialog.textContent).toContain("Delete the symbol Arrow?");
    expect(dialog.getAttribute("aria-describedby")).not.toBeNull();
    expect(document.activeElement?.hasAttribute("data-confirm-cancel")).toBe(
      true,
    );
    expect(button.getAttribute("data-armed")).toBe("true");
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(button.style.color).toBe(status.error);
    // A second click on the button is no confirmation.
    fireEvent.click(button);
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.click(dialog.querySelector("[data-confirm-action]")!);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(view.queryByRole("alertdialog")).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it("Tab stays on the two choices; Cancel changes nothing", () => {
    const onConfirm = vi.fn();
    const view = render(
      <ConfirmButton
        label="Remove"
        confirmLabel="Remove"
        onConfirm={onConfirm}
      />,
    );
    fireEvent.click(view.getByRole("button", { name: "Remove" }));
    const dialog = view.getByRole("alertdialog");
    fireEvent.keyDown(document.activeElement!, { key: "Tab" });
    expect(document.activeElement?.hasAttribute("data-confirm-action")).toBe(
      true,
    );
    fireEvent.keyDown(document.activeElement!, { key: "Tab" });
    expect(document.activeElement?.hasAttribute("data-confirm-cancel")).toBe(
      true,
    );
    fireEvent.click(dialog.querySelector("[data-confirm-cancel]")!);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(view.queryByRole("alertdialog")).toBeNull();
  });

  it("a re-check that no longer holds keeps the action from running and says why", () => {
    const onConfirm = vi.fn();
    let count = 3;
    const view = render(
      <ConfirmButton
        label="Delete"
        recheck={() => (count === 3 ? null : `Now ${count} items, not 3.`)}
        onConfirm={onConfirm}
      />,
    );
    fireEvent.click(view.getByRole("button", { name: "Delete" }));
    count = 4;
    fireEvent.click(
      view.getByRole("alertdialog").querySelector("[data-confirm-action]")!,
    );
    expect(onConfirm).not.toHaveBeenCalled();
    expect(view.getByRole("alert").textContent).toBe("Now 4 items, not 3.");
  });
});

describe("DL-11.34 — Destructive confirmation", () => {
  /** A list of shows, one selected, and the button that deletes it. */
  function Shows(props: { onDelete?: (show: string) => void }) {
    const [shows, setShows] = React.useState(["Spring", "Autumn"]);
    const [selected, setSelected] = React.useState("Spring");
    return (
      <div>
        <FieldSelect
          aria-label="Show"
          value={selected}
          onChange={(e) => setSelected(e.target.value)}
        >
          {shows.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </FieldSelect>
        <ul>
          {shows.map((s) => (
            <li key={s} data-show={s}>
              {s}
            </li>
          ))}
        </ul>
        <ConfirmButton
          label="Delete show"
          question={`Delete the show ${selected}?`}
          details="Its slides stay in the document."
          target={selected}
          onConfirm={() => {
            props.onDelete?.(selected);
            setShows((all) => all.filter((s) => s !== selected));
          }}
        />
      </div>
    );
  }

  it("DL-11.34 — open, wait past four seconds, Escape: the show remains; a new selected show never inherits the pending confirmation", () => {
    vi.useFakeTimers();
    const onDelete = vi.fn();
    const view = render(<Shows onDelete={onDelete} />);
    const button = view.getByRole("button", { name: "Delete show" });
    fireEvent.click(button);
    expect(view.getByRole("alertdialog").textContent).toContain(
      "Delete the show Spring?",
    );
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    // Stable: still open, still on the safe choice.
    expect(view.getByRole("alertdialog")).not.toBeNull();
    expect(document.activeElement?.hasAttribute("data-confirm-cancel")).toBe(
      true,
    );
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(view.queryByRole("alertdialog")).toBeNull();
    expect(document.activeElement).toBe(button);
    expect(
      [...view.container.querySelectorAll("[data-show]")].map(
        (li) => li.textContent,
      ),
    ).toEqual(["Spring", "Autumn"]);

    // Asked about Spring, then Autumn is selected: the confirmation is
    // gone, and does not come back for either.
    fireEvent.click(button);
    expect(view.getByRole("alertdialog")).not.toBeNull();
    fireEvent.change(view.getByRole("combobox", { name: "Show" }), {
      target: { value: "Autumn" },
    });
    expect(view.queryByRole("alertdialog")).toBeNull();
    expect(button.getAttribute("data-armed")).toBe("false");
    fireEvent.change(view.getByRole("combobox", { name: "Show" }), {
      target: { value: "Spring" },
    });
    expect(view.queryByRole("alertdialog")).toBeNull();
    expect(onDelete).not.toHaveBeenCalled();

    // Asked again about Autumn, it deletes Autumn only.
    fireEvent.change(view.getByRole("combobox", { name: "Show" }), {
      target: { value: "Autumn" },
    });
    fireEvent.click(button);
    expect(view.getByRole("alertdialog").textContent).toContain(
      "Delete the show Autumn?",
    );
    fireEvent.click(
      view.getByRole("alertdialog").querySelector("[data-confirm-action]")!,
    );
    expect(onDelete.mock.calls).toEqual([["Autumn"]]);
    expect(
      [...view.container.querySelectorAll("[data-show]")].map(
        (li) => li.textContent,
      ),
    ).toEqual(["Spring"]);
  });
});

describe("useConfirm", () => {
  function Two(props: { onA: () => void; onB: () => void }) {
    const { armed, confirm, dialogFor } = useConfirm();
    return (
      <div>
        <button
          type="button"
          onClick={(e) => confirm("a", props.onA, {}, e.currentTarget)}
        >
          A
        </button>
        {dialogFor("a")}
        <button
          type="button"
          onClick={(e) => confirm("b", props.onB, {}, e.currentTarget)}
        >
          B
        </button>
        {dialogFor("b")}
        <span data-armed-key>{armed ?? ""}</span>
      </div>
    );
  }

  it("one confirmation at a time, beside its own button; asking for another replaces it", () => {
    const onA = vi.fn();
    const onB = vi.fn();
    const view = render(<Two onA={onA} onB={onB} />);
    const a = view.getByRole("button", { name: "A" });
    const b = view.getByRole("button", { name: "B" });
    fireEvent.click(a);
    expect(view.container.querySelector("[data-armed-key]")!.textContent).toBe(
      "a",
    );
    expect(a.nextElementSibling?.getAttribute("role")).toBe("alertdialog");
    fireEvent.click(b);
    expect(view.getAllByRole("alertdialog")).toHaveLength(1);
    expect(b.nextElementSibling?.getAttribute("role")).toBe("alertdialog");
    fireEvent.click(
      view.getByRole("alertdialog").querySelector("[data-confirm-action]")!,
    );
    expect(onB).toHaveBeenCalledTimes(1);
    expect(onA).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(b);
  });
});

describe("disclosures", () => {
  it("Disclosure is a native details: closed by default, open on request, toggled by the user", () => {
    const onToggle = vi.fn();
    const view = render(
      <>
        <Disclosure summary="Closed" data-closed="">
          <p>inside</p>
        </Disclosure>
        <Disclosure summary="Open" defaultOpen onToggle={onToggle}>
          <p>inside</p>
        </Disclosure>
      </>,
    );
    const [closed, open] = view.container.querySelectorAll("details");
    expect(closed!.open).toBe(false);
    expect(closed!.hasAttribute("data-closed")).toBe(true);
    expect(closed!.querySelector("summary")!.textContent).toBe("Closed");
    // The content stays mounted while closed.
    expect(closed!.querySelector("p")).not.toBeNull();
    expect(open!.open).toBe(true);
    // The element's own toggle event updates the summary's state.
    act(() => {
      open!.open = false;
    });
    fireEvent(open!, new Event("toggle"));
    expect(onToggle).toHaveBeenCalledWith(false);
  });

  it("About is collapsed, says About, and its body's text is exactly the note", () => {
    const view = render(
      <About attr="data-note">The longer explanation.</About>,
    );
    const details = view.container.querySelector("details")!;
    expect(details.open).toBe(false);
    expect(details.querySelector("summary")!.textContent).toBe("About");
    expect(view.container.querySelector("[data-note]")!.textContent).toBe(
      "The longer explanation.",
    );
  });

  it("About speaks the editor's language", () => {
    setActiveStrings(createStrings("de", BUILT_IN_LOCALES["de"]));
    try {
      const view = render(<About>Text</About>);
      expect(view.container.querySelector("summary")!.textContent).toBe(
        "Hinweise",
      );
    } finally {
      setActiveStrings(createStrings());
    }
  });

  it("useDisclosure gives the header aria-expanded and points it at the open content", () => {
    function Section() {
      const d = useDisclosure(false);
      return (
        <div>
          <button type="button" {...d.toggle}>
            Section
          </button>
          {d.open ? <div {...d.region}>body</div> : null}
        </div>
      );
    }
    const view = render(<Section />);
    const button = view.getByRole("button");
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(button.hasAttribute("aria-controls")).toBe(false);
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    const id = button.getAttribute("aria-controls")!;
    expect(view.container.querySelector(`[id="${id}"]`)!.textContent).toBe(
      "body",
    );
  });
});

describe("status lines", () => {
  it("StatusLine carries its tone and renders nothing without text", () => {
    const view = render(
      <>
        <StatusLine tone="ok" attr="data-done">
          Saved.
        </StatusLine>
        <StatusLine tone="error">{null}</StatusLine>
      </>,
    );
    const lines = view.getAllByRole("status");
    expect(lines).toHaveLength(1);
    expect(lines[0]!.getAttribute("data-tone")).toBe("ok");
    expect(lines[0]!.hasAttribute("data-done")).toBe(true);
    expect(lines[0]!.style.borderLeft).toContain(status.ok);
  });

  it("Refusal is an error line, or nothing", () => {
    const view = render(<Refusal text="Select two objects." />);
    expect(view.getByRole("status").getAttribute("data-tone")).toBe("error");
    view.rerender(<Refusal text={null} />);
    expect(view.queryByRole("status")).toBeNull();
  });
});

describe("useActionFeedback", () => {
  const fakeHost = () => {
    const warn = vi.fn();
    return {
      host: {
        log: { warn, info: vi.fn(), debug: vi.fn() },
      } as unknown as BundleHost,
      warn,
    };
  };

  function Harness(props: {
    host: BundleHost;
    work: (host: BundleHost) => Promise<unknown>;
    after: () => void;
  }) {
    const { refusal, run } = useActionFeedback(
      props.host,
      props.after,
      "test panel",
    );
    return (
      <div>
        <button
          type="button"
          onClick={() => void run(() => props.work(props.host))}
        >
          Go
        </button>
        <Refusal text={refusal} />
      </div>
    );
  }

  it("shows the command's refusal in the panel and still logs it", async () => {
    const { host, warn } = fakeHost();
    const after = vi.fn();
    const view = render(
      <Harness
        host={host}
        after={after}
        work={async (h) => {
          h.log.warn(
            "media.paged.draw.command.defineSymbol: nothing capturable in the selection — no-op",
          );
        }}
      />,
    );
    await act(async () => {
      fireEvent.click(view.getByRole("button"));
    });
    expect(view.getByRole("status").textContent).toBe(
      "Nothing capturable in the selection.",
    );
    expect(warn).toHaveBeenCalledTimes(1);
    expect(after).toHaveBeenCalledTimes(1);
  });

  it("shows a thrown error (logged under the panel's name), and nothing when the action succeeds", async () => {
    const { host, warn } = fakeHost();
    let fail = true;
    const view = render(
      <Harness
        host={host}
        after={() => {}}
        work={async () => {
          if (fail) throw new Error("the engine refused the batch");
        }}
      />,
    );
    await act(async () => {
      fireEvent.click(view.getByRole("button"));
    });
    expect(view.getByRole("status").textContent).toBe(
      "The engine refused the batch.",
    );
    expect(warn).toHaveBeenCalledWith(
      "test panel: the engine refused the batch",
    );
    fail = false;
    await act(async () => {
      fireEvent.click(view.getByRole("button"));
    });
    expect(view.queryByRole("status")).toBeNull();
  });
});

describe("named controls", () => {
  it("IconButton is named in words, and the glyph is hidden from the name", () => {
    const view = render(
      <IconButton label="Delete swatch" data-action="remove" onClick={() => {}}>
        ✕
      </IconButton>,
    );
    const button = view.getByRole("button", { name: "Delete swatch" });
    expect(button.getAttribute("type")).toBe("button");
    expect(button.title).toBe("Delete swatch");
    expect(button.textContent).toBe("✕");
    expect(button.querySelector('[aria-hidden="true"]')!.textContent).toBe("✕");
    expect(button.hasAttribute("data-action")).toBe(true);
  });

  it("Segment says whether it is on with aria-pressed and data-active", () => {
    const view = render(
      <div role="group">
        <Segment pressed>Paragraph</Segment>
        <Segment pressed={false}>Character</Segment>
      </div>,
    );
    const [on, off] = view.getAllByRole("button");
    expect(on!.getAttribute("aria-pressed")).toBe("true");
    expect(on!.getAttribute("data-active")).toBe("true");
    expect(off!.getAttribute("aria-pressed")).toBe("false");
    expect(off!.getAttribute("data-active")).toBe("false");
  });

  it("Tab is a tab that says whether it is selected", () => {
    const view = render(
      <div role="tablist">
        <Tab selected>Paragraph</Tab>
        <Tab selected={false}>Character</Tab>
      </div>,
    );
    const tabs = view.getAllByRole("tab");
    expect(tabs.map((t) => t.getAttribute("aria-selected"))).toEqual([
      "true",
      "false",
    ]);
    expect(tabs[0]!.getAttribute("data-active")).toBe("true");
    expect(view.getByRole("tab", { selected: true }).textContent).toBe(
      "Paragraph",
    );
  });
});

describe("row labels", () => {
  function Field(props: { "aria-label"?: string }) {
    return <input {...useFieldName(props)} />;
  }

  it("a control without a name takes the row label's; one with a name keeps it", () => {
    const view = render(
      <div>
        <span id="size-label">Size</span>
        <LabelledBy id="size-label">
          <Field />
          <Field aria-label="Size unit" />
          <NamedAs name="Leading">
            <Field />
          </NamedAs>
          <NamedAs name="Ignored" fallback>
            <Field />
          </NamedAs>
        </LabelledBy>
        <NamedAs name="Tracking" fallback>
          <Field />
        </NamedAs>
        <Field />
      </div>,
    );
    const [inRow, named, inner, rowWins, fallback, outside] =
      view.getAllByRole("textbox");
    expect(inRow!.getAttribute("aria-labelledby")).toBe("size-label");
    expect(view.getAllByRole("textbox", { name: "Size" })).toEqual([
      inRow!,
      rowWins!,
    ]);
    expect(named!.hasAttribute("aria-labelledby")).toBe(false);
    expect(view.getByRole("textbox", { name: "Size unit" })).toBe(named!);
    // The nearest naming wins.
    expect(inner!.getAttribute("aria-label")).toBe("Leading");
    expect(inner!.hasAttribute("aria-labelledby")).toBe(false);
    // A fallback name yields to the row's; alone, it names the control.
    expect(rowWins!.getAttribute("aria-labelledby")).toBe("size-label");
    expect(fallback!.getAttribute("aria-label")).toBe("Tracking");
    expect(outside!.hasAttribute("aria-labelledby")).toBe(false);
    expect(outside!.hasAttribute("aria-label")).toBe(false);
  });

  it("the native fields take their row's name and keep everything else", () => {
    const view = render(
      <div>
        <span id="row">Style</span>
        <LabelledBy id="row">
          <FieldSelect data-picker="" defaultValue="b">
            <option value="a">A</option>
            <option value="b">B</option>
          </FieldSelect>
          <FieldInput placeholder="Name" />
          <FieldTextarea aria-label="Source" />
        </LabelledBy>
      </div>,
    );
    const select = view.getByRole("combobox", { name: "Style" });
    expect((select as HTMLSelectElement).value).toBe("b");
    expect(select.hasAttribute("data-picker")).toBe(true);
    expect(view.getAllByRole("textbox", { name: "Style" })).toHaveLength(1);
    expect(view.getByRole("textbox", { name: "Source" }).tagName).toBe(
      "TEXTAREA",
    );
  });
});
