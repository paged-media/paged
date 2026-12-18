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

// The one reader of a stored setting (state/stored-setting.ts, editor ADR
// 247): a key, a default, the checks a stored value must pass and the
// codec it is kept in; per editor, through the editor's storage; a value
// that fails its checks, and a storage that refuses, read as the default.

import { describe, expect, test } from "bun:test";

import { oneOf } from "../../src/lib/stored-settings";
import { settingBinding } from "../../src/settings/bindings";
import { createEditorScope } from "../../src/state/editor-scope";
import {
  flagCodec,
  liveSetting,
  NUMBER_CODEC,
  storedSetting,
  TEXT_CODEC,
} from "../../src/state/stored-setting";
import { memoryStorage, setEditorStorage } from "../../src/state/storage";
import { memoryStorage as pageLike } from "../settings/memory-storage";

const editor = (initial: Record<string, string> = {}) => {
  const scope = createEditorScope();
  const storage = pageLike(initial);
  setEditorStorage(scope, storage);
  return { scope, storage };
};

describe("storedSetting", () => {
  test("a JSON object is read field by field over its defaults", () => {
    const s = storedSetting(
      "t.object",
      { dpi: 150, format: "png" as "png" | "jpeg" },
      { format: oneOf("png", "jpeg") },
    );
    const { scope, storage } = editor({
      "t.object": JSON.stringify({ dpi: 300, format: "gif", extra: 1 }),
    });
    expect(s.read(scope)).toEqual({ dpi: 300, format: "png" });
    expect(s.stored(scope)).toBe(true);
    expect(s.write(scope, { dpi: 72, format: "jpeg" })).toBe(true);
    expect(JSON.parse(storage.getItem("t.object")!)).toEqual({
      dpi: 72,
      format: "jpeg",
    });
    for (const bad of ["{broken", "null", "[1]", '"text"'])
      expect(s.read(editor({ "t.object": bad }).scope)).toEqual({
        dpi: 150,
        format: "png",
      });
  });

  test("a text value keeps its plain text; one outside its check is the default", () => {
    const s = storedSetting("t.theme", "system", oneOf("system", "dark"), {
      codec: TEXT_CODEC,
    });
    const { scope, storage } = editor({ "t.theme": "dark" });
    expect(s.read(scope)).toBe("dark");
    s.write(scope, "system");
    expect(storage.getItem("t.theme")).toBe("system");
    expect(s.read(editor({ "t.theme": '"dark"' }).scope)).toBe("system");
    expect(s.peek(editor({ "t.theme": "blue" }).scope)).toBeUndefined();
  });

  test("a flag keeps its two words, or one word and the key's absence", () => {
    const onOff = storedSetting("t.adaptive", true, undefined, {
      codec: flagCodec("on", "off"),
    });
    const onAbsent = storedSetting("t.tab", false, undefined, {
      codec: flagCodec("true", null),
    });
    const { scope, storage } = editor();
    expect(onOff.read(scope)).toBe(true);
    onOff.write(scope, false);
    expect(storage.getItem("t.adaptive")).toBe("off");
    onAbsent.write(scope, true);
    expect(storage.getItem("t.tab")).toBe("true");
    onAbsent.write(scope, false);
    expect(storage.getItem("t.tab")).toBeNull();
    expect(onOff.read(editor({ "t.adaptive": "maybe" }).scope)).toBe(true);
  });

  test("a number keeps its decimal text and passes its check", () => {
    const allowed = [50, 100, 10000];
    const s = storedSetting(
      "t.depth",
      10000,
      (v) => allowed.includes(v as number),
      {
        codec: NUMBER_CODEC,
      },
    );
    expect(s.read(editor({ "t.depth": "100" }).scope)).toBe(100);
    expect(s.read(editor({ "t.depth": "99" }).scope)).toBe(10000);
    expect(s.read(editor({ "t.depth": "" }).scope)).toBe(10000);
  });

  test("a key per editor, as a workspace's chrome key is", () => {
    const s = storedSetting("t.mode", "design", undefined, {
      codec: TEXT_CODEC,
      keyIn: (_scope, key) => `${key}.solo.paged.draw`,
    });
    const { scope, storage } = editor({ "t.mode": "prepress" });
    expect(s.read(scope)).toBe("design");
    s.write(scope, "export");
    expect(storage.getItem("t.mode.solo.paged.draw")).toBe("export");
    expect(storage.getItem("t.mode")).toBe("prepress");
  });

  test("a storage that refuses reads as the default and writes report it", () => {
    const s = storedSetting("t.refused", 1);
    const scope = createEditorScope();
    setEditorStorage(scope, {
      getItem() {
        throw new Error("SecurityError");
      },
      setItem() {
        throw new Error("QuotaExceededError");
      },
      removeItem() {
        throw new Error("SecurityError");
      },
    });
    expect(s.read(scope)).toBe(1);
    expect(s.write(scope, 2)).toBe(false);
    expect(s.clear(scope)).toBe(false);
  });

  test("each editor reads its own storage", () => {
    const s = storedSetting("t.units", "pt", undefined, { codec: TEXT_CODEC });
    const a = editor({ "t.units": "mm" });
    const b = createEditorScope();
    setEditorStorage(b, memoryStorage());
    expect(s.read(a.scope)).toBe("mm");
    expect(s.read(b)).toBe("pt");
  });
});

describe("liveSetting", () => {
  test("a value per editor, written through, reset forgets the choice, and bound by its key", () => {
    const live = liveSetting(
      storedSetting("t.live", "light", oneOf("light", "dark"), {
        codec: TEXT_CODEC,
      }),
      { accepts: (v): v is string => v === "light" || v === "dark" },
    );
    const a = editor({ "t.live": "dark" });
    const b = editor();
    expect(live.get(a.scope)).toBe("dark");
    expect(live.isSet(a.scope)).toBe(true);
    expect(live.get(b.scope)).toBe("light");
    expect(live.isSet(b.scope)).toBe(false);

    let heard = 0;
    const off = live.subscribe(b.scope, () => heard++);
    live.set(b.scope, "dark");
    live.set(b.scope, "purple" as never);
    expect(live.get(b.scope)).toBe("dark");
    expect(b.storage.getItem("t.live")).toBe("dark");
    expect(heard).toBe(1);
    live.reset(b.scope);
    expect(live.get(b.scope)).toBe("light");
    expect(b.storage.getItem("t.live")).toBeNull();
    expect(live.isSet(b.scope)).toBe(false);
    off();
    // The other editor never moved.
    expect(live.get(a.scope)).toBe("dark");

    const binding = settingBinding("t.live")!;
    expect(binding.get(a.scope)).toBe("dark");
    expect(binding.defaults).toBe("light");
  });
});
