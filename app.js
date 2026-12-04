{
  // ---------- Configuration ----------
  const STYLES = [
    { id: 'historical', name: 'Vintage', url: 'https://www.openhistoricalmap.org/map-styles/historical/historical.json', swatch: 'linear-gradient(135deg,#efe2c4 0 55%,#c9b48a 55% 62%,#efe2c4 62%)' },
    { id: 'main', name: 'Clean', url: 'https://www.openhistoricalmap.org/map-styles/main/main.json', swatch: 'linear-gradient(135deg,#f2efe9 0 45%,#cfe3c4 45% 70%,#aad3df 70%)' },
    { id: 'rail', name: 'Railways', url: 'https://www.openhistoricalmap.org/map-styles/rail/rail.json', swatch: 'repeating-linear-gradient(135deg,#eee 0 10px,#555 10px 12px,#eee 12px 22px)' },
  ];
  const TODAY_TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  const FALLBACK = { center: [-90.0676, 29.9599], zoom: 14 }; // New Orleans, richly mapped in OpenHistoricalMap
  const MIN_YEAR = 1600;
  const now = new Date();
  const THIS_YEAR = now.getFullYear();
  const ERAS = [1700, 1776, 1800, 1850, 1865, 1900, 1914, 1929, 1945, 1960, 1980, 2000];

  // ---------- Elements ----------
  const $ = (id) => document.getElementById(id);
  const yearInput = $('yearInput'), slider = $('slider'), dateInput = $('dateInput'), dateLabel = $('dateLabel');
  const wholeYear = $('wholeYear'), ago = $('ago'), playBtn = $('play'), eras = $('eras'), ticks = $('ticks');
  const layersBtn = $('layersBtn'), layers = $('layers'), styleList = $('styleList');
  const todayOpacity = $('todayOpacity'), todayOut = $('todayOut');
  const toastEl = $('toast'), sheet = $('sheet');

  // ---------- Small helpers ----------
  const store = {
    get(k, d) { try { const v = localStorage.getItem('timemap.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem('timemap.' + k, JSON.stringify(v)); } catch {} },
  };
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad = (n, w = 2) => String(Math.abs(n)).padStart(w, '0');
  let toastTimer;
  function toast(msg) {
    toastEl.textContent = msg; toastEl.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { toastEl.hidden = true; }, 3200);
  }
  function hashParams() { return new URLSearchParams(location.hash.slice(1)); }
  function setHashParam(key, value) {
    const p = hashParams(); p.set(key, value);
    history.replaceState(history.state, '', '#' + p.toString().replace(/%2F/g, '/'));
  }
  function formatDate(iso) {
    const [y, m, d] = iso.split('-').map(Number);
    const dt = new Date(Date.UTC(2000, m - 1, d));
    return dt.toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' }) + ' ' + y;
  }
  function formatYear(iso) { // OSM-style date strings: YYYY, YYYY-MM or YYYY-MM-DD, maybe negative
    if (!iso) return '';
    const bce = iso.startsWith('-');
    const parts = (bce ? iso.slice(1) : iso).split('-');
    const y = +parts[0];
    let label = bce ? `${y + 1} BCE` : String(y);
    if (parts[2]) label = formatDate(`${y}-${parts[1]}-${parts[2]}`);
    else if (parts[1]) label = new Date(Date.UTC(2000, +parts[1] - 1, 1)).toLocaleDateString(undefined, { month: 'short', timeZone: 'UTC' }) + ' ' + y;
    return label;
  }

  // ---------- State ----------
  // date is either "YYYY" (the whole year) or "YYYY-MM-DD" (one day)
  const initial = hashParams().get('date') || store.get('date', '1900');
  let date = /^\d{1,4}(-\d\d-\d\d)?$/.test(initial) ? initial : '1900';
  let styleId = store.get('style', 'historical');
  if (!STYLES.some((s) => s.id === styleId)) styleId = 'historical';
  let todayLevel = store.get('today', 0);
  let scanMode = store.get('scan', 'auto'); // 'auto' (match the date), 'off', or a scan id
  if (scanMode !== 'auto' && scanMode !== 'off' && !SCANS.some((s) => s.id === scanMode)) scanMode = 'auto';
  let scanLevel = store.get('scanOpacity', 90);
  let shownScan = null; // the scan currently on the map
  let styleReady = false; // true between a style's load and the next style switch

  // ---------- Map ----------
  const hasView = hashParams().has('map');
  const map = new maplibregl.Map({
    container: 'map',
    style: STYLES.find((s) => s.id === styleId).url,
    center: FALLBACK.center,
    zoom: FALLBACK.zoom,
    hash: 'map',
    attributionControl: { compact: true, customAttribution: '<a href="https://www.openhistoricalmap.org/" target="_blank" rel="noopener">OpenHistoricalMap</a>' },
    dragRotate: true,
  });
  window.timeMap = map; // handy for debugging in the console
  map.addControl(new maplibregl.NavigationControl({ showZoom: false, visualizePitch: true }), 'top-right');
  map.addControl(new maplibregl.ScaleControl({ unit: navigator.language === 'en-US' ? 'imperial' : 'metric' }), 'bottom-left');
  const geo = new maplibregl.GeolocateControl({
    positionOptions: { enableHighAccuracy: true },
    trackUserLocation: true,
    showAccuracyCircle: true,
    fitBoundsOptions: { maxZoom: 15.5 },
  });
  map.addControl(geo, 'top-right'); // hidden by CSS; driven by our own locate button

  // Re-apply the time filter whenever a style finishes loading (first load and every style switch).
  function applyTime() {
    const range = ohmDates.dateRangeFromDate(date);
    if (!range) return;
    const v = ohmDates.variables;
    map.setGlobalStateProperty(v.startDecimalYearVariable, range.startDecimalYear);
    map.setGlobalStateProperty(v.startISODateVariable, range.startISODate);
    map.setGlobalStateProperty(v.endDecimalYearVariable, range.endDecimalYear);
    map.setGlobalStateProperty(v.endISODateVariable, range.endISODate);
  }
  function addTodayOverlay() {
    if (!map.getSource('today')) {
      map.addSource('today', { type: 'raster', tiles: [TODAY_TILES], tileSize: 256, maxzoom: 19, attribution: 'Today: © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' });
    }
    if (!map.getLayer('today')) {
      map.addLayer({ id: 'today', type: 'raster', source: 'today', paint: { 'raster-opacity': todayLevel / 100, 'raster-fade-duration': 0 }, layout: { visibility: todayLevel ? 'visible' : 'none' } });
    }
  }

  // ---------- Scanned historical maps ----------
  const scanList = $('scanList'), scanNote = $('scanNote'), scanOpacity = $('scanOpacity'), scanOut = $('scanOut');
  // A scan "covers" the view if it has a real tile under the centre of the map. Coverage
  // areas aren't rectangles (England-only series stop at the border), so we ask for the
  // zoom-10 tile there and remember the answer.
  const coverCache = new Map();
  function tileAt(lng, lat, z) {
    const n = 2 ** z, r = (lat * Math.PI) / 180;
    return [Math.floor(((lng + 180) / 360) * n), Math.floor(((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * n)];
  }
  function covers(scan, lng, lat) {
    const checks = scan.tiles
      .filter(({ bounds: b }) => lng >= b[0] && lng <= b[2] && lat >= b[1] && lat <= b[3])
      .map((t) => {
        const z = Math.min(10, t.maxzoom || scan.maxzoom);
        const [x, y] = tileAt(lng, lat, z);
        const url = t.url.replace('{z}', z).replace('{x}', x).replace('{y}', y);
        if (!coverCache.has(url)) coverCache.set(url, fetch(url).then((r) => r.ok, () => false));
        return coverCache.get(url);
      });
    return Promise.all(checks).then((r) => r.some(Boolean));
  }
  let lastHere = [];
  async function scansHere() {
    const { lng, lat } = map.getCenter();
    const ok = await Promise.all(SCANS.map((s) => covers(s, lng, lat)));
    return SCANS.filter((_, i) => ok[i]);
  }
  function scanLayerIds(s) { return s.tiles.map((_, i) => `scan-${s.id}-${i}`); }
  function removeScan(s) {
    for (const id of scanLayerIds(s)) {
      if (map.getLayer(id)) map.removeLayer(id);
      if (map.getSource(id)) map.removeSource(id);
    }
  }
  function addScan(s) {
    s.tiles.forEach((t, i) => {
      const id = `scan-${s.id}-${i}`;
      if (!map.getSource(id)) {
        map.addSource(id, { type: 'raster', tiles: [t.url], tileSize: 256, bounds: t.bounds, minzoom: s.minzoom, maxzoom: s.maxzoom, attribution: s.credit });
      }
      if (!map.getLayer(id)) {
        map.addLayer({ id, type: 'raster', source: id, paint: { 'raster-opacity': scanLevel / 100 } }, map.getLayer('today') ? 'today' : undefined);
      }
    });
  }
  let scanToken = 0;
  async function updateScan() {
    if (!styleReady) return;
    const token = ++scanToken;
    const here = await scansHere();
    if (token !== scanToken || !styleReady) return; // the map moved or restyled meanwhile
    lastHere = here;
    let want = null;
    if (scanMode === 'auto') want = pickScan(here, yearOf(date));
    else if (scanMode !== 'off') want = here.find((s) => s.id === scanMode) || null;
    if (shownScan && shownScan !== want) removeScan(shownScan);
    if (want) addScan(want);
    shownScan = want;
    renderScans(here);
  }
  const yrs = (s) => (s.from === s.to ? String(s.from) : `${s.from}–${s.to}`);
  function renderScans(here = lastHere) {
    const opt = (val, label, sub) => `<button type="button" class="scan-opt" role="radio" data-v="${esc(val)}" aria-checked="${scanMode === val}"><span>${label}</span><small>${sub}</small></button>`;
    const autoSub = scanMode === 'auto' ? (shownScan ? `Showing ${esc(shownScan.name)}, <span class="yrs">${yrs(shownScan)}</span>` : 'None near this date here') : 'Picks the scan closest to your date';
    scanList.innerHTML = opt('auto', 'Match the date', autoSub) + opt('off', 'Off', 'Only the OpenHistoricalMap layers') +
      (here.length
        ? here.slice().sort((a, b) => a.from - b.from).map((s) => opt(s.id, esc(s.name), `${esc(s.area)}, <span class="yrs">${yrs(s)}</span>`)).join('')
        : '<p class="scan-empty">No scans cover this view yet.</p>');
    scanOpacity.value = scanLevel;
    scanOut.textContent = scanLevel + '%';
    scanOpacity.style.setProperty('--p', ((scanLevel - 10) / 90) * 100 + '%');
    scanNote.hidden = !shownScan;
    if (shownScan) {
      scanNote.textContent = `Scan: ${shownScan.name}, ${yrs(shownScan)}`;
      scanNote.setAttribute('aria-label', `Showing scanned map: ${shownScan.name}, ${yrs(shownScan)}. Change scanned map`);
    }
  }
  scanList.addEventListener('click', (e) => {
    const b = e.target.closest('.scan-opt'); if (!b) return;
    scanMode = b.dataset.v; store.set('scan', scanMode); updateScan();
  });
  scanOpacity.addEventListener('input', () => {
    scanLevel = +scanOpacity.value; store.set('scanOpacity', scanLevel);
    if (shownScan) for (const id of scanLayerIds(shownScan)) if (map.getLayer(id)) map.setPaintProperty(id, 'raster-opacity', scanLevel / 100);
    renderScans();
  });
  scanNote.addEventListener('click', () => toggleLayers(true));
  map.on('moveend', updateScan);

  map.on('style.load', () => {
    ohmDates.constrainStyleToDateRange(map); // the style arrives fresh, so constrain every layer once
    applyTime();
    addTodayOverlay();
    shownScan = null; // a new style has no scan layers yet
    styleReady = true;
    updateScan();
  });
  map.on('error', (e) => {
    const msg = String(e?.error?.message || '');
    if (/style|Failed to fetch|NetworkError/i.test(msg) && !map.isStyleLoaded()) {
      if (styleId !== 'main') { toast('That map style didn’t load. Switching to Clean.'); setStyle('main'); }
      else toast('Couldn’t reach OpenHistoricalMap. Check your connection.');
    }
  });

  // ---------- Time controls ----------
  slider.min = MIN_YEAR; slider.max = THIS_YEAR;
  function yearOf(d) { return parseInt(d, 10); }
  function render() {
    const y = yearOf(date);
    const isDay = date.includes('-');
    yearInput.value = y;
    slider.value = Math.min(Math.max(y, MIN_YEAR), THIS_YEAR);
    slider.style.setProperty('--p', ((slider.value - MIN_YEAR) / (THIS_YEAR - MIN_YEAR)) * 100 + '%');
    dateLabel.textContent = isDay ? formatDate(date) : 'Whole year';
    dateInput.value = isDay ? date.padStart(10, '0') : '';
    wholeYear.hidden = !isDay;
    const diff = THIS_YEAR - y;
    ago.textContent = diff === 0 ? 'This year' : diff === 1 ? 'Last year' : diff > 0 ? `${diff.toLocaleString()} years ago` : 'In the future';
    for (const b of eras.children) b.setAttribute('aria-pressed', String(+b.dataset.y === y && !isDay));
  }
  function setDate(d, { save = true } = {}) {
    date = d;
    render();
    if (styleReady) { applyTime(); updateScan(); }
    if (save) { setHashParam('date', date); store.set('date', date); }
  }
  function setYear(y) {
    y = Math.round(+y);
    if (!Number.isFinite(y) || y < 1) return;
    y = Math.min(y, THIS_YEAR);
    setDate(String(y));
  }

  eras.innerHTML = ERAS.map((y) => `<button type="button" data-y="${y}" aria-pressed="false">${y}</button>`).join('') +
    `<button type="button" data-y="${THIS_YEAR}" aria-pressed="false">Today</button>`;
  eras.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { stopPlay(); setYear(b.dataset.y); } });

  function drawTicks() {
    const w = ticks.clientWidth;
    const span = THIS_YEAR - MIN_YEAR;
    const step = w < 360 ? 100 : 50;
    const out = [];
    for (let y = Math.ceil(MIN_YEAR / step) * step; y <= THIS_YEAR - step / 3; y += step) {
      // keep the thumb's 13px inset in mind so labels sit under the right spot
      const x = 13 + ((y - MIN_YEAR) / span) * (w - 26);
      out.push(`<span style="left:${x}px">${y}</span>`);
    }
    ticks.innerHTML = out.join('');
  }
  const tickObserver = new ResizeObserver(drawTicks);
  tickObserver.observe(ticks);

  slider.addEventListener('input', () => { stopPlay(); setYear(slider.value); });
  yearInput.addEventListener('change', () => { stopPlay(); setYear(yearInput.value); });
  yearInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') yearInput.blur(); });
  dateInput.addEventListener('change', () => {
    stopPlay();
    const v = dateInput.value; // YYYY-MM-DD
    if (/^\d{4}-\d\d-\d\d$/.test(v)) setDate(String(+v.slice(0, 4)) + v.slice(4));
  });
  wholeYear.addEventListener('click', () => setYear(yearOf(date)));
  $('back').addEventListener('click', () => { stopPlay(); setYear(yearOf(date) - 1); });
  $('fwd').addEventListener('click', () => { stopPlay(); setYear(yearOf(date) + 1); });
  document.addEventListener('keydown', (e) => {
    if (e.target.closest('input, textarea')) return;
    if (e.key === '[' || e.key === ',') setYear(yearOf(date) - 1);
    if (e.key === ']' || e.key === '.') setYear(yearOf(date) + 1);
  });

  // Play: step forward through time, faster across sparse centuries
  let playTimer = null;
  function stopPlay() { clearInterval(playTimer); playTimer = null; playBtn.setAttribute('aria-pressed', 'false'); playBtn.setAttribute('aria-label', 'Play through the years'); }
  playBtn.addEventListener('click', () => {
    if (playTimer) return stopPlay();
    if (yearOf(date) >= THIS_YEAR) setYear(1800);
    playBtn.setAttribute('aria-pressed', 'true'); playBtn.setAttribute('aria-label', 'Pause');
    playTimer = setInterval(() => {
      const y = yearOf(date);
      if (y >= THIS_YEAR) return stopPlay();
      setYear(y + (y < 1800 ? 5 : 1));
    }, 280);
  });

  // ---------- Map style + today overlay ----------
  styleList.innerHTML = STYLES.map((s) => `<button type="button" class="style-opt" role="radio" data-id="${s.id}" aria-checked="false"><span class="swatch" style="background:${s.swatch}"></span>${esc(s.name)}</button>`).join('');
  function markStyle() { for (const b of styleList.children) b.setAttribute('aria-checked', String(b.dataset.id === styleId)); }
  function setStyle(id) {
    styleId = id; store.set('style', id); markStyle();
    styleReady = false;
    map.setStyle(STYLES.find((s) => s.id === id).url, { diff: false });
  }
  styleList.addEventListener('click', (e) => { const b = e.target.closest('.style-opt'); if (b && b.dataset.id !== styleId) setStyle(b.dataset.id); });
  markStyle();

  function renderToday() {
    todayOpacity.value = todayLevel;
    todayOut.textContent = todayLevel ? todayLevel + '%' : 'Off';
    todayOpacity.style.setProperty('--p', todayLevel + '%');
    if (map.getLayer('today')) {
      map.setLayoutProperty('today', 'visibility', todayLevel ? 'visible' : 'none');
      map.setPaintProperty('today', 'raster-opacity', todayLevel / 100);
    }
  }
  todayOpacity.addEventListener('input', () => { todayLevel = +todayOpacity.value; store.set('today', todayLevel); renderToday(); });

  function toggleLayers(open = layers.hidden) {
    layers.hidden = !open; layersBtn.setAttribute('aria-expanded', String(open));
  }
  layersBtn.addEventListener('click', () => toggleLayers());
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { toggleLayers(false); results.hidden = true; } });
  map.on('mousedown', () => toggleLayers(false));
  map.on('touchstart', () => toggleLayers(false));

  // ---------- Location ----------
  const locateBtn = $('locateBtn');
  locateBtn.addEventListener('click', () => {
    if (!window.isSecureContext) return toast('Location needs https:// or localhost.');
    locateBtn.classList.add('busy');
    geo.trigger();
  });
  geo.on('geolocate', () => { locateBtn.classList.remove('busy'); locateBtn.setAttribute('aria-pressed', 'true'); });
  geo.on('trackuserlocationend', () => locateBtn.setAttribute('aria-pressed', 'false'));
  geo.on('error', (e) => {
    locateBtn.classList.remove('busy');
    toast(e.code === 1 ? 'Location is turned off for this site.' : 'Couldn’t find your location.');
  });

  // ---------- Feature details on tap ----------
  const popup = new maplibregl.Popup({ maxWidth: '280px', offset: 8 });
  map.on('click', (e) => {
    const box = [[e.point.x - 6, e.point.y - 6], [e.point.x + 6, e.point.y + 6]];
    const hits = map.queryRenderedFeatures(box).filter((f) => f.properties && (f.properties.name || f.properties.start_date));
    const f = hits.find((h) => h.properties.name) || hits[0];
    if (!f) return popup.remove();
    const p = f.properties;
    const kind = [p.type, p.class].filter(Boolean).join(' · ').replace(/_/g, ' ');
    const from = formatYear(p.start_date), to = formatYear(p.end_date);
    const life = from && to ? `${from} – ${to}` : from ? `Since ${from}` : to ? `Until ${to}` : 'Dates not recorded';
    popup.setLngLat(e.lngLat)
      .setHTML(`<div class="pop"><b>${esc(p.name || 'Unnamed feature')}</b><span class="kind">${esc(kind || f.sourceLayer || '')}</span><div class="life">${esc(life)}</div></div>`)
      .addTo(map);
  });
  map.on('mousemove', (e) => {
    map.getCanvas().style.cursor = map.queryRenderedFeatures(e.point).some((f) => f.properties?.name) ? 'pointer' : '';
  });

  // ---------- Search (OpenStreetMap Nominatim) ----------
  const form = $('search'), q = $('q'), results = $('results');
  let searchAbort;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = q.value.trim();
    if (!text) return;
    searchAbort?.abort(); searchAbort = new AbortController();
    results.hidden = false; results.innerHTML = '<li class="empty">Searching…</li>';
    try {
      const url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&q=' + encodeURIComponent(text);
      const res = await fetch(url, { signal: searchAbort.signal, headers: { 'Accept-Language': navigator.language } });
      const list = await res.json();
      if (!list.length) { results.innerHTML = '<li class="empty">No places found.</li>'; return; }
      results.innerHTML = list.map((r, i) => {
        const [first, ...rest] = r.display_name.split(', ');
        return `<li><button type="button" data-i="${i}"><b>${esc(first)}</b><small>${esc(rest.join(', '))}</small></button></li>`;
      }).join('');
      results.onclick = (ev) => {
        const b = ev.target.closest('button'); if (!b) return;
        const r = list[+b.dataset.i];
        const bb = r.boundingbox.map(Number); // [south, north, west, east]
        map.fitBounds([[bb[2], bb[0]], [bb[3], bb[1]]], { maxZoom: 16, duration: 1600 });
        results.hidden = true; q.value = b.querySelector('b').textContent; q.blur();
      };
    } catch (err) {
      if (err.name !== 'AbortError') results.innerHTML = '<li class="empty">Search isn’t available right now.</li>';
    }
  });
  q.addEventListener('input', () => { if (!q.value) results.hidden = true; });
  document.addEventListener('pointerdown', (e) => { if (!form.contains(e.target)) results.hidden = true; });

  // ---------- Share ----------
  $('shareBtn').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(location.href); toast('Link copied: this place, in ' + (date.includes('-') ? formatDate(date) : date) + '.'); }
    catch { toast('Copy the address bar to share this view.'); }
  });

  // ---------- Layout: keep the map centred above the time sheet ----------
  const sheetObserver = new ResizeObserver(() => {
    const h = sheet.offsetHeight + 16;
    document.documentElement.style.setProperty('--sheet-h', h + 'px');
    map.setPadding({ top: 0, left: 0, right: 0, bottom: h });
  });
  sheetObserver.observe(sheet);

  addEventListener('hashchange', () => {
    const d = hashParams().get('date');
    if (d && d !== date && /^\d{1,4}(-\d\d-\d\d)?$/.test(d)) setDate(d, { save: false });
  });

  // ---------- Start ----------
  render();
  renderToday();
  renderScans();
  setHashParam('date', date);
  // Open on the user's location unless the link already points somewhere
  if (!hasView && window.isSecureContext && 'geolocation' in navigator) {
    map.once('load', () => { locateBtn.classList.add('busy'); geo.trigger(); });
  }
}
