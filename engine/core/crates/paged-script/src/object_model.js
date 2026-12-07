// paged's object model in paged.* scripts (engine ADRs 1322, 1323).
// Evaluated after the bridge is installed, with the model's table (kinds,
// collections, methods: `object_model.rs`). Every property is a catalog row
// read with paged.get and written with paged.set; every collection is a
// paged.* read; every method calls a paged.* function. Nothing here is a
// second implementation. A strict block rather than a function around it:
// compiling one function this size costs the native stack some 300 KiB in a
// debug build, which a script run's thread does not have to spare.
"use strict";
{
  // The bridge, held here: a runtime that embeds the model may take the
  // global away once this block has run (engine ADR 1327).
  const paged = globalThis.paged;
  const MODEL = __PAGED_OBJECT_MODEL__;

  // ------------------------------------------------------------ the table
  const KINDS = new Map(MODEL.kinds.map((k) => [k.name, k]));
  const BY_ADDRESS = new Map();
  for (const k of MODEL.kinds) {
    for (const a of k.addresses) {
      if (!BY_ADDRESS.has(a)) BY_ADDRESS.set(a, k);
    }
  }
  const REFS = new Map(MODEL.references.map((r) => [r.to, r]));
  const POINTS = new Map(MODEL.units);

  // ------------------------------------------------------------ settings
  const settings = { units: "pt", origin: "page", dpi: 72 };
  function checkUnits(u) {
    if (!POINTS.has(u)) {
      throw new TypeError(
        "units: one of " + Array.from(POINTS.keys()).join(", ") + ", not " + u,
      );
    }
    return u;
  }
  function checkOrigin(o) {
    if (o !== "page" && o !== "spread") {
      throw new TypeError("origin: page or spread, not " + o);
    }
    return o;
  }
  Object.defineProperty(paged, "units", {
    get: () => settings.units,
    set: (u) => {
      settings.units = checkUnits(u);
    },
    enumerable: true,
  });
  Object.defineProperty(paged, "origin", {
    get: () => settings.origin,
    set: (o) => {
      settings.origin = checkOrigin(o);
    },
    enumerable: true,
  });
  Object.defineProperty(paged, "dpi", {
    get: () => settings.dpi,
    set: (d) => {
      if (!(typeof d === "number" && d > 0)) {
        throw new TypeError("dpi: a number above 0");
      }
      settings.dpi = d;
    },
    enumerable: true,
  });
  // Points per unit, for a call's options or the script's settings.
  function scale(opts) {
    const u = checkUnits((opts && opts.units) || settings.units);
    const dpi = (opts && opts.dpi) || settings.dpi;
    return u === "px" ? 72 / dpi : POINTS.get(u);
  }
  function originOf(opts) {
    return checkOrigin((opts && opts.origin) || settings.origin);
  }

  // ----------------------------------------------------------- documents
  const native = {
    open: paged.open,
    create: paged.create,
    documents: paged.documents,
    activeDocument: paged.activeDocument,
  };
  const documents = new Map();

  // Run `f` with `doc` as the document paged.* calls act on.
  function within(doc, f) {
    const previous = paged.selectDocument(doc.handle);
    try {
      return f();
    } finally {
      paged.selectDocument(previous);
    }
  }

  class Document {
    constructor(handle) {
      Object.defineProperty(this, "handle", {
        value: handle,
        enumerable: true,
      });
    }
    get info() {
      return paged.documentInfo(this.handle);
    }
    get name() {
      return this.info.name;
    }
    get path() {
      return this.info.path;
    }
    get modified() {
      return this.info.modified;
    }
    get pageCount() {
      return this.info.pages;
    }
    get isValid() {
      return native.documents().indexOf(this.handle) >= 0;
    }
    activate() {
      paged.activateDocument(this.handle);
      return documentOf(this.handle);
    }
    save(path) {
      return paged.saveDocument(
        this.handle,
        path === undefined ? null : path,
        false,
      );
    }
    saveCopy(path) {
      if (path === undefined || path === null) {
        throw new TypeError("saveCopy(path): a copy needs a path");
      }
      return paged.saveDocument(this.handle, path, true);
    }
    close(options) {
      paged.closeDocument(this.handle, !!(options && options.save));
      documents.delete(this.handle);
    }
    export(path, options) {
      return paged.exportDocument(this.handle, path, options);
    }
    render(path, options) {
      return paged.renderDocument(this.handle, path, options);
    }
    package(folder, options) {
      return paged.packageDocument(this.handle, folder, options);
    }
    // Engine ADRs 1330, 1331 — the document's links and fonts, as the host
    // reports them now.
    get links() {
      const handle = this.handle;
      return paged.documentLinks(handle).map((row) => new Link(handle, row));
    }
    get fonts() {
      return paged.documentFonts(this.handle);
    }
    fillTemplate(values) {
      return within(this, () => paged.fillTemplate(values));
    }
    within(f) {
      return within(this, f);
    }
    object(address) {
      const doc = documentOf(this.handle);
      const canonical = within(doc, () => paged.address(address));
      return canonical === null ? null : objectOf(doc, canonical, null);
    }
    toString() {
      return "[document " + this.handle + "]";
    }
    toJSON() {
      return { document: this.handle };
    }
  }

  // A document's link (engine ADR 1330): a placed file, by its frame's
  // address. Its fields are the host's report when it was read; relink,
  // update and embed answer the link as it is after.
  class Link {
    constructor(handle, row) {
      Object.assign(this, row);
      Object.defineProperty(this, "document", { value: handle });
    }
    relink(path) {
      return new Link(
        this.document,
        paged.relinkLink(this.document, this.id, path),
      );
    }
    update() {
      return new Link(this.document, paged.updateLink(this.document, this.id));
    }
    embed() {
      return new Link(this.document, paged.embedLink(this.document, this.id));
    }
    toString() {
      return "[link " + this.id + "]";
    }
  }

  // A Document is also the object at `doc`: its catalog rows, its
  // collections and its methods resolve through the object model.
  function documentOf(handle) {
    if (handle === null || handle === undefined) return null;
    let doc = documents.get(handle);
    if (!doc) {
      const instance = new Document(handle);
      const target = { doc: null, address: "doc", kind: KINDS.get("document") };
      doc = new Proxy(instance, {
        get(inst, prop, receiver) {
          if (typeof prop === "symbol" || prop in inst) {
            return Reflect.get(inst, prop, receiver);
          }
          return member(target, prop);
        },
        set(inst, prop, value) {
          assign(target, prop, value);
          return true;
        },
      });
      target.doc = doc;
      documents.set(handle, doc);
    }
    return doc;
  }

  // ---------------------------------------------------------------- rows
  const rowCache = new Map();
  function rowsOf(t) {
    const kind = t.kind;
    let rows = rowCache.get(kind.name);
    if (!rows) {
      rows = new Map();
      const schema = within(t.doc, () => JSON.parse(paged.schema(kind.schema)));
      for (const r of schema) {
        if (
          kind.rows.indexOf(r.addressKind) < 0 &&
          kind.paths.indexOf(r.path) < 0
        ) {
          continue;
        }
        const t = r.type || {};
        let units = null;
        if (t.kind === "length") units = "length";
        else if (t.kind === "bounds") units = "bounds";
        else if (t.kind === "list" && t.of && t.of.kind === "length") {
          units = "lengths";
        }
        let ref = null;
        if (t.kind === "ref") ref = REFS.get(t.to) || null;
        else if (t.kind === "list" && t.of && t.of.kind === "ref") {
          ref = REFS.get(t.of.to) || null;
        }
        rows.set(r.path, {
          path: r.path,
          writable: r.access === "readWrite",
          units,
          origin: (r.idml || []).some((a) => a.attribute === "GeometricBounds"),
          ref,
          list: t.kind === "list",
          heavy: !!r.heavy,
        });
      }
      rowCache.set(kind.name, rows);
    }
    return rows;
  }
  // The row a concrete path names: `labels[x-paged:a]` is `labels[]`.
  function rowFor(t, path) {
    const rows = rowsOf(t);
    return (
      rows.get(path) || rows.get(path.replace(/\[[^\]]*\]/g, "[]")) || null
    );
  }

  // ------------------------------------------------------------- objects
  function kindOfAddress(address) {
    const prefix =
      address === "doc" ? "doc" : address.slice(0, address.indexOf(":"));
    return BY_ADDRESS.get(prefix) || null;
  }
  function idOf(address) {
    return address.slice(address.indexOf(":") + 1);
  }
  // An object reference: a document and an address, resolved on every
  // access.
  function objectOf(doc, address, kindName) {
    if (address === null || address === undefined) return null;
    if (address === "doc") return doc;
    const kind =
      (kindName && kindName !== "auto" && KINDS.get(kindName)) ||
      kindOfAddress(address);
    if (!kind) return address;
    const target = { doc, address, kind };
    return new Proxy(target, OBJECT);
  }
  function resolved(doc, address) {
    return within(doc, () => paged.address(address));
  }
  const OBJECT = {
    get(t, prop) {
      if (typeof prop === "symbol" || prop === "then") return undefined;
      return member(t, prop);
    },
    set(t, prop, value) {
      assign(t, prop, value);
      return true;
    },
  };

  // A member of an object: its own, a collection, a method, a row.
  function member(t, prop) {
    switch (prop) {
      case "document":
        return t.doc;
      case "kind":
        return t.kind.name;
      case "address":
        return t.address;
      case "isValid":
        return t.doc.isValid && resolved(t.doc, t.address) !== null;
      case "properties":
        return readAll(t);
      case "get":
        return (path, opts) => read(t, String(path), opts);
      case "set":
        return (path, value, opts) => write([[t, String(path), value]], opts);
      case "toString":
        return () => "[" + t.kind.name + " " + t.address + "]";
      case "toJSON":
        return () => ({ document: t.doc.handle, address: t.address });
      case "equals":
        return (other) =>
          !!other && other.address === t.address && other.document === t.doc;
    }
    const coll = t.kind.collections.find((c) => c.name === prop);
    if (coll) return collection(t, coll);
    const m = t.kind.methods.find((x) => x.name === prop);
    if (m) return method(t, m);
    if (rowFor(t, prop)) return read(t, prop);
    return undefined;
  }

  function assign(t, prop, value) {
    if (prop === "properties") {
      write(
        Object.keys(value).map((k) => [t, k, value[k]]),
        null,
      );
      return;
    }
    write([[t, String(prop), value]], null);
  }

  // ------------------------------------------------------ reads and writes
  function pageOrigin(doc, pageId) {
    if (!pageId) return [0, 0];
    const page = JSON.parse(within(doc, () => paged.pages())).find(
      (p) => p.selfId === pageId,
    );
    return (page && page.pageOrigin) || [0, 0];
  }
  // The page a position row of `t` is relative to under the page origin.
  function originPage(t) {
    if (t.kind.name === "page") return idOf(t.address);
    const raw = within(t.doc, () => paged.get(t.address, "page"));
    const v = raw === null || raw === undefined ? null : JSON.parse(raw);
    return v && v.value ? v.value : null;
  }
  function shift(bounds, origin, sign) {
    const [x, y] = origin;
    return [
      bounds[0] + sign * y,
      bounds[1] + sign * x,
      bounds[2] + sign * y,
      bounds[3] + sign * x,
    ];
  }
  // A position row (IDML's GeometricBounds) holds the object's bounds in
  // its own coordinates; its ItemTransform places them on the spread. The
  // transform `[a, b, c, d, tx, ty]` of `t`: a page's moves its bounds to
  // its origin on the spread, an item's is its `frameTransform`.
  function placement(t, inner) {
    if (t.kind.name === "page") {
      const [x, y] = pageOrigin(t.doc, idOf(t.address));
      return [1, 0, 0, 1, x - inner[1], y - inner[0]];
    }
    const raw = within(t.doc, () => paged.get(t.address, "frameTransform"));
    const v = raw === null || raw === undefined ? null : JSON.parse(raw);
    const m = v && Array.isArray(v.value) ? v.value : null;
    return m && m.length === 6 ? m : [1, 0, 0, 1, 0, 0];
  }
  // The box `[top, left, bottom, right]` through `m`: the bounds of its
  // four corners.
  function through(m, box) {
    const xs = [];
    const ys = [];
    for (const [x, y] of [
      [box[1], box[0]],
      [box[3], box[0]],
      [box[1], box[2]],
      [box[3], box[2]],
    ]) {
      xs.push(m[0] * x + m[2] * y + m[4]);
      ys.push(m[1] * x + m[3] * y + m[5]);
    }
    return [Math.min(...ys), Math.min(...xs), Math.max(...ys), Math.max(...xs)];
  }
  // `m` undone: an axis-aligned transform (no rotation, no skew) inverts to
  // one; any other cannot take a box back.
  function inverse(t, path, m) {
    if (m[1] !== 0 || m[2] !== 0 || m[0] === 0 || m[3] === 0) {
      throw new TypeError(
        t.kind.name +
          "." +
          path +
          ": the item is rotated or skewed; set its frameTransform",
      );
    }
    return [1 / m[0], 0, 0, 1 / m[3], -m[4] / m[0], -m[5] / m[3]];
  }
  // Stored bounds as the script's origin sees them, in points.
  function positioned(t, v, opts) {
    const spread = through(placement(t, v), v);
    if (originOf(opts) !== "page") return spread;
    return shift(spread, pageOrigin(t.doc, originPage(t)), -1);
  }
  // Bounds in the script's origin, in points, as the row stores them.
  function stored(t, path, b, opts) {
    const raw = within(t.doc, () => paged.get(t.address, path));
    const now = raw === null || raw === undefined ? null : JSON.parse(raw);
    const inner =
      now && Array.isArray(now.value)
        ? now.value
        : [0, 0, b[2] - b[0], b[3] - b[1]];
    const spread =
      originOf(opts) === "page"
        ? shift(b, pageOrigin(t.doc, originPage(t)), 1)
        : b;
    return through(inverse(t, path, placement(t, inner)), spread);
  }

  function refValue(doc, ref, v, list) {
    if (v === null || v === undefined || v === "") return list ? [] : null;
    if (list) {
      const ids = Array.isArray(v)
        ? v
        : String(v)
            .split(" ")
            .filter((s) => s);
      return ids.map((id) => refValue(doc, ref, id, false));
    }
    const address = String(v).indexOf(":") > 0 ? String(v) : ref.prefix + v;
    const canonical =
      ref.prefix === "frame:" ? resolved(doc, address) : address;
    return objectOf(doc, canonical || address, ref.kind);
  }

  function read(t, path, opts) {
    const row = rowFor(t, path);
    if (!row) {
      throw new TypeError(t.kind.name + " has no property " + path);
    }
    const raw = within(t.doc, () => paged.get(t.address, path));
    if (raw === null || raw === undefined) return null;
    let v = JSON.parse(raw);
    if (v && typeof v === "object" && !Array.isArray(v) && "value" in v) {
      v = v.value;
    }
    if (v === null || v === undefined) return null;
    if (row.ref) return refValue(t.doc, row.ref, v, row.list);
    return toScript(t, row, v, opts);
  }

  function readAll(t) {
    const out = {};
    for (const row of rowsOf(t).values()) {
      if (row.heavy || row.path.indexOf("[") >= 0) continue;
      try {
        out[row.path] = read(t, row.path);
      } catch (e) {
        // A row this object does not have (a text-frame row on a
        // rectangle) is left out.
      }
    }
    return out;
  }

  function toScript(t, row, v, opts) {
    if (!row.units) return v;
    const f = scale(opts);
    if (row.units === "bounds" && Array.isArray(v)) {
      if (row.origin) v = positioned(t, v, opts);
      return v.map((n) => n / f);
    }
    if (row.units === "lengths" && Array.isArray(v)) return v.map((n) => n / f);
    if (row.units === "length" && typeof v === "number") return v / f;
    return v;
  }

  function toPoints(t, row, v, opts) {
    if (v && typeof v === "object" && !Array.isArray(v) && "address" in v) {
      return v.address;
    }
    if (!row.units || v === null || v === undefined) return v;
    const f = scale(opts);
    if (row.units === "bounds" && Array.isArray(v)) {
      const b = v.map((n) => n * f);
      return row.origin ? stored(t, row.path, b, opts) : b;
    }
    if (row.units === "lengths" && Array.isArray(v)) return v.map((n) => n * f);
    if (row.units === "length" && typeof v === "number") return v * f;
    return v;
  }

  // Write `[object, path, value]`s: one paged.batch per document, so every
  // document takes them as one step, all or nothing.
  function write(list, opts) {
    const byDoc = new Map();
    for (const [t, path, value] of list) {
      const row = rowFor(t, path);
      if (!row) throw new TypeError(t.kind.name + " has no property " + path);
      if (!row.writable) {
        throw new TypeError(t.kind.name + "." + path + " is read-only");
      }
      const ops = byDoc.get(t.doc) || [];
      ops.push({
        op: "set",
        address: t.address,
        path,
        value: toPoints(t, row, value, opts),
      });
      byDoc.set(t.doc, ops);
    }
    for (const [doc, ops] of byDoc) {
      const results = JSON.parse(within(doc, () => paged.batch(ops)));
      const failed = results.findIndex((r) => !r.ok);
      if (failed >= 0) {
        const e = new TypeError(
          ops[failed].address +
            "." +
            ops[failed].path +
            ": " +
            results[failed].reason,
        );
        e.code = results[failed].code;
        throw e;
      }
    }
    return true;
  }

  // ---------------------------------------------------------- collections
  function addressesOf(owner, def) {
    const s = def.source;
    return within(owner.doc, () => {
      switch (s.kind) {
        case "query":
          return JSON.parse(
            paged.query(s.selector.replace("{self}", owner.address)),
          );
        case "catalog":
          return JSON.parse(paged.collection(s.collection)).map(
            (item) => s.prefix + item.selfId,
          );
        case "row": {
          const raw = paged.get(owner.address, s.path);
          const v = raw ? JSON.parse(raw) : null;
          const ids =
            v && v.value
              ? String(v.value)
                  .split(" ")
                  .filter((x) => x)
              : [];
          return ids.map((id) => s.prefix + id);
        }
        case "function":
          return JSON.parse(
            paged[s.name.slice("paged.".length)](idOf(owner.address)),
          );
      }
      return [];
    });
  }

  // A collection: its items read afresh on every access, through its
  // filters (a selector keeps what it matches, a predicate what it
  // accepts).
  function collection(owner, def, filters) {
    filters = filters || [];
    const items = () => {
      let addresses = addressesOf(owner, def);
      for (const f of filters) {
        if (typeof f === "string") {
          const keep = new Set(
            within(owner.doc, () => JSON.parse(paged.query(f))),
          );
          addresses = addresses.filter((a) => keep.has(a));
        }
      }
      let objects = addresses.map((a) => objectOf(owner.doc, a, def.of));
      for (const f of filters) {
        if (typeof f === "function") objects = objects.filter(f);
      }
      return objects;
    };
    const api = {
      get length() {
        return items().length;
      },
      item(key) {
        if (typeof key === "number") return items()[key] || null;
        return api.itemByName(String(key));
      },
      itemByName(name) {
        const quoted = '"' + String(name).replace(/["\\]/g, "\\$&") + '"';
        return collection(
          owner,
          def,
          filters.concat(["[name=" + quoted + "]"]),
        ).item(0);
      },
      itemById(id) {
        return items().find((o) => idOf(o.address) === String(id)) || null;
      },
      where(f) {
        if (typeof f !== "string" && typeof f !== "function") {
          throw new TypeError("where(selector | predicate)");
        }
        return collection(owner, def, filters.concat([f]));
      },
      everyItem() {
        return everyItem(items, KINDS.get(def.of));
      },
      toArray() {
        return items();
      },
      map(f) {
        return items().map(f);
      },
      forEach(f) {
        items().forEach(f);
      },
      filter(f) {
        return items().filter(f);
      },
      [Symbol.iterator]() {
        return items()[Symbol.iterator]();
      },
      toString() {
        return "[collection " + def.name + "]";
      },
    };
    return new Proxy(api, {
      get(a, prop) {
        if (typeof prop === "string" && /^[0-9]+$/.test(prop)) {
          return items()[Number(prop)];
        }
        return a[prop];
      },
    });
  }

  // Every item at once: a read answers an array, a write sets every item
  // as one paged.batch per document, a method call answers an array (an
  // empty one when there are no items: the kind says what is a method).
  function everyItem(items, kind) {
    return new Proxy(
      {},
      {
        get(_, prop) {
          if (typeof prop === "symbol") return undefined;
          const list = items();
          if (prop === "length") return list.length;
          if (prop === "toArray") return () => list;
          if (prop === "properties") return list.map((o) => o.properties);
          const first = list[0];
          const callable = first
            ? typeof first[prop] === "function"
            : prop === "get" ||
              prop === "set" ||
              (!!kind && kind.methods.some((m) => m.name === prop));
          if (callable) {
            return (...args) => list.map((o) => o[prop](...args));
          }
          return list.map((o) => o[prop]);
        },
        set(_, prop, value) {
          const list = items();
          if (prop === "properties") {
            write(
              list.flatMap((o) =>
                Object.keys(value).map((k) => [unwrap(o), k, value[k]]),
              ),
              null,
            );
          } else {
            write(
              list.map((o) => [unwrap(o), String(prop), value]),
              null,
            );
          }
          return true;
        },
      },
    );
  }
  // The reference behind an object (a Document is the object at `doc`).
  function unwrap(o) {
    return { doc: o.document, address: o.address, kind: KINDS.get(o.kind) };
  }

  // -------------------------------------------------------------- methods
  function argument(t, kind, v) {
    switch (kind) {
      case "object":
        return v && typeof v === "object" && "address" in v ? v.address : v;
      case "length":
        return typeof v === "number" ? v * scale() : v;
      case "pageBounds": {
        if (!Array.isArray(v)) return v;
        let b = v.map((n) => n * scale());
        if (originOf() === "spread" && t.kind.name === "page") {
          b = shift(b, pageOrigin(t.doc, idOf(t.address)), -1);
        }
        return b;
      }
    }
    return v;
  }
  function method(t, m) {
    return function (...args) {
      return within(t.doc, () => {
        let lead = [];
        if (m.this === "address") lead = [t.address];
        else if (m.this === "id") lead = [idOf(t.address)];
        else if (m.this === "addressList") lead = [[t.address]];
        else if (m.this === "range") {
          const r = /^storyRange:(.*)@(\d+)\.\.(\d+)$/.exec(t.address);
          lead = r ? [r[1], Number(r[2]), Number(r[3])] : [t.address];
        }
        const rest = m.args.map((kind, i) => argument(t, kind, args[i]));
        const fn = paged[m.calls.slice("paged.".length)];
        const out = fn(...lead, ...rest);
        const r = m.returns;
        if (r === "json")
          return typeof out === "string" ? JSON.parse(out) : out;
        if (out === null || out === undefined || r === "value") return out;
        if (r.object) return objectOf(t.doc, out, r.object.kind);
        if (r.objects) {
          const list = typeof out === "string" ? JSON.parse(out) : out;
          return list.map((a) => objectOf(t.doc, a, r.objects.kind));
        }
        if (r.id) return objectOf(t.doc, r.id.prefix + out, r.id.kind);
        return out;
      });
    };
  }

  // ---------------------------------------------------- the paged.* doors
  // The catalog's document functions answer objects (they are catalogued
  // as natives; these wrap them).
  paged.open = (path, options) => documentOf(native.open(path, options));
  paged.create = (options) => documentOf(native.create(options));
  paged.documents = () => native.documents().map(documentOf);
  paged.activeDocument = () => documentOf(native.activeDocument());
  // A reference as an object again, from what its toJSON answers
  // ({ document, address }; a document's { document }): a reference that
  // left a run (to a host, a plug-in, a label) resolves here on every
  // access like any other, so a deleted item or a closed document reads
  // nothing and says so through isValid. `kind` names the kind the address
  // alone does not.
  paged.object = (reference) => {
    const r = reference;
    if (
      r === null ||
      typeof r !== "object" ||
      typeof r.document !== "number" ||
      (r.address !== undefined && typeof r.address !== "string") ||
      (r.kind !== undefined && typeof r.kind !== "string")
    ) {
      throw new TypeError(
        "paged.object({ document, address?, kind? }): an object's toJSON",
      );
    }
    const doc = documentOf(r.document);
    if (r.address === undefined || r.address === "doc") return doc;
    return objectOf(doc, r.address, r.kind || null);
  };
  paged.Document = Document;
}
