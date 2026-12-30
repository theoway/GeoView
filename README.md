# GeoView

Desktop mapping tool: loads locations from an Excel file and shows each one as a 3D bar or a bubble on a map.

Electron, React, MapLibre and deck.gl. Needs Node 22.12 or newer.

## Run

```
npm install
npm run sample      # writes samples/sample_100k.xlsx (add "-- 500000" for another size)
npm run dev         # then: Import Excel… and pick the sample
```

`npm test` runs the unit tests, `npm run typecheck` the type check, and `npm run build` then `npm start` the production build.

## Where things are

| Path | What |
| --- | --- |
| `src/main` | Window, menu, file dialogs, storage, and the Excel import (runs in a worker thread) |
| `src/preload` | The only bridge between the window and the PC |
| `src/shared/types.ts` | Data types and the list of required Excel headers |
| `src/renderer/src/store.ts` | The open map: editing, saving, opening, importing |
| `src/renderer/src/dataset.ts` | Filters |
| `src/renderer/src/map` | Base map, bars and bubbles, labels, export |
| `src/renderer/src/components` | The screens |

## Data

Saved maps and imported data are stored in the user's profile folder (`%APPDATA%\GeoView` on Windows,
`~/Library/Application Support/GeoView` on a Mac): `maps/` has one file per map, `datasets/` one folder per
imported Excel file. Nothing is sent online; the window can only reach the map tile servers, and the app itself
only GitHub, to look for updates.

## Map sources

Both are set in `src/renderer/src/map/style.json`. When changing one, also update `TILE_HOSTS` in
`src/main/index.ts` and the credits in `src/renderer/src/map/credits.ts`.

- **Map:** OpenStreetMap data served by [OpenFreeMap](https://openfreemap.org), free and without an account.
- **Satellite:** Google satellite tiles, unofficial. Google's terms do not allow this use and Google may block it at any time.