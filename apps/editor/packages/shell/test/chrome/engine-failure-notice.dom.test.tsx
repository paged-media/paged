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

// The engine-failure notice (UXI-ASY-005) and whose page it is: an editor
// that is the page offers Reload; an embedded one never reloads its host's
// page: it offers the host's restart when the host gave one, and no
// button otherwise. It names the last recovery copy the journal confirmed,
// or says none was (Direct Layout 13.25), and copies a report.

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, test } from "bun:test";

import type { CanvasClient } from "@paged-media/client";
import {
  memoryFs,
  memoryLiveness,
  RecoveryJournal,
} from "@paged-media/repository";

import {
  EngineFailureNotice,
  engineRecovery,
  setEngineRestart,
} from "../../src/chrome/EngineFailureNotice";
import { CanvasClientProvider } from "../../src/state/canvas-client-context";
import { EditorRoot } from "../../src/state/editor-root";
import { attachRecovery, writeCheckpoint } from "../../src/state/recovery";
import { saveStateOf } from "../../src/state/save-status";
import {
  createEditorScope,
  EditorScopeProvider,
  type EditorScope,
} from "../../src/state/editor-scope";

afterEach(() => cleanup());

/** A client whose engine can be made to stop. */
function failingClient(failedToStart = false) {
  let failure: Error | null = null;
  const listeners = new Set<(e: Error) => void>();
  return {
    client: {
      get failure() {
        return failure;
      },
      get failedToStart() {
        return failure !== null && failedToStart;
      },
      onFatal(l: (e: Error) => void) {
        listeners.add(l);
        return () => listeners.delete(l);
      },
    } as unknown as CanvasClient,
    stop() {
      failure = new Error("the worker stopped");
      for (const l of [...listeners]) l(failure);
    },
  };
}

function mount(
  ownsPage: boolean,
  scope: EditorScope = createEditorScope(),
  failedToStart = false,
) {
  const engine = failingClient(failedToStart);
  const view = render(
    <EditorScopeProvider scope={scope}>
      <EditorRoot ownsPage={ownsPage}>
        <CanvasClientProvider client={engine.client}>
          <EngineFailureNotice />
        </CanvasClientProvider>
      </EditorRoot>
    </EditorScopeProvider>,
  );
  const notice = () =>
    view.container.querySelector<HTMLElement>("[data-engine-failure]");
  const recoveryButton = () =>
    notice()!.querySelector<HTMLElement>("[data-engine-recovery]");
  return { scope, engine, notice, recoveryButton };
}

describe("the engine-failure notice", () => {
  test("an editor that is the page offers Reload, which reloads the page", () => {
    const { scope, engine, notice, recoveryButton } = mount(true);
    expect(notice()).toBeNull();
    act(() => engine.stop());
    const button = recoveryButton()!;
    expect(button.getAttribute("data-engine-recovery")).toBe("reload");
    expect(button.textContent).toBe("Reload");
    // No journal is kept here: the notice does not promise a copy.
    expect(notice()!.textContent).toContain("reloading may lose it");
    expect(notice()!.textContent).toContain(
      "This editor keeps no recovery copy",
    );
    let reloaded = 0;
    engineRecovery(scope, () => void reloaded++)!.run();
    expect(reloaded).toBe(1);
  });

  test("an engine that never started says so, and speaks of no work", () => {
    const { engine, notice, recoveryButton } = mount(true, undefined, true);
    act(() => engine.stop());
    const text = notice()!.textContent;
    expect(text).toStartWith(
      "Paged could not startCheck your connection, then reload the page.",
    );
    expect(text).not.toContain("recovery copy");
    expect(recoveryButton()!.textContent).toBe("Reload");
  });

  test("an embedded editor offers the host's restart and never a reload", () => {
    const scope = createEditorScope();
    let restarted = 0;
    setEngineRestart(scope, () => void restarted++);
    const { engine, notice, recoveryButton } = mount(false, scope);
    act(() => engine.stop());
    const button = recoveryButton()!;
    expect(button.getAttribute("data-engine-recovery")).toBe("restart");
    expect(button.textContent).toBe("Restart");
    // It keeps no copy, and says so: the restart goes on from the last
    // saved version.
    expect(notice()!.textContent).toContain(
      "No copy of the edits since the last save is kept: restart the editor to go on from the last saved version.",
    );
    let reloaded = 0;
    expect(engineRecovery(scope, () => void reloaded++)!.kind).toBe("restart");
    act(() => {
      fireEvent.click(button);
    });
    expect(restarted).toBe(1);
    expect(reloaded).toBe(0);
  });

  test("an embedded editor whose host gave no restart has no button", () => {
    const { scope, engine, notice, recoveryButton } = mount(false);
    act(() => engine.stop());
    expect(notice()).not.toBeNull();
    expect(recoveryButton()).toBeNull();
    expect(notice()!.textContent).toContain(
      "close the editor and open it again to go on from the last saved version.",
    );
    expect(engineRecovery(scope, () => undefined)).toBeNull();
    // A restart handed over later shows.
    act(() => setEngineRestart(scope, () => undefined));
    expect(recoveryButton()!.getAttribute("data-engine-recovery")).toBe(
      "restart",
    );
  });

  test("it names the last recovery copy the journal confirmed, says when there is none, and copies a report", async () => {
    const scope = createEditorScope();
    const journal = new RecoveryJournal(memoryFs(), {
      liveness: memoryLiveness(),
    });
    attachRecovery(scope, {
      journal,
      session: await journal.begin(),
      identify: () => ({ key: "t:1", stable: false }),
      offers: [],
    });
    const { engine, notice } = mount(true, scope);
    const store = saveStateOf(scope);
    store.dispatch({
      type: "opened",
      origin: { kind: "opened", name: "Issue 04" },
      at: 1,
    });
    store.dispatch({ type: "dirty", dirty: true });
    // Seven edits, kept as a recovery copy.
    await act(async () => {
      await writeCheckpoint(
        scope,
        {
          exportPaged: async () => new Uint8Array([1, 2, 3]),
          editMark: 7,
          documentMeta: async () => ({ dirty: true }),
        } as never,
        { reason: "idle", name: "Issue 04", pages: 2 },
      );
    });
    act(() => engine.stop());
    const point = notice()!.querySelector("[data-engine-recovery-point]")!;
    expect(point.getAttribute("data-engine-recovery-point")).toBe("confirmed");
    expect(point.textContent).toMatch(/^Last recovery copy: .+ · 7 changes$/);
    expect(notice()!.textContent).toContain("reload to get it back");

    // Copy report puts what happened on the clipboard.
    const copied: string[] = [];
    const before = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (t: string) => void copied.push(t) },
    });
    try {
      const copy = notice()!.querySelector<HTMLElement>(
        "[data-engine-copy-report]",
      )!;
      expect(copy.textContent).toBe("Copy report");
      await act(async () => {
        fireEvent.click(copy);
      });
      expect(copy.getAttribute("data-engine-copy-report")).toBe("copied");
      expect(copied).toHaveLength(1);
      expect(copied[0]).toContain("the canvas engine stopped");
      expect(copied[0]).toContain("Error: the worker stopped");
      expect(copied[0]).toContain("7 changes");
    } finally {
      if (before) Object.defineProperty(navigator, "clipboard", before);
      else delete (navigator as { clipboard?: unknown }).clipboard;
    }
  });

  test("an embedded editor with no recovery journal claims no recovery point: it names the host's last save and copies a report", async () => {
    const scope = createEditorScope();
    setEngineRestart(scope, () => undefined);
    const store = saveStateOf(scope);
    store.dispatch({
      type: "opened",
      origin: { kind: "opened", name: "Card" },
      at: 1,
    });
    const { engine, notice, recoveryButton } = mount(false, scope);
    act(() => engine.stop());
    // Nothing saved yet: no copy anywhere, said plainly.
    expect(notice()!.querySelector("[data-engine-saved]")!.textContent).toBe(
      "Not saved since it was opened",
    );
    // The host saved revision 48; the notice names it, and only it.
    act(() => {
      store.dispatch({ type: "save-started", at: 2, revision: 48 });
      store.dispatch({ type: "stored", destination: { kind: "host" } });
      store.dispatch({ type: "save-finished", at: 3 });
    });
    const text = notice()!.textContent!;
    expect(text).not.toContain("Last recovery copy");
    expect(text).toContain("This editor keeps no recovery copy");
    expect(notice()!.querySelector("[data-engine-saved]")!.textContent).toMatch(
      /^Last save: the host · .+ · revision 48$/,
    );
    expect(recoveryButton()!.getAttribute("data-engine-recovery")).toBe(
      "restart",
    );
    const copied: string[] = [];
    const before = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (t: string) => void copied.push(t) },
    });
    try {
      await act(async () => {
        fireEvent.click(
          notice()!.querySelector<HTMLElement>("[data-engine-copy-report]")!,
        );
      });
      expect(copied[0]).toContain(
        "Recovery: This editor keeps no recovery copy",
      );
      expect(copied[0]).toMatch(
        /Saved: Last save: the host · .+ · revision 48/,
      );
    } finally {
      if (before) Object.defineProperty(navigator, "clipboard", before);
      else delete (navigator as { clipboard?: unknown }).clipboard;
    }
  });

  test("a journal that confirmed no copy says so", async () => {
    const scope = createEditorScope();
    const journal = new RecoveryJournal(memoryFs(), {
      liveness: memoryLiveness(),
    });
    attachRecovery(scope, {
      journal,
      session: await journal.begin(),
      identify: () => ({ key: "t:1", stable: false }),
      offers: [],
    });
    const { engine, notice } = mount(true, scope);
    act(() => engine.stop());
    expect(
      notice()!
        .querySelector("[data-engine-recovery-point]")!
        .getAttribute("data-engine-recovery-point"),
    ).toBe("none");
    expect(notice()!.textContent).toContain(
      "No recovery copy could be confirmed",
    );
    expect(notice()!.textContent).toContain("reloading may lose it");
  });
});
