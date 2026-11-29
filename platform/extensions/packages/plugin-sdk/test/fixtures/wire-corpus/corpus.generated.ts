// GENERATED from the JSON files beside it by renderCorpusTypes
// (test/wire-corpus-kit.ts); do not edit. The recorder
// (platform/shared/test-kit/test/record-wire-corpus.ts) rewrites it, and
// PAGED_UPDATE_WIRE_CORPUS=1 bun test test/wire-corpus.spec.ts writes it
// from the JSON as it is.
//
// The compile-time half of the corpus check: `bun run typecheck` fails
// when a recorded message no longer fits the vendored wire types.

import type { MainToWorker, WorkerToMain } from "@paged-media/plugin-api";

import type { DetachedReply } from "../../wire-corpus-kit";

export const REQUESTS = {
  "01-hello": {
    "seq": 1,
    "protocol": 84,
    "kind": "hello"
  } satisfies MainToWorker,
  "02-new-blank-document": {
    "seq": 2,
    "protocol": 84,
    "kind": "newBlankDocument",
    "payload": {
      "widthPt": 200,
      "heightPt": 100
    }
  } satisfies MainToWorker,
  "03-mutate-insert-frame": {
    "seq": 3,
    "protocol": 84,
    "kind": "mutate",
    "payload": {
      "op": "insertFrame",
      "args": {
        "pageId": "usp",
        "bounds": [
          10,
          10,
          50,
          80
        ]
      }
    }
  } satisfies MainToWorker,
  "04-mutate-batch-minted": {
    "seq": 4,
    "protocol": 84,
    "kind": "mutate",
    "payload": {
      "op": "batch",
      "args": {
        "ops": [
          {
            "op": "insertTextFrame",
            "args": {
              "pageId": "usp",
              "bounds": [
                60,
                10,
                90,
                190
              ]
            }
          },
          {
            "op": "bindCreated",
            "args": {
              "handle": "t"
            }
          },
          {
            "op": "insertText",
            "args": {
              "storyId": "$h:t",
              "offset": 0,
              "text": "Hello"
            }
          }
        ]
      }
    }
  } satisfies MainToWorker,
  "05-mutate-set-element-property": {
    "seq": 5,
    "protocol": 84,
    "kind": "mutate",
    "payload": {
      "op": "setElementProperty",
      "args": {
        "elementId": {
          "kind": "rectangle",
          "id": "u1"
        },
        "path": "frameOpacity",
        "value": {
          "type": "number",
          "value": 50
        }
      }
    }
  } satisfies MainToWorker,
  "06-mutate-move-frame": {
    "seq": 6,
    "protocol": 84,
    "kind": "mutate",
    "payload": {
      "op": "moveFrame",
      "args": {
        "frameId": "u1",
        "transform": [
          1,
          0,
          0,
          1,
          5,
          5
        ]
      }
    }
  } satisfies MainToWorker,
  "07-mutate-refused-unknown-frame": {
    "seq": 7,
    "protocol": 84,
    "kind": "mutate",
    "payload": {
      "op": "moveFrame",
      "args": {
        "frameId": "no-such-frame",
        "transform": [
          1,
          0,
          0,
          1,
          5,
          5
        ]
      }
    }
  } satisfies MainToWorker,
  "08-undo": {
    "seq": 8,
    "protocol": 84,
    "kind": "undo"
  } satisfies MainToWorker,
  "09-redo": {
    "seq": 9,
    "protocol": 84,
    "kind": "redo"
  } satisfies MainToWorker,
  "10-request-query": {
    "seq": 10,
    "protocol": 84,
    "kind": "requestQuery",
    "payload": {
      "selector": "frame"
    }
  } satisfies MainToWorker,
  "11-request-element-geometry": {
    "seq": 11,
    "protocol": 84,
    "kind": "requestElementGeometry",
    "payload": {
      "ids": [
        {
          "kind": "rectangle",
          "id": "u1"
        }
      ]
    }
  } satisfies MainToWorker,
  "12-request-layers": {
    "seq": 12,
    "protocol": 84,
    "kind": "requestLayers"
  } satisfies MainToWorker,
  "13-request-document-meta": {
    "seq": 13,
    "protocol": 84,
    "kind": "requestDocumentMeta"
  } satisfies MainToWorker,
  "14-request-undo-log": {
    "seq": 14,
    "protocol": 84,
    "kind": "requestUndoLog",
    "payload": {
      "limit": 10
    }
  } satisfies MainToWorker,
  "15-request-scene-tree": {
    "seq": 15,
    "protocol": 84,
    "kind": "requestSceneTree"
  } satisfies MainToWorker,
  "16-export-swatch-library": {
    "seq": 16,
    "protocol": 84,
    "kind": "exportSwatchLibrary",
    "payload": {}
  } satisfies MainToWorker,
  "17-export-pdf-begin": {
    "seq": 17,
    "protocol": 84,
    "kind": "exportPdfBegin",
    "payload": {
      "options": {}
    }
  } satisfies MainToWorker,
  "18-export-pdf-page": {
    "seq": 18,
    "protocol": 84,
    "kind": "exportPdfPage",
    "payload": {
      "session": 1
    }
  } satisfies MainToWorker,
  "19-export-pdf-finish": {
    "seq": 19,
    "protocol": 84,
    "kind": "exportPdfFinish",
    "payload": {
      "session": 1
    }
  } satisfies MainToWorker,
  "20-export-idml": {
    "seq": 20,
    "protocol": 84,
    "kind": "exportIdml",
    "payload": {}
  } satisfies MainToWorker,
  "21-export-paged": {
    "seq": 21,
    "protocol": 84,
    "kind": "exportPaged",
    "payload": {}
  } satisfies MainToWorker,
  "hand-export-paged-detached": {
    "seq": 103,
    "protocol": 84,
    "kind": "exportPaged",
    "payload": {}
  } satisfies MainToWorker,
  "hand-export-pdf-finish-detached": {
    "seq": 104,
    "protocol": 84,
    "kind": "exportPdfFinish",
    "payload": {
      "session": 1
    }
  } satisfies MainToWorker,
  "hand-mutation-applied-changed-ids": {
    "seq": 101,
    "protocol": 84,
    "kind": "mutate",
    "payload": {
      "op": "setElementProperty",
      "args": {
        "elementId": {
          "kind": "rectangle",
          "id": "u1"
        },
        "path": "frameOpacity",
        "value": {
          "type": "number",
          "value": 50
        }
      }
    }
  } satisfies MainToWorker,
  "hand-mutation-failed-non-finite": {
    "seq": 102,
    "protocol": 84,
    "kind": "mutate",
    "payload": {
      "op": "setElementProperty",
      "args": {
        "elementId": {
          "kind": "rectangle",
          "id": "u1"
        },
        "path": "frameBounds",
        "value": {
          "type": "bounds",
          "value": [
            10,
            1e+39,
            50,
            80
          ]
        }
      }
    }
  } satisfies MainToWorker,
};

export const REPLIES = {
  "01-hello": {
    "seq": 1,
    "protocol": 84,
    "kind": "ready",
    "payload": {
      "protocol": 84
    }
  } satisfies WorkerToMain,
  "02-new-blank-document": {
    "seq": 2,
    "protocol": 84,
    "kind": "documentLoaded",
    "payload": {
      "docId": "doc-2",
      "pageCount": 1,
      "pageIds": [
        "usp"
      ],
      "pageSizesPt": [
        [
          200,
          100
        ]
      ],
      "pageOriginsPt": [
        [
          0,
          0
        ]
      ],
      "stats": {
        "spreads": 1,
        "pages": 1,
        "frames": 0,
        "stories": 0,
        "paragraphs": 0,
        "runs": 0,
        "glyphs": 0,
        "lines": 0,
        "overset_stories": 0
      },
      "rulerGuides": []
    }
  } satisfies WorkerToMain,
  "03-mutate-insert-frame": {
    "seq": 3,
    "protocol": 84,
    "kind": "mutationApplied",
    "payload": {
      "clientSeq": 3,
      "appliedSeq": 1,
      "pageIds": [
        "usp"
      ],
      "cacheStats": {
        "hits": 0,
        "misses": 0,
        "len": 0,
        "capacity": 10000,
        "rebuildMs": 0,
        "opApplyMs": 0,
        "pages": 1,
        "paragraphs": 0,
        "rebuilds": 2,
        "appliedLogLen": 1
      },
      "createdId": {
        "kind": "rectangle",
        "id": "u1"
      },
      "minted": [],
      "pageStructureChanged": false,
      "pageSizesPt": null,
      "reflow": null
    }
  } satisfies WorkerToMain,
  "04-mutate-batch-minted": {
    "seq": 4,
    "protocol": 84,
    "kind": "mutationApplied",
    "payload": {
      "clientSeq": 4,
      "appliedSeq": 4,
      "pageIds": [
        "usp"
      ],
      "cacheStats": {
        "hits": 0,
        "misses": 0,
        "len": 0,
        "capacity": 10000,
        "rebuildMs": 2,
        "opApplyMs": 0,
        "pages": 1,
        "paragraphs": 1,
        "rebuilds": 3,
        "appliedLogLen": 2
      },
      "createdId": {
        "kind": "textFrame",
        "id": "u2"
      },
      "minted": [
        {
          "handle": "t",
          "element": {
            "kind": "textFrame",
            "id": "u2"
          },
          "storyId": "Story/u0"
        }
      ],
      "pageStructureChanged": false,
      "pageSizesPt": null,
      "reflow": null
    }
  } satisfies WorkerToMain,
  "05-mutate-set-element-property": {
    "seq": 5,
    "protocol": 84,
    "kind": "mutationApplied",
    "payload": {
      "clientSeq": 5,
      "appliedSeq": 5,
      "pageIds": [
        "usp"
      ],
      "cacheStats": {
        "hits": 0,
        "misses": 0,
        "len": 0,
        "capacity": 10000,
        "rebuildMs": 1,
        "opApplyMs": 0,
        "pages": 1,
        "paragraphs": 1,
        "rebuilds": 4,
        "appliedLogLen": 3
      },
      "createdId": null,
      "minted": [],
      "pageStructureChanged": false,
      "pageSizesPt": null,
      "reflow": null
    }
  } satisfies WorkerToMain,
  "06-mutate-move-frame": {
    "seq": 6,
    "protocol": 84,
    "kind": "mutationApplied",
    "payload": {
      "clientSeq": 6,
      "appliedSeq": 6,
      "pageIds": [
        "usp"
      ],
      "cacheStats": {
        "hits": 0,
        "misses": 0,
        "len": 0,
        "capacity": 10000,
        "rebuildMs": 1,
        "opApplyMs": 1,
        "pages": 1,
        "paragraphs": 1,
        "rebuilds": 5,
        "appliedLogLen": 4
      },
      "createdId": null,
      "minted": [],
      "pageStructureChanged": false,
      "pageSizesPt": null,
      "reflow": null
    }
  } satisfies WorkerToMain,
  "07-mutate-refused-unknown-frame": {
    "seq": 7,
    "protocol": 84,
    "kind": "mutationFailed",
    "payload": {
      "error": {
        "kind": "notFound",
        "details": {
          "what": "no-such-frame"
        }
      }
    }
  } satisfies WorkerToMain,
  "08-undo": {
    "seq": 8,
    "protocol": 84,
    "kind": "undoApplied",
    "payload": {
      "undoneSeq": 6,
      "appliedSeq": 7,
      "pageIds": [
        "usp"
      ],
      "cacheStats": {
        "hits": 0,
        "misses": 0,
        "len": 0,
        "capacity": 10000,
        "rebuildMs": 0,
        "opApplyMs": 0,
        "pages": 1,
        "paragraphs": 1,
        "rebuilds": 6,
        "appliedLogLen": 3
      },
      "pageStructureChanged": false,
      "pageSizesPt": null
    }
  } satisfies WorkerToMain,
  "09-redo": {
    "seq": 9,
    "protocol": 84,
    "kind": "redoApplied",
    "payload": {
      "redoneSeq": 6,
      "appliedSeq": 8,
      "pageIds": [
        "usp"
      ],
      "cacheStats": {
        "hits": 0,
        "misses": 0,
        "len": 0,
        "capacity": 10000,
        "rebuildMs": 1,
        "opApplyMs": 0,
        "pages": 1,
        "paragraphs": 1,
        "rebuilds": 7,
        "appliedLogLen": 4
      },
      "pageStructureChanged": false,
      "pageSizesPt": null
    }
  } satisfies WorkerToMain,
  "10-request-query": {
    "seq": 10,
    "protocol": 84,
    "kind": "queryResult",
    "payload": {
      "addresses": [
        "rectangle:u1",
        "textFrame:u2"
      ],
      "error": null
    }
  } satisfies WorkerToMain,
  "11-request-element-geometry": {
    "seq": 11,
    "protocol": 84,
    "kind": "elementGeometry",
    "payload": {
      "items": [
        {
          "id": {
            "kind": "rectangle",
            "id": "u1"
          },
          "pageId": "usp",
          "spreadId": "us",
          "bounds": [
            10,
            10,
            50,
            80
          ],
          "itemTransform": [
            1,
            0,
            0,
            1,
            5,
            5
          ],
          "pageOrigin": [
            0,
            0
          ],
          "hasImage": false
        }
      ]
    }
  } satisfies WorkerToMain,
  "12-request-layers": {
    "seq": 12,
    "protocol": 84,
    "kind": "layers",
    "payload": {
      "items": []
    }
  } satisfies WorkerToMain,
  "13-request-document-meta": {
    "seq": 13,
    "protocol": 84,
    "kind": "documentMetaReply",
    "payload": {
      "meta": {
        "pageCount": 1,
        "activePage": null,
        "units": "",
        "colorMode": "",
        "documentName": "",
        "dirty": true,
        "defaultFillColor": null,
        "defaultStrokeColor": null,
        "defaultStrokeWeight": null,
        "cmykProfileName": null,
        "cmykProfileActive": false,
        "rgbPolicy": null,
        "renderingIntent": "RelativeColorimetric",
        "blackPointCompensation": true,
        "proofProfileName": null,
        "proofSimulatePaperWhite": null,
        "useStandardLabForSpots": false,
        "facingPages": false,
        "baselineGridStart": null,
        "baselineGridDivision": null,
        "baselineGridShown": null,
        "baselineGridRelativeTo": null,
        "baselineGridColor": null,
        "pluginMetadata": []
      }
    }
  } satisfies WorkerToMain,
  "14-request-undo-log": {
    "seq": 14,
    "protocol": 84,
    "kind": "undoLog",
    "payload": {
      "undo": [
        {
          "appliedSeq": 1,
          "label": "Insert frame",
          "key": "insertFrame"
        },
        {
          "appliedSeq": 4,
          "label": "Multiple changes",
          "key": "batch"
        },
        {
          "appliedSeq": 5,
          "label": "Change opacity",
          "key": "set:frame.opacity"
        },
        {
          "appliedSeq": 6,
          "label": "Move",
          "key": "moveFrame"
        }
      ],
      "redo": [],
      "undoLen": 4,
      "redoLen": 0,
      "depth": 10000,
      "evicted": 0
    }
  } satisfies WorkerToMain,
  "15-request-scene-tree": {
    "seq": 15,
    "protocol": 84,
    "kind": "sceneTree",
    "payload": {
      "roots": [
        {
          "id": null,
          "kind": "Spread",
          "label": "Spread us",
          "children": [
            {
              "id": null,
              "kind": "Page",
              "label": "1",
              "children": [
                {
                  "id": {
                    "kind": "rectangle",
                    "id": "u1"
                  },
                  "kind": "Rectangle",
                  "label": "Rectangle u1",
                  "children": [],
                  "pluginMetadata": []
                },
                {
                  "id": {
                    "kind": "textFrame",
                    "id": "u2"
                  },
                  "kind": "TextFrame",
                  "label": "TextFrame u2",
                  "children": [],
                  "pluginMetadata": []
                }
              ]
            }
          ]
        }
      ]
    }
  } satisfies WorkerToMain,
  "16-export-swatch-library": {
    "seq": 16,
    "protocol": 84,
    "kind": "swatchLibraryExported",
    "payload": {
      "aseBytes": [
        65,
        83,
        69,
        70,
        0,
        1,
        0,
        0,
        0,
        0,
        0,
        0
      ]
    }
  } satisfies WorkerToMain,
  "17-export-pdf-begin": {
    "seq": 17,
    "protocol": 84,
    "kind": "exportPdfBegun",
    "payload": {
      "session": 1,
      "pageCount": 1
    }
  } satisfies WorkerToMain,
  "18-export-pdf-page": {
    "seq": 18,
    "protocol": 84,
    "kind": "exportPdfProgress",
    "payload": {
      "session": 1,
      "done": 1,
      "total": 1
    }
  } satisfies WorkerToMain,
  "19-export-pdf-finish": {
    "seq": 19,
    "protocol": 84,
    "kind": "pdfExported",
    "payload": {
      "pdfBytes": [
        37,
        80,
        68,
        70,
        45,
        49,
        46,
        55,
        10,
        37,
        128,
        128,
        128,
        128,
        10,
        10
      ],
      "diagnostics": [],
      "findings": []
    }
  } satisfies WorkerToMain,
  "20-export-idml": {
    "seq": 20,
    "protocol": 84,
    "kind": "idmlExported",
    "payload": {
      "idmlBytes": [
        80,
        75,
        3,
        4,
        10,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        33,
        0,
        203,
        118
      ],
      "lost": [],
      "links": []
    }
  } satisfies WorkerToMain,
  "21-export-paged": {
    "seq": 21,
    "protocol": 84,
    "kind": "pagedExported",
    "payload": {
      "bytes": [
        80,
        75,
        3,
        4,
        10,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        33,
        0,
        203,
        118
      ]
    }
  } satisfies WorkerToMain,
  "hand-export-paged-detached": {
    "seq": 103,
    "protocol": 84,
    "kind": "pagedExported",
    "payload": {
      "bytes": []
    },
    "detached": {
      "field": "bytes",
      "len": 6612
    }
  } satisfies DetachedReply,
  "hand-export-pdf-finish-detached": {
    "seq": 104,
    "protocol": 84,
    "kind": "pdfExported",
    "payload": {
      "pdfBytes": [],
      "diagnostics": [],
      "findings": []
    },
    "detached": {
      "field": "pdfBytes",
      "len": 740
    }
  } satisfies DetachedReply,
  "hand-mutation-applied-changed-ids": {
    "seq": 101,
    "protocol": 84,
    "kind": "mutationApplied",
    "payload": {
      "clientSeq": 101,
      "appliedSeq": 5,
      "pageIds": [
        "usp"
      ],
      "cacheStats": {
        "hits": 0,
        "misses": 0,
        "len": 0,
        "capacity": 10000,
        "rebuildMs": 1,
        "opApplyMs": 0,
        "pages": 1,
        "paragraphs": 1,
        "rebuilds": 4,
        "appliedLogLen": 3
      },
      "createdId": null,
      "minted": [],
      "changedIds": [
        {
          "kind": "rectangle",
          "id": "u1"
        }
      ],
      "pageStructureChanged": false,
      "pageSizesPt": null,
      "reflow": null
    }
  } satisfies WorkerToMain,
  "hand-mutation-failed-non-finite": {
    "seq": 102,
    "protocol": 84,
    "kind": "mutationFailed",
    "payload": {
      "error": {
        "kind": "nonFinite",
        "details": {
          "field": "value"
        }
      }
    }
  } satisfies WorkerToMain,
};
