// BRUSH PRESETS as a component (the DOM lane): one list of tip samples
// and names with its active row, a preview on focus and Use preset, F2 or
// the row menu to rename (Enter or blur commits, Escape cancels, an
// unchanged name sends nothing), the menu's reorder and delete, the
// search, Define / Import / Export with what ABR leaves out, and the
// connected panel over a session (DL-25.05 over the real one).

import { afterEach, describe, expect, it, mock } from "bun:test";
import { covers } from "@paged-media/test-kit";
import {
  BUILT_IN_LOCALES,
  createStrings,
  setActiveStrings,
} from "@paged-media/strings";
import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
} from "@testing-library/react";

import "../src/activate";
import { cloneDynamics } from "../src/brush-dynamics";
import {
  defaultPresets,
  deserializePresets,
  renamePreset,
  serializePresets,
  type UserBrushPreset,
} from "../src/brush-presets";
import { bundleOnFake, imageEngine } from "./command-kit";
import { withNodeEngine } from "./node-engine";
import {
  BrushPresetsView,
  makeBrushPresetsPanel,
  type BrushPresetsSession,
} from "../src/panels/brush-presets-panel";

afterEach(() => {
  cleanup();
  setActiveStrings(createStrings());
});

function view(presets: readonly UserBrushPreset[], active: string | null) {
  const cb = {
    onApply: mock((_id: string) => {}),
    onRename: mock((_id: string, _n: string) => {}),
    onDelete: mock((_id: string) => {}),
    onMove: mock((_f: number, _t: number) => {}),
    onDefine: mock(() => {}),
    onImport: mock(() => {}),
    onExport: mock((_f: "abr" | "json") => {}),
  };
  const r = render(
    <BrushPresetsView
      presets={presets}
      active={active}
      disabled={false}
      {...cb}
    />,
  );
  const q = (sel: string) =>
    r.container.querySelector(sel) as HTMLInputElement | null;
  return { r, q, ...cb };
}

describe("Brush Presets", () => {
  const presets = defaultPresets().slice(0, 3);
  const [a, b, c] = presets;
  const rowOf = (v: ReturnType<typeof view>, id: string) =>
    v.r.container.querySelector(
      `[data-brush-preset-row="${id}"]`,
    ) as HTMLElement;

  it("lists sample and name as one row, marks the active one and applies on click", () => {
    covers("panel:media.paged.image.panel.brushPresets");
    const v = view(presets, b.id);
    expect(
      v.r.container.querySelectorAll('[role="radio"][data-brush-preset-row]'),
    ).toHaveLength(3);
    const active = v.r.container.querySelectorAll("[data-brush-preset-active]");
    expect(active).toHaveLength(1);
    expect(active[0].getAttribute("data-brush-preset-row")).toBe(b.id);
    expect(active[0].getAttribute("aria-checked")).toBe("true");
    expect(v.q(`[data-brush-preset-summary="${a.id}"]`)!.textContent).toBe(
      "10 px · round tip",
    );
    expect(
      rowOf(v, a.id).querySelector('[data-brush-tip-sample="round"]'),
    ).not.toBeNull();
    fireEvent.click(rowOf(v, c.id));
    expect(v.onApply).toHaveBeenCalledWith(c.id);
  });

  it("focus previews a preset without applying it; Enter or Use preset applies", () => {
    const v = view(presets, b.id);
    act(() => rowOf(v, c.id).focus());
    expect(v.onApply).not.toHaveBeenCalled();
    expect(
      v
        .q("[data-brush-preset-preview]")!
        .getAttribute("data-brush-preset-preview"),
    ).toBe(c.id);
    expect(v.r.container.textContent).toContain(`Preview · ${c.name}`);
    fireEvent.keyDown(rowOf(v, c.id), { key: "Enter" });
    expect(v.onApply).toHaveBeenLastCalledWith(c.id);
    act(() => rowOf(v, a.id).focus());
    fireEvent.click(v.q(`[data-brush-preset-use="${a.id}"]`)!);
    expect(v.onApply).toHaveBeenLastCalledWith(a.id);
  });

  it("F2 renames in place: Enter and blur commit, Escape cancels, an unchanged name sends nothing", () => {
    covers("panel:media.paged.image.panel.brushPresets");
    const v = view(presets, null);
    expect(v.q(`[data-brush-preset-name="${a.id}"]`)).toBeNull();
    fireEvent.keyDown(rowOf(v, a.id), { key: "F2" });
    const name = v.q(`[data-brush-preset-name="${a.id}"]`)!;
    expect(name.value).toBe(a.name);
    expect(document.activeElement).toBe(name);
    fireEvent.blur(name);
    expect(v.onRename).not.toHaveBeenCalled();
    fireEvent.keyDown(rowOf(v, a.id), { key: "F2" });
    const again = v.q(`[data-brush-preset-name="${a.id}"]`)!;
    fireEvent.change(again, { target: { value: "Chalk" } });
    fireEvent.blur(again);
    expect(v.onRename).toHaveBeenCalledWith(a.id, "Chalk");
    fireEvent.keyDown(rowOf(v, b.id), { key: "F2" });
    const other = v.q(`[data-brush-preset-name="${b.id}"]`)!;
    fireEvent.change(other, { target: { value: "Ink" } });
    fireEvent.keyDown(other, { key: "Enter" });
    expect(v.onRename).toHaveBeenLastCalledWith(b.id, "Ink");
    expect(document.activeElement).toBe(rowOf(v, b.id));
    // Escape leaves the name as it was.
    fireEvent.keyDown(rowOf(v, c.id), { key: "F2" });
    const third = v.q(`[data-brush-preset-name="${c.id}"]`)!;
    fireEvent.change(third, { target: { value: "Nope" } });
    fireEvent.keyDown(third, { key: "Escape" });
    expect(v.q(`[data-brush-preset-name="${c.id}"]`)).toBeNull();
    expect(v.onRename).toHaveBeenCalledTimes(2);
    expect(v.onApply).not.toHaveBeenCalled();
  });

  it("the row menu renames, moves (greyed at the ends) and deletes", () => {
    covers("panel:media.paged.image.panel.brushPresets");
    const v = view(presets, null);
    const open = (id: string) =>
      fireEvent.click(v.q(`[data-brush-preset-more="${id}"]`)!);
    open(a.id);
    expect(v.q(`[data-brush-preset-up="${a.id}"]`)!.disabled).toBe(true);
    fireEvent.click(v.q(`[data-brush-preset-down="${a.id}"]`)!);
    expect(v.onMove).toHaveBeenLastCalledWith(0, 1);
    expect(v.q(`[data-brush-preset-menu="${a.id}"]`)).toBeNull();
    open(c.id);
    expect(v.q(`[data-brush-preset-down="${c.id}"]`)!.disabled).toBe(true);
    fireEvent.click(v.q(`[data-brush-preset-up="${c.id}"]`)!);
    expect(v.onMove).toHaveBeenLastCalledWith(2, 1);
    open(b.id);
    fireEvent.click(v.q(`[data-brush-preset-delete="${b.id}"]`)!);
    expect(v.onDelete).toHaveBeenCalledWith(b.id);
    open(b.id);
    fireEvent.click(v.q(`[data-brush-preset-rename="${b.id}"]`)!);
    expect(v.q(`[data-brush-preset-name="${b.id}"]`)).not.toBeNull();
    // None of it chose the row.
    expect(v.onApply).not.toHaveBeenCalled();
  });

  it("the row menu is the kit's menu: role=menu, the arrows skip a greyed entry, Escape returns to its button", () => {
    const v = view(presets, null);
    const more = v.q(`[data-brush-preset-more="${a.id}"]`)!;
    expect(more.getAttribute("aria-haspopup")).toBe("menu");
    fireEvent.click(more);
    const menu = v.q(`[data-brush-preset-menu="${a.id}"]`)!;
    expect(menu.getAttribute("role")).toBe("menu");
    const rename = v.q(`[data-brush-preset-rename="${a.id}"]`)!;
    expect(document.activeElement).toBe(rename);
    // Move up is greyed on the first row: ArrowDown goes to Move down.
    fireEvent.keyDown(rename, { key: "ArrowDown" });
    expect(document.activeElement).toBe(
      v.q(`[data-brush-preset-down="${a.id}"]`),
    );
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(v.q(`[data-brush-preset-menu="${a.id}"]`)).toBeNull();
    expect(document.activeElement).toBe(more);
    expect(v.onApply).not.toHaveBeenCalled();
  });

  it("finds a preset by name", () => {
    const v = view(presets, null);
    fireEvent.change(v.q("[data-brush-preset-find]")!, {
      target: { value: "hard" },
    });
    expect(
      [...v.r.container.querySelectorAll("[data-brush-preset-label]")].map(
        (e) => e.textContent,
      ),
    ).toEqual([a.name, b.name]);
    fireEvent.change(v.q("[data-brush-preset-find]")!, {
      target: { value: "zzz" },
    });
    expect(v.q("[data-brush-presets-no-match]")!.textContent).toBe(
      "No preset matches “zzz”.",
    );
  });

  it("defines, imports and exports in the chosen format, listing what ABR leaves out", () => {
    covers("panel:media.paged.image.panel.brushPresets");
    const textured: UserBrushPreset = {
      ...c,
      dynamics: {
        ...cloneDynamics(c.dynamics),
        texture: { ...c.dynamics.texture, enabled: true },
        lockAlpha: true,
      },
    };
    const v = view([a, b, textured], null);
    fireEvent.click(v.q("[data-brush-preset-define]")!);
    expect(v.onDefine).toHaveBeenCalledTimes(1);
    fireEvent.click(v.q("[data-brush-preset-import]")!);
    expect(v.onImport).toHaveBeenCalledTimes(1);
    expect(v.q("[data-brush-preset-format-note]")!.textContent).toBe(
      "JSON keeps every setting. ABR export lists any unsupported settings first.",
    );
    expect(v.q("[data-brush-preset-abr-omits]")).toBeNull();
    fireEvent.click(v.q('[data-brush-preset-export="json"]')!);
    expect(v.onExport).toHaveBeenLastCalledWith("json");
    fireEvent.change(v.q("[data-brush-preset-format]")!, {
      target: { value: "abr" },
    });
    expect(v.q(`[data-brush-preset-abr-omit="${c.id}"]`)!.textContent).toBe(
      `${c.name} · Texture, Lock Transparent Pixels`,
    );
    expect(v.q(`[data-brush-preset-abr-omit="${a.id}"]`)).toBeNull();
    fireEvent.click(v.q('[data-brush-preset-export="abr"]')!);
    expect(v.onExport).toHaveBeenLastCalledWith("abr");
  });

  it("an empty library says how to fill it, and has nothing to export", () => {
    covers("panel:media.paged.image.panel.brushPresets");
    const v = view([], null);
    expect(v.q("[data-brush-presets-empty]")).not.toBeNull();
    expect(v.q('[data-brush-preset-export="json"]')!.disabled).toBe(true);
  });

  it("renders in German", () => {
    covers("panel:media.paged.image.panel.brushPresets");
    setActiveStrings(createStrings("de", BUILT_IN_LOCALES.de));
    const v = view(presets, null);
    expect(v.r.container.textContent).toContain("Pinselvorgaben");
    expect(v.q("[data-brush-preset-define]")!.textContent).toBe(
      "Aus Auswahl festlegen",
    );
  });

  it("the connected panel follows the session", () => {
    covers("panel:media.paged.image.panel.brushPresets");
    let list: readonly UserBrushPreset[] = presets;
    const listeners = new Set<() => void>();
    const emit = () => {
      for (const l of listeners) l();
    };
    const session: BrushPresetsSession = {
      state: () => ({ brushPresets: list, brushPresetActive: null }),
      defineBrushPreset: mock(async () => true),
      applyUserPreset: mock(() => true),
      renameBrushPreset: mock((id: string, name: string) => {
        list = renamePreset(list, id, name);
        emit();
      }),
      deleteBrushPreset: mock(() => {}),
      moveBrushPreset: mock(() => {}),
      importBrushPresets: mock(async () => true),
      exportBrushPresets: mock(async () => true),
      onDidChange: (l) => {
        listeners.add(l);
        return { dispose: () => listeners.delete(l) };
      },
    };
    const Panel = makeBrushPresetsPanel(session);
    const r = render(<Panel />);
    const row = r.container.querySelector(
      `[data-brush-preset-row="${a.id}"]`,
    ) as HTMLElement;
    fireEvent.keyDown(row, { key: "F2" });
    const name = r.container.querySelector(
      `[data-brush-preset-name="${a.id}"]`,
    ) as HTMLInputElement;
    act(() => {
      fireEvent.change(name, { target: { value: "Renamed" } });
      fireEvent.keyDown(name, { key: "Enter" });
    });
    expect(session.renameBrushPreset).toHaveBeenCalledWith(a.id, "Renamed");
    expect(
      r.container.querySelector(`[data-brush-preset-label="${a.id}"]`)!
        .textContent,
    ).toBe("Renamed");
    act(() => {
      fireEvent.click(
        r.container.querySelector('[data-brush-preset-export="json"]')!,
      );
    });
    expect(session.exportBrushPresets).toHaveBeenCalledWith("json");
    act(() => {
      fireEvent.click(r.container.querySelector("[data-brush-preset-define]")!);
    });
    expect(session.defineBrushPreset).toHaveBeenCalledTimes(1);
  });
});

// DIRECT LAYOUT 25.05 — the acceptance, over the real session and the
// real `.abr` writer and reader.
describe("DL-25.05 — Brush presets: import, F2 rename, ABR and JSON compared", () => {
  it("DL-25.05 — import two 20 px brushes with different tips, rename the inactive one with F2: the active one stays; ABR and JSON exports keep what each says", async () => {
    covers("panel:media.paged.image.panel.brushPresets");
    const base = defaultPresets()[0];
    const side = 8;
    const grain: UserBrushPreset = {
      ...base,
      id: "user-1",
      name: "Paper grain",
      source: "defined",
      params: { ...base.params, size: 20, hardness: 1 },
      dynamics: {
        ...cloneDynamics(base.dynamics),
        bitmap: {
          id: "user-1",
          width: side,
          height: side,
          alpha: Uint8Array.from({ length: side * side }, (_, k) =>
            (k * 37) % 3 === 0 ? 255 : 40,
          ),
        },
        texture: { ...base.dynamics.texture, enabled: true },
      },
    };
    const soft: UserBrushPreset = {
      ...base,
      id: "user-2",
      name: "Soft round",
      source: "defined",
      params: { ...base.params, size: 20, hardness: 0 },
      dynamics: cloneDynamics(base.dynamics),
    };
    const saved: Array<{ suggestedName: string; bytes: Uint8Array }> = [];
    await withNodeEngine(() => imageEngine());
    const k = await bundleOnFake({
      shell: {
        pickFile: async () => [
          {
            name: "library.json",
            bytes: new TextEncoder().encode(serializePresets([grain, soft])),
          },
        ],
        saveFile: async (o: { suggestedName: string; bytes: Uint8Array }) => (
          saved.push(o),
          true
        ),
      } as never,
    });
    const Panel = makeBrushPresetsPanel(k.session);
    const r = render(<Panel />);
    const root = r.container;
    const idOf = (name: string) =>
      k.session.state().brushPresets.find((p) => p.name === name)?.id;
    const row = (id: string) =>
      root.querySelector(`[data-brush-preset-row="${id}"]`) as HTMLElement;

    // Import the two brushes.
    fireEvent.click(root.querySelector("[data-brush-preset-import]")!);
    await waitFor(() => expect(idOf("Soft round")).toBeDefined());
    const grainId = idOf("Paper grain")!;
    const softId = idOf("Soft round")!;
    expect(
      root.querySelector(`[data-brush-preset-summary="${grainId}"]`)!
        .textContent,
    ).toBe("20 px · sampled tip");
    expect(
      root.querySelector(`[data-brush-preset-summary="${softId}"]`)!
        .textContent,
    ).toBe("20 px · round tip");

    // Paper grain becomes the active brush.
    act(() => row(grainId).focus());
    fireEvent.keyDown(row(grainId), { key: "Enter" });
    expect(k.session.state().brushPresetActive).toBe(grainId);
    expect(k.session.state().dynamics.bitmap?.id).toBe(grainId);

    // Arrow to the inactive brush (a preview, not a choice) and rename
    // it with F2.
    fireEvent.keyDown(row(grainId), { key: "ArrowDown" });
    expect(document.activeElement).toBe(row(softId));
    expect(k.session.state().brushPresetActive).toBe(grainId);
    expect(
      root
        .querySelector("[data-brush-preset-preview]")!
        .getAttribute("data-brush-preset-preview"),
    ).toBe(softId);
    fireEvent.keyDown(row(softId), { key: "F2" });
    const name = root.querySelector(
      `[data-brush-preset-name="${softId}"]`,
    ) as HTMLInputElement;
    expect(document.activeElement).toBe(name);
    act(() => {
      fireEvent.change(name, { target: { value: "Soft edge" } });
      fireEvent.keyDown(name, { key: "Enter" });
    });
    expect(idOf("Soft edge")).toBe(softId);
    // The active brush stays selected, in the session and in the list.
    expect(k.session.state().brushPresetActive).toBe(grainId);
    expect(k.session.state().dynamics.bitmap?.id).toBe(grainId);
    expect(
      [...root.querySelectorAll("[data-brush-preset-active]")].map((e) =>
        e.getAttribute("data-brush-preset-row"),
      ),
    ).toEqual([grainId]);
    expect(document.activeElement).toBe(row(softId));

    // What each export keeps: JSON every setting, ABR without the
    // texture, which the panel lists before an ABR export.
    fireEvent.click(root.querySelector('[data-brush-preset-export="json"]')!);
    fireEvent.change(root.querySelector("[data-brush-preset-format]")!, {
      target: { value: "abr" },
    });
    expect(
      root.querySelector(`[data-brush-preset-abr-omit="${grainId}"]`)!
        .textContent,
    ).toBe("Paper grain · Texture");
    expect(
      root.querySelector(`[data-brush-preset-abr-omit="${softId}"]`),
    ).toBeNull();
    fireEvent.click(root.querySelector('[data-brush-preset-export="abr"]')!);
    await waitFor(() => expect(saved).toHaveLength(2));
    expect(saved.map((s) => s.suggestedName)).toEqual([
      "brush-presets.json",
      "brush-presets.abr",
    ]);

    const json = deserializePresets(new TextDecoder().decode(saved[0].bytes));
    const jGrain = json.find((p) => p.name === "Paper grain")!;
    const jSoft = json.find((p) => p.name === "Soft edge")!;
    expect(jGrain.params.size).toBe(20);
    expect(jGrain.dynamics.bitmap).toMatchObject({ width: side, height: side });
    expect(jGrain.dynamics.texture.enabled).toBe(true);
    expect(jSoft).toMatchObject({ params: { size: 20, hardness: 0 } });
    expect(jSoft.dynamics.bitmap).toBeNull();

    const wasm = (await import("../wasm/image_js.js")) as unknown as {
      abr_presets(b: Uint8Array): string;
    };
    const abr = JSON.parse(wasm.abr_presets(saved[1].bytes)) as {
      presets: Array<{
        name: string;
        kind: string;
        diameter: number;
        hardness: number | null;
        dynamics?: { texture: unknown } | null;
      }>;
    };
    const aGrain = abr.presets.find((p) => p.name === "Paper grain")!;
    const aSoft = abr.presets.find((p) => p.name === "Soft edge")!;
    expect([aGrain.kind, aGrain.diameter]).toEqual(["sampled", 20]);
    expect(aGrain.dynamics?.texture ?? null).toBeNull();
    expect([aSoft.kind, aSoft.diameter, aSoft.hardness]).toEqual([
      "computed",
      20,
      0,
    ]);
    k.dispose();
  });
});
