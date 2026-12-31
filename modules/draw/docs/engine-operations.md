# What a command of paged.draw is made of

Every command, and who does the work ([ADR 379](adr/379-a-command-is-an-engine-operation.md)):

- **an operation's name**: the command sends that one engine operation. The command line, scripts,
  MCP, jobs and `/run` have the operation too, and run the command by its own id
  ([ADR 384](adr/384-drawing-without-the-editor.md)).
- **editor**: it opens a panel, turns something on for the screen, or changes the selection. It
  changes no document.
- **module**: it works here, and says why.

The tools and object kinds are below the commands.

## Paths

| Command                                                            | Where the work is done                     |                                  |
| ------------------------------------------------------------------ | ------------------------------------------ | -------------------------------- |
| `reversePathDirection`                                             | `reversePath`                              |                                  |
| `averageEndpoints`                                                 | `averageEndpoints`                         |                                  |
| `joinEndpoints`                                                    | `joinPaths`                                |                                  |
| `closePath`                                                        | `closePath`                                |                                  |
| `makeCompoundPath`                                                 | `makeCompoundPath`                         |                                  |
| `releaseCompoundPath`                                              | `releaseCompoundPath`                      |                                  |
| `createOutlines`                                                   | `createOutlines`                           |                                  |
| `knife`                                                            | `cutPathsAlong`                            |                                  |
| `scissorsAt`                                                       | `cutPathAt`                                |                                  |
| `pathErase`                                                        | `erasePathsAlong`                          |                                  |
| `joinScrub`                                                        | `joinPathsAlong`                           |                                  |
| `shapeBuild`                                                       | `buildShapes`                              |                                  |
| `reshapeAt`                                                        | `reshapePath`                              |                                  |
| `shaperStroke`                                                     | `insertPath`, `insertFrame`, `buildShapes` | the editor recognises the stroke |
| `outlineStroke`, `offsetPath`, `simplifyPath`                      | the operation of its name                  |                                  |
| `outlineStrokeOptions`, `offsetPathOptions`, `simplifyPathOptions` | editor                                     | opens Path Options               |
| `expandAppearance`                                                 | `expandAppearance`                         |                                  |
| `attachTextToPath`, `detachTextFromPath`                           | the operation of its name                  |                                  |

## Shapes, gradients and brushes

| Command                                                                                      | Where the work is done               |                                     |
| -------------------------------------------------------------------------------------------- | ------------------------------------ | ----------------------------------- |
| `insertArc`, `insertSpiral`, `insertRectGrid`, `insertPolarGrid`, `insertFlare`              | the operation of its name            |                                     |
| `insertArcOptions`, `insertSpiralOptions`, `insertRectGridOptions`, `insertPolarGridOptions` | editor                               | opens the shape's options           |
| `insertFlareOptions`                                                                         | editor                               | opens the Flare options             |
| `fillGradientLinear`, `fillGradientRadial`                                                   | `createGradient` and the fill        | the ramp is a default, not a rule   |
| `applyBrush`, `removeBrush`, `applyWidthProfile`                                             | the operation of its name            |                                     |
| `brushOptions`                                                                               | `applyBrush`                         | without settings it opens the panel |
| `newBrush`                                                                                   | `saveBrush`                          |                                     |
| `widthProfile`                                                                               | the property `outlineStrokeVariable` |                                     |
| `brushes`                                                                                    | editor                               | opens a panel                       |

## Distortion and perspective

| Command                                                                                                                                                                                    | Where the work is done    |                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------- | -------------------------------------------- |
| `liquifyStroke`                                                                                                                                                                            | `liquifyPaths`            |                                              |
| `puppetWarp`                                                                                                                                                                               | the operation of its name |                                              |
| `puppetWarpTool`, `envelopeMeshTool`                                                                                                                                                       | editor                    | picks a tool                                 |
| `envelopeMakeWithWarp`, `envelopeMakeWithMesh`, `envelopeMakeWithTopObject`                                                                                                                | `makeEnvelope`            | with `warp`, `mesh` or `topObject`           |
| `envelopeEditContents`                                                                                                                                                                     | editor                    | selects the items and picks Direct Selection |
| `envelopeExpand`                                                                                                                                                                           | `expandEnvelope`          |                                              |
| `perspectiveShowGrid`, `perspectiveHideGrid`, `perspectiveLockGrid`, `perspectiveUnlockGrid`, `perspectiveOnePoint`, `perspectiveTwoPoint`, `perspectiveThreePoint`, `perspectiveSetPlane` | `setPerspectiveGrid`      | saved with the document, no undo step        |
| `attachToPerspective`                                                                                                                                                                      | `putOnPerspective`        |                                              |
| `releaseFromPerspective`, `moveOnPerspective`, `drawOnPerspective`                                                                                                                         | the operation of its name |                                              |

## Recipes

| Command                                                                                                                                                    | Where the work is done    |                                                  |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- | ------------------------------------------------ |
| `makePatternFromSelection`                                                                                                                                 | `makePattern`             |                                                  |
| `editPatternField`, `updateRepeat`, `updateBlend`, `replaceBlendSpine`, `reverseBlendSpine`, `reverseBlendFrontToBack`, `updateObjectsOnPath`              | `updateRecipe`            | with the settings the command names              |
| `deletePatternTiles`, `releasePatternField`, `expandRepeat`, `releaseRepeat`, `expandBlend`, `releaseBlend`, `expandObjectsOnPath`, `releaseObjectsOnPath` | `releaseRecipe`           | `keepArtwork` keeps what the recipe made         |
| `savePatternSwatch`                                                                                                                                        | `savePatternSwatch`       |                                                  |
| `makeRadialRepeat`, `makeGridRepeat`, `makeMirrorRepeat`                                                                                                   | `makeRepeat`              |                                                  |
| `blendSelected`                                                                                                                                            | `makeBlend`               |                                                  |
| `makeObjectsOnPath`                                                                                                                                        | `putObjectsOnPath`        |                                                  |
| `makeLivePaintGroup`                                                                                                                                       | `makeLivePaint`           |                                                  |
| `fillLivePaintFace`, `deleteLivePaintFace`, `paintLivePaintEdge`                                                                                           | `paintLivePaint`          |                                                  |
| `closeLivePaintGap`                                                                                                                                        | the operation of its name |                                                  |
| `regenerateLivePaint`, `setLivePaintGapSize`                                                                                                               | `updateRecipe`            |                                                  |
| `releaseLivePaint`                                                                                                                                         | `releaseRecipe`           |                                                  |
| `updateLinkedRecipes`                                                                                                                                      | `updateRecipes`           |                                                  |
| `openRecipeOptions`                                                                                                                                        | editor                    | selects the sources and opens the recipe's panel |
| `selectPatternTiles`, `selectRepeatInstances`, `selectBlendObjects`, `selectObjectsOnPath`, `selectLivePaintFaces`                                         | editor                    | changes the selection                            |

## Styles, symbols and colour

| Command                                                                                                                                                                           | Where the work is done                   |                                     |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- | ----------------------------------- |
| `saveGraphicStyle`, `applyGraphicStyle`, `redefineGraphicStyle`, `breakGraphicStyleLink`, `renameGraphicStyle`, `deleteGraphicStyle`, `importGraphicStyles`, `mergeGraphicStyles` | the operation of its name                |                                     |
| `exportGraphicStyles`                                                                                                                                                             | the lookup `graphicStyles`               | the editor saves the file           |
| `defineSymbol`                                                                                                                                                                    | `createSymbol`                           |                                     |
| `placeSymbolInstance`, `redefineSymbol`, `breakSymbolLink`, `deleteSymbol`                                                                                                        | the operation of its name                |                                     |
| `resetSymbolTransform`, `renameSymbol`                                                                                                                                            | a property of the instance or the symbol |                                     |
| `replaceSymbol`                                                                                                                                                                   | the operation of its name                |                                     |
| `symbolOptions`                                                                                                                                                                   | `redefineSymbol`                         | without settings it opens the panel |
| `recolorArtwork`                                                                                                                                                                  | the operation of its name                |                                     |
| `recolorArtworkOptions`                                                                                                                                                           | editor                                   | opens a panel                       |

## Pictures

| Command                                           | Where the work is done |                                                      |
| ------------------------------------------------- | ---------------------- | ---------------------------------------------------- |
| `rasterize`                                       | `replaceWithPicture`   | the surface draws the picture                        |
| `rasterizeOptions`                                | editor                 | opens a panel                                        |
| `imageTrace`, `retraceImage`                      | `traceImage`           | the editor traces in a worker and hands the paths in |
| `imageTraceOptions`                               | editor                 | opens a panel                                        |
| `textToVector`, `generativeRecolor`               | module                 | asks a model, then places what it answers            |
| `textToVectorOptions`, `generativeRecolorOptions` | editor                 | opens a panel                                        |

## Selection

| Command                                                                                                                                                                                                                       | Where the work is done |                       |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- | --------------------- |
| `selectSameFill`, `selectSameStroke`, `selectSameStrokeWeight`, `selectSameOpacity`, `selectSameBlendMode`, `selectSameAppearance`, `selectSameGraphicStyle`, `selectSameSymbolInstance`, `selectSameShapeKind`, `globalEdit` | editor                 | changes the selection |
| `selectSameStrokeWeightOptions`                                                                                                                                                                                               | editor                 | opens its options     |

## Tools

A tool keeps the gesture, its preview and its cursor, and sends what the command of the same work
sends.

| Tool                                                                                      | What a finished gesture sends                                                      |
| ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Add, Delete, Convert Anchor, Curvature                                                    | `pathPointInsert`, `pathPointRemove`, `pathPointSet`, `pathPointCurveType`         |
| Knife, Path Eraser, Join, Reshape, Shape Builder                                          | the operation of the command                                                       |
| Shaper                                                                                    | `insertPath` or `insertFrame` for a recognised shape, `buildShapes` for a scribble |
| Type on a Path                                                                            | `attachTextToPath`                                                                 |
| Lasso Select                                                                              | nothing: it changes the selection                                                  |
| Width                                                                                     | `applyWidthProfile`                                                                |
| Paintbrush, Blob Brush, Eraser Brush                                                      | `paintStroke`, `paintStroke` with `uniteWith`, `eraseStroke`                       |
| Warp, Twirl, Pucker, Bloat, Scallop, Crystallize, Wrinkle                                 | `liquifyPaths`                                                                     |
| Puppet Warp                                                                               | `puppetWarp`                                                                       |
| Envelope Mesh                                                                             | the item's effect stack, with the point moved                                      |
| Live Paint Bucket, Live Paint Select, Repeat, Perspective Grid, Perspective Select, Flare | as their commands                                                                  |
| Symbol Sprayer                                                                            | `spraySymbol`; with Alt `brushSymbols`                                             |
| Symbol Shifter, Scruncher, Sizer, Spinner, Stainer, Screener                              | `brushSymbols`                                                                     |
| Nine-Slice                                                                                | `redefineSymbol` with the guides                                                   |

## Object kinds

`path`, `appearance` and `symbol` read and write what the engine keeps. `repeat`, `pattern`, `blend`,
`objectsOnPath` and `livePaint` read the lookup `recipes` and write with `updateRecipe`. `appearance`
reads the lookup `appearances` and writes with `setAppearance`, `graphicStyle` reads the lookup
`graphicStyles` and writes with the operations of the commands.
