// The adapter's door to paged's object model (engine ADR 1327). Called with
// the `paged` object paged-script installed in this run's context (no
// global is left behind); answers the functions the object model's
// mapping (model.rs) calls with plain values: document handles, paged
// addresses, catalog paths, paged's unit names. Every read and write is a
// member of paged's own object model (engine ADR 1322), never a second
// implementation: this only turns its objects into addresses and back.
(function (paged) {
  "use strict";
  function byHandle(h) {
    const list = paged.documents();
    for (let i = 0; i < list.length; i++) {
      if (list[i].handle === h) return list[i];
    }
    return null;
  }
  function doc(h) {
    const d = byHandle(h);
    if (d === null) throw new TypeError("document " + h + " is not open");
    return d;
  }
  // The object at `address` of document `h`; the document itself at `doc`.
  function object(h, address) {
    const d = doc(h);
    if (address === "doc") return d;
    const o = d.object(address);
    if (o === null || o === undefined) {
      throw new TypeError(address + " is not in document " + h);
    }
    return o;
  }
  // A value of the model as plain data: an object as its address.
  function plain(v) {
    if (v === null || v === undefined) return null;
    if (Array.isArray(v)) return v.map(plain);
    if (typeof v === "object" && typeof v.address === "string") {
      return { address: v.address };
    }
    return v;
  }
  // A call's units and origin: InDesign measures from the document's
  // rulers (engine ADR 1342).
  function units(u) {
    return u ? { units: u, origin: "ruler" } : { origin: "ruler" };
  }
  // A row of paged's as stored, inside the document's `within`.
  function raw(address, path) {
    const s = paged.get(address, path);
    const v = s === null || s === undefined ? null : JSON.parse(s);
    return v && typeof v === "object" && "value" in v ? v.value : v;
  }
  // The map of an item's own coordinates onto the rulers, in points, and
  // back (engine ADR 1372): its transform, then the rulers' origin.
  function placed(o, address) {
    const t = raw(address, "frameTransform");
    const m = Array.isArray(t) && t.length === 6 ? t : [1, 0, 0, 1, 0, 0];
    const inner = raw(address, "frameBounds") || [0, 0, 0, 0];
    const xs = [];
    const ys = [];
    for (const [x, y] of [
      [inner[1], inner[0]],
      [inner[3], inner[0]],
      [inner[1], inner[2]],
      [inner[3], inner[2]],
    ]) {
      xs.push(m[0] * x + m[2] * y + m[4]);
      ys.push(m[1] * x + m[3] * y + m[5]);
    }
    const ruler = o.get("frameBounds", { units: "pt", origin: "ruler" });
    const dx = Math.min(...xs) - ruler[1];
    const dy = Math.min(...ys) - ruler[0];
    const det = m[0] * m[3] - m[1] * m[2] || 1;
    return {
      out(p) {
        return [
          m[0] * p[0] + m[2] * p[1] + m[4] - dx,
          m[1] * p[0] + m[3] * p[1] + m[5] - dy,
        ];
      },
      in(p) {
        const x = p[0] + dx - m[4];
        const y = p[1] + dy - m[5];
        return [(m[3] * x - m[2] * y) / det, (m[0] * y - m[1] * x) / det];
      },
    };
  }
  // The box `[top, left, bottom, right]` of a path's curves (its anchors
  // and each segment's extremes), null without anchors.
  function pathBounds(anchors, starts, open) {
    if (anchors.length === 0) return null;
    const xs = [];
    const ys = [];
    const cubic = (a, b, c, d, out) => {
      // The roots of the derivative of one coordinate's cubic.
      const qa = -a + 3 * b - 3 * c + d;
      const qb = 2 * (a - 2 * b + c);
      const qc = b - a;
      const ts = [];
      if (Math.abs(qa) < 1e-12) {
        if (Math.abs(qb) > 1e-12) ts.push(-qc / qb);
      } else {
        const disc = qb * qb - 4 * qa * qc;
        if (disc >= 0) {
          const s = Math.sqrt(disc);
          ts.push((-qb + s) / (2 * qa), (-qb - s) / (2 * qa));
        }
      }
      for (const t of ts) {
        if (t > 0 && t < 1) {
          const u = 1 - t;
          out.push(
            u * u * u * a +
              3 * u * u * t * b +
              3 * u * t * t * c +
              t * t * t * d,
          );
        }
      }
    };
    for (let i = 0; i < starts.length; i++) {
      const s = starts[i];
      const e = i + 1 < starts.length ? starts[i + 1] : anchors.length;
      for (let k = s; k < e; k++) {
        xs.push(anchors[k].anchor[0]);
        ys.push(anchors[k].anchor[1]);
        const last = k + 1 === e;
        if (last && open[i]) continue;
        const p = anchors[k];
        const q = anchors[last ? s : k + 1];
        cubic(p.anchor[0], p.right[0], q.left[0], q.anchor[0], xs);
        cubic(p.anchor[1], p.right[1], q.left[1], q.anchor[1], ys);
      }
    }
    return [Math.min(...ys), Math.min(...xs), Math.max(...ys), Math.max(...xs)];
  }
  // The anchors of a box drawn without any (its own coordinates): a
  // rectangle's corners from the top left down and round, as InDesign
  // lists them, or an ellipse's four smooth points.
  function boxAnchors(address, b) {
    const [t, l, bo, r] = b || [0, 0, 0, 0];
    const plain = (x, y) => ({ anchor: [x, y], left: [x, y], right: [x, y] });
    // A line without points of its own is its bounds' diagonal, as paged
    // draws it.
    if (address.indexOf("graphicLine:") === 0) {
      return [plain(l, t), plain(r, bo)];
    }
    if (address.indexOf("oval:") !== 0) {
      return [plain(l, t), plain(l, bo), plain(r, bo), plain(r, t)];
    }
    const k = 0.5522847498;
    const cx = (l + r) / 2;
    const cy = (t + bo) / 2;
    const hx = ((r - l) / 2) * k;
    const hy = ((bo - t) / 2) * k;
    return [
      { anchor: [cx, bo], left: [cx - hx, bo], right: [cx + hx, bo] },
      { anchor: [r, cy], left: [r, cy + hy], right: [r, cy - hy] },
      { anchor: [cx, t], left: [cx + hx, t], right: [cx - hx, t] },
      { anchor: [l, cy], left: [l, cy - hy], right: [l, cy + hy] },
    ];
  }
  // The XML functions the door runs (engine ADR 1358).
  const XML = [
    "xmlTags",
    "xmlElement",
    "createXmlTag",
    "deleteXmlTag",
    "setXmlAttribute",
    "insertXmlElement",
    "setXmlText",
    "retagXmlElement",
    "removeXmlElement",
    "untagXmlElement",
    "markupItem",
    "placeXml",
    "importXml",
    "exportXml",
    "evaluateXPath",
  ];
  return {
    // Open a document; an IDML opens as an untitled copy, as InDesign
    // converts it.
    open(path, copy, saveTo) {
      const options = { copy: !!copy };
      // An InDesign document's IDML opens under the document's name
      // (engine ADR 1332).
      if (saveTo) options.saveTo = saveTo;
      return paged.open(path, options).handle;
    },
    documents() {
      return paged.documents().map((d) => d.handle);
    },
    // A new document of paged's (`paged.create`): its handle.
    create(options) {
      return paged.create(options || {}).handle;
    },
    info(h) {
      return paged.documentInfo(h);
    },
    // The number document `h`'s first section starts its pages at (null
    // without one or without a start), and the start set: the first
    // section's, or a new section's at the page `page` (an address) when
    // there is none. paged's model keeps a section as a catalog item, not
    // an object of its own.
    firstNumber(h) {
      return doc(h).within(() => {
        const first = JSON.parse(paged.collection("sections"))[0];
        const raw = first
          ? paged.get("section:" + first.selfId, "startAt")
          : null;
        const v = raw ? JSON.parse(raw) : null;
        return v && v.value !== undefined ? v.value : null;
      });
    },
    numberFrom(h, page, start) {
      return doc(h).within(() => {
        const first = JSON.parse(paged.collection("sections"))[0];
        return first
          ? paged.editSection(first.selfId, { start: start })
          : paged.insertSection(page.replace(/^page:/, ""), { start: start });
      });
    },
    // 0: the document is closed; 1: it is open and the address answers
    // nothing; 2: the object is there.
    state(h, address) {
      const d = byHandle(h);
      if (d === null) return 0;
      if (address === "doc") return 2;
      const o = d.object(address);
      return o !== null && o !== undefined && o.isValid ? 2 : 1;
    },
    get(h, address, path, unit) {
      return plain(object(h, address).get(path, units(unit)));
    },
    set(h, address, path, value, unit) {
      object(h, address).set(path, value, units(unit));
    },
    // A new item of the model's collection `name` of the object at
    // `address`, made with `properties` (engine ADR 1340): its address.
    add(h, address, name, properties, unit) {
      const d = doc(h);
      return d.within(() => {
        const saved = [paged.units, paged.origin];
        if (unit) paged.units = unit;
        paged.origin = "ruler";
        try {
          const c = object(h, address)[name];
          return c.add(properties || {}).address;
        } finally {
          paged.units = saved[0];
          paged.origin = saved[1];
        }
      });
    },
    // A method of the model on the object at `address`, in `unit` and the
    // document's rulers; its answer as plain data.
    invoke(h, address, name, args, unit) {
      const d = doc(h);
      const o = object(h, address);
      return d.within(() => {
        const saved = [paged.units, paged.origin];
        if (unit) paged.units = unit;
        paged.origin = "ruler";
        try {
          return plain(o[name].apply(o, args || []));
        } finally {
          paged.units = saved[0];
          paged.origin = saved[1];
        }
      });
    },
    // The addresses of a collection of the model (`pages`, `paragraphs`).
    items(h, address, name) {
      const c = object(h, address)[name];
      return c === null || c === undefined
        ? []
        : c.toArray().map((o) => o.address);
    },
    // A page item's path in points from the document's rulers (engine ADR
    // 1372): paged's `framePath` (the item's own coordinates) through its
    // `frameTransform`, less the rulers' origin. The origin is what the
    // frame's bounds read raw and from the rulers differ by. A box drawn
    // with no anchors answers its box: four corners, or an ellipse's four
    // smooth points. Contours `[{ open, points: [{ anchor, left, right }] }]`.
    path(h, address) {
      const o = object(h, address);
      return doc(h).within(() => {
        const at = placed(o, address);
        const v = raw(address, "framePath") || {};
        let anchors = v.anchors || [];
        let starts = v.subpathStarts || [];
        const open = v.subpathOpen || [];
        if (anchors.length === 0) {
          anchors = boxAnchors(address, raw(address, "frameBounds"));
          starts = [0];
        }
        if (starts.length === 0) starts = [0];
        const out = [];
        for (let i = 0; i < starts.length; i++) {
          const end = i + 1 < starts.length ? starts[i + 1] : anchors.length;
          const points = [];
          for (let k = starts[i]; k < end; k++) {
            const a = anchors[k];
            points.push({
              anchor: at.out(a.anchor),
              left: at.out(a.left),
              right: at.out(a.right),
            });
          }
          out.push({ open: !!open[i], points });
        }
        return out;
      });
    },
    // Write a page item's path (`path`'s shape, points from the rulers) as
    // paged's `framePath`, its contours' openness with it, and its bounds
    // the path's (as an edit of the path in place does): one step.
    setPath(h, address, contours) {
      const o = object(h, address);
      doc(h).within(() => {
        const at = placed(o, address);
        const anchors = [];
        const starts = [];
        const open = [];
        for (const c of contours) {
          starts.push(anchors.length);
          open.push(!!c.open);
          for (const p of c.points) {
            anchors.push({
              anchor: at.in(p.anchor),
              left: at.in(p.left),
              right: at.in(p.right),
            });
          }
        }
        const ops = [];
        const box = pathBounds(anchors, starts, open);
        if (box) {
          ops.push({ op: "set", address, path: "frameBounds", value: box });
        }
        ops.push({
          op: "set",
          address,
          path: "framePath",
          value: { anchors, subpathStarts: starts, subpathOpen: open },
        });
        const results = JSON.parse(paged.batch(ops));
        const failed = results.find((r) => !r.ok);
        if (failed)
          throw new TypeError(failed.reason || "the path was refused");
      });
    },
    // The addresses a selector matches in document `h`, in document order.
    query(h, selector) {
      return doc(h).within(() => JSON.parse(paged.query(selector)));
    },
    // A story's, a range's or a text frame's text in a unit
    // (`paged.textUnits`, engine ADR 1345): story range addresses.
    textUnits(h, address, unit) {
      return doc(h).within(() => {
        const raw = paged.textUnits(address, unit);
        return raw ? JSON.parse(raw) : [];
      });
    },
    // `paged.find`'s hits (engine ADR 1346), as plain data.
    find(h, text, options) {
      return doc(h).within(() => JSON.parse(paged.find(text, options)));
    },
    // `paged.findChange`: the replaced text's story ranges (null when the
    // change was refused).
    findChange(h, text, replace, options) {
      return doc(h).within(() => {
        const raw = paged.findChange(text, replace, options);
        if (raw === null || raw === undefined) {
          throw new TypeError("the change was refused");
        }
        return JSON.parse(raw);
      });
    },
    // Text written and deleted at caret offsets (UTF-8 bytes of the
    // story's content, a mark per paragraph break).
    insertText(h, story, offset, text) {
      const ok = doc(h).within(() => paged.insertText(story, offset, text));
      if (!ok) throw new TypeError("the text was not inserted");
    },
    deleteRange(h, story, start, end) {
      const ok = doc(h).within(() => paged.deleteRange(story, start, end));
      if (!ok) throw new TypeError("the text was not deleted");
    },
    // A collection of the document's (`paged.collection`), as plain data.
    collection(h, name) {
      return doc(h).within(() => {
        const raw = paged.collection(name);
        return typeof raw === "string" ? JSON.parse(raw) : raw;
      });
    },
    // A footnote put in at story character `offset`, and one removed.
    insertFootnote(h, story, offset, text) {
      const id = doc(h).within(() => paged.insertFootnote(story, offset, text));
      if (id === null || id === undefined) {
        throw new TypeError("the footnote was not inserted");
      }
      return id;
    },
    deleteFootnote(h, story, id) {
      return doc(h).within(() => paged.deleteFootnote(story, id));
    },
    save(h, path) {
      return doc(h).save(path === null ? undefined : path);
    },
    close(h, save) {
      doc(h).close({ save: !!save });
    },
    exportFile(h, path, options) {
      return doc(h).export(path, options === null ? undefined : options);
    },
    // The document's links and fonts (engine ADRs 1330, 1331, 1333), as
    // plain records; a link by its id.
    links(h) {
      return doc(h).links.map((l) => Object.assign({}, l));
    },
    relink(h, id, path) {
      return Object.assign({}, link(h, id).relink(path));
    },
    updateLink(h, id) {
      return Object.assign({}, link(h, id).update());
    },
    embedLink(h, id) {
      return Object.assign({}, link(h, id).embed());
    },
    fonts(h) {
      return doc(h).fonts;
    },
    // The document's XML structure (engine ADR 1358): one of paged's XML
    // functions run on document `h`, its answer as plain data.
    xml(h, name, args) {
      if (XML.indexOf(name) < 0) {
        throw new TypeError(name + " is not one of paged's XML functions");
      }
      return doc(h).within(() => paged[name].apply(null, args || []));
    },
  };
  function link(h, id) {
    const found = doc(h).links.find((l) => l.id === id);
    if (!found) throw new TypeError("link " + id + " is not in document " + h);
    return found;
  }
});
