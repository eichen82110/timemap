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

- **Your location**: on first open it asks for your location and centres the map there, with a blue dot that follows you. The arrow button re-centres. If location is off, it opens on Toms River, Ocean County, New Jersey.
- **Time sheet**: shows the year in large type. Change it with the slider (1600 to today), the ‹ › buttons, the year chips, or by typing a year. Tap the calendar to pick an exact day.
- **Year chips** list the years that have scanned maps under the centre of the map (in Toms River: 1888, 1893, 1898, 1919, 1941, 1948, 1953…), so you can jump straight to them. Where there are none, they show general dates.
- **Play**: steps forward through time so you can watch a place grow.
- **Tap anything** on the map to see its name and when it existed (for example "1854 – 1962").
- **Map styles**: Vintage, Clean and Railways.
- **Scanned old maps**: real printed maps laid over the map, for the United States (USGS topographic maps, 1880s–2006) and Great Britain (National Library of Scotland). "Match the date" picks the map closest to the year you chose; you can also pick one by hand and set its strength. See below.
- **Today’s map on top**: fades in a modern OpenStreetMap layer so you can compare then and now.
- **Search** for any place (places in view come first), and **share** a link that opens at the same place and date (`#map=zoom/lat/lng&date=1900`).
- Keyboard: `[` and `]` step back and forward one year.

## Where the history comes from

All historical features come from [OpenHistoricalMap](https://www.openhistoricalmap.org/) (OHM), a volunteer project like OpenStreetMap where every feature has a `start_date` and `end_date`. The app loads OHM's vector tiles and styles and filters each layer to the chosen date. The filter logic is MapLibre's global-state feature together with OHM's [`maplibre-gl-dates`](https://github.com/OpenHistoricalMap/maplibre-gl-dates) plugin, vendored in `lib/`.

Coverage depends on what volunteers have mapped. Some cities have detailed building-by-building history; elsewhere you may see only roads, borders or nothing. Anyone can add data at openhistoricalmap.org/edit.

## US: USGS historical topographic maps

The USGS has scanned every edition of its topographic maps since the 1880s: about 186,000 scans, published as cloud-optimised GeoTIFFs on `prd-tnm.s3.amazonaws.com`. The app reads them directly; there is no tile server in between.

- `scripts/build_usgs_index.py` turns USGS's catalogue (`historicaltopo.csv`, in [historicaltopo.zip](https://prd-tnm.s3.amazonaws.com/StagedProducts/Maps/Metadata/historicaltopo.zip)) into `data/usgs/<lat>_<lon>.json`: one small file per 1° square, listing each map's edges, year, scale and file. Reprints of the same edition are dropped, leaving about 102,000 maps (7 MB in all). The app loads only the squares on screen.
- `usgs.js` picks, for the view and your date, one edition per map sheet. The scale depends on the zoom: 1:24,000 sheets (7.5′) from zoom 13, 1:62,500 (15′) from zoom 10.5, and 1:125,000–1:250,000 further out. "Match the date" accepts editions within 20 years of your date; a closer edition always wins, and on a tie the one from before your date.
- Each sheet is read with HTTP range requests, so only the needed part is downloaded. Zoomed out, the whole sheet comes from one of its smaller built-in versions; zoomed in, only the area on screen (plus a margin) is read at full detail. The app reads each file's projection (Polyconic, Transverse Mercator or Lambert, on NAD27), converts it with proj4, trims the white margins and legend at the map's border, and places the result on the map. Typical cost: 2–4 seconds and 0.5–2 MB per view; moving back to a view, or panning a little, downloads nothing.
- Placement is within a few metres to a few tens of metres. Barnegat Lighthouse lands about 11 m from its true position on the 1953 sheet. The NAD27→WGS84 shift uses one average US value, so expect slightly more error far from the middle of the country.
- USGS maps are public domain.

### Ocean County, New Jersey

The county is covered at two scales:

| Scale | Sheets | Editions |
|---|---|---|
| 1:62,500 (15′) | Asbury Park, Barnegat / Toms River, Cassville / Lakehurst, Whiting, Long Beach, Little Egg Harbor / Tuckerton | 1884–88, 1893–94, 1898–1906, 1918–20, 1940–49 |
| 1:24,000 (7.5′) | about 25, from Point Pleasant and Lakewood to Beach Haven and Tuckerton | 1942–57 everywhere; 1989–97 for about half |

There are no detailed editions from 1921 to 1939 or from 1958 to 1988, only small-scale maps (1:100,000 to 1:250,000). For a year in those gaps, the nearest edition within 20 years is shown.

## Great Britain: National Library of Scotland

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
- Other free sources worth adding (not added yet because their tile addresses haven't been tested): swisstopo's Journey Through Time (`ch.swisstopo.zeitreihen`, Switzerland, a map for nearly every year since 1844), and Esri's World Imagery Wayback (satellite photos from 2014 on).

## Files

| File | Purpose |
|---|---|
| `index.html` | Page structure: map, search, tool buttons, time sheet |
| `style.css` | Look and layout, light and dark, phone and desktop |
| `app.js` | Map setup, date filtering, scanned maps, location, search, styles, share |
| `overlays.js` | The National Library of Scotland series and the rule that picks one for a date |
| `usgs.js` | USGS topographic maps: choosing sheets, reading the GeoTIFFs, drawing them |
| `data/usgs/` | The USGS map index, one file per 1° square |
| `scripts/build_usgs_index.py` | Rebuilds `data/usgs/` from USGS's catalogue |
| `lib/` | MapLibre GL JS 5.24.1, geotiff.js 2.1.3, proj4 2.15.0 and the OHM date plugin (with licences) |

## Ideas for next steps

- **Historical aerial photos**: New Jersey's Office of GIS publishes statewide aerial photos from 1930 onward, which would fill Ocean County's 1921–39 gap. Their service addresses couldn't be reached from the build environment, so they still need testing.
- **More scanned maps** elsewhere: swisstopo (Switzerland), Esri Wayback satellite photos (worldwide, 2014 on), and NLS's per-county six-inch maps of England and of Ireland.
- **A native app**: wrap this in Capacitor for iOS and Android, or rebuild it on MapLibre Native, which has a date-filter implementation too.
- **Offline / PWA**: add a manifest and service worker so it installs on a home screen.
- **Tile usage**: OpenStreetMap's and Nominatim's public servers are fine for light personal use; a public launch should use a paid tile or geocoding provider for the "today" layer and search.
