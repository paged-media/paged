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

// ADR 323 §4 — the typed core command form. Every core op that is a typed
// command (`host.objects.invoke("core.<op>", args)`, plugin-sdk
// core-commands) can be run from the UI through ONE dialog whose fields
// are generated from the command's ARGS SCHEMA (`host.objects.commands()`):
// text / number / bool / enum / ref / point / list, and an opaque record
// as JSON. Nothing about an op is hand-written here — the targeted entry
// points (Insert ▸ Field, the Path section, the Pages / Masters / Text
// Variables / style panels, …) only open it on an op with a prefill.
//
//   · arguments that name the selection or the caret are prefilled from
//     the live editor (`elementId` / `targetId` = the first selected item,
//     `otherId` / `maskId` = the second, `elementIds` = all of them,
//     `storyId` / `offset` / `start` / `end` = the text caret);
//   · Run = ONE `host.objects.invoke` = one batch = one undo step; a
//     refusal stays in the dialog, in words, never a guessed write.

import { useState, useSyncExternalStore } from "react";

import { pageSize } from "@paged-media/helpers";
import { useEditorObjects, type EditorObjects } from "../document/object-model";
import { chrome, refusalText, status } from "@paged-media/panel-kit";
import {
  createValueStore,
  documentScoped,
  useEditorScope,
  useScoped,
  type EditorScope,
  Deferred,
  lazyPart,
  useWarm,
} from "@paged-media/shell";

export type Args = Record<string, unknown>;

/** The plugin-api `ValueType` slice a command's args use. */
export type ArgType = {
  kind: string;
  optional?: boolean;
  to?: string;
  members?: readonly string[];
  of?: ArgType;
  fields?: Record<string, ArgType>;
  shape?: string;
};

export interface CommandInfo {
  id: string;
  title: string;
  owner: string;
  args: ArgType;
}

export const CORE_COMMAND_PREFIX = "core.";

export interface Pending {
  seq: number;
  /** The op (`insertField`), or null: pick any typed core command. */
  op: string | null;
  prefill: Args;
  title?: string;
  /** Called with the invoke result once the command ran. */
  onDone?: (result: unknown) => void;
}

/** The form's question, per editor (null: closed). */
export const DIALOG = documentScoped("coreCommandDialog", () => ({
  seq: 0,
  pending: createValueStore<Pending | null>(null),
}));

/** Open `scope`'s form on a typed core command (`op` without the `core.`
 *  prefix), or on the command picker when `op` is null. */
export function openCoreCommand(
  scope: EditorScope,
  op: string | null,
  prefill: Args = {},
  opts: { title?: string; onDone?: (result: unknown) => void } = {},
): void {
  const dialog = scope.get(DIALOG);
  dialog.pending.set({
    seq: ++dialog.seq,
    op,
    prefill,
    title: opts.title,
    onDone: opts.onDone,
  });
}

/** Run a typed core command directly (a panel button whose args are all
 *  known): ONE invoke = one undo step. Throws the refusal. */
export function invokeCoreCommand(
  objects: Pick<EditorObjects["registry"], "invoke">,
  op: string,
  args: Args,
): Promise<unknown> {
  return objects.invoke(`${CORE_COMMAND_PREFIX}${op}`, args);
}

// -------------------------------------------------------------- dialog

const loadForm = () => import("./core-command-form");
const CommandForm = lazyPart(loadForm);

export function CoreCommandDialog() {
  const { pending } = useScoped(DIALOG);
  const p = useSyncExternalStore(pending.subscribe, pending.get, pending.get);
  useWarm(loadForm);
  return p ? (
    <Deferred onFailed={() => pending.set(null)}>
      <CommandForm key={p.seq} pending={p} />
    </Deferred>
  ) : null;
}

/** Run `work`; resolve with the message of what it threw, or null. The
 *  dialogs' submit handlers go through it because the React Compiler does
 *  not compile a component with a `try … finally` in it (ADR 229). */
export async function attempt(
  work: () => Promise<void>,
): Promise<string | null> {
  try {
    await work();
    return null;
  } catch (e) {
    // In words (the panel kit's refusalText): never the error's code
    // token or the engine's JSON.
    return refusalText(e);
  }
}

// -------------------------------------------------------------- button

/**
 * A panel's in-place door onto one typed core command: with `args` it
 * runs `core.<op>` directly (one invoke = one undo step; a refusal shows
 * on the button as `data-command-error`); without, it opens the form on
 * the op with `prefill`.
 */
export function CoreCommandButton({
  op,
  label,
  args,
  prefill,
  title,
  disabled,
  testId,
  onDone,
}: {
  op: string;
  label: string;
  args?: Args;
  /** The form's first values, or a function that makes them when the
   *  button is pressed (a fresh id, say). */
  prefill?: Args | (() => Args);
  title?: string;
  disabled?: boolean;
  testId?: string;
  onDone?: (result: unknown) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const scope = useEditorScope();
  const objects = useEditorObjects();
  const click = async (): Promise<void> => {
    if (!args) {
      const seed = typeof prefill === "function" ? prefill() : prefill;
      openCoreCommand(scope, op, seed ?? {}, {
        title: title ?? label,
        onDone,
      });
      return;
    }
    setBusy(true);
    const failed = await attempt(async () => {
      const r = await invokeCoreCommand(objects.registry, op, args);
      setError(null);
      onDone?.(r);
    });
    if (failed !== null) setError(failed);
    setBusy(false);
  };
  return (
    <button
      type="button"
      data-core-command-button={op}
      data-cockpit-action={testId}
      data-command-error={error ?? undefined}
      title={error ?? title ?? `${CORE_COMMAND_PREFIX}${op}`}
      disabled={disabled || busy}
      onClick={() => void click()}
      className="inline-flex h-[28px] items-center justify-center rounded-[7px] border px-[10px] text-[12px]"
      style={{
        borderColor: error ? status.error : chrome.divider,
        background: "transparent",
        color: "var(--pg-fg)",
        opacity: disabled ? 0.5 : 1,
        cursor: disabled ? "not-allowed" : "pointer",
      }}
    >
      {label}
    </button>
  );
}

/** A new master's arguments: a fresh Self id and the document's page
 *  size (core needs a positive master page size). */
export function newMasterPrefill(
  pageSizePt: readonly [number, number] | null | undefined,
): Args {
  const [widthPt, heightPt] = pageSizePt ?? pageSize("letter");
  return {
    master: `u${Date.now().toString(36)}`,
    name: "B-Master",
    widthPt,
    heightPt,
  };
}
