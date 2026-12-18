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

// Scripting Stage 2 — embedded-Boa script editor. Multi-line
// textarea for JS source + run button + output log. Each `Run`
// dispatches `client.executeScript(source)` against the loaded
// document; the worker's embedded Boa engine evaluates the script
// and returns captured console.* lines + any thrown error.
//
// Same Operation channel as the gestures + Inspector + REPL —
// every `paged.set(...)` lands as a SetProperty mutation and the
// existing mutationApplied notification updates the rest of the UI.
//
// The Ask bar hands a request to Claude (ADR 221): the agent writes a
// script, runs it through this same door, reads the result back and
// corrects until it is done. Each script it runs shows in the editor and
// the log, so nothing it does is hidden, and every write undoes like a
// hand-run script.
//
// Nothing leaves the device before Send (editor ADR 1241, amended
// 2026-11-14): Ask stops at the assistant's consent card, which lists what
// would be sent — the request, the script in the editor (sent only when
// ticked) and what Claude's scripts read from the document — and Send
// sends this request only; the next one asks again.
//
// The brief's 22.17: the starter is a read (the open document's pages), so
// running it as it is changes nothing and works on any document. The draft
// and its log belong to the editor, not to the panel: a workspace change
// that takes the panel away and brings it back finds them as they were.
// After a run the log says what it did to the history (unchanged, or the
// one undo step its writes made). A dry run is not offered: the engine
// cannot yet run a script without writing.

import { useRef, useState, useSyncExternalStore } from "react";

import {
  aiUnavailableText,
  createValueStore,
  describeAiError,
  plainSummary,
  PoweredByClaude,
  prettyKey,
  runEditorAgent,
  scoped,
  useAiAvailability,
  useCanvasClient,
  useEditorScope,
  type ClaudeRequest,
} from "@paged-media/shell";
import { ConsentCard } from "@paged-media/shell/ai-assistant-ui";
import type { CanvasClient } from "@paged-media/client";
import { defineMessages, useStrings } from "@paged-media/strings";
import { FieldTextarea } from "@paged-media/panel-kit";

const M = defineMessages("app.scriptEditor", {
  you: "You: {prompt}",
  declined: "Claude declined this request.",
  turnLimit: " (stopped at the turn limit)",
  truncated: " (the reply was cut off)",
  claude: "Claude: {summary}{stopped}",
  done: "Done.",
  dispatchFailed: "dispatch failed: {message}",
  askPlaceholder: "Ask Claude to write a script…",
  askLabel: "Ask Claude to write a script",
  stop: "Stop",
  ask: "Ask",
  engine: "JS — embedded Boa",
  running: "running…",
  run: "Run ▶",
  source: "Script source",
  empty: "{keys} to run. Output appears here.",
  undoLimit: "A run's writes are one undo step: one Undo reverses all of them.",
  historyUnchanged: "History unchanged.",
  historyStep: "One undo step: {label}.",
});

interface LogEntry {
  source: string;
  output: string[];
  error: string | null;
  /** A line from Claude (its summary, a refusal) rather than a run. */
  note?: string;
  /** What a run did to the history: null unchanged, else its step's name. */
  history?: { step: string | null };
}

/** The editor's script: its draft and its log, kept while the panel comes
 *  and goes with the workspace. */
interface ScriptDraft {
  readonly source: string;
  readonly log: readonly LogEntry[];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type PanelProps = any;

/** A request waiting at the consent card, with the script it would send
 *  (the editor's source when Ask was pressed: the card lists that one). */
interface PendingAsk {
  request: ClaudeRequest;
  script: string;
}

/** What Claude receives: the request, and the script when the user sent
 *  it. Words for the model, not for the user (English, like the
 *  assistant's context lines). */
function scriptAskPrompt(pending: PendingAsk): string {
  const { request, script } = pending;
  if (!request.script?.send || script.trim() === "") return request.text;
  return `${request.text}\n\nThe script now in the Script panel (revise it, or write a new one):\n\`\`\`js\n${script}\n\`\`\``;
}

/** The starter: a read, so running it changes nothing, on any document.
 *  Code, not UI words: it stays as written in every language. */
export const SCRIPT_STARTER = `// A read: how many pages the open document has.
// Nothing is written, so the history stays as it is.
const pages = JSON.parse(paged.pages());
console.log(pages.length);
`;

const DRAFT = scoped("scriptDraft", () =>
  createValueStore<ScriptDraft>({ source: SCRIPT_STARTER, log: [] }),
);

/** What a run did to the undo history, read from the newest step before
 *  and after it: no new step (null) or the new step's label; undefined
 *  when the history could not be read. */
function historyStep(
  before: UndoLogView | null,
  after: UndoLogView | null,
): { step: string | null } | undefined {
  if (!before || !after) return undefined;
  const was = before.undo[before.undo.length - 1];
  const now = after.undo[after.undo.length - 1];
  if (!now || (was && was.appliedSeq === now.appliedSeq)) return { step: null };
  return { step: now.label };
}

type UndoLogView = Awaited<ReturnType<CanvasClient["undoLog"]>>;

export function ScriptEditorPanel(_: PanelProps) {
  const strings = useStrings();
  const client = useCanvasClient();
  const draft = useEditorScope().get(DRAFT);
  const { source, log } = useSyncExternalStore(
    draft.subscribe,
    draft.get,
    draft.get,
  );
  const setSource = (next: string) =>
    draft.set({ ...draft.get(), source: next });
  const setLog = (next: (prev: readonly LogEntry[]) => LogEntry[]) =>
    draft.set({ ...draft.get(), log: next(draft.get().log) });
  const [running, setRunning] = useState(false);
  const [ask, setAsk] = useState("");
  const [asking, setAsking] = useState<AbortController | null>(null);
  const [pending, setPending] = useState<PendingAsk | null>(null);
  const logRef = useRef<HTMLDivElement | null>(null);
  // F-25 (PN-352): with no AI service, Ask says so before a request is typed.
  const offline = useAiAvailability() === "unavailable";

  const scrollLog = () => {
    requestAnimationFrame(() => {
      logRef.current?.scrollTo({
        top: logRef.current.scrollHeight,
        behavior: "smooth",
      });
    });
  };

  /** Ask: nothing is sent yet — the consent card says what would be. */
  const requestConsent = () => {
    const prompt = ask.trim();
    if (!prompt || asking || running || offline) return;
    const script = source;
    const lines =
      script.trim() === "" ? 0 : script.trimEnd().split("\n").length;
    setPending({
      request: {
        kind: "script",
        text: prompt,
        scope: "document",
        allowText: true,
        selection: [],
        // The user's own script goes along unless they untick it; the
        // untouched example is not theirs, and stays here.
        script: {
          lines,
          send: lines > 0 && script.trim() !== SCRIPT_STARTER.trim(),
        },
      },
      script,
    });
  };

  /** Send: this request, as the card listed it. */
  const askClaude = async (consented: PendingAsk) => {
    const prompt = consented.request.text;
    if (!prompt || asking || running || offline) return;
    const controller = new AbortController();
    setAsking(controller);
    const append = (entry: LogEntry) => {
      setLog((prev) => [...prev, entry]);
      scrollLog();
    };
    append({
      source: "",
      output: [],
      error: null,
      note: strings.t(M.you, { prompt }),
    });
    // A promise chain rather than try/finally: the React Compiler does
    // not compile a component with a `finally` in it (ADR 229).
    await runEditorAgent(client, {
      mode: "script",
      prompt: scriptAskPrompt(consented),
      signal: controller.signal,
      onEvent: (event) => {
        if (event.type === "script") setSource(event.source);
        else if (event.type === "scriptResult")
          append({
            source: event.source,
            output: event.run.output,
            error: event.run.error,
          });
      },
    })
      .then((result) => {
        if (result.outcome === "refused")
          append({
            source: "",
            output: [],
            error: strings.t(M.declined),
          });
        else {
          const stopped =
            result.outcome === "turnLimit"
              ? strings.t(M.turnLimit)
              : result.outcome === "truncated"
                ? strings.t(M.truncated)
                : "";
          append({
            source: "",
            output: [],
            error: null,
            note: strings.t(M.claude, {
              summary: plainSummary(result.summary) || strings.t(M.done),
              stopped,
            }),
          });
        }
        setAsk("");
      })
      .catch((err: unknown) => {
        append({ source: "", output: [], error: describeAiError(err) });
      })
      .finally(() => setAsking(null));
  };

  const run = async () => {
    if (running) return;
    setRunning(true);
    const before = await client.undoLog(1).catch(() => null);
    await client
      .executeScript(source)
      .then(async (result) => {
        const after = await client.undoLog(1).catch(() => null);
        const history = historyStep(before, after);
        setLog((prev) => [
          ...prev,
          {
            source,
            output: result.output,
            error: result.error,
            ...(history ? { history } : {}),
          },
        ]);
        requestAnimationFrame(() => {
          logRef.current?.scrollTo({
            top: logRef.current.scrollHeight,
            behavior: "smooth",
          });
        });
      })
      .catch((err: unknown) => {
        setLog((prev) => [
          ...prev,
          {
            source,
            output: [],
            error: strings.t(M.dispatchFailed, {
              message: (err as Error).message,
            }),
          },
        ]);
      })
      .finally(() => setRunning(false));
  };

  return (
    <div className="flex flex-col h-full text-sm" data-script-editor="ready">
      <form
        className="flex items-center gap-1 p-1 border-b border-input"
        data-script-ask
        onSubmit={(e) => {
          e.preventDefault();
          requestConsent();
        }}
      >
        <input
          value={ask}
          onChange={(e) => setAsk(e.target.value)}
          placeholder={strings.t(M.askPlaceholder)}
          aria-label={strings.t(M.askLabel)}
          disabled={asking !== null}
          className="flex-1 min-w-0 text-xs px-2 py-1 rounded bg-background border border-input outline-none focus:ring-1 focus:ring-ring"
          data-script-ask-input
        />
        {asking ? (
          <button
            type="button"
            onClick={() => asking.abort()}
            className="px-2 py-0.5 rounded hover:bg-muted/60 text-xs"
            data-action="ask-stop"
          >
            {strings.t(M.stop)}
          </button>
        ) : (
          <button
            type="submit"
            disabled={!ask.trim() || running || offline || pending !== null}
            title={offline ? aiUnavailableText() : undefined}
            className="px-2 py-0.5 rounded hover:bg-muted/60 disabled:opacity-50 text-xs"
            data-action="ask"
          >
            {strings.t(M.ask)}
          </button>
        )}
        <PoweredByClaude size={10} />
      </form>
      {pending ? (
        <div className="pt-2" data-script-consent>
          <ConsentCard
            request={pending.request}
            onChange={(patch) =>
              setPending((prev) =>
                prev
                  ? { ...prev, request: { ...prev.request, ...patch } }
                  : prev,
              )
            }
            onCancel={() => setPending(null)}
            onSend={() => {
              const consented = pending;
              setPending(null);
              void askClaude(consented);
            }}
          />
        </div>
      ) : null}
      {offline ? (
        <div
          role="status"
          data-script-ai-unavailable
          className="px-2 py-1 text-xs text-muted-foreground border-b border-input"
        >
          {aiUnavailableText()}
        </div>
      ) : null}
      <div className="flex items-center justify-between p-1 border-b border-input">
        <span className="text-xs text-muted-foreground px-1">
          {strings.t(M.engine)}
        </span>
        <button
          type="button"
          onClick={() => void run()}
          disabled={running || asking !== null}
          className="px-2 py-0.5 rounded hover:bg-muted/60 disabled:opacity-50"
          data-action="run"
        >
          {running ? strings.t(M.running) : strings.t(M.run)}
        </button>
      </div>
      <div
        className="px-2 py-1 text-xs text-muted-foreground border-b border-input"
        data-script-undo-limit
      >
        {strings.t(M.undoLimit)}
      </div>
      <FieldTextarea
        aria-label={strings.t(M.source)}
        value={source}
        onChange={(e) => setSource(e.target.value)}
        className="font-mono text-xs p-2 flex-1 min-h-0 bg-background outline-none focus:ring-1 focus:ring-ring resize-none border-b border-input"
        spellCheck={false}
        data-script-source
        onKeyDown={(e) => {
          // Cmd-Enter (or Ctrl-Enter) runs the script — standard
          // creative-tool convention for script panes.
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            void run();
          }
        }}
      />
      <div
        ref={logRef}
        className="font-mono text-xs p-2 overflow-y-auto bg-muted/30 max-h-48"
        data-script-log
      >
        {log.length === 0 ? (
          <div className="text-muted-foreground">
            {strings.t(M.empty, { keys: prettyKey("cmd+enter") })}
          </div>
        ) : (
          log.map((entry, i) => (
            <div key={i} className="border-b border-input/30 mb-1 pb-1">
              {entry.note && (
                <div className="whitespace-pre-wrap font-sans" data-script-note>
                  {entry.note}
                </div>
              )}
              {entry.output.map((line, j) => (
                <div key={j}>{line}</div>
              ))}
              {entry.error && (
                <div className="text-status-error" data-script-error>
                  ✗ {entry.error}
                </div>
              )}
              {entry.history ? (
                <div
                  className="text-muted-foreground font-sans"
                  data-script-history={entry.history.step ?? "unchanged"}
                >
                  {entry.history.step === null
                    ? strings.t(M.historyUnchanged)
                    : strings.t(M.historyStep, { label: entry.history.step })}
                </div>
              ) : null}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
