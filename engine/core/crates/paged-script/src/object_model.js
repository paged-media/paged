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
  // The document's ruler units (IDML's spelling) as the units above.
  const RULER = new Map(MODEL.rulerUnits);
  // Rows besides IDML's GeometricBounds that hold a position.
  const POSITIONS = new Set(MODEL.positions);
  const ORIGINS = ["page", "spread", "spine", "ruler"];

  // ------------------------------------------------------------ settings
  const settings = { units: "pt", origin: "page", dpi: 72 };
  function checkUnits(u) {
    if (u !== "ruler" && !POINTS.has(u)) {
      throw new TypeError(
        "units: one of " +
          Array.from(POINTS.keys()).join(", ") +
          " or ruler, not " +
          u,
      );
    }
    return u;
  }
  function checkOrigin(o) {
    if (ORIGINS.indexOf(o) < 0) {
      throw new TypeError(
        "origin: one of " + ORIGINS.join(", ") + ", not " + o,
      );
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
  // Points per unit of `u`.
  function factor(u, dpi) {
    return u === "px" ? 72 / dpi : POINTS.get(u);
  }
  // The document's rulers (engine ADR 1342): its units across and down,
  // its ruler origin and its zero point.
  function rulers(doc) {
    const read = (path) => {
      const raw = within(doc, () => paged.get("doc", path));
      const v = raw === null || raw === undefined ? null : JSON.parse(raw);
      return v && typeof v === "object" && "value" in v ? v.value : v;
    };
    return {
      h: RULER.get(read("documentHorizontalUnits")) || "pt",
      v: RULER.get(read("documentVerticalUnits")) || "pt",
      origin: read("documentRulerOrigin") || "SpreadOrigin",
      zero: read("documentZeroPoint") || [0, 0],
    };
  }
  // Points per unit across and down, for a call's options or the
  // script's settings: the document's ruler units under `ruler`.
  function scales(doc, opts) {
    const u = checkUnits((opts && opts.units) || settings.units);
    const dpi = (opts && opts.dpi) || settings.dpi;
    if (u !== "ruler") {
      const f = factor(u, dpi);
      return [f, f];
    }
    const r = rulers(doc);
    return [factor(r.h, dpi), factor(r.v, dpi)];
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
    // Engine ADR 1358 — the document's XML structure: its tags, its root,
    // and the root as the one element at the top.
    get xmlTags() {
      const handle = this.handle;
      return within(this, () => paged.xmlTags()).map(
        (row) => new XmlTag(handle, row),
      );
    }
    get xmlRoot() {
      const row = within(this, () => paged.xmlElement());
      return row === null ? null : new XmlElement(this.handle, row.id);
    }
    get xmlElements() {
      const root = this.xmlRoot;
      return xmlList(root === null ? [] : [root]);
    }
    importXml(source, options) {
      return within(this, () => paged.importXml(source, options));
    }
    exportXml(path, options) {
      return within(this, () => paged.exportXml(path, options));
    }
    evaluateXPath(expression) {
      const handle = this.handle;
      return xpathHits(
        handle,
        within(this, () => paged.evaluateXPath(expression)),
      );
    }
    fillTemplate(values) {
      return within(this, () => paged.fillTemplate(values));
    }
    dataMerge(input, options) {
      return within(this, () => paged.dataMerge(input, options));
    }
    dataBindings() {
      return within(this, () => paged.dataBindings());
    }
    dataApply(options) {
      return within(this, () => paged.dataApply(options));
    }
    dataCandidate(options) {
      return within(this, () => paged.dataCandidate(options));
    }
    dataPublish(options) {
      return within(this, () => paged.dataPublish(options));
    }
    dataOverride(options) {
      return within(this, () => paged.dataOverride(options));
    }
    dataCompose(options) {
      return within(this, () => paged.dataCompose(options));
    }
    preflight(options) {
      return within(this, () => paged.preflight(options));
    }
    signOff(options) {
      return within(this, () => paged.signOff(options));
    }
    exportSnippet(items, path) {
      const list = (Array.isArray(items) ? items : [items]).map((i) =>
        i && typeof i === "object" ? i.address : i,
      );
      return within(this, () => paged.exportSnippet(list, path));
    }
    placeSnippet(source, options) {
      const placed = within(this, () => paged.placeSnippet(source, options));
      return placed.items.map((a) => this.object(a));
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

  // Engine ADR 1358 — an XML tag of a document, as read.
  class XmlTag {
    constructor(handle, row) {
      Object.assign(this, row);
      Object.defineProperty(this, "document", { value: handle });
    }
    toString() {
      return "[xmlTag " + this.name + "]";
    }
  }

  // An array of elements that also answers item(i) and itemByName(tag).
  function xmlList(elements) {
    Object.defineProperty(elements, "item", {
      value: (i) => (i >= 0 && i < elements.length ? elements[i] : null),
    });
    Object.defineProperty(elements, "itemByName", {
      value: (tag) => elements.find((e) => e.tag === tag) || null,
    });
    return elements;
  }

  // XPath hits: elements as XmlElement, an attribute as its value, a text
  // as itself.
  function xpathHits(handle, hits) {
    return hits.map((h) =>
      h.attribute !== undefined
        ? h.value
        : h.text !== undefined
          ? h.text
          : new XmlElement(handle, h.element),
    );
  }

  // Engine ADR 1358 — an XML element, by its id: every read asks the
  // document again, every write is one undo step.
  class XmlElement {
    constructor(handle, id) {
      Object.defineProperty(this, "document", { value: handle });
      Object.defineProperty(this, "id", { value: id, enumerable: true });
    }
    call(f) {
      return within(documentOf(this.document), f);
    }
    read() {
      const row = this.call(() => paged.xmlElement(this.id));
      if (row === null) {
        throw new Error("the XML element " + this.id + " is gone");
      }
      return row;
    }
    get isValid() {
      return this.call(() => paged.xmlElement(this.id)) !== null;
    }
    get tag() {
      return this.read().tag;
    }
    set tag(tag) {
      this.call(() => paged.retagXmlElement(this.id, tag));
    }
    get attributes() {
      return this.read().attributes;
    }
    attribute(name) {
      const a = this.attributes.find((x) => x.name === name);
      return a === undefined ? null : a.value;
    }
    setAttribute(name, value) {
      return this.call(() => paged.setXmlAttribute(this.id, name, value));
    }
    removeAttribute(name) {
      return this.call(() => paged.setXmlAttribute(this.id, name, null));
    }
    get text() {
      return this.read().text;
    }
    set text(text) {
      this.call(() => paged.setXmlText(this.id, text));
    }
    get placed() {
      return this.read().placed;
    }
    get index() {
      return this.read().index;
    }
    get parent() {
      const p = this.read().parent;
      return p === null ? null : new XmlElement(this.document, p);
    }
    get xmlElements() {
      return xmlList(
        this.read().children.map((id) => new XmlElement(this.document, id)),
      );
    }
    add(tag, text, index) {
      const id = this.call(() =>
        paged.insertXmlElement(this.id, tag, text, index),
      );
      return new XmlElement(this.document, id);
    }
    place(frame) {
      const id = typeof frame === "string" ? frame : frame.address;
      return this.call(() => paged.placeXml(this.id, id));
    }
    remove() {
      return this.call(() => paged.removeXmlElement(this.id));
    }
    untag() {
      return this.call(() => paged.untagXmlElement(this.id));
    }
    evaluateXPath(expression) {
      return xpathHits(
        this.document,
        this.call(() => paged.evaluateXPath(expression, this.id)),
      );
    }
    importXml(source, options) {
      const opts = Object.assign({}, options, { under: this.id });
      return this.call(() => paged.importXml(source, opts));
    }
    exportXml(path, options) {
      const opts = Object.assign({}, options, { from: this.id });
      return this.call(() => paged.exportXml(path, opts));
    }
    toString() {
      return "[xmlElement " + this.id + "]";
    }
    toJSON() {
      return { document: this.document, xmlElement: this.id };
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
        // A swatch's components and tint are not lengths.
        if (r.addressKind === "swatch") units = null;
        rows.set(r.path, {
          path: r.path,
          writable: r.access === "readWrite",
          units,
          origin:
            (r.idml || []).some((a) => a.attribute === "GeometricBounds") ||
            POSITIONS.has(r.path),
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
  function pagesOf(doc) {
    return JSON.parse(within(doc, () => paged.pages()));
  }
  function pageOrigin(doc, pageId) {
    if (!pageId) return [0, 0];
    const page = pagesOf(doc).find((p) => p.selfId === pageId);
    return (page && page.pageOrigin) || [0, 0];
  }
  // The page a position row of `t` is relative to under the page origin.
  function originPage(t) {
    if (t.kind.name === "page") return idOf(t.address);
    const raw = within(t.doc, () => paged.get(t.address, "page"));
    const v = raw === null || raw === undefined ? null : JSON.parse(raw);
    return v && v.value ? v.value : null;
  }
  // The spread `t` is on: a page's, an item's (the pasteboard included).
  function spreadOf(t, pages) {
    if (t.kind.name === "spread") return idOf(t.address);
    if (t.kind.name === "page") {
      const page = pages.find((p) => p.selfId === idOf(t.address));
      return page ? page.spreadId : null;
    }
    const raw = within(t.doc, () => paged.get(t.address, "spread"));
    const v = raw === null || raw === undefined ? null : JSON.parse(raw);
    return v && v.value ? v.value : null;
  }
  // A spread's top-left and its spine (where its left-hand pages meet
  // its right-hand ones; a lone page's binding edge), in its coordinates.
  function spreadFrame(pages, spreadId) {
    const on = pages.filter((p) => p.spreadId === spreadId && p.pageOrigin);
    if (on.length === 0) return { corner: [0, 0], spine: 0 };
    const xs = on.map((p) => p.pageOrigin[0]);
    const ys = on.map((p) => p.pageOrigin[1]);
    const corner = [Math.min(...xs), Math.min(...ys)];
    const recto = on.find((p) => p.bindingEdge !== "right");
    let spine = corner[0];
    if (recto) spine = recto.pageOrigin[0];
    else {
      const verso = on[on.length - 1];
      spine = verso.pageOrigin[0] + ((verso.sizePt && verso.sizePt[0]) || 0);
    }
    return { corner, spine };
  }
  // The point, in spread coordinates, the positions of `t` are measured
  // from under the call's origin (engine ADR 1342): its page's top-left,
  // its spread's top-left or spine, or the document's ruler origin moved
  // by its zero point. A page's own bounds are measured from its
  // spread's top-left under the rulers, as InDesign shows them.
  function originPoint(t, opts) {
    let o = originOf(opts);
    let zero = [0, 0];
    if (o === "ruler") {
      const r = rulers(t.doc);
      const page = t.kind.name === "page";
      // The zero point moves the page and spread origins; at the spine
      // it moves only the pages' own bounds (as InDesign 20.0.1 shows them).
      zero = r.origin === "SpineOrigin" && !page ? [0, 0] : r.zero;
      o =
        page || r.origin === "SpreadOrigin"
          ? "spread"
          : r.origin === "SpineOrigin"
            ? "spine"
            : "page";
    }
    const pages = pagesOf(t.doc);
    let at;
    if (o === "page") {
      const id = originPage(t);
      const page = id ? pages.find((p) => p.selfId === id) : null;
      at =
        page && page.pageOrigin
          ? page.pageOrigin
          : spreadFrame(pages, spreadOf(t, pages)).corner;
    } else {
      const f = spreadFrame(pages, spreadOf(t, pages));
      at = o === "spine" ? [f.spine, f.corner[1]] : f.corner;
    }
    return [at[0] + zero[0], at[1] + zero[1]];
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
  // its origin on the spread, an item's is its `frameTransform`; a group's
  // bounds are its members' on the spread already.
  function placement(t, inner) {
    if (t.kind.name === "page") {
      const [x, y] = pageOrigin(t.doc, idOf(t.address));
      return [1, 0, 0, 1, x - inner[1], y - inner[0]];
    }
    if (t.address.indexOf("group:") === 0) return [1, 0, 0, 1, 0, 0];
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
    return shift(through(placement(t, v), v), originPoint(t, opts), -1);
  }
  // Bounds in the script's origin, in points, as the row stores them.
  function stored(t, path, b, opts) {
    const raw = within(t.doc, () => paged.get(t.address, path));
    const now = raw === null || raw === undefined ? null : JSON.parse(raw);
    const inner =
      now && Array.isArray(now.value)
        ? now.value
        : [0, 0, b[2] - b[0], b[3] - b[1]];
    const spread = shift(b, originPoint(t, opts), 1);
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
    // A style's basedOn is a style of its family, "" the root (engine ADR
    // 1345).
    if (row.path === "basedOn" && t.kind.name === "style") {
      if (!v) return null;
      const family = /^style:[a-z]+\//.exec(t.address);
      return objectOf(t.doc, (family ? family[0] : "style:") + v, "style");
    }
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

  // Lengths across and down: a box's left and right are across, its top
  // and bottom down; a point [x, y] is across then down.
  function toScript(t, row, v, opts) {
    if (!row.units) return v;
    const [h, d] = scales(t.doc, opts);
    if (row.units === "bounds" && Array.isArray(v)) {
      if (row.origin) v = positioned(t, v, opts);
      return [v[0] / d, v[1] / h, v[2] / d, v[3] / h];
    }
    if (row.units === "lengths" && Array.isArray(v)) {
      return v.length === 2 ? [v[0] / h, v[1] / d] : v.map((n) => n / h);
    }
    if (row.units === "length" && typeof v === "number") return v / h;
    return v;
  }

  function toPoints(t, row, v, opts) {
    // A style's basedOn takes a style of its family by id (engine ADR 1345).
    if (row.path === "basedOn" && t.kind.name === "style") {
      const a = v && typeof v === "object" && "address" in v ? v.address : v;
      return typeof a === "string" ? a.replace(/^style:[a-z]+\//, "") : a;
    }
    if (v && typeof v === "object" && !Array.isArray(v) && "address" in v) {
      // A reference row stores the object's own id (`Layer/u1`,
      // `ObjectStyle/u4`), as a read answers it.
      if (row.ref && v.address.indexOf(row.ref.prefix) === 0) {
        return v.address.slice(row.ref.prefix.length);
      }
      return row.ref ? idOf(v.address) : v.address;
    }
    // An address written as text, the same.
    if (row.ref && typeof v === "string" && v.indexOf(row.ref.prefix) === 0) {
      return v.slice(row.ref.prefix.length);
    }
    if (!row.units || v === null || v === undefined) return v;
    const [h, d] = scales(t.doc, opts);
    if (row.units === "bounds" && Array.isArray(v)) {
      const b = [v[0] * d, v[1] * h, v[2] * d, v[3] * h];
      return row.origin ? stored(t, row.path, b, opts) : b;
    }
    if (row.units === "lengths" && Array.isArray(v)) {
      return v.length === 2 ? [v[0] * h, v[1] * d] : v.map((n) => n * h);
    }
    if (row.units === "length" && typeof v === "number") return v * h;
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
            paged.query(s.selector.split("{self}").join(owner.address)),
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
        case "objects": {
          // What stands in the owner's text, or a table's cells (engine
          // ADR 1348).
          const raw = paged.textObjects(owner.address, s.name);
          return raw ? JSON.parse(raw) : [];
        }
        case "units": {
          // The owner's text in a unit (engine ADR 1345).
          const raw = paged.textUnits(owner.address, s.unit);
          return raw ? JSON.parse(raw) : [];
        }
      }
      return [];
    });
  }

  // ------------------------------------------------------------- adding
  // The page a new item of `owner` goes on: the page itself, a spread's or
  // the document's first page, a layer's document's first page.
  function targetPage(owner) {
    switch (owner.kind.name) {
      case "page":
        return idOf(owner.address);
      case "spread": {
        const pages = JSON.parse(
          within(owner.doc, () => paged.query(owner.address + " > page")),
        );
        if (pages.length) return idOf(pages[0]);
        break;
      }
      case "document":
      case "layer": {
        const pages = pagesOf(owner.doc);
        if (pages.length) return pages[0].selfId;
        break;
      }
    }
    throw new TypeError("a " + owner.kind.name + " takes no new page items");
  }
  // A Self id no master has yet.
  function freshMasterId(doc) {
    const taken = new Set(
      JSON.parse(within(doc, () => paged.collection("masterPages"))).map(
        (m) => m.selfId,
      ),
    );
    let n = taken.size + 1;
    while (taken.has("um" + n)) n++;
    return "um" + n;
  }
  // `add(properties)` of a collection whose `add` says what it creates:
  // the item made by its paged.* function, then every other property
  // written to it as one paged.batch (engine ADR 1340).
  function create(owner, def, props) {
    const doc = owner.doc;
    const rest = Object.assign({}, props);
    const take = (k) => {
      const v = rest[k];
      delete rest[k];
      return v;
    };
    const creates = def.add.creates;
    let made = null;
    within(doc, () => {
      switch (creates) {
        case "textFrame":
        case "rectangle":
        case "oval":
        case "graphicLine":
        case "polygon": {
          const pageId = targetPage(owner);
          const page = {
            doc,
            address: "page:" + pageId,
            kind: KINDS.get("page"),
          };
          const given = take("frameBounds");
          const b = argument(page, "pageBounds", given || [0, 0, 72, 72]);
          if (creates === "textFrame") made = paged.insertTextFrame(pageId, b);
          else if (creates === "rectangle") made = paged.insertFrame(pageId, b);
          else if (creates === "oval") made = paged.insertOval(pageId, b);
          else if (creates === "graphicLine") {
            made = paged.insertLine(pageId, [b[1], b[0]], [b[3], b[2]]);
          } else {
            made = paged.insertPath(
              pageId,
              [
                [b[1], b[0]],
                [b[3], b[0]],
                [b[3], b[2]],
                [b[1], b[2]],
              ],
              false,
            );
          }
          if (made && owner.kind.name === "layer" && !("itemLayer" in rest)) {
            rest.itemLayer = { address: owner.address };
          }
          break;
        }
        case "group": {
          const items = Array.isArray(props) ? props : take("items");
          if (!Array.isArray(items) || items.length < 2) {
            throw new TypeError("groups.add(items): two items or more");
          }
          if (Array.isArray(props))
            for (const k of Object.keys(rest)) delete rest[k];
          const addresses = items.map(addressOf);
          if (paged.createGroup(addresses)) {
            const raw = paged.get(addresses[0], "group");
            const v = raw ? JSON.parse(raw) : null;
            made = v && v.value ? paged.address("frame:" + v.value) : null;
          }
          break;
        }
        case "layer": {
          const name =
            take("layerName") ||
            "Layer " + (JSON.parse(paged.layers()).length + 1);
          const before = new Set(
            JSON.parse(paged.layers()).map((l) => l.selfId),
          );
          if (paged.layerInsert(JSON.parse(paged.layers()).length, name)) {
            const l = JSON.parse(paged.layers()).find(
              (x) => !before.has(x.selfId),
            );
            made = l ? "layer:" + l.selfId : null;
          }
          break;
        }
        case "swatch": {
          const spec = {
            space: take("space") || "CMYK",
            value: take("value") || [0, 0, 0, 100],
          };
          for (const k of ["name", "model", "tint"]) {
            if (k in rest) spec[k] = take(k);
          }
          const id = paged.createSwatch(spec);
          made = id ? "swatch:" + id : null;
          break;
        }
        case "objectStyle":
        case "paragraphStyle":
        case "characterStyle": {
          const spec = {};
          if ("name" in rest) spec.name = take("name");
          // The style's id (`ParagraphStyle/Body`), as a reference row
          // stores it, not its address (`style:paragraph/…`).
          if ("basedOn" in rest) {
            spec.basedOn = String(addressOf(take("basedOn"))).replace(
              /^style:[a-z]+\//,
              "",
            );
          }
          const fn =
            creates === "objectStyle"
              ? paged.createObjectStyle
              : creates === "paragraphStyle"
                ? paged.createParagraphStyle
                : paged.createCharacterStyle;
          const family = creates.slice(0, -"Style".length);
          const id = fn(spec);
          made = id ? "style:" + family + "/" + id : null;
          break;
        }
        case "page": {
          const after = take("after");
          const id = paged.insertPage(after ? idOf(addressOf(after)) : null);
          made = id ? "page:" + id : null;
          break;
        }
        case "master": {
          const id = freshMasterId(doc);
          // The document's page size, unless asked for another.
          const first = pagesOf(doc)[0];
          const size = (first && first.sizePt) || [612, 792];
          const spec = { widthPt: size[0], heightPt: size[1] };
          if ("name" in rest) spec.name = take("name");
          for (const k of ["widthPt", "heightPt", "duplicateOf"]) {
            if (k in rest) spec[k] = take(k);
          }
          made = paged.createMaster(id, spec) ? "master:" + id : null;
          break;
        }
        default:
          throw new TypeError("no add for " + creates);
      }
    });
    if (!made) {
      throw new TypeError(
        owner.kind.name +
          "." +
          def.name +
          ".add: the engine made no " +
          creates,
      );
    }
    const obj = objectOf(doc, made, def.of);
    const keys = Object.keys(rest);
    if (keys.length)
      write(
        keys.map((k) => [unwrap(obj), k, rest[k]]),
        null,
      );
    return obj;
  }

  // A selector's quoted value.
  function quote(text) {
    return '"' + text.replace(/["\\]/g, "\\$&") + '"';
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
        else if (f && typeof f === "object" && f.range) {
          // A range: from one item to another, both included, each an
          // index (from the end when negative), a name or an object.
          const at = (k) => {
            if (typeof k === "number") return k < 0 ? objects.length + k : k;
            if (k && typeof k === "object" && "address" in k) {
              return objects.findIndex((o) => o.address === k.address);
            }
            const named = new Set(
              within(owner.doc, () =>
                JSON.parse(paged.query("[name=" + quote(String(k)) + "]")),
              ),
            );
            return objects.findIndex((o) => named.has(o.address));
          };
          const a = at(f.range[0]);
          const b = at(f.range[1]);
          if (a < 0 || b < 0 || a >= objects.length || b >= objects.length) {
            objects = [];
          } else {
            objects = objects.slice(Math.min(a, b), Math.max(a, b) + 1);
          }
        }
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
        return collection(
          owner,
          def,
          filters.concat(["[name=" + quote(String(name)) + "]"]),
        ).item(0);
      },
      itemById(id) {
        return items().find((o) => idOf(o.address) === String(id)) || null;
      },
      itemByRange(from, to) {
        return collection(owner, def, filters.concat([{ range: [from, to] }]));
      },
      add(properties) {
        if (!def.add) {
          throw new TypeError(
            "the " + def.name + " of a " + owner.kind.name + " take no add",
          );
        }
        return create(owner, def, properties || {});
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
  function addressOf(v) {
    return v && typeof v === "object" && "address" in v ? v.address : v;
  }
  function argument(t, kind, v) {
    switch (kind) {
      case "object":
        return addressOf(v);
      case "objects":
        return Array.isArray(v) ? v.map(addressOf) : [addressOf(v)];
      case "length":
        return typeof v === "number" ? v * scales(t.doc)[0] : v;
      case "pageBounds": {
        if (!Array.isArray(v)) return v;
        const [h, d] = scales(t.doc);
        const b = [v[0] * d, v[1] * h, v[2] * d, v[3] * h];
        // From the script's origin to the page's own top-left.
        const o = originPoint(t);
        const p = pageOrigin(
          t.doc,
          t.kind.name === "page" ? idOf(t.address) : originPage(t),
        );
        return shift(b, [o[0] - p[0], o[1] - p[1]], 1);
      }
      case "change": {
        if (!v || typeof v !== "object") return v;
        const [h, d] = scales(t.doc);
        const out = Object.assign({}, v);
        if (Array.isArray(v.translate)) {
          out.translate = [v.translate[0] * h, v.translate[1] * d];
        }
        if (Array.isArray(v.moveTo)) {
          const o = originPoint(t);
          out.moveTo = [v.moveTo[0] * h + o[0], v.moveTo[1] * d + o[1]];
        }
        return out;
      }
      case "about": {
        if (v === undefined) return null;
        if (!Array.isArray(v)) return v;
        const [h, d] = scales(t.doc);
        const o = originPoint(t);
        return [v[0] * h + o[0], v[1] * d + o[1]];
      }
    }
    return v;
  }
  // A story range's story, start and end (an insertion point may name
  // its paragraph: `@4..4#2`).
  function rangeOf(address) {
    const r = /^storyRange:(.*)@(\d+)\.\.(\d+)(?:#(\d+))?$/.exec(address);
    return r
      ? {
          story: r[1],
          start: Number(r[2]),
          end: Number(r[3]),
          paragraph: r[4] === undefined ? null : Number(r[4]),
        }
      : null;
  }
  // An object as a find's scope (engine ADR 1346): the options its story
  // and range add; a document searches every story, a frame the text it
  // shows. `null` for an object that holds no text.
  function scopeOf(t) {
    if (t.kind.name === "document") return {};
    if (t.kind.name === "story") return { storyId: idOf(t.address) };
    let address = t.address;
    if (t.kind.name === "frame") {
      const raw = paged.textUnits(address, "texts");
      const whole = raw ? JSON.parse(raw) : [];
      if (!whole.length) return null;
      address = whole[0];
    }
    const r = rangeOf(address);
    return r ? { storyId: r.story, range: [r.start, r.end] } : null;
  }
  function method(t, m) {
    return function (...args) {
      return within(t.doc, () => {
        let lead = [];
        if (m.this === "address") lead = [t.address];
        else if (m.this === "id") lead = [idOf(t.address)];
        else if (m.this === "addressList") lead = [[t.address]];
        else if (m.this === "range") {
          const r = rangeOf(t.address);
          lead = r ? [r.story, r.start, r.end] : [t.address];
        } else if (m.this === "at") {
          const r = rangeOf(t.address);
          lead = r ? [r.story, r.start] : [idOf(t.address), 0];
        } else if (m.this === "table" || m.this === "cell") {
          const raw = paged.get(t.address, "story");
          const v = raw ? JSON.parse(raw) : null;
          const story = v && typeof v === "object" ? v.value : v;
          const c = /^cell:(.*)\/(\d+),(\d+)$/.exec(t.address);
          lead =
            m.this === "table"
              ? [story, idOf(t.address)]
              : [
                  story,
                  c ? c[1] : "",
                  c ? Number(c[2]) : 0,
                  c ? Number(c[3]) : 0,
                ];
        }
        const rest = m.args.map((kind, i) => argument(t, kind, args[i]));
        if (m.this === "scope") {
          const scope = scopeOf(t);
          if (scope === null) return [];
          const last = rest.length - 1;
          rest[last] = Object.assign({}, rest[last] || {}, scope);
        }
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
        if (r.hits) {
          // Each hit's characters, as a range of its story.
          const hits = typeof out === "string" ? JSON.parse(out) : out;
          return hits.map((h) =>
            objectOf(
              t.doc,
              within(t.doc, () =>
                paged.textRange(h.storyId, h.charStart, h.charEnd),
              ),
              r.hits.kind,
            ),
          );
        }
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
  // paged's special characters and breaks by name (engine ADR 1347).
  paged.specialCharacters = Object.freeze(
    Object.fromEntries(MODEL.specialCharacters),
  );
  paged.breaks = Object.freeze(Object.fromEntries(MODEL.breaks));
}
