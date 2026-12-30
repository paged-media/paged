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

// What a template's form holds beside the document (editor ADR 1225,
// amendment of 2026-12-30): the text typed into a field and not written
// yet, what the engine refused to write, and whether a module's field has a
// value (the engine's row of one carries none). One per open document, so
// the form, the host's Submit and the job's proof read the same thing.
//
// The refusals are why it exists. A customer empties the required name; the
// engine refuses the empty value, so the document keeps the old one. The
// form showed an empty field, while the progress, Submit and the proof read
// "Ada Lovelace" and ordered it. A refused value now counts as what it is:
// a field that is empty, or one to correct.

import { useSyncExternalStore } from "react";

import type { TemplateFieldSummary } from "@paged-media/client";
import {
  createValueStore,
  documentScoped,
  useScoped,
  type EditorScope,
} from "@paged-media/shell";

/** A value the engine refused and the form still shows. */
export interface Refusal {
  /** Nothing was in the field: a required one, emptied. */
  readonly blank: boolean;
  /** The reason, in the reader's words. */
  readonly problem: string;
  /** The value the document held (and holds): once it is another, somebody
   *  else has written the field and the refusal is over. */
  readonly against: string;
}

export interface FormState {
  readonly drafts: ReadonlyMap<string, string>;
  readonly refused: ReadonlyMap<string, Refusal>;
  /** Module fields the form has read: whether they hold a value. */
  readonly modules: ReadonlyMap<string, boolean>;
}

export const EMPTY_FORM: FormState = {
  drafts: new Map(),
  refused: new Map(),
  modules: new Map(),
};

const FORM_STATE = documentScoped("templateForm.state", () => {
  // The document the state is about: one opened in the place of another
  // may have a field of the same name.
  let about: string | null = null;
  const store = createValueStore<FormState>(EMPTY_FORM);
  return {
    get: store.get,
    subscribe: store.subscribe,
    /** Start again when `docId` is another document than the last. */
    belongTo(docId: string | null) {
      if (docId === about) return;
      about = docId;
      store.set(EMPTY_FORM);
    },
    write<K extends keyof FormState>(
      part: K,
      name: string,
      value:
        (FormState[K] extends ReadonlyMap<string, infer V> ? V : never) | null,
    ) {
      const map = store.get()[part] as ReadonlyMap<string, unknown>;
      if (value === null ? !map.has(name) : map.get(name) === value) return;
      const next = new Map(map);
      if (value === null) next.delete(name);
      else next.set(name, value);
      store.set({ ...store.get(), [part]: next });
    },
  };
});

export type FormStore = ReturnType<typeof FORM_STATE.create>;

/** The form's state of the document `scope` is for. */
export function formStore(scope: EditorScope): FormStore {
  return scope.get(FORM_STATE);
}

/** This component's document's form store. */
export function useFormStore(): FormStore {
  return useScoped(FORM_STATE);
}

/** This component's document's form state, kept current. */
export function useFormState(): FormState {
  const store = useFormStore();
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}

/** A row's value, as a refusal remembers it. */
export const valueKey = (row: TemplateFieldSummary): string =>
  JSON.stringify(row.value ?? null);

/** What was refused of `row` and still stands. */
export function refusalOf(
  row: TemplateFieldSummary,
  form: FormState,
): Refusal | null {
  const refusal = form.refused.get(row.field.name);
  return refusal && refusal.against === valueKey(row) ? refusal : null;
}
