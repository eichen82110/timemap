// USGS historical topographic maps (United States), drawn straight from USGS's
// cloud-optimised GeoTIFFs on prd-tnm.s3.amazonaws.com.
//
// 1. data/usgs/<lat>_<lon>.json (built by scripts/build_usgs_index.py) lists every map
//    touching that 1-degree cell: its neatline in degrees and its file key, which
//    carries the year and scale.
// 2. plan() picks, for the view and a year, one edition per map sheet at a scale that
//    suits the zoom.
// 3. show() reads only what each sheet needs, with HTTP range requests: the whole sheet
//    from a small overview when zoomed out, or just the part on screen at full detail
//    when zoomed in. It reprojects the corners with proj4, trims the margins and legend
//    to the neatline, and adds the result to the map as an image source.
(function () {
  const BASE = 'https://prd-tnm.s3.amazonaws.com/StagedProducts/Maps/HistoricalTopo/GeoTIFF/';
  const SLACK = 20; // years either side of the date that "Match the date" still accepts
  const MAX_SHEETS = { fine: 6, mid: 6, coarse: 4 };
  const MAX_SIDE = 3072; // largest image we decode for one sheet, in pixels
  const MARGIN = 0.35; // when drawing part of a sheet, extra area around the view (share of its size)
  const CACHE_LIMIT = 24;

  const tierOf = (scale) => (scale <= 31680 ? 'fine' : scale <= 63360 ? 'mid' : 'coarse');
  function parse(row) {
    const [w, s, e, n, key] = row;
    const parts = key.split('/').pop().split('_'); // ST_Map Name_scanid_year_scale
    const scale = parts.pop(), year = parts.pop(), id = parts.pop(), stName = parts.join('_');
    return { w, s, e, n, key, id, year: +year, scale: +scale, name: stName.slice(stName.indexOf('_') + 1), tier: tierOf(+scale) };
  }
  const urlOf = (m) => BASE + m.key.split('/').map(encodeURIComponent).join('/') + '_geo.tif';

  // ---------- Projections ----------
  const DATUMS = {
    4267: '+ellps=clrk66 +towgs84=-8,160,176,0,0,0,0', // NAD27 (mean CONUS shift)
    4269: '+ellps=GRS80 +towgs84=0,0,0,0,0,0,0', // NAD83
    4326: '+datum=WGS84',
  };
  function projOf(k) {
    const datum = DATUMS[k.GeographicTypeGeoKey] || DATUMS[4267];
    const units = { 9002: ' +units=ft', 9003: ' +units=us-ft' }[k.ProjLinearUnitsGeoKey] || ' +units=m';
    if (k.GTModelTypeGeoKey === 2) return { geog: '+proj=longlat ' + datum, proj: '+proj=longlat ' + datum };
    const pcs = k.ProjectedCSTypeGeoKey;
    let p = null;
    if (pcs >= 26703 && pcs <= 26722) p = `+proj=utm +zone=${pcs - 26700} ${DATUMS[4267]}`;
    else if (pcs >= 26903 && pcs <= 26923) p = `+proj=utm +zone=${pcs - 26900} ${DATUMS[4269]}`;
    else if (pcs >= 32601 && pcs <= 32660) p = `+proj=utm +zone=${pcs - 32600} +datum=WGS84`;
    else {
      const lat0 = k.ProjNatOriginLatGeoKey ?? k.ProjCenterLatGeoKey ?? k.ProjFalseOriginLatGeoKey ?? 0;
      const lon0 = k.ProjNatOriginLongGeoKey ?? k.ProjCenterLongGeoKey ?? k.ProjFalseOriginLongGeoKey ?? 0;
      const xy = ` +x_0=${k.ProjFalseEastingGeoKey ?? k.ProjFalseOriginEastingGeoKey ?? 0} +y_0=${k.ProjFalseNorthingGeoKey ?? k.ProjFalseOriginNorthingGeoKey ?? 0}`;
      const ct = k.ProjCoordTransGeoKey;
      if (ct === 22) p = `+proj=poly +lat_0=${lat0} +lon_0=${lon0}${xy}`;
      else if (ct === 1) p = `+proj=tmerc +lat_0=${lat0} +lon_0=${lon0} +k=${k.ProjScaleAtNatOriginGeoKey ?? 1}${xy}`;
      else if (ct === 8) p = `+proj=lcc +lat_1=${k.ProjStdParallel1GeoKey} +lat_2=${k.ProjStdParallel2GeoKey} +lat_0=${lat0} +lon_0=${lon0}${xy}`;
      else if (ct === 9) p = `+proj=lcc +lat_1=${lat0} +lat_0=${lat0} +lon_0=${lon0} +k_0=${k.ProjScaleAtNatOriginGeoKey ?? 1}${xy}`;
      if (p) p += ' ' + datum + units;
    }
    return p ? { geog: '+proj=longlat ' + datum, proj: p } : null;
  }

  let pool = null;
  try { pool = new GeoTIFF.Pool(); } catch { pool = null; }

  // ---------- One sheet's file: header, projection, neatline (read once, then cached) ----------
  const infoCache = new Map();
  function loadInfo(m) {
    if (!infoCache.has(m.id)) {
      infoCache.set(m.id, (async () => {
        const tiff = await GeoTIFF.fromUrl(urlOf(m));
        const img0 = await tiff.getImage(0);
        const defs = projOf(img0.getGeoKeys());
        if (!defs) throw new Error('unsupported projection');
        const [ox, oy] = img0.getOrigin();
        const [rx, ry] = img0.getResolution();
        const toProj = proj4(defs.geog, defs.proj); // neatline degrees -> file coordinates
        const fromWgs = proj4('EPSG:4326', defs.proj); // view corners -> file coordinates
        const toWgs = proj4(defs.proj, 'EPSG:4326');
        const toPx = ([x, y]) => [(x - ox) / rx, (y - oy) / ry];
        // Neatline, sampled along each edge, in full-resolution pixels
        const N = 8, ll = [];
        for (let i = 0; i < N; i++) ll.push([m.w + ((m.e - m.w) * i) / N, m.n]);
        for (let i = 0; i < N; i++) ll.push([m.e, m.n - ((m.n - m.s) * i) / N]);
        for (let i = 0; i < N; i++) ll.push([m.e - ((m.e - m.w) * i) / N, m.s]);
        for (let i = 0; i < N; i++) ll.push([m.w, m.s + ((m.n - m.s) * i) / N]);
        const ring = ll.map((p) => toPx(toProj.forward(p)));
        const W0 = img0.getWidth(), H0 = img0.getHeight();
        const nb = [
          Math.max(0, Math.min(...ring.map((p) => p[0]))), Math.max(0, Math.min(...ring.map((p) => p[1]))),
          Math.min(W0, Math.max(...ring.map((p) => p[0]))), Math.min(H0, Math.max(...ring.map((p) => p[1]))),
        ];
        if (!(nb[2] - nb[0] > 10 && nb[3] - nb[1] > 10)) throw new Error('neatline outside image');
        const levels = [];
        const count = await tiff.getImageCount();
        for (let i = 0; i < count; i++) {
          const im = i ? await tiff.getImage(i) : img0;
          levels.push({ fx: W0 / im.getWidth(), fy: H0 / im.getHeight(), w: im.getWidth(), h: im.getHeight() });
        }
        return { tiff, ox, oy, rx, ry, fromWgs, toWgs, toPx, ring, nb, levels };
      })());
    }
    return infoCache.get(m.id);
  }

  // What part of a sheet, at what overview level, the current view needs.
  function needFor(map, m, info) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const a = map.project([m.w, m.n]), b = map.project([m.e, m.n]);
    const perPx = (Math.abs(b.x - a.x) * dpr) / (info.nb[2] - info.nb[0]); // device px per full-res px
    const L = info.levels;
    let level = 0;
    for (let i = L.length - 1; i >= 0; i--) if (1 / L[i].fx >= perPx * 0.85 || i === 0) { level = i; break; }
    // The view's extent in full-res pixels
    const v = map.getBounds();
    const pts = [[v.getWest(), v.getNorth()], [v.getEast(), v.getNorth()], [v.getEast(), v.getSouth()], [v.getWest(), v.getSouth()],
      [(v.getWest() + v.getEast()) / 2, v.getNorth()], [(v.getWest() + v.getEast()) / 2, v.getSouth()]].map((p) => info.toPx(info.fromWgs.forward(p)));
    const nb = info.nb;
    const clip = (r) => [Math.max(nb[0], r[0]), Math.max(nb[1], r[1]), Math.min(nb[2], r[2]), Math.min(nb[3], r[3])];
    const view = clip([Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1])), Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))]);
    const fits = (r, i) => (r[2] - r[0]) / L[i].fx <= MAX_SIDE && (r[3] - r[1]) / L[i].fy <= MAX_SIDE;
    if (fits(nb, level)) return { level, region: nb, whole: true, view };
    const mx = (view[2] - view[0]) * MARGIN, my = (view[3] - view[1]) * MARGIN;
    const region = clip([view[0] - mx, view[1] - my, view[2] + mx, view[3] + my]);
    while (level < L.length - 1 && !fits(region, level)) level++;
    if (fits(nb, level)) return { level, region: nb, whole: true, view };
    return { level, region, whole: false, view };
  }
  // Is an image we already drew good enough for this need?
  function enough(entry, need) {
    if (!entry || entry.level > need.level) return false;
    if (entry.whole) return true;
    const r = entry.region, v = need.view;
    return v[0] >= r[0] - 1 && v[1] >= r[1] - 1 && v[2] <= r[2] + 1 && v[3] <= r[3] + 1;
  }

  let seq = 0;
  async function draw(m, info, need) {
    const L = info.levels[need.level];
    const img = await info.tiff.getImage(need.level);
    const r = need.region;
    const win = [Math.max(0, Math.floor(r[0] / L.fx)), Math.max(0, Math.floor(r[1] / L.fy)), Math.min(L.w, Math.ceil(r[2] / L.fx)), Math.min(L.h, Math.ceil(r[3] / L.fy))];
    const w = win[2] - win[0], h = win[3] - win[1];
    const rgb = await img.readRGB({ window: win, interleave: true, pool });
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    const data = ctx.createImageData(w, h);
    for (let i = 0, j = 0; i < rgb.length; i += 3, j += 4) {
      data.data[j] = rgb[i]; data.data[j + 1] = rgb[i + 1]; data.data[j + 2] = rgb[i + 2]; data.data[j + 3] = 255;
    }
    ctx.putImageData(data, 0, 0);
    // Keep only what's inside the neatline (drops the white margins and the legend)
    ctx.globalCompositeOperation = 'destination-in';
    ctx.beginPath();
    info.ring.forEach(([x, y], i) => ctx[i ? 'lineTo' : 'moveTo'](x / L.fx - win[0], y / L.fy - win[1]));
    ctx.closePath();
    ctx.fill();
    const corner = (cx, cy) => info.toWgs.forward([info.ox + cx * L.fx * info.rx, info.oy + cy * L.fy * info.ry]);
    const coordinates = [corner(win[0], win[1]), corner(win[2], win[1]), corner(win[2], win[3]), corner(win[0], win[3])];
    const blob = await new Promise((res) => canvas.toBlob(res, 'image/webp', 0.86));
    if (window.USGS_DEBUG) console.log('USGS sheet', m.key, 'level', need.level, need.whole ? 'whole' : 'part', w + 'x' + h);
    return {
      url: URL.createObjectURL(blob), coordinates, level: need.level, whole: need.whole,
      region: [win[0] * L.fx, win[1] * L.fy, win[2] * L.fx, win[3] * L.fy], seq: ++seq, used: Date.now(),
    };
  }

  window.createUSGS = function (map, { onStatus = () => {} } = {}) {
    const cellCache = new Map();
    const sheetCache = new Map(); // id -> the latest image drawn for that sheet
    const inflight = new Map(); // id -> Promise of a drawing already under way
    let shown = new Map(); // id -> layer id on the map
    let token = 0;
    let opacity = 0.9;
    const ready = new Map(); // id -> file info once loaded, so show() can tell up front what needs drawing
    const reported = new Set(); // sheets whose failure we've already reported

    function loadCell(la, lo) {
      const name = `${la}_${lo}`;
      if (!cellCache.has(name)) {
        cellCache.set(name, fetch(`data/usgs/${name}.json`).then((r) => (r.ok ? r.json() : [])).then((rows) => rows.map(parse)).catch(() => []));
      }
      return cellCache.get(name);
    }
    async function mapsInView() {
      const b = map.getBounds();
      const cells = [];
      for (let la = Math.floor(b.getSouth()); la <= Math.floor(b.getNorth()); la++)
        for (let lo = Math.floor(b.getWest()); lo <= Math.floor(b.getEast()); lo++) cells.push([la, lo]);
      if (cells.length > 6) return null; // zoomed out too far
      const seen = new Set(), out = [];
      for (const rows of await Promise.all(cells.map(([la, lo]) => loadCell(la, lo))))
        for (const m of rows)
          if (!seen.has(m.key) && m.w < b.getEast() && m.e > b.getWest() && m.s < b.getNorth() && m.n > b.getSouth()) { seen.add(m.key); out.push(m); }
      return out;
    }

    // Which scales to use at a zoom. Scales in one group compete on year (the closest edition
    // wins, the first scale on a tie); a later group is used only when an earlier one has nothing.
    const groupsAt = (z) =>
      z >= 13 ? [['fine', 'mid'], ['coarse']] : z >= 10.5 ? [['mid', 'fine'], ['coarse']] : z >= 8 ? [['coarse'], ['mid']] : [['coarse']];

    // Choose sheets for this view and year. strict: only within SLACK years of the date.
    async function plan(year, strict) {
      const all = await mapsInView();
      if (!all || !all.length) return null;
      const gap = (m) => Math.abs(m.year - year);
      for (const group of groupsAt(map.getZoom())) {
        let best = null;
        for (const tier of group) {
          const p = planTier(all, tier, year, strict);
          if (p && (!best || gap(p.center) < gap(best.center))) best = p;
        }
        if (best) return best;
      }
      return null;
    }
    // The best edition of each sheet at one scale, if one covers the centre of the map
    function planTier(all, tier, year, strict) {
      const c = map.getCenter();
      const gap = (m) => Math.abs(m.year - year);
      const sheets = new Map();
      for (const m of all) {
        if (m.tier !== tier || (strict && gap(m) > SLACK)) continue;
        const fp = [m.w, m.s, m.e, m.n].map((v) => v.toFixed(3)).join();
        const best = sheets.get(fp);
        // closest year wins; on a tie, the edition from before the date
        if (!best || gap(m) < gap(best) || (gap(m) === gap(best) && m.year <= year && best.year > year)) sheets.set(fp, m);
      }
      const list = [...sheets.values()];
      const center = list.find((m) => c.lng >= m.w && c.lng <= m.e && c.lat >= m.s && c.lat <= m.n);
      if (!center) return null;
      const dist = (m) => Math.hypot((m.w + m.e) / 2 - c.lng, (m.s + m.n) / 2 - c.lat);
      list.sort((a, b) => dist(a) - dist(b));
      return { tier, center, sheets: list.slice(0, MAX_SHEETS[tier]) };
    }

    // Edition years under the map's centre, at the scales this zoom uses first
    async function yearsAt() {
      const c = map.getCenter();
      const tiers = groupsAt(map.getZoom())[0];
      const rows = await loadCell(Math.floor(c.lat), Math.floor(c.lng));
      return [...new Set(rows.filter((m) => tiers.includes(m.tier) && c.lng >= m.w && c.lng <= m.e && c.lat >= m.s && c.lat <= m.n).map((m) => m.year))].sort((a, b) => a - b);
    }

    function addLayer(id, entry) {
      if (!map.getSource(id)) map.addSource(id, { type: 'image', url: entry.url, coordinates: entry.coordinates });
      if (!map.getLayer(id)) map.addLayer({ id, type: 'raster', source: id, paint: { 'raster-opacity': opacity, 'raster-fade-duration': 0 } }, map.getLayer('today') ? 'today' : undefined);
    }
    function removeLayer(id) {
      if (map.getLayer(id)) map.removeLayer(id);
      if (map.getSource(id)) map.removeSource(id);
    }
    // Free an image we no longer need (a little later, in case the map is still reading it)
    const retire = (entry) => setTimeout(() => URL.revokeObjectURL(entry.url), 15000);
    function trimCache() {
      const old = [...sheetCache.entries()].filter(([id]) => !shown.has(id)).sort((a, b) => a[1].used - b[1].used);
      while (sheetCache.size > CACHE_LIMIT && old.length) { const [id, e] = old.shift(); retire(e); sheetCache.delete(id); }
    }

    // Draw one sheet for the current view, reusing what we have when it's good enough
    async function ensure(m, my) {
      const info = await loadInfo(m);
      ready.set(m.id, info);
      if (my !== token) return null;
      let entry = sheetCache.get(m.id);
      if (enough(entry, needFor(map, m, info))) return entry;
      if (inflight.has(m.id)) { // already being drawn: wait for it, then look again
        try { await inflight.get(m.id); } catch {}
        if (my !== token) return null;
        entry = sheetCache.get(m.id);
        if (enough(entry, needFor(map, m, info))) return entry;
      }
      const job = draw(m, info, needFor(map, m, info)).then((e) => {
        const old = sheetCache.get(m.id);
        sheetCache.set(m.id, e);
        if (old && old !== e) retire(old); // its layer, if still shown, keeps the image it already loaded
        return e;
      });
      inflight.set(m.id, job);
      try { return await job; } finally { if (inflight.get(m.id) === job) inflight.delete(m.id); }
    }

    async function show(p) {
      const my = ++token;
      const wanted = new Set(p.sheets.map((m) => m.id));
      for (const [id, lid] of shown) if (!wanted.has(id)) { removeLayer(lid); shown.delete(id); }
      let failed = 0;
      // Sheets that need downloading: the label says "Loading" until they're all drawn
      const work = new Set(p.sheets.filter((m) => {
        const info = ready.get(m.id);
        return !info || !enough(sheetCache.get(m.id), needFor(map, m, info));
      }).map((m) => m.id));
      let left = work.size;
      onStatus({ loading: left });
      const done = (m) => { if (work.delete(m.id)) { left--; if (my === token) onStatus({ loading: left }); } };
      const queue = p.sheets.slice(); // nearest sheet first, two at a time
      await Promise.all([0, 1].map(async () => {
        while (queue.length && my === token) {
          const m = queue.shift();
          let entry;
          try { entry = await ensure(m, my); } catch (err) {
            if (!reported.has(m.id)) { reported.add(m.id); failed++; console.warn('USGS sheet failed', m.key, err); }
            done(m);
            continue;
          }
          done(m);
          if (!entry || my !== token) continue;
          entry.used = Date.now();
          const lid = `usgs-${m.id}-${entry.seq}`;
          const prev = shown.get(m.id);
          addLayer(lid, entry);
          if (prev && prev !== lid) removeLayer(prev);
          shown.set(m.id, lid);
        }
      }));
      trimCache();
      if (failed && my === token) onStatus({ loading: left, failed });
    }

    function clear() {
      token++;
      for (const lid of shown.values()) removeLayer(lid);
      shown = new Map();
      onStatus({ loading: 0 });
    }
    // After a style switch every layer is gone: put the shown sheets back
    function restore() {
      for (const id of [...shown.keys()]) {
        const e = sheetCache.get(id);
        if (!e) { shown.delete(id); continue; }
        const lid = `usgs-${id}-${e.seq}`;
        addLayer(lid, e);
        shown.set(id, lid);
      }
    }
    function setOpacity(v) {
      opacity = v;
      for (const lid of shown.values()) if (map.getLayer(lid)) map.setPaintProperty(lid, 'raster-opacity', v);
    }
    return { plan, show, clear, restore, setOpacity, yearsAt, isShowing: () => shown.size > 0 };
  };
})();
