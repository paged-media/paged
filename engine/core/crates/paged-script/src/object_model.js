// paged's object model in paged.* scripts (engine ADRs 1322, 1323).
// Evaluated after the bridge is installed; every member calls the paged.*
// functions, so nothing here is a second implementation.
(function () {
  "use strict";
  const native = {
    open: paged.open,
    create: paged.create,
    documents: paged.documents,
    activeDocument: paged.activeDocument,
  };

  // One Document object per handle, so `a === b` for the same document.
  const documents = new Map();
  function documentOf(handle) {
    if (handle === null || handle === undefined) return null;
    let doc = documents.get(handle);
    if (!doc) {
      doc = new Document(handle);
      documents.set(handle, doc);
    }
    return doc;
  }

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
      return this;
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
    fillTemplate(values) {
      return within(this, () => paged.fillTemplate(values));
    }
    within(f) {
      return within(this, f);
    }
    toString() {
      return "[Document " + this.handle + "]";
    }
    toJSON() {
      return { document: this.handle };
    }
  }

  paged.open = function (path, options) {
    return documentOf(native.open(path, options));
  };
  paged.create = function (options) {
    return documentOf(native.create(options));
  };
  paged.documents = function () {
    return native.documents().map(documentOf);
  };
  paged.activeDocument = function () {
    return documentOf(native.activeDocument());
  };
  paged.Document = Document;
})();
