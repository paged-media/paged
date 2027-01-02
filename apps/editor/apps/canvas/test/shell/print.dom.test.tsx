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

// File ▸ Print… (Direct Layout DG): the document's PDF in a hidden,
// sandboxed frame whose print dialog opens; a browser whose frame will not
// print gets the PDF as a named download, and nothing claims it printed.

import { afterEach, describe, expect, test } from "bun:test";

import {
  createEditorScope,
  operationFeedbackOf,
  setApplication,
} from "@paged-media/shell";
import { covers } from "@paged-media/test-kit";

import {
  buildPrintCommands,
  PAGED_FILE_PRINT,
  PRINT_SANDBOX,
  printAndSay,
  printFileName,
  printPdf,
  type PrintOutcome,
} from "../../src/app/print-pdf";

afterEach(() => {
  for (const f of document.querySelectorAll("[data-paged-print]")) f.remove();
});

/** The print frame `printPdf` appended, loaded with a window whose print
 *  `print` stands in for. */
function loadFrame(print: () => void) {
  const frame = document.querySelector<HTMLIFrameElement>(
    "iframe[data-paged-print]",
  )!;
  expect(frame).not.toBeNull();
  const view = new EventTarget() as EventTarget & {
    print(): void;
    focus(): void;
  };
  view.print = print;
  view.focus = () => undefined;
  Object.defineProperty(frame, "contentWindow", {
    configurable: true,
    get: () => view,
  });
  frame.dispatchEvent(new Event("load"));
  return { frame, view };
}

describe("File ▸ Print…", () => {
  test("the PDF goes into a hidden, sandboxed frame whose print dialog opens; the frame goes after printing", async () => {
    let printed = 0;
    const done = printPdf(new Uint8Array([37, 80, 68, 70]), "A (print).pdf");
    const { frame, view } = loadFrame(() => void printed++);
    expect(await done).toBe("opened");
    expect(printed).toBe(1);
    expect(frame.getAttribute("sandbox")).toBe(PRINT_SANDBOX);
    expect(PRINT_SANDBOX.split(" ").sort()).toEqual([
      "allow-modals",
      "allow-same-origin",
    ]);
    expect(frame.getAttribute("aria-hidden")).toBe("true");
    expect(frame.src.startsWith("blob:")).toBe(true);
    expect(frame.isConnected).toBe(true);
    view.dispatchEvent(new Event("afterprint"));
    expect(frame.isConnected).toBe(false);
  });

  test("a frame that will not print, or never loads, is blocked", async () => {
    const refused = printPdf(new Uint8Array([1]), "A (print).pdf");
    const { frame } = loadFrame(() => {
      throw new Error("blocked");
    });
    expect(await refused).toBe("blocked");
    expect(frame.isConnected).toBe(false);
    expect(
      await printPdf(new Uint8Array([1]), "A (print).pdf", { timeoutMs: 5 }),
    ).toBe("blocked");
    expect(document.querySelector("[data-paged-print]")).toBeNull();
  });

  test("the command prints the document's PDF; a blocked frame hands it over as a named download", async () => {
    covers("command:paged.file.print");
    expect(printFileName("Issue 04.paged")).toBe("Issue 04 (print).pdf");
    expect(printFileName(null)).toBe("Untitled document (print).pdf");
    const scope = createEditorScope();
    const exported: unknown[] = [];
    const paged = {
      scope,
      client: {
        exportPdf: async (o: unknown) => {
          exported.push(o);
          return {
            bytes: new Uint8Array([37, 80, 68, 70]),
            diagnostics: [],
            findings: [],
          };
        },
      },
    };
    const run = async (outcome: PrintOutcome) => {
      const downloads: string[] = [];
      const printed: string[] = [];
      const [command] = buildPrintCommands({
        sourceName: () => "Issue 04.paged",
        print: async (_bytes, title) => {
          printed.push(title);
          return outcome;
        },
        download: (_bytes, name) => void downloads.push(name),
      });
      expect(command!.id).toBe(PAGED_FILE_PRINT);
      await command!.handler(paged as never, undefined as never);
      return { downloads, printed };
    };

    expect(await run("opened")).toEqual({
      downloads: [],
      printed: ["Issue 04 (print).pdf"],
    });
    expect(exported).toEqual([{ standard: "pdf17" }]);
    expect(operationFeedbackOf(scope).snapshot().log.at(-1)).toMatchObject({
      outcome: "success",
      title: "The print dialog opened",
    });

    expect((await run("blocked")).downloads).toEqual(["Issue 04 (print).pdf"]);
    const last = operationFeedbackOf(scope).snapshot().log.at(-1)!;
    expect(last.outcome).toBe("blocked");
    expect(last.reason).toContain("Download started: Issue 04 (print).pdf");
  });

  test("an application's own document is printed by its module", async () => {
    const scope = createEditorScope();
    let asked = 0;
    const kind = { id: "test.book", print: async () => void (asked += 1) };
    setApplication(scope, { id: "book", documentKind: "test.book" });
    const [command] = buildPrintCommands({
      sourceName: () => null,
      print: async () => {
        throw new Error("the editor's own page was printed");
      },
    });
    await command!.handler(
      {
        scope,
        registries: { documentKinds: { get: () => kind } },
      } as never,
      undefined as never,
    );
    expect(asked).toBe(1);
  });

  test("what a module prints is said like the editor's own", async () => {
    const scope = createEditorScope();
    const pdf = { bytes: new Uint8Array([37]), suggestedName: "Costs.pdf" };
    const last = () => operationFeedbackOf(scope).snapshot().log.at(-1);
    expect(await printAndSay(scope, pdf, { print: async () => "opened" })).toBe(
      "opened",
    );
    expect(last()).toMatchObject({ title: "The print dialog opened" });
    const files: string[] = [];
    expect(
      await printAndSay(scope, pdf, {
        print: async () => "blocked",
        download: (_, name) => void files.push(name),
      }),
    ).toBe("downloaded");
    expect(files).toEqual(["Costs.pdf"]);
    expect(last()!.reason).toContain("Download started: Costs.pdf");
  });
});
