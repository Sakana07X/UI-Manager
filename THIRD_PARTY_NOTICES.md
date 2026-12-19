# Third-party notices: UI-Manager Core icons

These notices cover the selected icon paths in the four Phase 1 indexes, not every package in the development toolchain. Keep the relevant notices with redistributed icon paths. The icon archive and license snapshot may be different packages; both are identified below and pinned in their public indexes. The four index and license digests are recorded in registry/public-icons.lock.json. The desktop also includes MIT adaptations of ten original UI Moments controls by 观默 (Guanmo) and twelve Uiverse Galaxy widgets. See the [widget notices](apps/desktop/src/components/upstream/widgets/NOTICES.txt) for each author, revision, source file and both licenses.

## heroicons

- Author: Tailwind Labs, Inc.
- Project: https://github.com/tailwindlabs/heroicons
- Icon archive: @iconify-json/heroicons@1.2.3 (https://registry.npmjs.org/@iconify-json/heroicons/-/heroicons-1.2.3.tgz)
- License: MIT
- License source: @heroicons/react@2.2.0/LICENSE (https://registry.npmjs.org/@heroicons/react/-/react-2.2.0.tgz)
- Snapshot: registry/core/shared/icons/licenses/heroicons.txt
- Included: magnifying-glass, plus, x-mark, check, arrow-left, chevron-right, bars-3, pencil, trash, arrow-up, arrow-down, chevron-up, chevron-down, cog-6-tooth, home, user, user-group, document-duplicate, clipboard, archive-box, arrow-down-tray, arrow-up-tray, share, link, arrow-top-right-on-square, arrow-path, funnel, arrows-up-down, lock-closed, lock-open, eye, eye-slash, bell, envelope, chat-bubble-left, calendar, clock, folder, document, code-bracket, command-line, arrow-trending-up, cloud, squares-2x2, list-bullet, view-columns, square-3-stack-3d, sun, moon, star, heart, tag, bookmark, information-circle, exclamation-triangle, x-circle, question-mark-circle, chart-bar, map-pin, photo
- Changes: Selected sixty icons from icons.json and normalized path styling into set metadata. Combined paths using absolute starting points for subsequent subpaths.

```text
MIT License

Copyright (c) Tailwind Labs, Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## lucide-icons

- Author: Lucide Icons and Contributors; Cole Bemis (Feather)
- Project: https://github.com/lucide-icons/lucide
- Icon archive: @iconify-json/lucide@1.2.166 (https://registry.npmjs.org/@iconify-json/lucide/-/lucide-1.2.166.tgz)
- License: ISC AND MIT
- License source: lucide@1.91.0/LICENSE (https://registry.npmjs.org/lucide/-/lucide-1.91.0.tgz)
- Snapshot: registry/core/shared/icons/licenses/lucide.txt
- Included: search, plus, x, check, arrow-left, chevron-right, menu, pencil, trash-2, arrow-up, arrow-down, chevron-up, chevron-down, settings, house, user, users, copy, clipboard, archive, download, upload, share-2, link, external-link, refresh-cw, funnel, arrow-up-down, lock, lock-open, eye, eye-off, bell, mail, message-square, calendar, clock, folder, file, code, terminal, trending-up, cloud, layout-grid, list, columns-3, layers, sun, moon, star, heart, tag, bookmark, info, triangle-exclamation-point, circle-x, circle-question-mark, chart-column, map-pin, image
- Changes: Selected sixty icons from icons.json and normalized path styling into set metadata. Resolved trash-2 from trash. Combined subpaths and converted circles and rounded rectangles to equivalent path arcs.

```text
ISC License

Copyright (c) 2026 Lucide Icons and Contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

---

The following Lucide icons are derived from the Feather project:

airplay, alert-circle, alert-octagon, alert-triangle, aperture, arrow-down-circle, arrow-down-left, arrow-down-right, arrow-down, arrow-left-circle, arrow-left, arrow-right-circle, arrow-right, arrow-up-circle, arrow-up-left, arrow-up-right, arrow-up, at-sign, calendar, cast, check, chevron-down, chevron-left, chevron-right, chevron-up, chevrons-down, chevrons-left, chevrons-right, chevrons-up, circle, clipboard, clock, code, columns, command, compass, corner-down-left, corner-down-right, corner-left-down, corner-left-up, corner-right-down, corner-right-up, corner-up-left, corner-up-right, crosshair, database, divide-circle, divide-square, dollar-sign, download, external-link, feather, frown, hash, headphones, help-circle, info, italic, key, layout, life-buoy, link-2, link, loader, lock, log-in, log-out, maximize, meh, minimize, minimize-2, minus-circle, minus-square, minus, monitor, moon, more-horizontal, more-vertical, move, music, navigation-2, navigation, octagon, pause-circle, percent, plus-circle, plus-square, plus, power, radio, rss, search, server, share, shopping-bag, sidebar, smartphone, smile, square, table-2, tablet, target, terminal, trash-2, trash, triangle, tv, type, upload, x-circle, x-octagon, x-square, x, zoom-in, zoom-out

The MIT License (MIT) (for the icons listed above)

Copyright (c) 2013-present Cole Bemis

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## phosphor-icons

- Author: Phosphor Icons
- Project: https://github.com/phosphor-icons/core
- Icon archive: @iconify-json/ph@1.2.2 (https://registry.npmjs.org/@iconify-json/ph/-/ph-1.2.2.tgz)
- License: MIT
- License source: @phosphor-icons/core@2.1.1/LICENSE (https://registry.npmjs.org/@phosphor-icons/core/-/core-2.1.1.tgz)
- Snapshot: registry/core/shared/icons/licenses/ph.txt
- Included: magnifying-glass, plus, x, check, arrow-left, caret-right, list, pencil-simple, trash, arrow-up, arrow-down, caret-up, caret-down, gear, house, user, users, copy, clipboard, archive, download, upload, share-network, link, arrow-square-out, arrows-clockwise, funnel, arrows-down-up, lock, lock-open, eye, eye-slash, bell, envelope, chat, calendar, clock, folder, file, code, terminal, trend-up, cloud, squares-four, list-bullets, columns, stack, sun, moon, star, heart, tag, bookmark, info, warning, x-circle, question, chart-bar, map-pin, image
- Changes: Selected sixty icons from icons.json and normalized path styling into set metadata.

```text
MIT License

Copyright (c) 2023 Phosphor Icons

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## tabler-icons

- Author: Paweł Kuna
- Project: https://github.com/tabler/tabler-icons
- Icon archive: @iconify-json/tabler@1.2.51 (https://registry.npmjs.org/@iconify-json/tabler/-/tabler-1.2.51.tgz)
- License: MIT
- License source: @tabler/icons@3.58.0/LICENSE (https://registry.npmjs.org/@tabler/icons/-/icons-3.58.0.tgz)
- Snapshot: registry/core/shared/icons/licenses/tabler.txt
- Included: search, plus, x, check, arrow-left, chevron-right, menu, pencil, trash, arrow-up, arrow-down, chevron-up, chevron-down, settings, home, user, users, copy, clipboard, archive, download, upload, share, link, external-link, refresh, filter, arrows-sort, lock, lock-open, eye, eye-off, bell, mail, message, calendar, clock, folder, file, code, terminal, trending-up, cloud, layout-grid, list, columns, stack-2, sun, moon, star, heart, tag, bookmark, info-circle, alert-triangle, circle-x, help, chart-bar, map-pin, photo
- Changes: Selected sixty icons from icons.json and normalized path styling into set metadata. Combined paths using absolute starting points for subsequent subpaths.

```text
MIT License

Copyright (c) 2020-2026 Paweł Kuna

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
