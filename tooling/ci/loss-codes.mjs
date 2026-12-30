#!/usr/bin/env node
/**
 * Every loss and diagnostic code the source emits is in the registry.
 *
 * The engine and the modules report what a conversion could not keep as
 * loss entries with a stable string code (engine ADR 1097: `LossEntry {
 * code, count, severity, … }`). The codes are each producer's own, so
 * without a list they drift and nothing can describe them.
 * `docs/reference/loss-codes.json` is that list (code, component,
 * severity, meaning); `docs/reference/loss-codes.md` is written from it.
 * This check holds the list to the source, both ways:
 *
 *   - a code the source emits that the registry lacks FAILS (add it, with
 *     its meaning: `--write` adds it with an empty meaning, which fails
 *     until it is worded);
 *   - a registered code no source emits any more FAILS (`--write` drops it);
 *   - a severity the source emits that the entry does not list FAILS;
 *   - a call site whose code the scanner cannot read (not a literal, a
 *     constant, a `format!` family or the enclosing function's own
 *     parameter) FAILS unless DYNAMIC_SITES below says where its codes come
 *     from: a scanner that silently stops reading must not pass;
 *   - fewer codes than MIN_CODES FAILS (the same reason);
 *   - loss-codes.md that is not the JSON's rendering FAILS.
 *
 *   node tooling/ci/loss-codes.mjs           the check
 *   node tooling/ci/loss-codes.mjs --write   registry and page to the tree
 *                                            (meanings kept; new ones empty;
 *                                            then tooling/js/fmt.sh both)
 *   node tooling/ci/loss-codes.mjs --list    every emitted code, with its sites
 *   --root <dir> checks another tree and --min <n> lowers the floor (the
 *   self-test, tooling/ci/loss-codes.test.mjs)
 *
 * WHAT IS READ. First-party Rust and TypeScript that git tracks, not tests
 * (a `tests`, `test`, `benches`, `fuzz`, `examples` or `fixtures`
 * directory, `*.test.*`, `*.spec.*`, an inline `#[cfg(test)]` item), and
 * not the loss crate itself (`paged-loss` defines the calls). The emitters:
 *
 *   Rust  the loss log's calls (`.note`, `.note_n`, `.approximated`,
 *         `.dropped`), the entry's constructors (`LossEntry::new`,
 *         `LossEntry::counted`, `Diagnostic::new`), the producers' own
 *         wrappers (`lose`, `unsupported`, `.loss`, `idml_loss`, `mapped`,
 *         `note_mapped`, and the two that take the code second: `loss(out,
 *         code, …)`, `unreadable(log, code, …)`), in files that use the
 *         loss types; a `("code", LossSeverity::X)` table row; a `fn
 *         code(&self) -> &'static str` match arm; a `LossEntry { code: … }`.
 *   TS    `code: "…"` (or a constant) in a file that names `LossEntry`.
 *   doc   the reasons docx-skeleton defers a block for (`Err("…")` in
 *         modules/doc/docx-skeleton/src): kind `deferral`, worded, not
 *         dotted, but the strings a report shows.
 *
 * A code built by `format!` is a FAMILY: its placeholders read as
 * `<name>` (`entity.<name>`), registered once with that spelling.
 */

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(HERE, "..", "..");
export const REGISTRY = "docs/reference/loss-codes.json";
export const PAGE = "docs/reference/loss-codes.md";

/** Fewer codes than this and the scanner has stopped reading. */
export const MIN_CODES = 200;

const SEVERITIES = ["info", "approximated", "dropped"];

/** The call sites whose code the scanner cannot read: where their codes
 *  come from (`reason`), and the codes they add that no other rule reads
 *  (`codes`; a `<name>` part is a family). Keyed `<file>#<the call's text
 *  up to the end of its code argument>`. */
export const DYNAMIC_SITES = {
  "engine/core/crates/paged-renderer/src/import_losses.rs#LossEntry::new(code":
    {
      reason:
        "the code is a row of the DiagnosticCode match above it, read by the table-row rule",
    },
  "engine/core/crates/paged-export-pdf/src/lib.rs#LossEntry::new(self.code()": {
    reason: "ExportDiagnostic::code, read by the `fn code` rule",
  },
  "modules/web/packages/web-render/src/fx_capture.rs#LossEntry::counted(loss": {
    reason:
      "`loss` is css_blend_to_idml's Err (web-render effects.rs), read by the code-shaped Err rule",
  },
  "modules/publish/crates/pdf-import/src/vectors/device.rs#.loss(l": {
    reason:
      "the losses of Shaded::Native, pushed as literals in vectors/paint.rs, which are read",
  },
  "modules/publish/crates/pdf-import/src/vectors/device.rs#.loss(why": {
    reason:
      "the reason of Shaded::Sampled: a literal of a `sampled(…)` call or a code-shaped Err in vectors/paint.rs, which are read",
  },
  "modules/publish/crates/pdf-import/src/vectors/paint.rs#sampled(why": {
    reason:
      "`why` is the code-shaped Err of the mesh mapping above, which is read",
  },
  "engine/core/crates/paged-pdf-annots/src/lib.rs#losses.add(&a.subtype": {
    reason:
      "the code is the PDF annotation's /Subtype (Link, Stamp, Widget, …): one family",
    codes: ["<annotation subtype>"],
  },
  "engine/core/crates/paged-pdf-annots/src/lib.rs#losses.add(kind": {
    reason:
      "`kind` is the unsupported annotation's /Subtype (or the reply kind) the loop above names: the same family",
    codes: ["<annotation subtype>"],
  },
  "modules/publish/crates/pdf-import/src/snippet.rs#Loss::counted(code": {
    reason:
      'the map of the page\'s and the lowering\'s loss codes, recorded by `.loss("…")` and `losses.push("…")` in pdf-import, which are read',
  },
  "modules/publish/crates/pdf-import/src/vectors/device.rs#Loss::counted(code":
    {
      reason:
        'the device\'s map of loss codes, recorded by its `.loss("…")` calls, which are read',
    },
};

/** Files that are not emitters: they define the calls. */
const NOT_EMITTER = [/^engine\/core\/crates\/paged-loss\//];

const NOT_SOURCE = [
  /(^|\/)(tests?|__tests__|benches|fuzz|examples|fixtures|vendor|node_modules|target|dist)\//,
  /(^|\/)[^/]*-fixtures\//,
  /[._](test|spec)\.[a-z]+$/,
  /(^|\/)tests\.rs$/,
  /_tests?\.rs$/,
  /\.d\.(ts|mts)$/,
  /(^|\/)tooling\/import\//,
];

/** Whether a repository-relative path is read at all. */
export function scanned(path) {
  return (
    /\.(rs|ts|tsx|mts)$/.test(path) &&
    !NOT_SOURCE.some((re) => re.test(path)) &&
    !NOT_EMITTER.some((re) => re.test(path))
  );
}

/** The component a path belongs to: the crate or package directory. */
export function componentOf(path) {
  const parts = path.split("/");
  const at = (i) => parts.slice(0, i).join("/");
  let m;
  if ((m = /^engine\/core\/crates\/([^/]+)\//.exec(path)))
    return `engine/${m[1]}`;
  if ((m = /^platform\/shared\/([^/]+)\//.exec(path))) return `shared/${m[1]}`;
  if ((m = /^modules\/([^/]+)\/packages\/([^/]+)\//.exec(path)))
    return `${m[1]}/${m[2]}`;
  if ((m = /^modules\/([^/]+)\/(?:crates\/)?([^/]+)\/src\//.exec(path)))
    return `${m[1]}/${m[2]}`;
  if ((m = /^apps\/([^/]+)\//.exec(path))) return `apps/${m[1]}`;
  if ((m = /^platform\/extensions\/packages\/([^/]+)\//.exec(path)))
    return `extensions/${m[1]}`;
  return at(2);
}

// ------------------------------------------------------------- the lexer

/**
 * `text` with comments blanked (same length, newlines kept) and every
 * string literal's content kept, so offsets and line numbers survive.
 * Rust and TypeScript both: `//`, `/* *\/`, `"…"`, `'…'` (a TS string, a
 * Rust char), Rust raw strings `r#"…"#`, TS templates.
 */
export function blankComments(text, lang) {
  let out = "";
  let i = 0;
  const n = text.length;
  const blank = (s) => s.replace(/[^\n]/g, " ");
  while (i < n) {
    const c = text[i];
    const d = text[i + 1];
    if (c === "/" && d === "/") {
      const end = text.indexOf("\n", i);
      const j = end < 0 ? n : end;
      out += blank(text.slice(i, j));
      i = j;
    } else if (c === "/" && d === "*") {
      let depth = 1;
      let j = i + 2;
      while (j < n && depth > 0) {
        if (text[j] === "/" && text[j + 1] === "*" && lang === "rs") {
          depth++;
          j += 2;
        } else if (text[j] === "*" && text[j + 1] === "/") {
          depth--;
          j += 2;
        } else j++;
      }
      out += blank(text.slice(i, j));
      i = j;
    } else if (
      lang === "rs" &&
      c === "r" &&
      /[#"]/.test(d ?? "") &&
      !/\w/.test(text[i - 1] ?? "")
    ) {
      const m = /^r(#*)"/.exec(text.slice(i, i + 40));
      if (!m) {
        out += c;
        i++;
        continue;
      }
      const close = `"${m[1]}`;
      const end = text.indexOf(close, i + m[0].length);
      const j = end < 0 ? n : end + close.length;
      out += text.slice(i, j);
      i = j;
    } else if (c === '"' || (lang !== "rs" && (c === "'" || c === "`"))) {
      let j = i + 1;
      while (j < n && text[j] !== c) j += text[j] === "\\" ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (lang === "rs" && c === "'") {
      // A char literal ('x', '\n', '"'), else a lifetime.
      const m = /^'(\\.[^']*|[^'\\])'/.exec(text.slice(i, i + 12));
      if (m) {
        out += blank(m[0]);
        i += m[0].length;
      } else {
        out += c;
        i++;
      }
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** The end (exclusive) of the bracketed group that opens at `open`. */
function closeOf(text, open) {
  const pairs = { "(": ")", "[": "]", "{": "}" };
  const stack = [pairs[text[open]]];
  let i = open + 1;
  while (i < text.length && stack.length > 0) {
    const c = text[i];
    if (c === '"' || c === "`") {
      i++;
      while (i < text.length && text[i] !== c) i += text[i] === "\\" ? 2 : 1;
    } else if (pairs[c]) stack.push(pairs[c]);
    else if (c === stack[stack.length - 1]) stack.pop();
    i++;
  }
  return i;
}

/** The top-level comma-separated arguments of the call whose `(` is at
 *  `open`, trimmed. */
function argsAt(text, open) {
  const end = closeOf(text, open) - 1;
  const args = [];
  let depth = 0;
  let start = open + 1;
  for (let i = open + 1; i < end; i++) {
    const c = text[i];
    if (c === '"' || c === "`") {
      i++;
      while (i < end && text[i] !== c) i += text[i] === "\\" ? 2 : 1;
    } else if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) depth--;
    else if (c === "," && depth === 0) {
      args.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  const last = text.slice(start, end).trim();
  if (last) args.push(last);
  return args;
}

/** `text` with every `#[cfg(test)]` item blanked. */
function withoutTestItems(text) {
  let out = text;
  const re = /#\[cfg\(test\)\]/g;
  let m;
  while ((m = re.exec(out))) {
    let i = m.index + m[0].length;
    while (i < out.length && out[i] !== "{" && out[i] !== ";") i++;
    const end = out[i] === "{" ? closeOf(out, i) : i + 1;
    out =
      out.slice(0, m.index) +
      out.slice(m.index, end).replace(/[^\n]/g, " ") +
      out.slice(end);
  }
  return out;
}

const lineOf = (text, at) => text.slice(0, at).split("\n").length;

/** A Rust or TS string literal's content as its value: a line
 *  continuation (`\` at a line's end) joins, escapes resolve. */
const unescape = (s) => s.replace(/\\\n\s*/g, "").replace(/\\(.)/gs, "$1");

/** A string literal's value, or null. */
function literal(arg) {
  const m =
    /^&?"((?:[^"\\]|\\.)*)"(?:\s*\.\s*(?:into|to_string|to_owned)\(\))?$/s.exec(
      arg,
    ) ?? /^String::from\(\s*"((?:[^"\\]|\\.)*)"\s*\)$/s.exec(arg);
  return m ? unescape(m[1]) : null;
}

/** A `format!` code as its family spelling (`entity.<name>`), or null. */
function family(arg) {
  const m = /^&?format!\(\s*"((?:[^"\\]|\\.)*)"/s.exec(arg);
  if (!m) return null;
  return unescape(m[1]).replace(
    /\{([a-z_]*)[^}]*\}/g,
    (_x, name) => `<${name || "value"}>`,
  );
}

/** The severity an argument names, or null when it says none statically. */
function severityOf(arg) {
  const m = /(?:LossSeverity|Severity)::(Info|Approximated|Dropped)\b/.exec(
    arg ?? "",
  );
  if (m) return m[1].toLowerCase();
  const c = /^(INFO|APPROXIMATED|DROPPED)$/.exec((arg ?? "").trim());
  return c ? c[1].toLowerCase() : null;
}

/** The function that encloses `at`: its parameter names and where it
 *  starts. */
function enclosingFn(text, at) {
  const re = /\bfn\s+\w+\s*(?:<[^(]*?>)?\s*\(/g;
  let last = null;
  let m;
  while ((m = re.exec(text)) && m.index < at) last = m;
  if (!last) return { params: new Set(), start: 0 };
  const open = last.index + last[0].length - 1;
  const params = argsAt(text, open);
  return {
    params: new Set(
      params.map((p) => /^(?:mut\s+)?(\w+)\s*:/.exec(p)?.[1]).filter(Boolean),
    ),
    start: last.index,
  };
}

/** The string literals a local `let <ident> = …;` before `at` (in the
 *  same function) binds: one (`let name = "Bevel & Emboss";`) or the arms
 *  of an `if` / `match` of literals. Null when there is no such binding or
 *  its value is not made of literals. */
function localLiterals(text, from, at, ident) {
  const re = new RegExp(`\\blet\\s+(?:mut\\s+)?${ident}\\s*(?::[^=]+)?=`, "g");
  let last = null;
  let m;
  re.lastIndex = from;
  while ((m = re.exec(text)) && m.index < at) last = m;
  if (!last) return null;
  let i = last.index + last[0].length;
  let depth = 0;
  for (; i < at; i++) {
    const c = text[i];
    if (c === '"') {
      i++;
      while (i < at && text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
    } else if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) depth--;
    else if (c === ";" && depth === 0) break;
  }
  const init = text.slice(last.index + last[0].length, i).trim();
  const lit = /^"((?:[^"\\]|\\.)*)"$/s.exec(init);
  if (lit) return [unescape(lit[1])];
  // The values of an `if` / `match` of literals: each branch's `{ "…" }`
  // or arm's `=> "…"` (a condition's own strings are not values).
  if (!/^(if|match)\b/.test(init)) return null;
  const values = [
    ...init.matchAll(/(?:\{\s*|=>\s*)"((?:[^"\\]|\\.)*)"\s*(?=[},])/g),
  ].map((x) => unescape(x[1]));
  return values.length > 0 ? values : null;
}

// Each Rust emitter: the call's opening text, the argument the code is in,
// the argument the severity is in (or the severity itself), and the first
// message argument.
const RUST_CALLS = [
  { re: /\.note\(/g, code: 0, sev: 1, msg: 2 },
  { re: /\.note_n\(/g, code: 0, sev: 1, msg: 2 },
  { re: /\.approximated\(/g, code: 0, sev: "approximated", msg: 1 },
  { re: /\.dropped\(/g, code: 0, sev: "dropped", msg: 1 },
  { re: /\b(?:LossEntry|Loss|Diagnostic)::new\(/g, code: 0, sev: 1, msg: 2 },
  { re: /\b(?:LossEntry|Loss)::counted\(/g, code: 0, sev: "dropped", msg: -1 },
  { re: /\bLossLog::note(?:_n)?\(/g, code: 1, sev: 2, msg: 3 },
  { re: /\bLossLog::approximated\(/g, code: 1, sev: "approximated", msg: 2 },
  { re: /\bLossLog::dropped\(/g, code: 1, sev: "dropped", msg: 2 },
  { re: /\blosses\.add\(/g, code: 0, sev: "dropped", msg: 2 },
  { re: /(?<![.\w])sampled\(/g, code: 3, sev: null, msg: -1 },
  // A pushed literal is a code; a pushed entry was read where it was made.
  {
    re: /\b\w*loss(?:es)?\.push\(/g,
    code: 0,
    sev: null,
    msg: -1,
    literalOnly: true,
  },
  { re: /\.lose\(/g, code: 0, sev: 1, msg: 2 },
  { re: /\.unsupported\(/g, code: 0, sev: 1, msg: 2 },
  { re: /\.loss\(/g, code: 0, sev: null, msg: 1 },
  { re: /\.note_mapped\(/g, code: 0, sev: "mapped", msg: 1 },
  { re: /(?<![.\w])(?:loss::)?mapped\(/g, code: 0, sev: "mapped", msg: 1 },
  { re: /(?<![.\w])idml_loss\(/g, code: 0, sev: 1, msg: 3 },
  { re: /(?<![.\w])loss\(/g, code: 1, sev: 2, msg: 3 },
  { re: /(?<![.\w])unreadable\(/g, code: 1, sev: "dropped", msg: -1 },
];

/** What a dotted code looks like (`shading.mesh_sampled`,
 *  `mixBlendMode.<value>`), as opposed to a worded error. */
const CODE_SHAPE = /^[a-z][A-Za-z0-9_]*(\.(?:[A-Za-z0-9_]+|<\w+>))+$/;

/** A file that uses the loss types: only there are the method names above
 *  the loss log's. */
const LOSSY =
  /\b(LossEntry|LossSeverity|LossLog|LossReport|Loss|losses|paged_loss|SvgReport|StyleLoss|pptx_core::loss)\b|\b(report|diagnostics|lost)\.(dropped|approximated|note_n?|lose)\(/;

/**
 * The codes one file emits: `{ emitted: [{ code, kind, severity, message,
 * line }], problems: [string] }`. `consts` resolves an identifier to a
 * literal (the file's own first, then the repository's).
 */
export function scanFile(path, text, consts = new Map()) {
  const emitted = [];
  const problems = [];
  const lang = path.endsWith(".rs") ? "rs" : "ts";
  let code = blankComments(text, lang);
  if (lang === "rs") code = withoutTestItems(code);
  const own = constsOf(code, lang);
  const resolveConst = (name) => own.get(name) ?? consts.get(name) ?? null;
  const add = (c, kind, severity, message, at) =>
    emitted.push({ code: c, kind, severity, message, line: lineOf(code, at) });

  if (lang === "rs" && /^modules\/doc\/docx-skeleton\/src\//.test(path)) {
    for (const m of code.matchAll(/\bErr\(\s*"((?:[^"\\]|\\.)*)"/g))
      add(m[1], "deferral", "info", "", m.index); // poured by the general path: nothing is dropped
  }

  if (lang === "rs" && LOSSY.test(code)) {
    for (const call of RUST_CALLS) {
      for (const m of code.matchAll(call.re)) {
        const open = m.index + m[0].length - 1;
        const args = argsAt(code, open);
        const arg = args[call.code];
        if (arg === undefined || arg === "") continue; // a counter: `.dropped()`
        if (/^-?\d/.test(arg)) continue; // not a loss call: `levels.note(1, …)`
        if (/\bfn\s+$/.test(code.slice(Math.max(0, m.index - 8), m.index)))
          continue; // its definition
        const sev =
          typeof call.sev === "number" ? severityOf(args[call.sev]) : call.sev;
        const msgArg = call.msg >= 0 ? args[call.msg] : undefined;
        const message = (msgArg && (literal(msgArg) ?? family(msgArg))) || "";
        const lit = literal(arg);
        if (lit !== null) {
          add(lit, "code", sev, message, m.index);
          continue;
        }
        if (call.literalOnly) continue;
        const fam = family(arg);
        if (fam !== null) {
          add(fam, "family", sev, message, m.index);
          continue;
        }
        const ident = /^&?([A-Za-z_]\w*)$/.exec(arg)?.[1];
        if (ident && /^[A-Z][A-Z0-9_]*$/.test(ident)) {
          const v = resolveConst(ident);
          if (v !== null) add(v, "code", sev, message, m.index);
          else
            problems.push(
              `${path}:${lineOf(code, m.index)}: ${m[0]}${arg}: the constant ${ident} is not a string literal the scanner can find`,
            );
          continue;
        }
        const fn_ = enclosingFn(code, m.index);
        if (ident && fn_.params.has(ident)) continue; // a wrapper: its callers are read
        const local = ident
          ? localLiterals(code, fn_.start, m.index, ident)
          : null;
        if (local) {
          for (const v of local) add(v, "code", sev, message, m.index);
          continue;
        }
        const site = `${path}#${m[0]}${arg}`;
        const known = DYNAMIC_SITES[site];
        if (known) {
          for (const c of known.codes ?? [])
            add(c, c.includes("<") ? "family" : "code", sev, message, m.index);
          continue;
        }
        problems.push(
          `${path}:${lineOf(code, m.index)}: ${m[0]}${arg}, …): the scanner cannot read this code; emit a literal or a constant, or add "${site}" to DYNAMIC_SITES with where its codes come from`,
        );
      }
    }
    // A table row: ("code", LossSeverity::X).
    for (const m of code.matchAll(
      /\(\s*"((?:[^"\\]|\\.)*)"\s*,\s*((?:Loss)?Severity::\w+|DROPPED|APPROXIMATED|INFO)\s*[,)]/g,
    ))
      add(m[1], "code", severityOf(m[2]), "", m.index);
    // A code-shaped Err (`Err("shading.mesh_sampled")`, `ok_or("…")`,
    // `Err(format!("mixBlendMode.{}", …))`): the reason a mapping hands to
    // its loss log.
    for (const m of code.matchAll(
      /\b(?:Err|ok_or)\(\s*(&?format!\(\s*"(?:[^"\\]|\\.)*"[^)]*\)|"(?:[^"\\]|\\.)*"(?:\s*\.\s*(?:to_string|into)\(\))?)\s*\)/g,
    )) {
      const v = literal(m[1]) ?? family(m[1]);
      if (v !== null && CODE_SHAPE.test(v))
        add(v, v.includes("<") ? "family" : "code", null, "", m.index);
    }
    // web-render's effect losses: `EffectLoss { key: "…" }`.
    for (const m of code.matchAll(
      /\bEffectLoss\s*\{\s*key:\s*("(?:[^"\\]|\\.)*"[^,}]*)/g,
    )) {
      const v = literal(m[1].trim());
      if (v !== null) add(v, "code", "dropped", "", m.index);
    }
    // A `LossEntry { code: … }` literal.
    for (const m of code.matchAll(
      /\bLossEntry\s*\{[^}]*?\bcode:\s*([^,}]+)/g,
    )) {
      const v =
        literal(m[1].trim()) ??
        resolveConst(m[1].trim().replace(/\.(into|to_string)\(\)$/, ""));
      if (v !== null) add(v, "code", null, "", m.index);
    }
    // A `fn code(&self) -> &'static str` table of a diagnostic or loss
    // type (an error type's codes are not losses).
    for (const m of code.matchAll(
      /\bfn\s+code\s*\(\s*&self\s*\)\s*->\s*&'static\s+str\s*\{/g,
    )) {
      const impl = [
        ...code
          .slice(0, m.index)
          .matchAll(/\bimpl\b[^{;]*?\b(\w+)\s*(?:<[^{]*>)?\s*\{/g),
      ].pop();
      if (!impl || !/(Diagnostic|Loss)/.test(impl[1])) continue;
      const open = m.index + m[0].length - 1;
      const body = code.slice(open, closeOf(code, open));
      for (const arm of body.matchAll(/=>\s*"((?:[^"\\]|\\.)*)"/g))
        add(arm[1], "code", null, "", open + arm.index);
    }
  }

  // The consumers (the editor's panels) word codes; they emit none.
  if (
    lang === "ts" &&
    /^(modules|platform)\//.test(path) &&
    /\bLossEntry\b/.test(code)
  ) {
    for (const m of code.matchAll(
      /\bcode:\s*("(?:[^"\\]|\\.)*"|[A-Z][A-Z0-9_]*)\s*[,}\n]/g,
    )) {
      const raw = m[1];
      const v = raw.startsWith('"') ? raw.slice(1, -1) : resolveConst(raw);
      const sev =
        /severity:\s*"(\w+)"/.exec(code.slice(m.index, m.index + 200))?.[1] ??
        null;
      if (v !== null) add(v, "code", sev, "", m.index);
    }
  }
  return { emitted, problems };
}

/** The string constants a file declares. */
export function constsOf(code, lang) {
  const out = new Map();
  const re =
    lang === "rs"
      ? /\bconst\s+([A-Z][A-Z0-9_]*)\s*:\s*&(?:'static\s+)?str\s*=\s*"((?:[^"\\]|\\.)*)"\s*;/g
      : /\bconst\s+([A-Z][A-Z0-9_]*)\s*(?::\s*string\s*)?=\s*"((?:[^"\\]|\\.)*)"\s*;/g;
  for (const m of code.matchAll(re)) out.set(m[1], m[2]);
  return out;
}

/**
 * Every code `files` (repository-relative paths, read through `read`)
 * emits: `{ codes: Map<key, entry>, problems }`, keyed `component code`.
 */
export function scan(files, read) {
  const texts = new Map();
  for (const f of files.filter(scanned)) texts.set(f, read(f));
  // The repository's string constants, for a code named in another file;
  // a name two files spell differently resolves to nothing.
  const consts = new Map();
  const clash = new Set();
  for (const [f, t] of texts) {
    const lang = f.endsWith(".rs") ? "rs" : "ts";
    for (const [k, v] of constsOf(blankComments(t, lang), lang)) {
      if (consts.has(k) && consts.get(k) !== v) clash.add(k);
      consts.set(k, v);
    }
  }
  for (const k of clash) consts.delete(k);
  const codes = new Map();
  const problems = [];
  for (const [f, t] of texts) {
    const r = scanFile(f, t, consts);
    problems.push(...r.problems);
    const component = componentOf(f);
    for (const e of r.emitted) {
      const key = `${component} ${e.code}`;
      let entry = codes.get(key);
      if (!entry) {
        entry = {
          code: e.code,
          component,
          kind: e.kind,
          severities: new Set(),
          messages: [],
          sites: [],
        };
        codes.set(key, entry);
      }
      if (e.severity === "mapped") {
        entry.severities.add("approximated");
        entry.severities.add("dropped");
      } else if (e.severity) entry.severities.add(e.severity);
      if (e.message && !entry.messages.includes(e.message))
        entry.messages.push(e.message);
      const site = `${f}:${e.line}`;
      if (!entry.sites.includes(site)) entry.sites.push(site);
    }
  }
  return { codes, problems };
}

// ----------------------------------------------------------- the registry

/** What is wrong with `registry` against the scan, as lines. */
export function judge(
  registry,
  { codes, problems },
  page = null,
  min = MIN_CODES,
) {
  const out = [...problems];
  const listed = new Map();
  for (const e of registry.codes ?? []) {
    const key = `${e.component} ${e.code}`;
    if (listed.has(key)) out.push(`${REGISTRY}: ${key} is listed twice`);
    listed.set(key, e);
    if (typeof e.meaning !== "string" || e.meaning.trim().length < 12)
      out.push(
        `${REGISTRY}: ${key} has no meaning a reader can use (say what happened to what)`,
      );
    const sev = [e.severity].flat();
    if (sev.length === 0 || sev.some((s) => !SEVERITIES.includes(s)))
      out.push(
        `${REGISTRY}: ${key}: severity is ${JSON.stringify(e.severity)}, not one or more of ${SEVERITIES.join(", ")}`,
      );
  }
  for (const [key, c] of codes) {
    const e = listed.get(key);
    if (!e) {
      out.push(
        `${key}: emitted at ${c.sites[0]} but not in ${REGISTRY} (run --write, then word its meaning)`,
      );
      continue;
    }
    const sev = new Set([e.severity].flat());
    for (const s of c.severities)
      if (!sev.has(s))
        out.push(
          `${key}: emitted as ${s} at ${c.sites[0]}, but ${REGISTRY} lists ${[...sev].join(", ")}`,
        );
  }
  for (const key of listed.keys())
    if (!codes.has(key))
      out.push(`${REGISTRY}: ${key} is emitted nowhere any more (run --write)`);
  if (codes.size < min)
    out.push(
      `the scan found ${codes.size} codes, fewer than ${min}: an emitter form has stopped matching`,
    );
  if (page !== null && samePage(page) !== samePage(renderPage(registry)))
    out.push(`${PAGE} is not ${REGISTRY}'s rendering (run --write)`);
  return out;
}

/** The registry the tree asks for: the scan's codes, with the meanings and
 *  severities `old` already gives (a severity the source adds is merged). */
export function written(old, { codes }) {
  const prior = new Map(
    (old.codes ?? []).map((e) => [`${e.component} ${e.code}`, e]),
  );
  const rows = [...codes.values()]
    .sort(
      (a, b) =>
        a.component.localeCompare(b.component) || a.code.localeCompare(b.code),
    )
    .map((c) => {
      const p = prior.get(`${c.component} ${c.code}`);
      const sev = new Set([...(p ? [p.severity].flat() : []), ...c.severities]);
      const severity = SEVERITIES.filter((s) => sev.has(s));
      return {
        code: c.code,
        component: c.component,
        ...(c.kind !== "code" ? { kind: c.kind } : {}),
        severity:
          severity.length === 1
            ? severity[0]
            : severity.length
              ? severity
              : "dropped",
        meaning: p?.meaning ?? "",
      };
    });
  return { $comment: old.$comment ?? HEADER_COMMENT, codes: rows };
}

const HEADER_COMMENT =
  "The loss and diagnostic codes the engine and the modules emit (engine ADR 1097). Checked against the source by tooling/ci/loss-codes.mjs; loss-codes.md is written from this file.";

/** A page as the comparison reads it: the formatter pads table cells and
 *  separator rows, which says nothing about the content. */
const samePage = (s) => s.replace(/ {2,}/g, " ").replace(/-{3,}/g, "---");

const escapeCell = (s) => String(s).replace(/\|/g, "\\|").replace(/\n/g, " ");

/** A meaning as a table cell: `<` outside a code span escaped, so a
 *  placeholder (`<value>`, `<Condition>`) shows instead of reading as HTML. */
const escapeProse = (s) =>
  escapeCell(s)
    .split(/(`[^`]*`)/)
    .map((part, i) => (i % 2 === 1 ? part : part.replace(/</g, "\\<")))
    .join("");

/** loss-codes.md, from the registry. */
export function renderPage(registry) {
  const rows = registry.codes ?? [];
  const byComponent = new Map();
  for (const e of rows) {
    if (!byComponent.has(e.component)) byComponent.set(e.component, []);
    byComponent.get(e.component).push(e);
  }
  const lines = [
    "<!-- Written by `node tooling/ci/loss-codes.mjs --write` from loss-codes.json; edit the JSON. -->",
    "",
    "# Loss and diagnostic codes",
    "",
    "Every code the engine and the built-in modules put on a loss entry (`LossEntry { code,",
    "count, severity, pages, items, message }`, engine ADR 1097) or a diagnostic, by the",
    "component that emits it. The severity is how the construct fared: `info` (worth",
    "knowing, nothing visible changed), `approximated` (carried with a visible difference)",
    "or `dropped` (not carried). A code's message, when the producer words one, is shown",
    "beside it; the meaning here is the code's, for a consumer that words it itself.",
    "",
    "A code is its producer's own vocabulary (an annotation type, a mapper code, an SVG",
    "construct, a Photoshop effect), so two components may use the same spelling for",
    "different things: a code is read with its component. A `family` is a code built from",
    "a value (`entity.<name>`: the DXF entity's name); a `deferral` is the worded reason",
    "paged.doc's native skeleton leaves a block to the general path, which pours it, so",
    "nothing is dropped (doc ADR 625).",
    "",
    "The machine-readable list is [`loss-codes.json`](loss-codes.json).",
    "`tooling/ci/loss-codes.mjs` (the `repository hygiene` job) fails when the source",
    "emits a code this list lacks, when a listed code is emitted nowhere, and when a",
    "listed severity does not cover the source's; `--write` brings the list to the tree,",
    "keeping every meaning, and a new code fails until its meaning is written.",
    "",
    `${rows.length} codes in ${byComponent.size} components.`,
    "",
  ];
  for (const [component, list] of byComponent) {
    lines.push(
      `## ${component}`,
      "",
      "| Code | Severity | Meaning |",
      "| --- | --- | --- |",
    );
    for (const e of list) {
      const kind = e.kind ? ` (${e.kind})` : "";
      lines.push(
        `| \`${escapeCell(e.code)}\`${kind} | ${[e.severity].flat().join(", ")} | ${escapeProse(e.meaning)} |`,
      );
    }
    lines.push("");
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

// ------------------------------------------------------------------ main

function trackedFiles(root) {
  const out = execFileSync(
    "git",
    [
      "ls-files",
      "--cached",
      "--others",
      "--exclude-standard",
      "--",
      "*.rs",
      "*.ts",
      "*.tsx",
      "*.mts",
    ],
    { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
  );
  return out.split("\n").filter((f) => f && existsSync(join(root, f)));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const rootAt = args.indexOf("--root");
  const root = rootAt >= 0 ? resolve(args[rootAt + 1]) : ROOT;
  const files = trackedFiles(root);
  const result = scan(files, (f) => readFileSync(join(root, f), "utf8"));
  const registryPath = join(root, REGISTRY);
  const old = existsSync(registryPath)
    ? JSON.parse(readFileSync(registryPath, "utf8"))
    : { codes: [] };
  if (args.includes("--list")) {
    for (const c of result.codes.values())
      console.log(
        `${c.component}\t${c.code}\t${[...c.severities].join(",") || "?"}\t${c.sites.join(" ")}\t${c.messages[0] ?? ""}`,
      );
    for (const p of result.problems) console.log(`problem: ${p}`);
    process.exit(0);
  }
  if (args.includes("--write")) {
    const next = written(old, result);
    writeFileSync(registryPath, `${JSON.stringify(next, null, 2)}\n`);
    writeFileSync(join(root, PAGE), renderPage(next));
    console.log(
      `${REGISTRY}: ${next.codes.length} codes (${next.codes.filter((e) => !e.meaning).length} without a meaning)`,
    );
    console.log(`then: tooling/js/fmt.sh ${REGISTRY} ${PAGE}`);
  }
  const registry = existsSync(registryPath)
    ? JSON.parse(readFileSync(registryPath, "utf8"))
    : { codes: [] };
  const pagePath = join(root, PAGE);
  const minAt = args.indexOf("--min");
  const min = minAt >= 0 ? Number(args[minAt + 1]) : MIN_CODES;
  const problems = judge(
    registry,
    result,
    existsSync(pagePath) ? readFileSync(pagePath, "utf8") : "",
    min,
  );
  if (problems.length > 0) {
    console.error(`loss codes: ${problems.length} problem(s)`);
    for (const p of problems) console.error(`  ${p}`);
    process.exit(1);
  }
  console.log(
    `loss codes: ${result.codes.size} codes, every one registered (${REGISTRY})`,
  );
}
