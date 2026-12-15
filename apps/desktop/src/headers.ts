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

// The editor's response headers come from the build's own `dist/_headers`,
// the file Cloudflare Pages serves play.paged.media with: cross-origin
// isolation (SharedArrayBuffer), the network wall, Trusted Types and the
// resource policy. The build rewrites it (apps/editor/apps/canvas
// vite.config.ts), so reading it here keeps the app and the playground on one
// policy instead of a copy that drifts.
//
// The format is Netlify's and Cloudflare Pages': a path pattern at the start
// of a line, its headers indented below it, `#` comments. A header named twice
// is sent joined with ", ", which is how Pages sends the editor's several
// Content-Security-Policy lines (the browser enforces each policy).

export interface HeaderRule {
  /** The path pattern: an exact path, or one with `*` splats. */
  pattern: string;
  headers: [name: string, value: string][];
}

export function parseHeaders(text: string): HeaderRule[] {
  const rules: HeaderRule[] = [];
  let current: HeaderRule | undefined;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;
    if (!/^\s/.test(raw)) {
      current = { pattern: line, headers: [] };
      rules.push(current);
      continue;
    }
    const colon = line.indexOf(":");
    if (current === undefined || colon <= 0) {
      throw new Error(`_headers: "${line}" is not a header of a path`);
    }
    current.headers.push([
      line.slice(0, colon).trim(),
      line.slice(colon + 1).trim(),
    ]);
  }
  return rules;
}

function patternMatches(pattern: string, pathname: string): boolean {
  const source = pattern
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${source}$`).test(pathname);
}

/** Every header the rules give `pathname`, in file order. */
export function headersFor(
  rules: HeaderRule[],
  pathname: string,
): [string, string][] {
  return rules
    .filter((r) => patternMatches(r.pattern, pathname))
    .flatMap((r) => r.headers);
}
