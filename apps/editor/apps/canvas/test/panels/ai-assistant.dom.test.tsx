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

// AI Assistant (paged.ai-assistant, the shell's AIAssistant): Ask about
// the open document, or build a new one from a brief. What it checks on
// this device is the publication's issues and a local text fit check
// (Direct Layout 22.02), never sent. There is no AI service in this lane: a
// request fails, and the panel must say so in words.

import { afterEach, describe, expect, test } from "bun:test";
import { covers } from "@paged-media/test-kit";
import { resetAiAvailability, setAiAvailability } from "@paged-media/shell";
import { AIAssistant } from "@paged-media/shell/ai-assistant-ui";

import { usePublicationIssuesSource } from "../../src/issues/publication-issues";
import { richScene } from "./fixtures";
import { mountPanel, unmountAll, type PanelHarness } from "./harness";
import { structureIdml } from "./support/structure";

afterEach(() => {
  unmountAll();
  resetAiAvailability();
});

type H = PanelHarness<unknown>;

/** The panel, with the editor's gatherer of the publication's issues. */
function WithIssues() {
  usePublicationIssuesSource();
  return <AIAssistant />;
}

async function until(h: H, sel: string): Promise<HTMLElement> {
  for (let i = 0; i < 50; i++) {
    const el = h.root.querySelector<HTMLElement>(sel);
    if (el) return el;
    await h.settle();
  }
  throw new Error(`nothing matches ${sel}`);
}

const panel = (h: H) =>
  h.root.querySelector<HTMLElement>("[data-ai-assistant]")!;
const view = (h: H) => panel(h).getAttribute("data-ai-assistant-view");

describe("AI Assistant panel", () => {
  test("no document: only the brief is offered", async () => {
    covers("panel:paged.ai-assistant");
    const h = await mountPanel(AIAssistant, {
      id: "paged.ai-assistant",
      document: "none",
    });
    expect(view(h)).toBe("brief");
    expect(h.root.querySelector("[data-new-from-brief]")).not.toBeNull();
    expect(h.view.getByRole("textbox", { name: "Brief" })).toBeTruthy();
  });

  test("a document: Ask, with the publication's issues counted on this device", async () => {
    covers("panel:paged.ai-assistant");
    // The structure fixture has an image whose file is missing.
    const h = await mountPanel(WithIssues, {
      id: "paged.ai-assistant",
      document: structureIdml(),
    });
    expect(view(h)).toBe("ask");
    const issues = await until(h, "[data-ai-issues]:not([data-ai-issues='0'])");
    expect(issues.textContent).toContain("publication issue");
    expect(issues.textContent).toContain("Checked on this device");
    // The device's own diagnosis is gone from the panel: one list of
    // issues, the publication's.
    expect(h.root.querySelector("[data-ai-diagnosis]")).toBeNull();
    h.registerPanel({
      id: "paged.preflight",
      title: "Preflight",
      component: () => null,
    } as never);
    await h.click(
      h.root.querySelector("[data-cockpit-action='ai-show-issues']")!,
    );
    // Show issues goes where they are listed and fixed.
    expect(h.dock()).toMatchObject({ active: "paged.preflight" });
    expect(
      h.view.getByRole("textbox", { name: "Ask the AI Assistant" }),
    ).toBeTruthy();
  });

  test("Ask is disabled until there is a request", async () => {
    covers("panel:paged.ai-assistant");
    setAiAvailability("available");
    const h = await mountPanel(AIAssistant, {
      id: "paged.ai-assistant",
      scene: richScene,
    });
    const ask = h.view.getByRole("button", {
      name: "Ask Claude",
    }) as HTMLButtonElement;
    expect(ask.disabled).toBe(true);
    await h.user.type(
      h.view.getByRole("textbox", { name: "Ask the AI Assistant" }),
      "make this calmer",
    );
    await h.settle();
    expect(ask.disabled).toBe(false);
  });

  test("a request the service refuses ends in a worded error, and Done clears it", async () => {
    covers("panel:paged.ai-assistant");
    // The probe said yes; the request itself fails (no proxy behind it).
    setAiAvailability("available");
    const h = await mountPanel(AIAssistant, {
      id: "paged.ai-assistant",
      scene: richScene,
    });
    await h.user.type(
      h.view.getByRole("textbox", { name: "Ask the AI Assistant" }),
      "make this calmer",
    );
    const from = h.mark();
    await h.click(h.view.getByRole("button", { name: "Ask Claude" }));
    await h.settle();
    // Editor ADR 1241: the request waits for consent, then is sent.
    await h.click(h.view.getByRole("button", { name: "Send to Claude" }));
    await h.settle();
    const error = h.root.querySelector("[data-ai-proposal-error]")!;
    expect(error.getAttribute("role")).toBe("alert");
    expect(error.textContent!.length).toBeGreaterThan(2);
    expect(error.textContent).not.toContain("{");
    // Nothing reached the document.
    expect(h.mutations(from)).toEqual([]);
    expect(h.sent("executeScript", from)).toEqual([]);
    await h.click(h.view.getByRole("button", { name: "Done" }));
    expect(h.root.querySelector("[data-ai-proposal-error]")).toBeNull();
  });

  // UX audit F-25 (fixed): with no AI service the panel says so up front.
  test("PN-355 (UX F-25): with no AI service, the panel says so before a request is made", async () => {
    covers("panel:paged.ai-assistant");
    setAiAvailability("unavailable");
    const h = await mountPanel(AIAssistant, {
      id: "paged.ai-assistant",
      scene: richScene,
    });
    await h.user.type(
      h.view.getByRole("textbox", { name: "Ask the AI Assistant" }),
      "make this calmer",
    );
    await h.settle();
    const ask = h.view.getByRole("button", {
      name: "Ask Claude",
    }) as HTMLButtonElement;
    expect(ask.disabled).toBe(true);
    expect(
      h.root.querySelector("[data-ai-unavailable]")?.textContent,
    ).toContain("not available");
  });

  test("DL-22.02 — Cancel at the review step, run the local fit check and undo a text edit. Verify that no assistant request was sent", async () => {
    covers("panel:paged.ai-assistant");
    setAiAvailability("available");
    // Every request to the editor's AI service goes through fetch.
    const sent: string[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      if (url.includes("/api/ai")) {
        sent.push(url);
        throw new Error("no AI service in this test");
      }
      return realFetch(input, init);
    }) as typeof fetch;
    try {
      const h = await mountPanel(AIAssistant, {
        id: "paged.ai-assistant",
        document: "blank",
      });
      await h.mutate({
        op: "insertTextFrame",
        args: { pageId: h.handle!.pageIds[0], bounds: [100, 40, 160, 300] },
      } as never);
      const stories = (await h.client.collection("stories")) as {
        selfId: string;
      }[];
      const storyId = stories[stories.length - 1]!.selfId;
      await h.mutate({
        op: "insertText",
        args: { storyId, offset: 0, text: "The shape of paper" },
      } as never);
      await h.selectText(storyId, 0, 18);
      const textOf = async () =>
        (
          (await h.get(`story:${storyId}`, "text")) as {
            value?: unknown;
          }
        ).value;

      // Ask is explicit: the request waits at the review, which shows what
      // would leave the device, the four selected words among it.
      await h.user.type(
        h.view.getByRole("textbox", { name: "Ask the AI Assistant" }),
        "Suggest three shorter headlines.",
      );
      await h.click(h.view.getByRole("button", { name: "Ask Claude" }));
      const excerpt = await until(h, "[data-ai-consent-excerpt]");
      expect(excerpt.textContent).toBe(
        "the selected text: “The shape of paper” (4 words)",
      );
      expect(
        h.root.querySelector("[data-ai-consent-scope]")?.textContent,
      ).toContain("your request: “Suggest three shorter headlines.”");

      // Cancel at the review step.
      await h.click(
        h.root.querySelector("[data-cockpit-action='ai-consent-cancel']")!,
      );
      expect(h.root.querySelector("[data-ai-consent]")).toBeNull();

      // The local fit check, offline: the selected words fit.
      const check = h.root.querySelector<HTMLElement>(
        "[data-cockpit-action='ai-check-fit']",
      )!;
      expect(check.nextElementSibling?.textContent).toBe("Offline");
      await h.click(check);
      const fit = await until(h, "[data-ai-fit]");
      expect(fit.getAttribute("data-ai-fit")).toBe("selection:fits");
      expect(fit.textContent).toBe("The selected text fits its frames.");

      // Undo a text edit.
      await h.mutate({
        op: "insertText",
        args: { storyId, offset: 18, text: " today" },
      } as never);
      expect(await textOf()).toBe("The shape of paper today");
      const undone = await h.client.undo();
      expect(undone.kind).toBe("undoApplied");
      expect(await textOf()).toBe("The shape of paper");

      // A review made for one selection does not survive another: it is
      // withdrawn, and says nothing was sent.
      await h.user.type(
        h.view.getByRole("textbox", { name: "Ask the AI Assistant" }),
        "Make it shorter.",
      );
      await h.click(h.view.getByRole("button", { name: "Ask Claude" }));
      await until(h, "[data-ai-consent]");
      await h.selectText(storyId, 4, 9);
      await until(h, "[data-ai-review-withdrawn]");
      expect(h.root.querySelector("[data-ai-consent]")).toBeNull();

      // No assistant request was sent.
      await h.settle();
      expect(sent).toEqual([]);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
