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

// The package's stylesheet on a page that is not the editor's (editor ADR
// 294, amendment of 2026-12-30). The editor's own page may say `button { … }`
// and `.hidden { … }`; on a host's page both cut two ways:
//
//   - the host's rules for elements by name (`button`, `h2`, `*`) restyle
//     the editor's, and what the page sets on a container (its font, its
//     alignment, its capitals) inherits into it;
//   - the editor's utility classes and its universal rules restyle the
//     host's elements.
//
// So every rule is limited to the editor's root, which raises its weight by
// one attribute, all of them alike: their order among themselves stays as it
// is on the editor's own page. That leaves room underneath for the guard
// below, which is stronger than any rule for elements by name and weaker
// than every rule of the editor's. What a host says with `!important`, or
// of a class name the editor uses too and the editor's rule does not set,
// still arrives: an iframe is the full separation, and the docs say so.
//
// Rules for the root alone (the theme's tokens) keep their weight: a host
// themes the editor with `[data-paged-editor] { --paged-primary: … }`, and
// its rule must still win when it comes later.

const ROOT = "[data-paged-editor]";

/** Only the root itself: `[data-paged-editor].dark[data-contrast="more"]`. */
const ROOT_ONLY = /^\[data-paged-editor\][^\s>+~]*$/;

/**
 * What of the page stops at the editor's root.
 *
 * `all` leaves custom properties, `direction` and `unicode-bidi` alone. The
 * root still hides, and still lets the pointer through, with its container.
 * The elements inside go back to the browser's own style (`revert`); those
 * whose size and paint are attributes (`<svg width fill>`, `<img width>`)
 * go back to the attributes (`revert-layer`), which `revert` drops as well.
 */
export const GUARD = `${ROOT} {
  all: initial;
  display: block;
  visibility: inherit;
  pointer-events: inherit;
}
${ROOT} :where(:not(svg, svg *, img, canvas, video, iframe)),
${ROOT} *::before,
${ROOT} *::after {
  all: revert;
}
${ROOT} :where(svg, svg *, img, canvas, video, iframe) {
  all: revert-layer;
}
`;

/** `selector` limited to the editor's root; [] drops it (the page's root,
 *  beside the editor's own in the same rule). */
export function scopeSelector(selector, siblings = [selector]) {
  const s = selector.trim();
  if (/^(:root|html|:host)$/.test(s)) {
    if (siblings.some((x) => ROOT_ONLY.test(x.trim()))) return [];
    // A page-wide rule the editor needs while it is there.
    return [`:root:has(${ROOT})`];
  }
  // A page has one set of view transitions. The editor's are told by class.
  if (s.startsWith("::view-transition"))
    return /\(\.pg-/.test(s) ? [s] : [`:root:has(${ROOT})${s}`];
  if (ROOT_ONLY.test(s)) return [s];
  if (s.startsWith(`:where(${ROOT})`))
    return [s.replace(`:where(${ROOT})`, ROOT)];
  if (s.startsWith(ROOT)) return [`${ROOT}${s}`];
  if (s === "*") return [ROOT, `${ROOT} *`];
  if (/^::(before|after|backdrop)$/.test(s))
    return [`${ROOT}${s}`, `${ROOT} *${s}`];
  // The writing direction may be the page's.
  if (/^\[dir=/.test(s)) {
    const [dir, ...rest] = s.split(" ");
    return [`${dir} ${ROOT} ${rest.join(" ")}`, `${ROOT} ${s}`];
  }
  return [`${ROOT} ${s}`];
}

/** Whether a rule with this selector stays inside the editor. */
export function isScoped(selector) {
  const s = selector.trim();
  return s.includes(ROOT) || /^::view-transition-[a-z]+\(\.pg-/.test(s);
}

/** The PostCSS plugin; last, over the finished rules. */
export function scopeStyles() {
  return {
    postcssPlugin: "paged-editor:scope",
    OnceExit(root, { parse }) {
      // The keyframes of a page are one namespace.
      const renamed = new Map();
      root.walkAtRules(/keyframes$/, (at) => {
        if (/^(pg|paged)-/.test(at.params)) return;
        renamed.set(at.params, `pg-${at.params}`);
        at.params = `pg-${at.params}`;
      });
      if (renamed.size > 0)
        root.walkDecls(/^(-webkit-)?animation(-name)?$/, (d) => {
          d.value = d.value.replace(
            /[\w-]+/g,
            (word) => renamed.get(word) ?? word,
          );
        });
      root.walkRules((rule) => {
        if (/keyframes$/.test(rule.parent?.name ?? "")) return;
        const all = rule.selectors;
        const scoped = all.flatMap((s) => scopeSelector(s, all));
        if (scoped.length === 0) rule.remove();
        else rule.selectors = [...new Set(scoped)];
      });
      root.prepend(parse(GUARD).nodes);
    },
  };
}
scopeStyles.postcss = true;
