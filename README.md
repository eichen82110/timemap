# Time Map

A map of where you are, as it looked on a date you choose. Pick a year (or an exact day) and the map redraws with the buildings, streets, railways, forests and borders that existed then.

## Run it

It's a static site with no build step.

```bash
cd timemap
python3 -m http.server 8000
# open http://localhost:8000
```

Location only works on `https://` or `localhost`. To test location on your phone, deploy to any static host (GitHub Pages, Netlify, Cloudflare Pages) or use a tunnel such as `npx localtunnel --port 8000`.

## What it does

- **Your location**: on first open it asks for your location and centres the map there, with a blue dot that follows you. The arrow button re-centres.
- **Time sheet**: shows the year in large type. Change it with the slider (1600 to today), the ‹ › buttons, the era chips, or by typing a year. Tap the calendar to pick an exact day.
- **Play**: steps forward through time so you can watch a place grow.
- **Tap anything** on the map to see its name and when it existed (for example "1854 – 1962").
- **Map styles**: Vintage, Clean and Railways.
- **Today’s map on top**: fades in a modern OpenStreetMap layer so you can compare then and now.
- **Search** for any place, and **share** a link that opens at the same place and date (`#map=zoom/lat/lng&date=1900`).
- Keyboard: `[` and `]` step back and forward one year.

## Where the history comes from

All historical features come from [OpenHistoricalMap](https://www.openhistoricalmap.org/) (OHM), a volunteer project like OpenStreetMap where every feature has a `start_date` and `end_date`. The app loads OHM's vector tiles and styles and filters each layer to the chosen date. The filter logic is MapLibre's global-state feature together with OHM's [`maplibre-gl-dates`](https://github.com/OpenHistoricalMap/maplibre-gl-dates) plugin, vendored in `lib/`.

Coverage depends on what volunteers have mapped. Some cities have detailed building-by-building history; elsewhere you may see only roads, borders or nothing. Anyone can add data at openhistoricalmap.org/edit.

## Files

| File | Purpose |
|---|---|
| `index.html` | Page structure: map, search, tool buttons, time sheet |
| `style.css` | Look and layout, light and dark, phone and desktop |
| `app.js` | Map setup, date filtering, location, search, styles, share |
| `lib/` | MapLibre GL JS 5.24.1 and the OHM date plugin (with licences) |

## Ideas for next steps

- **Scanned historical maps and aerial photos** as raster overlays where they exist, e.g. the National Library of Scotland's georeferenced maps (UK), swisstopo's Journey Through Time (Switzerland), or USGS historical topographic maps (US).
- **A native app**: wrap this in Capacitor for iOS and Android, or rebuild it on MapLibre Native, which has a date-filter implementation too.
- **Offline / PWA**: add a manifest and service worker so it installs on a home screen.
- **Tile usage**: OpenStreetMap's and Nominatim's public servers are fine for light personal use; a public launch should use a paid tile or geocoding provider for the "today" layer and search.
