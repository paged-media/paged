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
