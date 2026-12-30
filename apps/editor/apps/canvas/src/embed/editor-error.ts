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

// What an `EditorError` is, and how one is made and told. Apart from the
// messages (errors.ts): the host's side of a frame (`connect.ts`, the
// package's `./iframe`) needs this much, and stays small (PM-0013).

import type { TemplateFieldProblem } from "@paged-media/client";

/** Why `createEditor` (or `connectEditor`) refused. */
export type EditorErrorCode =
  | "notCrossOriginIsolated"
  /** `config.seed` names no seed document (editor ADR 212, amendment 1). */
  | "unknownSeed"
  /** `config.sample` names no sample in the catalog, or the catalog could
   *  not be read (editor ADR 212, amendment 2). */
  | "unknownSample"
  /** `config.profile` extends no preset, names none, or its chain returns
   *  to itself (editor ADR 274, amendments of 2026-12-17 and 2026-12-30). */
  | "unknownProfile"
  /** The role is none of author, editor, filler and viewer (editor ADR 274,
   *  amendment of 2026-12-30): `"Filler"` is not `"filler"`. */
  | "unknownRole"
  /** An option the editor knows has a value it cannot use (editor ADR
   *  1253, amendment of 2026-12-30); the message names the option. */
  | "invalidConfig"
  /** A job's initial values were refused (editor ADR 1253): the editor
   *  does not signal ready for it. `problems` names each field. */
  | "invalidValues"
  /** A job's document did not open (editor ADR 1253); the active job, if
   *  any, stays. */
  | "documentRejected"
  /** A host action did not answer in time (editor ADR 1253). */
  | "hostTimeout"
  /** A later `createEditor` took the element over (editor ADR 1253,
   *  amendment of 2026-12-30). */
  | "replaced"
  /** The session may not do this: the host or the profile forbids it
   *  (editor ADR 1253, the one permission check). */
  | "notPermitted";

/** An error the embedding API refuses with. */
export interface EditorError extends Error {
  readonly name: "EditorError";
  readonly code: EditorErrorCode;
  /** `invalidValues`: the fields refused, and why. */
  readonly problems?: readonly TemplateFieldProblem[];
}

const CODES: ReadonlySet<string> = new Set<EditorErrorCode>([
  "notCrossOriginIsolated",
  "unknownSeed",
  "unknownSample",
  "unknownProfile",
  "unknownRole",
  "invalidConfig",
  "invalidValues",
  "documentRejected",
  "hostTimeout",
  "replaced",
  "notPermitted",
]);

/** An `EditorError` with this code and message. */
export function editorError(
  code: EditorErrorCode,
  message: string,
  problems?: readonly TemplateFieldProblem[],
): EditorError {
  const error = new Error(message) as Error & {
    name: string;
    code: EditorErrorCode;
    problems?: readonly TemplateFieldProblem[];
  };
  error.name = "EditorError";
  error.code = code;
  if (problems) error.problems = problems;
  return error as EditorError;
}

/** Whether `value` is an error the embedding API refused with. */
export function isEditorError(value: unknown): value is EditorError {
  return (
    value instanceof Error &&
    value.name === "EditorError" &&
    CODES.has((value as { code?: unknown }).code as string)
  );
}

/** The refusal of a value the editor cannot use: `option` is its path in
 *  the config (`document.bytes`), `expected` what it takes. */
export function invalidConfig(option: string, expected: string): EditorError {
  return editorError(
    "invalidConfig",
    `The option "${option}" takes ${expected}.`,
  );
}
