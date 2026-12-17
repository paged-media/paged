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

// The multi-line draft field (src/draft-textarea.tsx): composition, a
// failed save, a retry, Escape and the keys it keeps from the canvas.

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "bun:test";
import * as React from "react";

import { DraftTextarea, type DraftCommitResult } from "../src";

afterEach(cleanup);

const flush = () =>
  act(async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  });

/** A field over a saved value whose saves answer from `answers`. */
function setup(answers: DraftCommitResult[]) {
  const saves: string[] = [];
  const keysOutside: string[] = [];
  function Host() {
    const [saved, setSaved] = React.useState("Old description");
    return (
      <div onKeyDown={(e) => keysOutside.push(e.key)}>
        <DraftTextarea
          aria-label="Description"
          value={saved}
          onCommit={(text) => {
            saves.push(text);
            const answer = answers.shift();
            if (answer !== false && typeof answer !== "string") setSaved(text);
            return answer;
          }}
        />
      </div>
    );
  }
  const view = render(<Host />);
  const box = view.getByRole("textbox", {
    name: "Description",
  }) as HTMLTextAreaElement;
  return { view, box, saves, keysOutside };
}

describe("DraftTextarea", () => {
  it("composition: Enter completes it and saves nothing; no key reaches the canvas", async () => {
    const { box, saves, keysOutside } = setup([true]);
    act(() => box.focus());
    fireEvent.compositionStart(box);
    fireEvent.change(box, { target: { value: "かな" } });
    fireEvent.keyDown(box, { key: "Enter", isComposing: true, keyCode: 229 });
    fireEvent.keyDown(box, { key: "Escape", isComposing: true, keyCode: 229 });
    fireEvent.compositionEnd(box);
    expect(box.value).toBe("かな");
    expect(saves).toEqual([]);
    fireEvent.keyDown(box, { key: "v" });
    expect(keysOutside).toEqual([]);
  });

  it("a failed save keeps both lines and says so; a retry saves them once", async () => {
    const { view, box, saves } = setup([false, true]);
    act(() => box.focus());
    fireEvent.change(box, { target: { value: "Paper fold\nhand-made" } });
    fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });
    await flush();
    expect(saves).toEqual(["Paper fold\nhand-made"]);
    expect(box.value).toBe("Paper fold\nhand-made");
    expect(box.getAttribute("aria-invalid")).toBe("true");
    const alert = view.getByRole("alert");
    expect(box.getAttribute("aria-describedby")).toBe(alert.id);
    fireEvent.click(view.getByRole("button", { name: "Try again" }));
    await flush();
    expect(saves).toEqual(["Paper fold\nhand-made", "Paper fold\nhand-made"]);
    expect(view.queryByRole("alert")).toBeNull();
    // Leaving the field after the save writes nothing more.
    fireEvent.blur(box);
    await flush();
    expect(saves).toHaveLength(2);
    expect(box.value).toBe("Paper fold\nhand-made");
  });

  it("a refusal's reason is the message", async () => {
    const { view, box } = setup(["The description is too long."]);
    fireEvent.change(box, { target: { value: "x" } });
    fireEvent.blur(box);
    await flush();
    expect(view.getByRole("alert").textContent).toContain(
      "The description is too long.",
    );
  });

  it("Escape puts the saved text back", () => {
    const { box, saves } = setup([]);
    fireEvent.change(box, { target: { value: "draft" } });
    fireEvent.keyDown(box, { key: "Escape" });
    expect(box.value).toBe("Old description");
    expect(saves).toEqual([]);
  });

  it("a new saved value replaces a clean draft and leaves a typed one alone", () => {
    function Host(props: { saved: string }) {
      return (
        <DraftTextarea
          aria-label="Notes"
          value={props.saved}
          onCommit={() => true}
        />
      );
    }
    const view = render(<Host saved="one" />);
    const box = view.getByRole("textbox") as HTMLTextAreaElement;
    view.rerender(<Host saved="two" />);
    expect(box.value).toBe("two");
    fireEvent.change(box, { target: { value: "mine" } });
    view.rerender(<Host saved="three" />);
    expect(box.value).toBe("mine");
  });
});
