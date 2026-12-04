// New Jersey aerial photographs from the NJ Office of GIS, served as WMS images from
// img.nj.gov/imagerywms/<name> (service list: https://njgin.nj.gov/njgin/edata/imagery/).
//
// The services couldn't be reached from where this was written, so nothing about them is
// assumed beyond the address. Before offering a year, the app:
//   1. reads the service's GetCapabilities to find its layer name and a Web Mercator
//      projection code (falling back to the service name and EPSG:3857), and
//   2. asks for a tiny 16 x 16 image around the map's centre and checks it has picture
//      in it (the 1970 and 1977 sets cover only the coast; all stop at the state line).
// A year whose service can't be reached, or has no picture here, is simply not offered.
(function () {
  const BASE = 'https://img.nj.gov/imagerywms/';
  const NJ = [-75.6, 38.9, -73.88, 41.36]; // New Jersey and a little around it
  const SLACK = 15; // years either side of the date that "Match the date" still accepts
  const TIMEOUT = 15000; // give up on a request after this long (ms)
  const PAUSE = 60000; // after a network failure, stop checking for this long (ms)
  const CREDIT = 'Aerial photos: <a href="https://njgin.nj.gov/njgin/edata/imagery/" target="_blank" rel="noopener">NJ Office of GIS</a>';
  const PHOTOS = [
    { id: 'BlackWhite1930', year: 1930, to: 1939, label: '1930s', note: 'black and white', maxzoom: 17 },
    { id: 'BlackWhite1970', year: 1970, label: '1970', note: 'wetlands photo map, coast only', maxzoom: 18 },
    { id: 'BlackWhite1977', year: 1977, label: '1977', note: 'tidelands photo map, coast only', maxzoom: 18 },
    { id: 'Infrared1995', year: 1995, label: '1995', note: 'color infrared', maxzoom: 18 },
    { id: 'Infrared2002', year: 2002, label: '2002', note: 'color infrared', maxzoom: 19 },
    { id: 'Natural2007', year: 2007, label: '2007', maxzoom: 19 },
    { id: 'Natural2010', year: 2010, label: '2010', maxzoom: 18 },
    { id: 'Natural2012', year: 2012, label: '2012', maxzoom: 19 },
    { id: 'Natural2015', year: 2015, label: '2015', maxzoom: 19 },
    { id: 'Natural2017', year: 2017, label: '2017', maxzoom: 18 },
  ].map((p) => ({ ...p, to: p.to || p.year }));

  const R = 6378137;
  const merc = (lng, lat) => [(R * lng * Math.PI) / 180, R * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))];
  const getMap = (p, meta, bbox, size) =>
    `${BASE}${p.id}?service=WMS&version=1.1.1&request=GetMap&layers=${encodeURIComponent(meta.layer)}&styles=` +
    `&srs=${meta.srs}&bbox=${bbox}&width=${size}&height=${size}&format=image/png&transparent=true`;

  async function get(url) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), TIMEOUT);
    try {
      const res = await fetch(url, { signal: ctl.signal });
      return { res, body: res.ok ? await res.blob() : null };
    } finally {
      clearTimeout(timer);
    }
  }

  // Layer name and projection code, from the service's own description
  const capsCache = new Map();
  function caps(p) {
    if (!capsCache.has(p.id)) {
      capsCache.set(p.id, get(`${BASE}${p.id}?service=WMS&version=1.1.1&request=GetCapabilities`)
        .then(({ res, body }) => (body ? body.text() : Promise.reject(new Error('HTTP ' + res.status))))
        .then((xml) => {
          const doc = new DOMParser().parseFromString(xml, 'text/xml');
          const leaves = [...doc.getElementsByTagName('Layer')].filter((l) => !l.getElementsByTagName('Layer').length);
          const names = leaves.map((l) => [...l.children].find((c) => c.localName === 'Name')?.textContent.trim()).filter(Boolean);
          const codes = [...doc.getElementsByTagName('SRS'), ...doc.getElementsByTagName('CRS')].map((e) => e.textContent).join(' ');
          return {
            layer: names.find((n) => n.toLowerCase() === p.id.toLowerCase()) || names[0] || p.id,
            srs: ['EPSG:3857', 'EPSG:900913', 'EPSG:102100', 'EPSG:102113'].find((c) => codes.includes(c)) || 'EPSG:3857',
          };
        })
        .catch((err) => {
          console.warn('NJ aerial photos: no description for', p.id, '-', err.message);
          return { layer: p.id, srs: 'EPSG:3857' };
        }));
    }
    return capsCache.get(p.id);
  }

  class Refused extends Error {} // the service answered, but not with a picture: it won't work anywhere

  // Does this photo set have picture at (lng, lat)? Asks for a 16 x 16 image of 300 m around it.
  async function sample(p, lng, lat) {
    const meta = await caps(p);
    const [x, y] = merc(lng, lat);
    const { res, body } = await get(getMap(p, meta, [x - 150, y - 150, x + 150, y + 150].map((v) => v.toFixed(1)).join(), 16));
    if (res.status >= 500) throw new Error('HTTP ' + res.status); // server trouble: try again later
    if (!body) throw new Refused('HTTP ' + res.status);
    if (!/^image\//.test(body.type)) throw new Refused('answered with ' + (body.type || 'no type') + ', not an image');
    const bmp = await createImageBitmap(body);
    const c = document.createElement('canvas');
    c.width = c.height = 16;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(bmp, 0, 0, 16, 16);
    bmp.close?.();
    const d = g.getImageData(0, 0, 16, 16).data;
    let picture = 0; // pixels that are neither see-through nor plain white or black (no-data fill)
    for (let i = 0; i < d.length; i += 4) {
      const blank = d[i + 3] < 20 || (d[i] > 250 && d[i + 1] > 250 && d[i + 2] > 250) || (d[i] < 5 && d[i + 1] < 5 && d[i + 2] < 5);
      if (!blank) picture++;
    }
    return picture >= 16;
  }

  window.createNJAerial = function (map) {
    const known = new Map(); // "id:cell" -> boolean, for checks that have finished
    const running = new Map(); // "id:cell" -> Promise<boolean>
    const refused = new Set(); // photo sets whose service answers with errors
    let pausedUntil = 0;
    let shown = null; // { photo, id }
    let wanted = null; // the photo most recently asked for (show() waits on the network first)
    let opacity = 0.9;

    const inNJ = (c) => c.lng >= NJ[0] && c.lng <= NJ[2] && c.lat >= NJ[1] && c.lat <= NJ[3];
    // Answers are kept per 0.05 degree square (about 5 km)
    const cellOf = (c) => `${(Math.round(c.lng * 20) / 20).toFixed(2)},${(Math.round(c.lat * 20) / 20).toFixed(2)}`;

    function check(p, c, cell) {
      const k = p.id + ':' + cell;
      if (refused.has(p.id)) return false;
      if (known.has(k)) return known.get(k);
      if (running.has(k)) return running.get(k);
      if (Date.now() < pausedUntil) return false;
      const run = sample(p, c.lng, c.lat)
        .then((ok) => { known.set(k, ok); return ok; })
        .catch((err) => {
          if (err instanceof Refused) {
            refused.add(p.id);
            console.warn('NJ aerial photos: leaving out', p.id, '-', err.message);
          } else if (Date.now() >= pausedUntil) {
            // network failure, blocked request or timeout: keep no answer, try again in a minute
            pausedUntil = Date.now() + PAUSE;
            console.warn('NJ aerial photos: couldn’t reach the server -', err.message);
          }
          return false;
        })
        .finally(() => running.delete(k));
      running.set(k, run);
      return run;
    }

    // Photo sets with picture at the map's centre (waits for the server)
    async function here() {
      const c = map.getCenter();
      if (!inNJ(c)) return [];
      const cell = cellOf(c);
      const ok = await Promise.all(PHOTOS.map((p) => check(p, c, cell)));
      return PHOTOS.filter((_, i) => ok[i]);
    }
    // The same, from answers already in hand (doesn't wait)
    function hereNow() {
      const c = map.getCenter();
      if (!inNJ(c)) return [];
      const cell = cellOf(c);
      return PHOTOS.filter((p) => !refused.has(p.id) && known.get(p.id + ':' + cell));
    }

    const gap = (p, year) => (year < p.year ? p.year - year : year > p.to ? year - p.to : 0);
    // Nearest photo year; on a tie, the one from before the date. strict: within SLACK years.
    function pick(list, year, strict) {
      let best = null;
      for (const p of list) {
        if (strict && gap(p, year) > SLACK) continue;
        if (!best || gap(p, year) < gap(best, year) || (gap(p, year) === gap(best, year) && p.year < best.year)) best = p;
      }
      return best;
    }

    function remove() {
      wanted = null;
      if (!shown) return;
      if (map.getLayer(shown.id)) map.removeLayer(shown.id);
      if (map.getSource(shown.id)) map.removeSource(shown.id);
      shown = null;
    }
    async function show(p) {
      wanted = p;
      if (shown && shown.photo === p && map.getLayer(shown.id)) return;
      const meta = await caps(p);
      if (wanted !== p) return; // something else was asked for meanwhile
      if (shown && shown.photo === p && map.getLayer(shown.id)) return; // a parallel call got there first
      remove();
      wanted = p;
      const id = 'nj-' + p.id;
      shown = { photo: p, id };
      try {
        map.addSource(id, {
          type: 'raster', tileSize: 256, minzoom: 8, maxzoom: p.maxzoom, bounds: NJ, attribution: CREDIT,
          tiles: [getMap(p, meta, '{bbox-epsg-3857}', 256)],
        });
        map.addLayer({ id, type: 'raster', source: id, paint: { 'raster-opacity': opacity } }, map.getLayer('today') ? 'today' : undefined);
      } catch (err) {
        // usually a map style still loading: restore() adds it once it has
        console.warn('NJ aerial photos: couldn’t add', p.id, '-', err.message);
      }
    }
    // After a style switch the layer is gone: add it again
    function restore() { if (shown) { const p = shown.photo; shown = null; show(p); } }
    function setOpacity(v) { opacity = v; if (shown && map.getLayer(shown.id)) map.setPaintProperty(shown.id, 'raster-opacity', v); }

    return { here, hereNow, pick, gap, show, clear: remove, restore, setOpacity, current: () => (shown ? shown.photo : null), photos: PHOTOS };
  };
})();
