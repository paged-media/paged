// ADR 559 — a variable binding's native InDesign form: a CUSTOM TEXT VARIABLE
// (engine protocol 71). InDesign drops a plugin placeholder field on save and
// keeps a text variable, showing its contents; so from protocol 71 on a
// variable binding `k` is the text variable `paged:k`, whose contents is the
// last resolved value. One `Set` on `textVariableContents` re-bakes every
// instance of it (one undo step). Older engines keep the placeholder field
// (`fields.ts`), and documents made with one keep being read and refreshed.
//
// Also here: the address spellings the binding writes need (core 71's
// grammar, ADR 131). Pure: data in, ops out.

import type { PlaceholderField } from "./fields";

/** The prefix of every text variable a variable binding owns. */
export const TEXT_VARIABLE_PREFIX = "paged:";

/** InDesign's `Self` for a text variable: this prefix plus its name (core
 *  mints the same, so the address is known before the create lands). An
 *  InDesign SAVE re-spells it: `dTextVariablenpaged-v_name` for the variable
 *  named `paged:v_name` (measured, InDesign 2025, `conformance/indesign-
 *  binding/recorded/bound71.rt.idml`), so a variable is ours by its NAME, and
 *  its `Self` is read, never derived, once a document has been through
 *  InDesign. */
export const TEXT_VARIABLE_SELF = "dTextVariablen";

/** The selector of every text variable our bindings own (by name). */
export const OWN_TEXT_VARIABLES = `textVariable[name^="${"paged:"}"]`;

/** The text variable name of variable binding `key`. */
export function textVariableName(key: string): string {
  return `${TEXT_VARIABLE_PREFIX}${key}`;
}

/** `textVariable:<id>`. The id runs to the end of the address, so nothing in
 *  it is escaped (core 71's grammar: `%` escapes only where an id stops at a
 *  delimiter). */
export function textVariableAddress(id: string): string {
  return `textVariable:${id}`;
}

/** The binding key a text variable name — or the id/address core minted for
 *  it (`dTextVariablenpaged:<key>`) — belongs to, or null when it is not one
 *  of ours. An id InDesign re-spelled is not recognised: read its name. */
export function keyOfTextVariable(idNameOrAddress: string): string | null {
  let s = idNameOrAddress;
  if (s.startsWith("textVariable:")) s = s.slice("textVariable:".length);
  if (s.startsWith(TEXT_VARIABLE_SELF)) s = s.slice(TEXT_VARIABLE_SELF.length);
  if (!s.startsWith(TEXT_VARIABLE_PREFIX)) return null;
  const key = s.slice(TEXT_VARIABLE_PREFIX.length);
  return key.length > 0 ? key : null;
}

/** The value a text variable's contents stands for: a variable whose value
 *  did not resolve (null) shows `<key>`, as a placeholder field does. */
export function valueOfContents(
  key: string,
  contents: string | null,
): string | null {
  return contents === null || contents === `<${key}>` ? null : contents;
}

/** One of our text variables as the field loops see it: a pseudo field whose
 *  `storyId` is its address (unique per variable) and whose `variable` names
 *  the text variable. */
export function textVariableField(
  id: string,
  key: string,
  contents: string | null,
): PlaceholderField {
  return {
    storyId: textVariableAddress(id),
    offset: 0,
    plugin: "media.paged.data",
    key,
    value: valueOfContents(key, contents),
    variable: id,
  };
}

// ── addresses (core 71, ADR 131) ────────────────────────────────────────────

/** Core's `enc`: `%` and the delimiters as `%XX` (UTF-8 bytes). */
export function encodeAddressPart(id: string, delimiters: string): string {
  let out = "";
  for (const ch of id) {
    if (ch === "%" || delimiters.includes(ch)) {
      for (const b of new TextEncoder().encode(ch))
        out += `%${b.toString(16).toUpperCase().padStart(2, "0")}`;
    } else {
      out += ch;
    }
  }
  return out;
}
