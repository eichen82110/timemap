// Scanned historical maps, shown as raster overlays on top of the OpenHistoricalMap data.
//
// Every entry below is a georeferenced scan published by the National Library of Scotland
// (https://maps.nls.uk/) as XYZ tiles on mapseries-tilesets.s3.amazonaws.com.
// Bounds (west, south, east, north) and zoom limits were measured from the tile bucket
// itself; they keep the browser from requesting tiles that don't exist.
// Years are the survey/publication span of each series, so they're approximate for any one spot.
//
// To add a series from another archive, add an entry with the same shape.
const NLS = 'https://mapseries-tilesets.s3.amazonaws.com/';
const NLS_CREDIT = 'Scanned maps: <a href="https://maps.nls.uk/" target="_blank" rel="noopener">National Library of Scotland</a>';

window.SCANS = [
  {
    id: 'roy', name: 'Roy Military Survey of Scotland', area: 'Scotland', from: 1747, to: 1755,
    minzoom: 5, maxzoom: 14,
    tiles: [
      { url: NLS + 'roy/highlands/{z}/{x}/{y}.png', bounds: [-7.04, 54.97, -1.40, 58.82] },
      { url: NLS + 'roy/lowlands/{z}/{x}/{y}.png', bounds: [-5.63, 54.15, -1.40, 56.57] },
    ],
  },
  {
    id: 'os6-scot-1', name: 'OS six-inch, first edition', area: 'Scotland', from: 1843, to: 1882,
    minzoom: 1, maxzoom: 17,
    tiles: [{ url: NLS + 'os/6inchfirst/{z}/{x}/{y}.png', bounds: [-8.45, 54.15, 0.01, 60.94] }],
  },
  {
    id: 'os25-scot-1', name: 'OS 25-inch, first edition', area: 'Scotland', from: 1855, to: 1882,
    minzoom: 1, maxzoom: 18,
    tiles: [{ url: NLS + '25_inch/scotland_1/{z}/{x}/{y}.png', bounds: [-11.26, 52.47, 0.01, 58.82] }],
  },
  {
    id: 'london-5ft', name: 'OS London five-foot town plan', area: 'London', from: 1893, to: 1896,
    minzoom: 1, maxzoom: 20,
    tiles: [{ url: NLS + 'london_1890s/{z}/{x}/{y}.png', bounds: [-0.71, 51.17, 0.36, 51.63] }],
  },
  {
    id: 'bartholomew', name: 'Bartholomew half-inch', area: 'Great Britain', from: 1897, to: 1907,
    minzoom: 1, maxzoom: 15,
    tiles: [{ url: NLS + 'bartholomew_great_britain/{z}/{x}/{y}.png', bounds: [-11.26, 48.91, 5.63, 61.62] }],
  },
  {
    id: 'os6-later', name: 'OS six-inch, later editions', area: 'Great Britain', from: 1888, to: 1913,
    minzoom: 1, maxzoom: 17,
    tiles: [{ url: NLS + 'os/6inchsecond/{z}/{x}/{y}.png', bounds: [-8.45, 49.83, 2.82, 60.94] }],
  },
  {
    id: 'os1-popular', name: 'OS one-inch, Popular Edition', area: 'England & Wales', from: 1919, to: 1926,
    minzoom: 1, maxzoom: 15,
    tiles: [{ url: NLS + 'os/popular-england/{z}/{x}/{y}.png', bounds: [-7.04, 49.83, 2.82, 56.57] }],
  },
  {
    id: 'london-1940s', name: 'OS London large-scale plans', area: 'London', from: 1940, to: 1949,
    minzoom: 1, maxzoom: 19,
    tiles: [{ url: NLS + 'london_1940s/{z}/{x}/{y}.png', bounds: [-0.71, 50.73, 1.06, 51.85] }],
  },
  {
    id: 'os1-newpop', name: 'OS one-inch, New Popular Edition', area: 'England & Wales', from: 1945, to: 1948,
    minzoom: 1, maxzoom: 16,
    tiles: [{ url: NLS + 'os/newpopular/{z}/{x}/{y}.png', bounds: [-7.04, 49.83, 2.82, 56.57] }],
  },
].map((s) => ({ ...s, credit: NLS_CREDIT }));

// How far (in years) outside a series' own dates "Match the date" will still use it.
window.SCAN_SLACK = 15;

// Pick the scan to show for a year among the ones that cover the view.
// Prefers a series whose dates contain the year (most detailed first, then the tightest dates),
// otherwise the nearest series within SCAN_SLACK years.
window.pickScan = function (candidates, year) {
  const gap = (s) => (year < s.from ? s.from - year : year > s.to ? year - s.to : 0);
  const ranked = candidates
    .filter((s) => gap(s) <= window.SCAN_SLACK)
    .sort((a, b) => gap(a) - gap(b) || b.maxzoom - a.maxzoom || (a.to - a.from) - (b.to - b.from));
  return ranked[0] || null;
};
