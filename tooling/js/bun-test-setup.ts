// Preloaded by every package's `bun test` (`--preload`): what every test
// run needs before its first test loads. 1 is a workaround for a bun:test
// defect, removed when bun fixes it; 2 keeps the tests' German at hand; 3
// makes a false assertion on a DOM node fail, readably.
//
// 1. toMatchObject writes into the value under test (bun 1.4.3). With an
//    asymmetric matcher anywhere in the expected object —
//    `expect(row).toMatchObject({ members: expect.arrayContaining(["A"]) })`
//    — bun replaces `row.members` with the matcher object. A test that
//    goes on using `row`, or a schema object the code under test shares,
//    then sees `{}` where its array was (plugin-sdk object-model-v71 failed
//    on exactly that). The override below remembers every property of the
//    received value that the expected object reaches, runs bun's own
//    matcher, and puts each one back.

import { beforeAll, expect } from "bun:test";

// 2. The editor's German, registered at once. In the editor the large
//    catalogues load on demand (`defineTranslationsLoader`), and every
//    start awaits them before its first paint (`loadLocale`). Tests read
//    German synchronously — `BUILT_IN_LOCALES.de`, a panel rendered in
//    de-AT — so here each of those catalogues is registered eagerly, as the
//    packages did before their German left the first load. The list is
//    every catalogue a package registers with a loader
//    (platform/shared/strings/test/lazy-catalogues.test.ts holds the two to
//    each other). The on-demand path itself is tested without this preload
//    (apps/editor/apps/canvas/test/shell/german-start.dom.test.tsx).

import { defineTranslations } from "../../platform/shared/strings/src/index.ts";
import canvasDe from "../../apps/editor/apps/canvas/src/locales/de.json" with { type: "json" };
import shellDe from "../../apps/editor/packages/shell/locales/de.json" with { type: "json" };
import toolsDe from "../../apps/editor/packages/tools/locales/de.json" with { type: "json" };
import uiDe from "../../apps/editor/packages/ui/locales/de.json" with { type: "json" };
import stringsDe from "../../platform/shared/strings/locales/de.json" with { type: "json" };

for (const catalogue of [stringsDe, uiDe, toolsDe, shellDe, canvasDe])
  defineTranslations("de", catalogue);

type Saved = [object, PropertyKey, unknown];

const nativeToMatchObject = Object.getPrototypeOf(expect(0)).toMatchObject as (
  this: unknown,
  expected: unknown,
) => void;

function remember(
  received: unknown,
  expected: unknown,
  out: Saved[],
  seen: Set<object>,
): void {
  if (
    !received ||
    typeof received !== "object" ||
    !expected ||
    typeof expected !== "object"
  )
    return;
  if (seen.has(expected)) return;
  seen.add(expected);
  for (const key of Reflect.ownKeys(expected)) {
    if (!Object.prototype.hasOwnProperty.call(received, key)) continue;
    const value = (received as Record<PropertyKey, unknown>)[key];
    out.push([received, key, value]);
    remember(value, (expected as Record<PropertyKey, unknown>)[key], out, seen);
  }
}

expect.extend({
  toMatchObject(received: unknown, expected: unknown) {
    const saved: Saved[] = [];
    remember(received, expected, saved, new Set());
    try {
      nativeToMatchObject.call(expect(received), expected);
      return {
        pass: true,
        message: () => "expected the value not to match the object",
      };
    } catch (err) {
      return {
        pass: false,
        message: () => (err instanceof Error ? err.message : String(err)),
      };
    } finally {
      for (const [obj, key, value] of saved) {
        const rec = obj as Record<PropertyKey, unknown>;
        if (!Object.is(rec[key], value)) rec[key] = value;
      }
    }
  },
});

// 3. A DOM node prints as its own markup, and a false assertion on one
//    fails. bun prints a value that failed an assertion property by
//    property, and a happy-dom node reaches the whole document, its window
//    and React's fibers. On a large document that text grew past what bun
//    can build: `expect(node).toBe(other)` took 19 seconds and then PASSED
//    (bun 1.4.3), and where it did fail it wrote 400 MB and the CI job ran
//    out of time. The preload that registers happy-dom runs after this one,
//    hence the hook; a run without a DOM has no Node.
//    Compare nodes with toBe, never inside an object given to toEqual or
//    toMatchObject: bun walks both documents and does not come back.
const MAX_MARKUP = 600;

beforeAll(() => {
  const proto = (globalThis as { Node?: { prototype: object } }).Node
    ?.prototype;
  if (!proto) return;
  Object.defineProperty(proto, Symbol.for("nodejs.util.inspect.custom"), {
    configurable: true,
    value(this: Node & { outerHTML?: string }) {
      const text = this.outerHTML ?? `${this.nodeName} ${this.nodeValue ?? ""}`;
      return text.length > MAX_MARKUP
        ? `${text.slice(0, MAX_MARKUP)}… (${text.length} characters)`
        : text;
    },
  });
});
