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
- **Scanned old maps** (Great Britain): real printed maps, georeferenced by the National Library of Scotland, laid over the map. "Match the date" picks the scan closest to the year you chose; you can also pick one by hand and set its strength. See below.
- **Today’s map on top**: fades in a modern OpenStreetMap layer so you can compare then and now.
- **Search** for any place, and **share** a link that opens at the same place and date (`#map=zoom/lat/lng&date=1900`).
- Keyboard: `[` and `]` step back and forward one year.

## Where the history comes from

All historical features come from [OpenHistoricalMap](https://www.openhistoricalmap.org/) (OHM), a volunteer project like OpenStreetMap where every feature has a `start_date` and `end_date`. The app loads OHM's vector tiles and styles and filters each layer to the chosen date. The filter logic is MapLibre's global-state feature together with OHM's [`maplibre-gl-dates`](https://github.com/OpenHistoricalMap/maplibre-gl-dates) plugin, vendored in `lib/`.

Coverage depends on what volunteers have mapped. Some cities have detailed building-by-building history; elsewhere you may see only roads, borders or nothing. Anyone can add data at openhistoricalmap.org/edit.

## Scanned historical maps

`overlays.js` lists the scanned map series. Each entry gives a name, area, years, tile URL, coverage box and zoom range. All current entries are from the [National Library of Scotland](https://maps.nls.uk/) (NLS), served as public tiles from `mapseries-tilesets.s3.amazonaws.com`:

| Series | Area | Years |
|---|---|---|
| Roy Military Survey of Scotland | Scotland | 1747–1755 |
| OS six-inch, first edition | Scotland | 1843–1882 |
| OS 25-inch, first edition | Scotland | 1855–1882 |
| OS six-inch, later editions | Great Britain | 1888–1913 |
| OS London five-foot town plan | London | 1893–1896 |
| Bartholomew half-inch | Great Britain | 1897–1907 |
| OS one-inch, Popular Edition | England & Wales | 1919–1926 |
| OS London large-scale plans | London | 1940s |
| OS one-inch, New Popular Edition | England & Wales | 1945–1948 |

How it works:
- On each move, the app checks which series have a real tile under the centre of the map (one zoom-10 tile per series, cached). Coverage areas aren't rectangles, so this avoids, say, offering an England-only map in Edinburgh.
- **Match the date** picks a series whose years include your date, preferring the most detailed one. If none does, it uses the nearest series within 15 years (`SCAN_SLACK`). Otherwise no scan is shown.
- Scans sit above the OpenHistoricalMap layers and below the "today" overlay, and come back after a map-style switch.

Notes and caveats:
- The years are each series' overall survey span, and a few are approximate (the London 1940s set and the later six-inch editions). The sheet for a given spot may be a few years off.
- Coverage and zoom ranges were measured from the tile bucket itself. The tiles send `Access-Control-Allow-Origin: *`, so any website can use them.
- NLS asks for credit, which the app shows in the map's attribution. Check their terms of use on [maps.nls.uk](https://maps.nls.uk/) before any commercial use. For heavy traffic they offer the same maps through MapTiler with an API key.
- Only Great Britain is covered so far. Other free sources worth adding (not added yet because their tile addresses haven't been tested): swisstopo's Journey Through Time (`ch.swisstopo.zeitreihen`, Switzerland, a map for nearly every year since 1844), and Esri's World Imagery Wayback (satellite photos from 2014 on).

## Files

| File | Purpose |
|---|---|
| `index.html` | Page structure: map, search, tool buttons, time sheet |
| `style.css` | Look and layout, light and dark, phone and desktop |
| `app.js` | Map setup, date filtering, scanned maps, location, search, styles, share |
| `overlays.js` | The list of scanned map series and the rule that picks one for a date |
| `lib/` | MapLibre GL JS 5.24.1 and the OHM date plugin (with licences) |

## Ideas for next steps

- **More scanned maps and aerial photos** beyond Britain: swisstopo (Switzerland), USGS historical topographic maps (US), Esri Wayback satellite photos (worldwide, 2014 on), and NLS's per-county six-inch maps of England and of Ireland.
- **A native app**: wrap this in Capacitor for iOS and Android, or rebuild it on MapLibre Native, which has a date-filter implementation too.
- **Offline / PWA**: add a manifest and service worker so it installs on a home screen.
- **Tile usage**: OpenStreetMap's and Nominatim's public servers are fine for light personal use; a public launch should use a paid tile or geocoding provider for the "today" layer and search.
