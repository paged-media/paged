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

// Cross-registry shared types. Kept in their own module so each
// registry file can be read top-down without forward references.
//
// ONE DEFINITION (ADR 226). Every contribution type a plugin can author
// is defined once, in `@paged-media/plugin-api`. The shell's registry
// types import it and either USE it as is (an alias) or EXTEND it with
// shell-internal fields (`interface X extends Api.X { … }`). The shell
// never keeps a copy of a contract shape, so the two cannot drift.

import type * as Api from "@paged-media/plugin-api";
import { t } from "@paged-media/strings";

import { APPLICABILITY } from "../chrome/messages";

/**
 * Returned by every `register` call so callers can clean up at
 * unmount time. The contract's `Disposable`.
 */
export type Disposable = Api.Disposable;

/**
 * Initial dock edge for a panel. Users may rearrange after mount;
 * this is initial-placement-only. The contract's `DockEdge`.
 */
export type DockEdge = Api.DockEdge;

/**
 * Predicate evaluated against application state to decide whether
 * a contribution is visible / enabled. The contract's
 * `VisibilityPredicate`.
 *
 * The string form (e.g. `"selection.hasType('TextFrame')"`) is the
 * future bundle-friendly DSL; today only the function form is
 * implemented. The string variant resolves to the always-false
 * predicate so contributions that use the DSL are inert until the
 * evaluator lands.
 */
export type VisibilityPredicate = Api.VisibilityPredicate;

/**
 * Holds when a contribution authored against the contract (`Contract`)
 * registers in the shell's registry (`Shell`) unchanged; a reference
 * whose `Contract` does not satisfy `Shell` fails the typecheck.
 *
 * `interface Shell extends Contract` proves only the other direction: a
 * shell contribution is a contract contribution. A plugin's contribution
 * reaches the shell registry typed as the CONTRACT type, so the shell's
 * additions must stay optional and its narrowings must still accept what
 * the contract allows. Each extended contribution type states that
 * beside its definition:
 *
 *     export type _XRegistrable = Registrable<X, Api.X>;
 *
 * (The registries' `register` methods cannot catch it on their own:
 * TypeScript compares method parameters bivariantly.)
 */
export type Registrable<Shell, Contract extends Shell> = Contract;

/**
 * Evaluate a {@link VisibilityPredicate} against application state.
 *
 * THE ONE EVALUATOR. It lived inside `keybinding.ts` and was therefore
 * the reason `when` was honoured by exactly one of the five registries
 * that declare it — the other four had no way to ask without copying
 * it. Sharing it is what lets `when` mean the same thing everywhere,
 * which is the only way a contribution author can trust it.
 *
 * Absent ⇒ enabled: a contribution that says nothing is available.
 * A THROWING predicate ⇒ DISABLED, deliberately. A predicate that
 * cannot decide has not established that the command is safe to offer,
 * and offering it anyway is how a broken guard becomes a live command.
 *
 * The string DSL form is inert (always false) until an evaluator lands
 * — the same posture the type documents.
 */
export function isEnabled(
  when: VisibilityPredicate | undefined,
  getState: (() => unknown) | undefined,
): boolean {
  if (when === undefined) return true;
  if (typeof when === "function") {
    try {
      return Boolean(when(getState?.()));
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * May an entry onto `command` be offered (ADR 249, R11)? Its own `when`
 * holds, the command is registered, and the COMMAND's `when` holds too.
 * A menu entry, a palette row or a toolbar button is a door onto a
 * command; the command already says where it can run (`invoke` refuses
 * it everywhere else), so an entry that asked only itself was offered
 * where its click would be refused silently: the Object verbs with
 * nothing selected, a bundle's workbook verbs with no workbook, an entry
 * onto a command nobody registered.
 */
export function entryApplies(
  entryWhen: VisibilityPredicate | undefined,
  command: string,
  commands: EntryCommands,
  getState: (() => unknown) | undefined,
  own?: EntryState,
): boolean {
  return (
    entryApplicability(entryWhen, command, commands, getState, own).state ===
    "here"
  );
}

/** An entry's own state and reason, over its command's. */
export type EntryState = (state: unknown) => {
  state: "here" | "elsewhere" | "absent" | "disabled";
  reason?: string;
};

/** The command registry as an entry reads it. */
export interface EntryCommands {
  get(id: string): { when?: VisibilityPredicate } | undefined;
  offered?(id: string): boolean;
  applicability?(
    id: string,
    editor?: unknown,
  ): {
    state: string;
    reason?: string;
  };
}

/**
 * ADR 1218 — an entry's state and, when it is not offered, why: the
 * entry's own `when` (false: "Does not apply here"), then the command's
 * applicability (its needs and its `when`, `CommandRegistry.applicability`).
 * Menus grey with the reason as the tooltip; the palette lists it. Last
 * comes the entry's `own` state (a throw leaves the command's answer).
 */
export function entryApplicability(
  entryWhen: VisibilityPredicate | undefined,
  command: string,
  commands: EntryCommands,
  getState: (() => unknown) | undefined,
  own?: EntryState,
): ReturnType<EntryState> {
  const verdict = commandEntryState(entryWhen, command, commands, getState);
  if (verdict.state !== "here" || !own) return verdict;
  try {
    return own(getState?.());
  } catch {
    return verdict;
  }
}

function commandEntryState(
  entryWhen: VisibilityPredicate | undefined,
  command: string,
  commands: EntryCommands,
  getState: (() => unknown) | undefined,
): ReturnType<EntryState> {
  if (!isEnabled(entryWhen, getState))
    return { state: "disabled", reason: t(APPLICABILITY.notHere) };
  if (commands.applicability) {
    // The editor the entry is asked about, not the registry's own: a
    // surface asks while it renders.
    const verdict = commands.applicability(command, getState?.());
    return verdict as {
      state: "here" | "elsewhere" | "absent" | "disabled";
      reason?: string;
    };
  }
  const cmd = commands.get(command);
  if (cmd === undefined)
    return { state: "absent", reason: t(APPLICABILITY.unknownCommand) };
  if (commands.offered?.(command) === false)
    return { state: "absent", reason: t(APPLICABILITY.notOffered) };
  if (!isEnabled(cmd.when, getState))
    return { state: "disabled", reason: t(APPLICABILITY.notHere) };
  return { state: "here" };
}

/**
 * ADR 024 — may a panel be OFFERED where the user currently is?
 *
 * `false` only when ANOTHER edit context claims this panel and that
 * context is not the active one. Deliberately narrow:
 *
 *   · a panel no context claims stays offered, because host panels and
 *     the selection-driven plugin panels (paged.image's adjustments on
 *     a selected frame) are legitimately usable without entering
 *     anything;
 *   · the ACTIVE context's own panels stay offered, obviously;
 *   · only a panel that is somebody ELSE'S content surface is hidden —
 *     "Vector stroke" while editing a Word document is a control for
 *     content that is not on screen and cannot be reached from here.
 *
 * Pure and exported so it can be tested without a shell: `state` is the
 * `PagedEditor` handle, read structurally rather than by type, because
 * this lives below the module that defines it.
 */
export function panelBelongsHere(state: unknown, panelId: string): boolean {
  const s = state as {
    editContext?: { type?: string } | null;
    registries?: { editContexts?: { list?: () => unknown[] } };
  } | null;
  const list = s?.registries?.editContexts?.list?.();
  if (!list) return true; // No registry to ask — offer it.
  const activeType = s?.editContext?.type ?? null;
  let claimed = false;
  for (const raw of list) {
    const c = raw as { type?: string; panelIds?: readonly string[] };
    if (!c.panelIds?.includes(panelId)) continue;
    // Claimed by the active context → offered, whichever claimant it is
    // (a panel two contexts share is offered inside each of them).
    if (c.type === activeType) return true;
    claimed = true;
  }
  // Unclaimed → offered. Standing in no context → offered: a plugin's
  // frame panel is where a user STARTS with that plugin (the sheet's
  // Workbook opens or makes a workbook); greying it until the user is
  // already inside the feature hid the feature behind itself. Claimed
  // only by OTHER content types → not offered (a control for content
  // that is not on screen).
  return !claimed || activeType === null;
}
