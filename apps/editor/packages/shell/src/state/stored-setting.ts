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

// ONE READER FOR A STORED SETTING (editor ADR 247, Direct Layout ST). A
// setting the editor remembers is declared once, by its key, its default
// and the checks a stored value must pass:
//
//   const THEME = storedSetting("paged.theme", "system", oneOf(...), TEXT);
//
// and read and written through it, in the editor's own storage
// (`editorStorage(scope)`, state/storage.ts): the page's localStorage for
// the app on its own page, the host's for an embed, memory by default. A
// value outlives the code that wrote it and can be edited by hand, so the
// reader takes it only when it passes its checks (field by field for an
// object, `readStoredShape`) and answers the default otherwise; a storage
// that refuses (a sandbox, a full quota) is the default on read and a
// session-only choice on write, never an exception.
//
// The key and the value's text are the ones the setting always had (the
// codec says how a value is written: JSON, its plain text, a flag), so a
// saved choice survives the move onto this reader. `liveSetting` adds the
// per-editor value a component reads and the Settings directory binds
// (settings/bindings.ts); a module with a store of its own keeps it and
// uses `read` and `write` only.

import {
  isRecord,
  parseStored,
  readStoredShape,
  type FieldCheck,
} from "../lib/stored-settings";
import { bindSetting } from "../settings/bindings";
import {
  createEmitter,
  createValueStore,
  scoped,
  useScoped,
  type EditorScope,
  type Emitter,
  type ValueStore,
} from "./editor-scope";
import { editorStorage } from "./storage";
import { useSyncExternalStore } from "react";

/** How a value is kept as text. */
export interface SettingCodec<T> {
  /** The value a stored text holds, or `undefined` when it holds none
   *  (the checks run after, on what this answers). */
  decode(raw: string): unknown;
  /** The text to keep, or `null` to keep the value by the key's absence. */
  encode(value: T): string | null;
}

/** JSON (the default): objects, arrays, numbers. */
export const JSON_CODEC: SettingCodec<unknown> = {
  decode: (raw) => parseStored(raw),
  encode: (value) => JSON.stringify(value),
};

/** The value's own text: a string setting kept as written
 *  (`paged.theme` holds `dark`, not `"dark"`). */
export const TEXT_CODEC: SettingCodec<string> = {
  decode: (raw) => raw,
  encode: (value) => value,
};

/** A number kept as its decimal text (`paged.history.depth`). */
export const NUMBER_CODEC: SettingCodec<number> = {
  decode: (raw) => (raw.trim() === "" ? undefined : Number(raw)),
  encode: (value) => String(value),
};

/** A switch kept as two words; `off: null` keeps "off" by the key's
 *  absence (`paged.keyboard.tabHidesPanels` stores `true` or nothing). A
 *  text that is neither reads as the default. */
export function flagCodec(
  on: string,
  off: string | null,
): SettingCodec<boolean> {
  return {
    decode: (raw) => (raw === on ? true : raw === off ? false : undefined),
    encode: (value) => (value ? on : off),
  };
}

/** What a stored value must pass: one check for the whole value, or one
 *  per field of an object default (`readStoredShape`). */
export type SettingChecks<T> =
  | FieldCheck
  | (T extends object ? { readonly [K in keyof T]?: FieldCheck } : never);

export interface StoredSettingOptions<T> {
  /** How the value is kept as text (JSON by default). */
  codec?: SettingCodec<T>;
  /** The key in a given editor, when it is not `key` itself: a workspace's
   *  chrome key (`scopedChromeKey`), a key per solo profile. */
  keyIn?: (scope: EditorScope, key: string) => string;
}

/** A remembered setting: its key, its default, its reader and writer. */
export interface StoredSetting<T> {
  /** The key as the settings inventory lists it. */
  readonly key: string;
  readonly defaults: T;
  /** The key in `scope`'s storage. */
  keyIn(scope: EditorScope): string;
  /** The stored value if a valid one is stored, else `undefined`. */
  peek(scope: EditorScope): T | undefined;
  /** The stored value, or the default. */
  read(scope: EditorScope): T;
  /** Whether a valid value is stored (a choice, not the default). */
  stored(scope: EditorScope): boolean;
  /** Keep `value`. False when the storage refused it: the choice lasts
   *  this session only. */
  write(scope: EditorScope, value: T): boolean;
  /** Forget the stored value, so the default applies. False when the
   *  storage refused. */
  clear(scope: EditorScope): boolean;
  /** Called after each `write` or `clear` in `scope`'s editor. */
  subscribe(scope: EditorScope, listener: () => void): () => void;
}

/** `stored` checked against `defaults` and `checks`, or `undefined`. */
function validate<T>(
  stored: unknown,
  defaults: T,
  checks: SettingChecks<T> | undefined,
): T | undefined {
  if (stored === undefined) return undefined;
  if (typeof checks === "function")
    return checks(stored) ? (stored as T) : undefined;
  if (isRecord(defaults)) {
    if (!isRecord(stored)) return undefined;
    return readStoredShape(
      stored,
      defaults as Record<string, unknown>,
      (checks ?? {}) as Record<string, FieldCheck>,
    ) as T;
  }
  // A scalar or a list without a check of its own: the default's type.
  if (Array.isArray(defaults))
    return Array.isArray(stored) ? (stored as T) : undefined;
  if (typeof stored !== typeof defaults) return undefined;
  if (typeof stored === "number" && !Number.isFinite(stored)) return undefined;
  return stored as T;
}

/**
 * Declare a stored setting (once, at module scope). `checks` is what a
 * stored value must pass to be taken; without one, an object default is
 * read field by field by type and anything else must have the default's
 * type.
 */
export function storedSetting<T>(
  key: string,
  defaults: T,
  checks?: SettingChecks<T>,
  options: StoredSettingOptions<T> = {},
): StoredSetting<T> {
  const codec = (options.codec ?? JSON_CODEC) as SettingCodec<T>;
  const CHANGED = scoped(`stored:${key}`, (): Emitter<void> =>
    createEmitter<void>(),
  );
  const changed = (scope: EditorScope) => scope.get(CHANGED).emit();
  const keyIn = (scope: EditorScope) =>
    options.keyIn ? options.keyIn(scope, key) : key;
  const peek = (scope: EditorScope): T | undefined => {
    let raw: string | null;
    try {
      raw = editorStorage(scope).getItem(keyIn(scope));
    } catch {
      return undefined; // storage unavailable (a sandbox): nothing stored
    }
    if (raw === null) return undefined;
    return validate(codec.decode(raw), defaults, checks);
  };
  return {
    key,
    defaults,
    keyIn,
    peek,
    read: (scope) => peek(scope) ?? defaults,
    stored: (scope) => peek(scope) !== undefined,
    write(scope, value) {
      const kept = writeText(scope, keyIn(scope), codec.encode(value));
      changed(scope);
      return kept;
    },
    clear(scope) {
      const kept = writeText(scope, keyIn(scope), null);
      changed(scope);
      return kept;
    },
    subscribe: (scope, listener) => scope.get(CHANGED).subscribe(listener),
  };
}

/** Keep `text` under `key` (`null`: remove it). False when the storage
 *  refused: persistence is a convenience, the value still applies. */
function writeText(
  scope: EditorScope,
  key: string,
  text: string | null,
): boolean {
  try {
    if (text === null) editorStorage(scope).removeItem(key);
    else editorStorage(scope).setItem(key, text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Bind a stored setting that keeps no value of its own in the editor (its
 * owner reads it when it opens: the Export PDF dialog, New document, the
 * image export, the inspector's sections) into the Settings directory
 * under its key: the directory shows the stored value, or the default,
 * and a reset forgets the key, so the owner's next read takes the default.
 * `onReset` also puts back what the owner holds in memory, when it holds
 * anything.
 */
export function bindStoredSetting<T>(
  setting: StoredSetting<T>,
  options: { onReset?: (scope: EditorScope) => void } = {},
): void {
  // The same value object while the stored text does not change, for the
  // directory's `useSyncExternalStore` snapshots.
  const SEEN = scoped(`stored-seen:${setting.key}`, () => ({
    text: null as string | null,
    value: setting.defaults,
  }));
  const get = (scope: EditorScope): T => {
    const value = setting.read(scope);
    const seen = scope.get(SEEN);
    const text = JSON.stringify(value) ?? "";
    if (seen.text !== text) {
      seen.text = text;
      seen.value = value;
    }
    return seen.value;
  };
  bindSetting<T>(setting.key, {
    get,
    set: (scope, value) => void setting.write(scope, value),
    isSet: setting.stored,
    reset(scope) {
      setting.clear(scope);
      options.onReset?.(scope);
    },
    subscribe: setting.subscribe,
    defaults: setting.defaults,
  });
}

/** A stored setting with its value in each editor, for components to read
 *  and the Settings directory to bind. */
export interface LiveSetting<T> {
  readonly setting: StoredSetting<T>;
  /** `scope`'s value now (read from storage on first use). */
  get(scope: EditorScope): T;
  /** Set and remember `scope`'s value. */
  set(scope: EditorScope, value: T): void;
  /** Forget the choice: the default applies and nothing is stored. */
  reset(scope: EditorScope): void;
  /** Whether `scope` holds a stored choice. */
  isSet(scope: EditorScope): boolean;
  subscribe(scope: EditorScope, listener: () => void): () => void;
  /** The value of this component's editor (a hook). */
  use(): T;
}

interface LiveState<T> {
  value: ValueStore<T>;
  /** Whether a choice is stored (the value then is the stored one). */
  set: boolean;
}

export interface LiveSettingOptions<T> {
  /** A value `set` takes; anything else is ignored. */
  accepts?: (value: unknown) => value is T;
  /** Values are compared with this (default `Object.is`). */
  equals?: (a: T, b: T) => boolean;
}

/** The setting's value per editor, written through on every change and
 *  bound into the Settings directory under its key. */
export function liveSetting<T>(
  setting: StoredSetting<T>,
  options: LiveSettingOptions<T> = {},
): LiveSetting<T> {
  const equals = options.equals ?? Object.is;
  const STATE = scoped(`setting:${setting.key}`, (scope): LiveState<T> => {
    const stored = setting.peek(scope);
    return {
      value: createValueStore(stored ?? setting.defaults),
      set: stored !== undefined,
    };
  });
  const live: LiveSetting<T> = {
    setting,
    get: (scope) => scope.get(STATE).value.get(),
    set(scope, value) {
      if (options.accepts && !options.accepts(value)) return;
      const state = scope.get(STATE);
      state.set = true;
      setting.write(scope, value);
      if (!equals(state.value.get(), value)) state.value.set(value);
    },
    reset(scope) {
      const state = scope.get(STATE);
      state.set = false;
      setting.clear(scope);
      state.value.set(setting.defaults);
    },
    isSet: (scope) => scope.get(STATE).set,
    subscribe: (scope, listener) => scope.get(STATE).value.subscribe(listener),
    use() {
      const store = useScoped(STATE).value;
      return useSyncExternalStore(store.subscribe, store.get, store.get);
    },
  };
  bindSetting(setting.key, {
    get: live.get,
    set: (scope, value) => live.set(scope, value as T),
    isSet: live.isSet,
    reset: live.reset,
    subscribe: live.subscribe,
    defaults: setting.defaults,
    equals: equals as (a: unknown, b: unknown) => boolean,
  });
  return live;
}
