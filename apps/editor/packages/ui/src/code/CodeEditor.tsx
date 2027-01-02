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

// CodeEditor — the host-provided code-editor widget (paged.web W-04).
// Line numbers, light syntax highlighting (HTML + CSS), a diagnostics
// gutter (severity dots + inline squiggles), value/onChange wiring and
// a read-only mode. Lives in the HOST'S UI package so every
// scripting-adjacent plugin shares ONE editor and the host owns the
// (zero) dependency — the editor tree has no CodeMirror/Prism/Shiki,
// and the brand line forbids adding one for two textareas, so this is
// a self-contained textarea-over-highlighted-pre overlay.
//
// Every diagnostic is also a named, focusable action under the editor
// ("Line 2: …", after a count such as "1 error"), never only a dot with a
// tooltip (Direct Layout 11.29): activating it focuses the text and selects
// the place (the column span when the diagnostic names one, else the
// line's text) and scrolls it into view. A read-only editor stays
// focusable and selectable, so the place is reachable there too, and
// nothing can be typed.
//
// The props shape is `CodeEditorProps` from `@paged-media/plugin-api`
// (vendored here as a structural twin so `@paged-media/ui` keeps no
// plugin-api dependency — the editor asserts the match at the
// injection site in main.tsx, exactly like the panel contract). A
// bundle authors against `host.widgets.CodeEditor` and gets THIS where
// the host injects it, or a plain textarea where it doesn't.

import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";

import { trustedHtml } from "@paged-media/helpers";

import { defineMessages, useStrings } from "@paged-media/strings";

import { highlight, type CodeLanguage } from "./highlight";
import { font, radius } from "@paged-media/panel-kit";

const M = defineMessages("ui.code", {
  problems: "Problems",
  errors: "{count, plural, one {# error} other {# errors}}",
  warnings: "{count, plural, one {# warning} other {# warnings}}",
  notes: "{count, plural, one {# note} other {# notes}}",
  goTo: "Line {line}: {message}",
});

export interface CodeEditorDiagnostic {
  severity: "error" | "warning" | "info";
  message: string;
  /** 1-based line. */
  line: number;
  /** 1-based column where the problem starts, when the source knows it
   *  (the contract's `CodeEditorDiagnostic` carries it too). */
  column?: number;
  /** How many characters from `column` the problem spans. */
  length?: number;
}

export interface CodeEditorProps {
  value: string;
  onChange(next: string): void;
  language?: CodeLanguage;
  diagnostics?: readonly CodeEditorDiagnostic[];
  readOnly?: boolean;
  minHeight?: number;
  fill?: boolean;
  placeholder?: string;
  ariaLabel?: string;
}

const FONT = `12px/1.5 ${font.mono}`;
const PAD = 8;
const GUTTER_W = 40; // line-number column
const MARK_W = 14; // diagnostics dot column
const LINE_PX = 18; // 12px × 1.5

/** How the text lies in the area: how many rows each line takes, wrapped, and
 *  how wide the area's scroll bar is. */
interface Lay {
  rows: readonly number[];
  bar: number;
}
const UNWRAPPED: Lay = { rows: [], bar: 0 };

/** The text offsets a diagnostic points at: its column span, else its
 *  line's text without the indentation. */
export function diagnosticRange(
  value: string,
  d: Pick<CodeEditorDiagnostic, "line" | "column" | "length">,
): [number, number] {
  const lines = value.split("\n");
  const line = Math.min(Math.max(d.line, 1), Math.max(lines.length, 1));
  let start = 0;
  for (let i = 0; i < line - 1; i++) start += lines[i]!.length + 1;
  const text = lines[line - 1] ?? "";
  if (d.column !== undefined && d.column >= 1) {
    const from = Math.min(d.column - 1, text.length);
    const span = Math.max(0, Math.min(d.length ?? 1, text.length - from));
    return [start + from, start + from + span];
  }
  const indent = text.length - text.trimStart().length;
  return [start + indent, start + text.trimEnd().length];
}

// Token-class → colour. Injected once (idempotent by id) so the
// highlighter's spans resolve in both themes without hardcoded hex.
const HIGHLIGHT_CSS = `
.pg-code-editor .code-tag { color: var(--pg-primary); }
.pg-code-editor .code-attr { color: var(--status-info); }
.pg-code-editor .code-string { color: var(--status-approved); }
.pg-code-editor .code-comment { color: var(--pg-muted-fg); font-style: italic; }
.pg-code-editor .code-selector { color: var(--pg-primary); }
.pg-code-editor .code-prop { color: var(--status-info); }
.pg-code-editor .code-value { color: var(--pg-fg); }
.pg-code-editor textarea::placeholder {
  color: var(--pg-muted-fg);
  opacity: 1;
}
.pg-code-editor .code-squiggle {
  text-decoration: underline wavy var(--status-error);
  text-decoration-skip-ink: none;
}
.pg-code-editor .code-squiggle-warning {
  text-decoration-color: var(--status-review);
}
`;

const DOT: Record<CodeEditorDiagnostic["severity"], string> = {
  error: "var(--status-error)",
  warning: "var(--status-review)",
  info: "var(--status-info)",
};

let cssInjected = false;
function ensureCss(): void {
  if (cssInjected || typeof document === "undefined") return;
  const el = document.createElement("style");
  el.dataset.pgCodeEditor = "1";
  el.textContent = HIGHLIGHT_CSS;
  document.head.appendChild(el);
  cssInjected = true;
}

export function CodeEditor({
  value,
  onChange,
  language = "text",
  diagnostics = [],
  readOnly = false,
  minHeight = 96,
  fill = false,
  placeholder,
  ariaLabel,
}: CodeEditorProps) {
  ensureCss();
  const strings = useStrings();
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  const preRef = useRef<HTMLPreElement | null>(null);
  const rulerRef = useRef<HTMLDivElement | null>(null);
  const [lay, setLay] = useState(UNWRAPPED);
  const [scrollTop, setScrollTop] = useState(0);
  const id = useId();

  const lines = value.split("\n");
  const lineCount = Math.max(lines.length, 1);

  // Per-line worst severity (for the gutter dots) + tooltip text.
  const byLine = new Map<number, CodeEditorDiagnostic>();
  for (const d of diagnostics) {
    const ln = Math.min(Math.max(d.line, 1), lineCount);
    const prev = byLine.get(ln);
    if (!prev || rank(d.severity) > rank(prev.severity)) byLine.set(ln, d);
  }

  // Keep the highlighted underlay scroll-synced with the textarea.
  useLayoutEffect(() => {
    if (preRef.current) preRef.current.scrollTop = scrollTop;
  }, [scrollTop, value]);

  // A long line wraps: its number stands beside its first row, and the
  // highlighted text wraps where the text area does, its scroll bar left out.
  useLayoutEffect(() => {
    const ta = taRef.current;
    const ruler = rulerRef.current;
    if (!ta || !ruler) return;
    const measure = () => {
      const bar = ta.offsetWidth - ta.clientWidth;
      ruler.style.right = `${bar}px`;
      const rows = Array.from(ruler.children, (line) =>
        Math.max(1, Math.round((line as HTMLElement).offsetHeight / LINE_PX)),
      );
      setLay((was) =>
        was.bar === bar && was.rows.join() === rows.join()
          ? was
          : { rows, bar },
      );
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const seen = new ResizeObserver(measure);
    seen.observe(ta);
    return () => seen.disconnect();
  }, [value]);
  const rowsOf = (line: number) => lay.rows[line] ?? 1;

  /** Focus the text at a diagnostic's place and bring it into view. */
  const reveal = (d: CodeEditorDiagnostic) => {
    const ta = taRef.current;
    if (!ta) return;
    const [start, end] = diagnosticRange(value, d);
    ta.focus();
    ta.setSelectionRange(start, end);
    const above = lines
      .slice(0, d.line - 1)
      .reduce((rows, _, i) => rows + rowsOf(i), 0);
    const top = Math.max(0, above * LINE_PX - ta.clientHeight / 2);
    ta.scrollTop = top;
    setScrollTop(ta.scrollTop);
  };
  const ordered = [...diagnostics].sort(
    (a, b) => a.line - b.line || rank(b.severity) - rank(a.severity),
  );
  const count = (severity: CodeEditorDiagnostic["severity"]) =>
    diagnostics.filter((d) => d.severity === severity).length;
  const summary = [
    count("error") > 0 ? strings.t(M.errors, { count: count("error") }) : "",
    count("warning") > 0
      ? strings.t(M.warnings, { count: count("warning") })
      : "",
    count("info") > 0 ? strings.t(M.notes, { count: count("info") }) : "",
  ]
    .filter(Boolean)
    .join(" · ");

  const codeStyle: CSSProperties = {
    margin: 0,
    font: FONT,
    fontVariantNumeric: "tabular-nums",
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
    padding: PAD,
    boxSizing: "border-box",
    tabSize: 2,
  };

  const problems =
    ordered.length > 0 ? (
      <div
        role="group"
        aria-label={strings.t(M.problems)}
        data-code-diagnostics
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "baseline",
          gap: 6,
          marginTop: 4,
          font: `var(--dock-text-2)/1.45 ${font.sans}`,
          color: "var(--pg-muted-fg)",
        }}
      >
        <span data-code-diagnostics-count>{summary}</span>
        {ordered.map((d, i) => (
          <button
            key={`${d.line}:${d.column ?? 0}:${i}`}
            type="button"
            data-code-diagnostic={d.severity}
            data-code-diagnostic-line={d.line}
            onClick={() => reveal(d)}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              padding: "1px 6px",
              border: "1px solid var(--pg-border)",
              borderRadius: radius.sm,
              background: "transparent",
              color: "var(--pg-fg)",
              font: "inherit",
              cursor: "pointer",
              textAlign: "left",
            }}
          >
            <span
              aria-hidden
              style={{
                width: 7,
                height: 7,
                flex: "none",
                borderRadius: radius.full,
                background: DOT[d.severity],
              }}
            />
            {strings.t(M.goTo, { line: d.line, message: d.message })}
          </button>
        ))}
      </div>
    ) : null;

  return (
    <div
      data-code-editor-root
      style={
        fill
          ? { display: "flex", flexDirection: "column", height: "100%" }
          : undefined
      }
    >
      <div
        className="pg-code-editor"
        data-code-editor={language}
        style={{
          position: "relative",
          display: "grid",
          gridTemplateColumns: `${MARK_W}px ${GUTTER_W}px 1fr`,
          ...(fill
            ? {
                gridTemplateRows: "minmax(0, 1fr)",
                flex: "1 1 0",
                minHeight: 0,
              }
            : { minHeight }),
          font: FONT,
          color: "var(--pg-fg)",
          background: "var(--pg-bg)",
          border: "1px solid var(--pg-border)",
          borderRadius: radius.sm,
          overflow: "hidden",
        }}
      >
        {/* diagnostics dot gutter */}
        <div
          aria-hidden
          data-code-gutter-marks
          style={{
            overflow: "hidden",
            paddingTop: PAD,
            background: "var(--pg-bg)",
          }}
        >
          <div style={{ transform: `translateY(${-scrollTop}px)` }}>
            {Array.from({ length: lineCount }, (_, i) => {
              const d = byLine.get(i + 1);
              return (
                <div
                  key={i}
                  data-code-mark={d ? d.severity : undefined}
                  title={d ? `${d.severity}: ${d.message}` : undefined}
                  style={{
                    height: LINE_PX * rowsOf(i),
                    display: "flex",
                    justifyContent: "center",
                  }}
                >
                  {d && (
                    <span
                      style={{
                        marginTop: (LINE_PX - 7) / 2,
                        width: 7,
                        height: 7,
                        borderRadius: radius.full,
                        background: DOT[d.severity],
                      }}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* line-number gutter */}
        <div
          aria-hidden
          data-code-gutter-lines
          style={{
            overflow: "hidden",
            paddingTop: PAD,
            paddingRight: 6,
            textAlign: "right",
            color: "var(--pg-muted-fg)",
            font: FONT,
            fontVariantNumeric: "tabular-nums",
            borderRight: "1px solid var(--pg-border)",
            background: "var(--pg-bg)",
            userSelect: "none",
          }}
        >
          <div style={{ transform: `translateY(${-scrollTop}px)` }}>
            {Array.from({ length: lineCount }, (_, i) => (
              <div key={i} style={{ height: LINE_PX * rowsOf(i) }}>
                {i + 1}
              </div>
            ))}
          </div>
        </div>

        {/* code cell: highlighted underlay + transparent textarea */}
        <div style={{ position: "relative" }}>
          <pre
            ref={preRef}
            aria-hidden
            data-code-underlay
            style={{
              ...codeStyle,
              position: "absolute",
              inset: `0 ${lay.bar}px 0 0`,
              overflow: "hidden",
              color: "var(--pg-fg)",
              pointerEvents: "none",
            }}
            // Highlighted source: the regex tokenizer escapes every
            // token, so this is safe to inject; the highlighter is the
            // Trusted Types policy (ADR 240).
            dangerouslySetInnerHTML={{
              __html: trustedHtml(
                "paged-code-highlight",
                (source) => highlightWithSquiggles(source, language, byLine),
                value,
              ),
            }}
          />
          <div
            ref={rulerRef}
            aria-hidden
            style={{
              ...codeStyle,
              position: "absolute",
              inset: "0 0 auto 0",
              height: 0,
              overflow: "hidden",
              visibility: "hidden",
            }}
          >
            {lines.map((line, i) => (
              <div key={i}>{line || "\u200b"}</div>
            ))}
          </div>
          <textarea
            ref={taRef}
            id={id}
            data-code-input
            spellCheck={false}
            readOnly={readOnly}
            aria-label={ariaLabel}
            placeholder={placeholder}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
            style={{
              ...codeStyle,
              position: "relative",
              width: "100%",
              height: "100%",
              minHeight: fill ? 0 : minHeight,
              resize: fill ? "none" : "vertical",
              border: "none",
              outline: "none",
              background: "transparent",
              color: "transparent",
              caretColor: "var(--pg-fg)",
              overflow: "auto",
            }}
          />
        </div>
      </div>
      {problems}
    </div>
  );
}

function rank(s: CodeEditorDiagnostic["severity"]): number {
  return s === "error" ? 3 : s === "warning" ? 2 : 1;
}

// Highlight, then wrap the diagnosed lines in a squiggle span. Done at
// the line level (cheap, robust) rather than per-token so a malformed
// line still underlines.
function highlightWithSquiggles(
  src: string,
  language: CodeLanguage,
  byLine: Map<number, CodeEditorDiagnostic>,
): string {
  if (byLine.size === 0) return highlight(src, language);
  const out: string[] = [];
  const lines = src.split("\n");
  lines.forEach((line, i) => {
    const d = byLine.get(i + 1);
    const html = highlight(line, language).replace(/\n$/, "");
    if (d && line.length > 0) {
      const cls =
        d.severity === "warning"
          ? "code-squiggle code-squiggle-warning"
          : d.severity === "error"
            ? "code-squiggle"
            : "";
      out.push(cls ? `<span class="${cls}">${html}</span>` : html);
    } else {
      out.push(html);
    }
  });
  return out.join("\n") + "\n";
}
