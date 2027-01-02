/*
 * This file is part of paged (https://paged.media).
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

// WP5.8 — the retouching tools' options in the host's tool-options bar
// What a tool's options read as until the person sets one: the values the
// session starts with. The host shows a field without a default at its
// minimum, so each field says its own here.

import type {
  Disposable,
  ToolOptionField,
  ToolSettingValue,
  ToolsSurface,
} from "@paged-media/plugin-api";

type Values = Readonly<Record<string, ToolSettingValue>>;

/** `fields` with their defaults from `start`, the session's own values: a
 *  field in percent takes a fraction's hundredfold, a list its entry. */
export function withDefaults<F extends ToolOptionField>(
  fields: readonly F[],
  start: Readonly<Record<string, unknown>>,
): F[] {
  return fields.map((field) => {
    const value = start[field.key];
    if (field.kind === "number" && typeof value === "number")
      return {
        ...field,
        default: field.unit === "%" ? Math.round(value * 100) : value,
      };
    if (field.kind === "toggle" && typeof value === "boolean")
      return { ...field, default: value };
    if (field.kind === "select" && value !== undefined)
      return { ...field, default: String(value) };
    return field;
  });
}

/** The values a tool's fields start with. */
const defaultsOf = (fields: readonly ToolOptionField[] = []): Values =>
  Object.fromEntries(
    fields.flatMap((f) =>
      f.default === undefined ? [] : [[f.key, f.default]],
    ),
  );

/** Take `id`'s settings in now and on every change. Reset forgets what was
 *  set, and the tool has its starting values again. */
export function followSettings(
  tools: ToolsSurface,
  id: string,
  fields: readonly ToolOptionField[] | undefined,
  apply: (values: Values) => void,
): Disposable {
  apply(tools.settings(id));
  return tools.onDidChangeSettings(id, (values) =>
    apply(Object.keys(values).length > 0 ? values : defaultsOf(fields)),
  );
}
