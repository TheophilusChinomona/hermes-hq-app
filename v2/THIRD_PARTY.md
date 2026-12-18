# Source acknowledgements

HQ Bot reuses local Hermes and HQ code under the MIT license.

* Terminal includes the unmodified regular and bold Hack Nerd Font Mono faces from Nerd Fonts 3.5.1, as distributed by Hermes HQ. The [font notices](src/components/terminal/fonts/LICENSE.txt) are included in packaged copies.

* `vendor/hermes` contains the gateway client, generated wire contract, and runtime dependencies from Nous Research Hermes Agent, `apps/shared/src`, revision `0d1146454c1f98757ec420f14ab480c29dc8367e`. The accompanying license is in that directory. The gateway adapter retains the explicit omit_messages flag for paged history.
* `src/hq` contains the existing HQ app's bot identity, status, pinned ordering, and preview helpers from `hermes-ios` at `74e6eba4a8f743e775761e6aa0ade58c76fb2e61`. The preview helper has been adapted to remove a renderer dependency. The accompanying license is in that directory.
* `src/hq/heads` adapts HQ’s MIT-licensed face records, editor vocabulary and SVG artwork from `hermes-ios` at `925d86b9a1a752b711705613c2b281c877eca4ed`. The accompanying notice is in `src/hq/LICENSE`. The Mac client also supports the native Matrix theme and current palette.
* The embedded Hermes terminal uses xterm.js (`@xterm/xterm` 6.0.0 and `@xterm/addon-fit` 0.11.0) under the MIT license. The packaged notices include both licenses.
* Inter is distributed under the SIL Open Font License. The npm dependency supplies its license. Icons come from Lucide.
* [noVNC](https://github.com/novnc/noVNC) 1.7.0 supplies the screen viewer under the [Mozilla Public License 2.0](https://www.mozilla.org/MPL/2.0/). The app uses the library without modifying its source files. The package includes the original module source and upstream licenses in `novnc-source` inside `Contents/Resources/app.asar`. To inspect the same sources in a checkout, install the locked dependencies and open `node_modules/@novnc/novnc`.
* The desktop visual reference was inspected locally. All components, shapes, icon artwork, and styles specific to the new interface are implemented independently. No Grok executable, bundled asset, or account data is required.

Brand marks for identifying integrations are bundled through React Icons. The original app and service names and marks belong to their respective owners.

* [Simple Icons](https://simpleicons.org/) is distributed under [CC0](https://creativecommons.org/publicdomain/zero/1.0/).
* [Font Awesome Free](https://fontawesome.com/) by Fonticons, Inc. provides the Slack, Drive and solid project glyphs under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). They are scaled and colored in the interface.
* [Flat Color Icons](https://github.com/icons8/flat-color-icons) by Icons8 provides a calendar glyph under the MIT license. Copyright Icons8.
* Packaging includes third-party notices for the renderer dependencies, the two MIT-licensed source directories, and Electron's own notices.

## Model provider marks

The SVGs in `assets/providers` are [LobeHub Icons](https://github.com/lobehub/lobe-icons) from Hermes HQ’s provider collection. Each mark identifies the service providing a chat model. The marks belong to their respective owners.

MIT License

Copyright (c) 2023 LobeHub

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## Native workspace and simulator preview

The optional Mac companion and iOS simulator target are built from the public Hermes HQ source tree at revision `96104dafcd1227c34a49a52be01d16fe55af7d4c` (GNU General Public License version 3). Each carries the upstream license as `HQ-LICENSE.txt`. The local build script uses a clean Git archive and overlays the Mac route handler and separate bundle settings. The iPhone build applies [local Swift overlays](native/) for navigation, Sessions, Bot Info, faces and model controls to the temporary source tree. The native process and Electron application communicate through an allowlisted destination URL. The source repository, pinned revision, [build script](scripts/workspace.py), [Swift changes](native/WorkspaceRoute.swift), [catalog](native/places.json) and [instructions](docs/hq-0.5.md#reproduce-the-builds) describe the local build. These are development artifacts. Review upstream source, license, trademark, dependency notices and distribution requirements before sharing a package.
