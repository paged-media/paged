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

// The page's start in a language, run by german-start.dom.test.tsx in a
// process of its own: without the test preload that registers the editor's
// German at once (tooling/js/bun-test-setup.ts), so the catalogues load as
// they do in the editor, on demand. `bun --preload ./test/happydom.ts
// test/shell/german-start.child.tsx <locale>` starts the page through
// `startInLocale` (what src/entry.tsx runs) with `?locale=<locale>`, and
// mounts as `mountEditor` does: one root, the strings in a
// `StringsProvider`. It prints what it saw as JSON.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createRoot } from "react-dom/client";
import { memoryStorage } from "@paged-media/shell";
import {
  BUILT_IN_LOCALES,
  createStrings,
  StringsProvider,
  useStrings,
  type Strings,
} from "@paged-media/strings";

// What the editor's first load registers, as src/app/mount.tsx imports it:
// the app's translations and the packages that register their own.
import "../../src/app/strings";
import "@paged-media/ui";
import "@paged-media/tools";
import { startInLocale } from "../../src/app/locale";

const locale = process.argv[2] ?? "de-AT";
const ROOT = join(import.meta.dir, "../../../../../..");

/** Every catalogue the first load registers a loader for, and one of its
 *  messages that only German spells so. */
const CATALOGUES = [
  "apps/editor/apps/canvas/src/locales/de.json",
  "apps/editor/packages/shell/locales/de.json",
  "apps/editor/packages/tools/locales/de.json",
  "apps/editor/packages/ui/locales/de.json",
  "platform/shared/strings/locales/de.json",
];
const probes = CATALOGUES.map((file) => {
  const catalogue = JSON.parse(
    readFileSync(join(ROOT, file), "utf8"),
  ) as Record<string, string>;
  const [key, german] = Object.entries(catalogue).find(
    ([, text]) => /[äöüß]/.test(text) && !text.includes("{"),
  )!;
  return { file, key, german };
});

/** Each render's words, as the components below the provider read them. */
const renders: string[][] = [];
/** The page's text after each change the DOM saw. */
const painted: string[] = [];

function Probe() {
  const { t } = useStrings();
  const words = probes.map((p) => t(p.key));
  renders.push(words);
  return (
    <ul>
      {words.map((w, i) => (
        <li key={i}>{w}</li>
      ))}
    </ul>
  );
}

const host = document.createElement("div");
document.body.append(host);
new MutationObserver(() => painted.push(host.textContent ?? "")).observe(host, {
  childList: true,
  subtree: true,
  characterData: true,
});

let mountedInTurn = false;
let starting = true;
const started = startInLocale(
  {
    search: `?locale=${locale}`,
    storage: memoryStorage(),
    languages: [locale],
    shipped: ["de"],
  },
  (strings?: Strings) => {
    mountedInTurn = starting;
    createRoot(host).render(
      <StringsProvider strings={strings ?? createStrings()}>
        <Probe />
      </StringsProvider>,
    );
  },
);
starting = false;
const { problem } = await started;
for (let i = 0; i < 100 && renders.length === 0; i++)
  await new Promise((r) => setTimeout(r, 10));
await new Promise((r) => setTimeout(r, 20));

console.log(
  JSON.stringify({
    locale,
    problem,
    mountedInTurn,
    loaded: Object.keys(BUILT_IN_LOCALES),
    probes,
    renders,
    painted,
  }),
);
process.exit(0);
