#!/usr/bin/env python3
"""Build the USGS historical topo index the app reads (data/usgs/*.json).

Input: historicaltopo.csv from
  https://prd-tnm.s3.amazonaws.com/StagedProducts/Maps/Metadata/historicaltopo.zip
Usage:
  python3 scripts/build_usgs_index.py path/to/historicaltopo.csv

Output: one JSON file per 1-degree cell, named "<floor(lat)>_<floor(lon)>.json",
holding every map whose footprint touches that cell, as rows:
  [west, south, east, north, "ST/ST_Map Name_scanid_year_scale"]
The year and scale are part of the file name; the app parses them from it.
Bounds are the map's neatline in NAD27 degrees, as given by USGS.
"""
import csv, json, math, os, sys, urllib.parse, collections

src = sys.argv[1]
out = os.path.join(os.path.dirname(__file__), '..', 'data', 'usgs')
os.makedirs(out, exist_ok=True)
for f in os.listdir(out):
    if f.endswith('.json'):
        os.remove(os.path.join(out, f))

PREFIX = 'https://prd-tnm.s3.amazonaws.com/StagedProducts/Maps/HistoricalTopo/GeoTIFF/'
cells = collections.defaultdict(list)
seen = set()
kept = skipped = dupes = 0
for row in csv.DictReader(open(src, newline='', encoding='utf-8')):
    url = row['geotiff_url']
    if not url.startswith(PREFIX) or not url.endswith('_geo.tif'):
        skipped += 1; continue
    key = urllib.parse.unquote(url[len(PREFIX):-len('_geo.tif')])  # ST/ST_Name_id_year_scale
    parts = key.split('/')[-1].rsplit('_', 3)
    if len(parts) != 4 or not parts[2].isdigit() or not parts[3].isdigit() or int(parts[2]) < 1850:
        skipped += 1; continue
    try:
        w, s, e, n = (round(float(row[k]), 5) for k in ('westbc', 'southbc', 'eastbc', 'northbc'))
    except ValueError:
        skipped += 1; continue
    if not (w < e and s < n):
        skipped += 1; continue
    # Several scans of the same edition (reprints, variants) look the same: keep one.
    ident = (w, s, e, n, parts[2], parts[3])
    if ident in seen:
        dupes += 1; continue
    seen.add(ident)
    kept += 1
    for la in range(math.floor(s), math.ceil(n)):
        for lo in range(math.floor(w), math.ceil(e)):
            cells[f'{la}_{lo}'].append([w, s, e, n, key])

total = 0
for name, rows in cells.items():
    rows.sort(key=lambda r: r[4])
    with open(os.path.join(out, name + '.json'), 'w', encoding='utf-8') as f:
        json.dump(rows, f, separators=(',', ':'), ensure_ascii=False)
        total += f.tell()
print(f'{kept} maps kept, {dupes} duplicate scans dropped, {skipped} skipped; '
      f'{len(cells)} cells, {total / 1e6:.1f} MB')
