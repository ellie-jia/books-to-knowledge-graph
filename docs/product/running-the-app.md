# Running the web app

From the repository root, start the development web app with:

```fish
npm run dev --workspace @bkg/web
```

Open the address printed by Vite (normally `http://127.0.0.1:5173`). A multi-book
Collection opens at its overview route:

```text
/collections/<routeKey>
```

The canonical single-book map route is:

```text
/collections/<routeKey>/books/<bookKey>
```

The Book Map uses query state for reading position:

- `theme=<themeKey>` selects a curated theme; without it, the first theme is shown.
- `chapter=<chapterKey>` expands one valid outline chapter. Closing the row removes only
  `chapter`.
- `node=<nodeId>` opens the full node detail surface. Closing it removes only `node`.
- Invalid `theme`, `chapter`, or `node` values are removed with a replace navigation. The
  legacy `view=graph` parameter is also removed while unrelated query parameters are kept.

On viewports at least `48rem`, node details are a non-modal right rail: the page remains
interactive and there is no backdrop or body scroll lock. Below `48rem`, the same details
surface becomes a modal bottom sheet with focus containment and focus restoration on close.
The `51.9375rem` breakpoint only controls shell density; it does not change node-detail
placement.

The Book Map is a reading list organized by authored themes and chapter coverage. It has no
graph/cards toggle; full graph exploration remains a separate Explore surface.
