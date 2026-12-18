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

// Scripting Stage 1.b — REPL panel. Text input → parsed command →
// dispatched through the existing client (mutate / undo / redo /
// elementProperties). The output log shows the parsed command, the
// dispatch outcome, and inspect results.
//
// Same Operation channel as the inspector and gestures; this is
// the third consumer and the prerequisite for Stage 2 (QuickJS).
//
// A developer surface (the brief's 23.05): it starts read only, so an
// inspection runs and a write, an undo or a redo is refused until Read
// only is unticked. Its log is this editor session's; the author-facing
// Script panel is a separate surface.

import { useRef, useState } from "react";

import { useCanvasClient } from "@paged-media/shell";
import { defineMessages, useStrings } from "@paged-media/strings";
import { Checkbox } from "@paged-media/panel-kit";

import { parseLine, type ParsedCommand } from "../../repl/parser";

// The panel's chrome. The log itself (the parsed command and the
// dispatch outcome) is the REPL's own output and stays as it prints.
const M = defineMessages("app.replPanel", {
  try: "Try",
  or: "or",
  placeholder: "command…",
  run: "run",
  readOnly: "Read only",
  readOnlyTitle:
    "Inspections run; writes, undo and redo are refused until this is off",
  refused: "refused: read only (untick Read only to run {command})",
  session: "This editor session only",
});

interface LogEntry {
  prompt: string;
  result: string;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type PanelProps = any;

export function ReplPanel(_: PanelProps) {
  const strings = useStrings();
  const client = useCanvasClient();
  const [draft, setDraft] = useState("");
  const [log, setLog] = useState<LogEntry[]>([]);
  const [readOnly, setReadOnly] = useState(true);
  const logRef = useRef<HTMLDivElement | null>(null);

  const append = (entry: LogEntry) => {
    setLog((prev) => [...prev, entry]);
    // Defer the scroll to the next paint so the new entry is in the DOM.
    requestAnimationFrame(() => {
      logRef.current?.scrollTo({
        top: logRef.current.scrollHeight,
        behavior: "smooth",
      });
    });
  };

  const run = async (line: string): Promise<string> => {
    const parsed: ParsedCommand = parseLine(line);
    if (readOnly && parsed.kind !== "inspect" && parsed.kind !== "error")
      return strings.t(M.refused, {
        command: parsed.kind === "mutation" ? parsed.mutation.op : parsed.kind,
      });
    switch (parsed.kind) {
      case "error":
        return `error: ${parsed.message}`;
      case "undo":
        await client.undo();
        return "ok (undo)";
      case "redo":
        await client.redo();
        return "ok (redo)";
      case "inspect": {
        const props = await client.elementProperties(parsed.elementId);
        if (!props) return "null (element not found)";
        return JSON.stringify(props, null, 2);
      }
      case "mutation": {
        try {
          await client.mutate(parsed.mutation);
          return `ok (${parsed.mutation.op})`;
        } catch (err) {
          return `error: dispatch failed (${(err as Error).message})`;
        }
      }
    }
  };

  const submit = () => {
    const line = draft.trim();
    if (line === "") return;
    setDraft("");
    void run(line).then((result) => {
      append({ prompt: line, result });
    });
  };

  return (
    <div
      className="flex flex-col h-full text-sm font-mono"
      data-repl="ready"
      data-repl-read-only={readOnly ? "true" : "false"}
    >
      <div className="flex items-center gap-2 px-2 py-1 border-b border-input font-sans text-xs text-muted-foreground">
        <Checkbox
          checked={readOnly}
          onChange={setReadOnly}
          label={strings.t(M.readOnly)}
          inputProps={
            {
              title: strings.t(M.readOnlyTitle),
              "data-repl-read-only-toggle": "",
            } as React.InputHTMLAttributes<HTMLInputElement>
          }
        />
        <span className="flex-1" />
        <span data-repl-session>{strings.t(M.session)}</span>
      </div>
      <div
        ref={logRef}
        className="flex-1 min-h-0 overflow-y-auto p-2 space-y-2"
        data-repl-log
      >
        {log.length === 0 && (
          <div className="text-muted-foreground text-xs">
            {strings.t(M.try)}{" "}
            <code className="bg-muted px-1 rounded">
              inspect textFrame:ua365e1
            </code>{" "}
            {strings.t(M.or)}{" "}
            <code className="bg-muted px-1 rounded">
              set textFrame:ua365e1 frameOpacity length:50
            </code>
            .
          </div>
        )}
        {log.map((entry, i) => (
          <div key={i} className="space-y-0.5" data-repl-entry>
            <div className="text-foreground">
              <span className="text-muted-foreground mr-2">›</span>
              {entry.prompt}
            </div>
            <pre
              className="text-muted-foreground whitespace-pre-wrap break-words text-xs"
              data-repl-result
            >
              {entry.result}
            </pre>
          </div>
        ))}
      </div>
      <div className="border-t border-input p-1 flex gap-1">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              submit();
            }
          }}
          placeholder={strings.t(M.placeholder)}
          className="flex-1 px-2 py-1 bg-background outline-none focus:ring-1 focus:ring-ring"
          data-repl-input
        />
        <button
          type="button"
          onClick={submit}
          className="px-2 py-1 rounded hover:bg-muted/60"
          data-repl-submit
        >
          {strings.t(M.run)}
        </button>
      </div>
    </div>
  );
}
