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

// What an application asks before it writes a file (editor ADR 1266): the
// name and the format, where the browser has no dialog of its own for them,
// and whether the format may leave something out.

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, test } from "bun:test";

import type { DocumentFormat } from "@paged-media/plugin-api";

import { KindSaveDialog } from "../../src/chrome/file-dialogs/KindSaveDialog";
import {
  createEditorScope,
  EditorScopeProvider,
} from "../../src/state/editor-scope";
import {
  askKindLosses,
  askKindName,
  type KindSavePurpose,
} from "../../src/state/kind-save-questions";

afterEach(cleanup);

const XLSX: DocumentFormat = {
  id: "xlsx",
  label: "Excel workbook",
  extensions: [".xlsx"],
  mimeType: "application/x-xlsx",
};
const CSV: DocumentFormat = {
  id: "csv",
  label: "Comma-separated values",
  extensions: [".csv", ".txt"],
  mimeType: "text/csv",
};

function dialog() {
  const scope = createEditorScope();
  const view = render(
    <EditorScopeProvider scope={scope}>
      <KindSaveDialog />
    </EditorScopeProvider>,
  );
  const name = (purpose: KindSavePurpose, formats = [XLSX, CSV]) => {
    let answer!: ReturnType<typeof askKindName>;
    act(() => {
      answer = askKindName(scope, {
        purpose,
        baseName: "costs",
        formats,
        format: formats[0]!,
      });
    });
    return answer;
  };
  const losses = (...lost: string[]) => {
    let answer!: ReturnType<typeof askKindLosses>;
    act(() => {
      answer = askKindLosses(scope, {
        fileName: "costs.csv",
        format: CSV,
        losses: lost,
      });
    });
    return answer;
  };
  return { ...view, name, losses };
}

test("the file gets the name that was typed and the ending of its format", async () => {
  const { name, getByLabelText, getByText, queryByRole } = dialog();
  const answer = name("save-as");
  fireEvent.change(getByLabelText("File name"), { target: { value: "may " } });
  fireEvent.change(getByLabelText("Format"), { target: { value: "csv" } });
  fireEvent.click(getByText("Download"));
  expect(await answer).toEqual({ format: CSV, fileName: "may.csv" });
  expect(queryByRole("dialog")).toBeNull();
});

test("an ending that is there stays, an empty name keeps the document's", async () => {
  const { name, getByLabelText, getByText, queryByLabelText } = dialog();
  const named = name("save", [XLSX]);
  // One format is no question.
  expect(queryByLabelText("Format")).toBeNull();
  fireEvent.change(getByLabelText("File name"), {
    target: { value: "May.XLSX" },
  });
  fireEvent.click(getByText("Download"));
  expect((await named)?.fileName).toBe("May.XLSX");

  const unnamed = name("copy", [XLSX]);
  getByText("Save a copy");
  fireEvent.change(getByLabelText("File name"), { target: { value: " " } });
  fireEvent.click(getByText("Download"));
  expect((await unnamed)?.fileName).toBe("costs.xlsx");
});

test("Cancel and Escape write nothing, and the next question comes up", async () => {
  const { name, losses, getByText, getByRole } = dialog();
  const first = name("save");
  const second = losses("Macros");
  fireEvent.click(getByText("Cancel"));
  expect(await first).toBeNull();
  getByText("Macros");
  fireEvent.keyDown(getByRole("dialog"), { key: "Escape" });
  expect(await second).toBe("cancel");
});

test("it names what the file leaves out, and another format is a way out", async () => {
  const { losses, getByText, getAllByRole } = dialog();
  const other = losses("Macros", "The other 2 sheets");
  getByText("costs.csv cannot hold everything");
  expect(getAllByRole("listitem").map((li) => li.textContent)).toEqual([
    "Macros",
    "The other 2 sheets",
  ]);
  fireEvent.click(getByText("Choose another format…"));
  expect(await other).toBe("other-format");
  const write = losses("Macros");
  fireEvent.click(getByText("Save without them"));
  expect(await write).toBe("write");
});
