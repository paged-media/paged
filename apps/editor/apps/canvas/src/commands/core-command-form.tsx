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

// The typed core command form itself (core-command-dialog.tsx holds the
// request and the buttons, and loads this with the first one, or in the
// background once the editor is up): its fields come from the command's args
// schema.

import { useEffect, useMemo, useState } from "react";
import type { CSSProperties } from "react";

import { useEditorObjects, type EditorObjects } from "../document/object-model";
import {
  color,
  FieldSelect,
  FieldTextarea,
  font,
  radius,
  status,
} from "@paged-media/panel-kit";
import {
  ModalDialog,
  ModalDialogTitle,
  useScoped,
  useEscapeHandler,
} from "@paged-media/shell";
import { defineMessages, t as tr, useStrings } from "@paged-media/strings";

import {
  attempt,
  CORE_COMMAND_PREFIX,
  invokeCoreCommand,
  DIALOG,
  type Args,
  type ArgType,
  type CommandInfo,
  type Pending,
} from "./core-command-dialog";

const M = defineMessages("app.coreCommandDialog", {
  notNumber: `"{value}" is not a number`,
  notPoint: `"{value}" is not a point (x, y)`,
  notJson: `"{value}" is not JSON`,
  required: "{name} is required",
  runCommand: "Run command",
  pick: "Pick a core command. Its arguments are generated from its schema.",
  command: "Command",
  cancel: "Cancel",
  run: "Run",
  address: "{to} address",
  addresses: "{to} addresses",
  commaSeparated: "{kind}, comma-separated",
  jsonList: "JSON list",
  jsonShape: "{shape} (JSON)",
  record: "record",
  notSet: "(not set)",
});

// ------------------------------------------------------------ context

interface Ctx {
  items: string[];
  caret: { storyId: string; start: number; end: number } | null;
}

function liveContext(objects: EditorObjects): Ctx {
  const editor = objects.editor() as unknown as {
    selection?: { elementSelection?: unknown[] };
    contentSelection?: {
      contentSelection?: Ctx["caret"];
      contentSelectionRef?: { current: Ctx["caret"] };
    };
  } | null;
  const items: string[] = [];
  for (const id of editor?.selection?.elementSelection ?? []) {
    try {
      items.push(objects.addressOfElement(id as never));
    } catch {
      /* an id the grammar cannot spell: not prefilled */
    }
  }
  const cs = editor?.contentSelection;
  const caret =
    cs?.contentSelection ?? cs?.contentSelectionRef?.current ?? null;
  return { items, caret };
}

/** Prefill the arguments that name the selection or the caret. */
export function contextPrefill(
  fields: Record<string, ArgType>,
  ctx: Ctx,
): Args {
  const out: Args = {};
  for (const [name, t] of Object.entries(fields)) {
    if (t.kind === "ref" && t.to === "item") {
      const at = name === "otherId" || name === "maskId" ? 1 : 0;
      if (ctx.items[at]) out[name] = ctx.items[at];
    } else if (
      t.kind === "list" &&
      t.of?.kind === "ref" &&
      t.of.to === "item"
    ) {
      if (ctx.items.length) out[name] = [...ctx.items];
    } else if (t.kind === "ref" && t.to === "story" && ctx.caret) {
      out[name] = `story:${ctx.caret.storyId}`;
    } else if (t.kind === "number" && ctx.caret) {
      if (name === "offset" || name === "start") out[name] = ctx.caret.start;
      else if (name === "end") out[name] = ctx.caret.end;
    }
  }
  return out;
}

// ------------------------------------------------------------ values

const isOpaque = (t: ArgType) => t.kind === "struct" || t.kind === "map";

/** A typed value → the form's text. */
function toText(t: ArgType, v: unknown): string {
  if (v === undefined || v === null) return "";
  if (t.kind === "point" && Array.isArray(v)) return v.join(", ");
  if (t.kind === "list" && Array.isArray(v) && t.of && !isOpaque(t.of))
    return v.map(String).join(", ");
  if (isOpaque(t) || t.kind === "list" || typeof v === "object")
    return JSON.stringify(v);
  return String(v);
}

/** The form's text → the typed value (undefined = not given). */
export function fromText(
  t: ArgType,
  text: string,
): { ok: true; value: unknown } | { ok: false; reason: string } {
  const s = text.trim();
  if (s === "") return { ok: true, value: undefined };
  switch (t.kind) {
    case "number": {
      const n = Number(s);
      return Number.isFinite(n)
        ? { ok: true, value: n }
        : { ok: false, reason: tr(M.notNumber, { value: s }) };
    }
    case "bool":
      return { ok: true, value: s === "true" };
    case "point": {
      const p = s.split(/[\s,]+/).map(Number);
      return p.length === 2 && p.every(Number.isFinite)
        ? { ok: true, value: p }
        : { ok: false, reason: tr(M.notPoint, { value: s }) };
    }
    case "list": {
      if (t.of && !isOpaque(t.of) && !s.startsWith("[")) {
        const parts = s
          .split(t.of.kind === "text" ? /\s*,\s*/ : /[\s,]+/)
          .filter(Boolean);
        const out: unknown[] = [];
        for (const p of parts) {
          const r = fromText(t.of, p);
          if (!r.ok) return r;
          out.push(r.value);
        }
        return { ok: true, value: out };
      }
      break;
    }
    case "text":
    case "ref":
    case "enum":
      return { ok: true, value: s };
    default:
      break;
  }
  try {
    return { ok: true, value: JSON.parse(s) };
  } catch {
    // An opaque record also takes a bare word (`pageNumber`).
    return /^[A-Za-z][A-Za-z0-9]*$/.test(s)
      ? { ok: true, value: s }
      : { ok: false, reason: tr(M.notJson, { value: s }) };
  }
}

/** The address list a ref field picks from. */
const queryKindOf = (to: string): string => (to === "item" ? "frame" : to);

/** The fields the form asks for. Never asked: the document handle, and
 *  an OPTIONAL self id (the engine mints one; an internal id is nothing a
 *  user should type, R13, ADR 254). */
function fieldsOf(info: CommandInfo | null) {
  return Object.entries(info?.args.fields ?? {}).filter(
    ([name, t]) => name !== "handle" && !(name === "selfId" && t.optional),
  );
}

export default function CommandForm({ pending: p }: { pending: Pending }) {
  const strings = useStrings();
  const { pending: dialog } = useScoped(DIALOG);
  const objects = useEditorObjects();
  const objectRegistry = objects.registry;
  const close = () => dialog.set(null);
  const [commands, setCommands] = useState<CommandInfo[] | null>(null);
  const [op, setOp] = useState<string | null>(p.op);
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [options, setOptions] = useState<Record<string, string[]>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void objectRegistry.commands().then((list) => {
      if (cancelled) return;
      setCommands(
        (list as unknown as CommandInfo[]).filter(
          (c) => c.owner === "core" && c.id.startsWith(CORE_COMMAND_PREFIX),
        ),
      );
    });
    return () => {
      cancelled = true;
    };
  }, [objectRegistry]);

  // eslint-disable-next-line no-restricted-syntax -- keeps an effect dependency stable (ADR 229)
  const info = useMemo(
    () =>
      op
        ? (commands?.find((c) => c.id === `${CORE_COMMAND_PREFIX}${op}`) ??
          null)
        : null,
    [commands, op],
  );
  const fields = fieldsOf(info);

  // Seed the form when the entry changes: the selection / caret, then the
  // entry's own prefill. Set while rendering (React's "storing information
  // from previous renders"), so the form never shows the last entry's
  // texts.
  const [seededFor, setSeededFor] = useState<CommandInfo | null>(null);
  if (seededFor !== info) {
    setSeededFor(info);
    if (info) {
      const seed = {
        ...contextPrefill(Object.fromEntries(fields), liveContext(objects)),
        ...(op === p.op ? p.prefill : {}),
      };
      setTexts(
        Object.fromEntries(
          fields.map(([name, t]) => [name, toText(t, seed[name])]),
        ),
      );
      setError(null);
    }
  }

  // The address lists the ref fields pick from, read for each entry.
  useEffect(() => {
    if (!info) return;
    let cancelled = false;
    const refs = fieldsOf(info).filter(
      ([, t]) =>
        t.kind === "ref" || (t.kind === "list" && t.of?.kind === "ref"),
    );
    void Promise.all(
      refs.map(async ([name, t]) => {
        const to = (t.kind === "ref" ? t.to : t.of?.to) ?? "";
        try {
          return [
            name,
            (await objectRegistry.query(queryKindOf(to), {
              limit: 200,
            })) as string[],
          ] as const;
        } catch {
          // A query the object registry refuses offers no choices for that
          // field; the field still takes a typed value.
          return [name, [] as string[]] as const;
        }
      }),
    ).then((pairs) => {
      if (!cancelled) setOptions(Object.fromEntries(pairs));
    });
    return () => {
      cancelled = true;
    };
  }, [info, objectRegistry]);

  // Escape closes: the modal tier of the Escape arbiter (ADR 1207).
  useEscapeHandler({
    id: "paged.coreCommandDialog",
    tier: "modal",
    isActive: () => true,
    resolve: () => dialog.set(null),
  });

  const run = async (): Promise<void> => {
    if (!op || !info) return;
    const args: Args = {};
    for (const [name, t] of fields) {
      const r = fromText(t, texts[name] ?? "");
      if (!r.ok) {
        setError(`${name}: ${r.reason}`);
        return;
      }
      if (r.value === undefined) {
        if (!t.optional) {
          setError(strings.t(M.required, { name }));
          return;
        }
        continue;
      }
      args[name] = r.value;
    }
    setBusy(true);
    setError(null);
    const failed = await attempt(async () => {
      const result = await invokeCoreCommand(objectRegistry, op, args);
      p.onDone?.(result);
      close();
    });
    if (failed !== null) setError(failed);
    setBusy(false);
  };

  return (
    <ModalDialog
      onClose={close}
      dismissOnOutside
      data-core-command-dialog={op ?? ""}
      data-ready={info ? "true" : "false"}
      style={card}
    >
      <ModalDialogTitle
        id="core-command-title"
        style={{ margin: "0 0 4px", fontSize: "var(--dock-text)" }}
      >
        {p.title ?? info?.title ?? strings.t(M.runCommand)}
      </ModalDialogTitle>
      <p
        style={{
          margin: "0 0 12px",
          fontSize: "var(--dock-text-2)",
          color: color.mutedFg,
        }}
      >
        {op ? (
          <code data-core-command-id="" style={mono}>
            {CORE_COMMAND_PREFIX}
            {op}
          </code>
        ) : (
          strings.t(M.pick)
        )}
      </p>
      {p.op === null && (
        <label style={labelStyle}>
          {strings.t(M.command)}
          <FieldSelect
            data-core-command-picker=""
            value={op ?? ""}
            onChange={(e) => setOp(e.target.value || null)}
            className="pg-select"
            style={{ width: "100%" }}
          >
            <option value="">—</option>
            {(commands ?? []).map((c) => (
              <option key={c.id} value={c.id.slice(CORE_COMMAND_PREFIX.length)}>
                {c.title}
              </option>
            ))}
          </FieldSelect>
        </label>
      )}
      {fields.map(([name, t]) => (
        <ArgField
          key={name}
          name={name}
          type={t}
          text={texts[name] ?? ""}
          options={options[name]}
          onChange={(v) => setTexts((prev) => ({ ...prev, [name]: v }))}
        />
      ))}
      {error && (
        <p
          data-core-command-error=""
          role="alert"
          style={{
            margin: "8px 0",
            fontSize: "var(--dock-text)",
            color: status.error,
          }}
        >
          {error}
        </p>
      )}
      <div
        style={{
          display: "flex",
          justifyContent: "flex-end",
          gap: 8,
          marginTop: 12,
        }}
      >
        <button
          type="button"
          data-core-command-cancel=""
          onClick={close}
          style={btn(false)}
        >
          {strings.t(M.cancel)}
        </button>
        <button
          type="button"
          data-core-command-run=""
          disabled={!info || busy}
          onClick={() => void run()}
          style={btn(true, !info || busy)}
        >
          {strings.t(M.run)}
        </button>
      </div>
    </ModalDialog>
  );
}

function ArgField({
  name,
  type: t,
  text,
  options,
  onChange,
}: {
  name: string;
  type: ArgType;
  text: string;
  options?: string[];
  onChange(v: string): void;
}) {
  const strings = useStrings();
  const hint =
    t.kind === "ref"
      ? strings.t(M.address, { to: t.to ?? "" })
      : t.kind === "point"
        ? "x, y (pt)"
        : t.kind === "list"
          ? t.of && !isOpaque(t.of)
            ? strings.t(M.commaSeparated, {
                kind:
                  t.of.kind === "ref"
                    ? strings.t(M.addresses, { to: t.of.to ?? "" })
                    : t.of.kind,
              })
            : strings.t(M.jsonList)
          : isOpaque(t)
            ? strings.t(M.jsonShape, { shape: t.shape ?? strings.t(M.record) })
            : t.kind;
  const listId = options?.length ? `core-command-${name}-options` : undefined;
  let control;
  if (t.kind === "bool" || t.kind === "enum") {
    const members =
      t.kind === "bool" ? ["true", "false"] : [...(t.members ?? [])];
    control = (
      <FieldSelect
        data-core-command-arg={name}
        value={text}
        onChange={(e) => onChange(e.target.value)}
        className="pg-select"
        style={{ width: "100%" }}
      >
        <option value="">{t.optional ? strings.t(M.notSet) : "—"}</option>
        {members.map((m) => (
          <option key={m} value={m}>
            {m}
          </option>
        ))}
      </FieldSelect>
    );
  } else if (isOpaque(t) || (t.kind === "list" && (!t.of || isOpaque(t.of)))) {
    control = (
      <FieldTextarea
        data-core-command-arg={name}
        value={text}
        rows={3}
        onChange={(e) => onChange(e.target.value)}
        className="pg-input font-mono"
        style={{ width: "100%" }}
      />
    );
  } else {
    control = (
      <>
        <input
          data-core-command-arg={name}
          value={text}
          list={listId}
          onChange={(e) => onChange(e.target.value)}
          style={{
            ...input,
            ...(t.kind === "ref" || t.kind === "list" ? mono : {}),
          }}
        />
        {listId && (
          <datalist id={listId}>
            {options!.map((o) => (
              <option key={o} value={o} />
            ))}
          </datalist>
        )}
      </>
    );
  }
  return (
    <label style={labelStyle} data-core-command-field={name}>
      <span>
        {name}
        {t.optional ? "" : " *"}{" "}
        <span style={{ color: color.mutedFg, fontSize: "var(--dock-text-2)" }}>
          — {hint}
        </span>
      </span>
      {control}
    </label>
  );
}

const card: CSSProperties = {
  font: `var(--dock-text)/1.5 ${font.sans}`,
  width: "min(480px, 92vw)",
  maxHeight: "82vh",
  overflow: "auto",
  padding: 20,
  borderRadius: radius.lg,
  border: `1px solid ${color.border}`,
  background: color.elevated,
  color: color.fg,
  boxShadow: "0 16px 48px rgba(0,0,0,0.5)",
};
const mono: CSSProperties = { font: `var(--dock-text) ${font.mono}` };
const labelStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 4,
  margin: "0 0 8px",
  fontSize: "var(--dock-text)",
};
const input: CSSProperties = {
  width: "100%",
  padding: "6px 8px",
  borderRadius: 7,
  border: `1px solid ${color.border}`,
  background: color.bg,
  color: color.fg,
  boxSizing: "border-box",
};
function btn(primary: boolean, disabled = false): CSSProperties {
  return {
    padding: "7px 14px",
    borderRadius: 7,
    fontSize: "var(--dock-text)",
    cursor: disabled ? "not-allowed" : "pointer",
    opacity: disabled ? 0.5 : 1,
    border: `1px solid ${color.border}`,
    background: primary ? color.primary : "transparent",
    color: primary ? color.primaryFg : color.fg,
  };
}
