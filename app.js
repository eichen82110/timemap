{
  // ---------- Configuration ----------
  const STYLES = [
    { id: 'historical', name: 'Vintage', url: 'https://www.openhistoricalmap.org/map-styles/historical/historical.json', swatch: 'linear-gradient(135deg,#efe2c4 0 55%,#c9b48a 55% 62%,#efe2c4 62%)' },
    { id: 'main', name: 'Clean', url: 'https://www.openhistoricalmap.org/map-styles/main/main.json', swatch: 'linear-gradient(135deg,#f2efe9 0 45%,#cfe3c4 45% 70%,#aad3df 70%)' },
    { id: 'rail', name: 'Railways', url: 'https://www.openhistoricalmap.org/map-styles/rail/rail.json', swatch: 'repeating-linear-gradient(135deg,#eee 0 10px,#555 10px 12px,#eee 12px 22px)' },
  ];
  const TODAY_TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  const FALLBACK = { center: [-74.1979, 39.9537], zoom: 13 }; // Toms River, Ocean County, New Jersey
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
  if (!['auto', 'off', 'usgs', 'nj-aerial'].includes(scanMode) && !SCANS.some((s) => s.id === scanMode)) scanMode = 'auto';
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

  // ---------- Old maps and photos (scanned maps, aerial photos) ----------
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
  // USGS topographic maps of the United States: one entry in the list, many sheets on the map.
  const USGS_ENTRY = { id: 'usgs', name: 'USGS topographic maps', area: 'United States', from: 1879, to: 2006 };
  let usgsLoading = 0;
  const usgs = createUSGS(map, {
    onStatus({ loading, failed }) {
      usgsLoading = loading;
      if (failed) toast(failed === 1 ? 'One USGS map sheet couldn’t be drawn.' : `${failed} USGS map sheets couldn’t be drawn.`);
      renderScans();
    },
  });
  let usgsPlan = null; // the USGS sheets currently chosen

  // New Jersey aerial photographs (NJ Office of GIS): one entry in the list, a photo year on the map.
  const NJ_ENTRY = { id: 'nj-aerial', name: 'NJ aerial photos', area: 'New Jersey', from: 1930, to: 2017 };
  const nj = createNJAerial(map);
  let njPhoto = null; // the photo year currently chosen

  // Wait a moment before choosing scans: a shared link moves the map and then sets the
  // date, and the play button changes the year several times a second.
  let scanTimer = 0;
  function scheduleScan() { clearTimeout(scanTimer); scanTimer = setTimeout(updateScan, 80); }
  let scanToken = 0;
  async function updateScan() {
    if (!styleReady) return;
    const token = ++scanToken;
    const year = yearOf(date);
    const njAll = nj.here();
    const njSoon = Promise.race([njAll, new Promise((r) => setTimeout(() => r(null), 1500))]);
    let [nls, usgsAny, usgsYears, njHere] = await Promise.all([scansHere(), usgs.plan(year, false), usgs.yearsAt(), njSoon]);
    if (token !== scanToken || !styleReady) return; // the map moved or restyled meanwhile
    if (!njHere) {
      // The NJ photo server is slow: go on with what it has already answered, and choose again once it replies
      njHere = nj.hereNow();
      njAll.then(() => { if (token === scanToken && styleReady) scheduleScan(); });
    }
    lastHere = [...nls, ...(usgsAny ? [USGS_ENTRY] : []), ...(njHere.length ? [NJ_ENTRY] : [])];
    renderEras([...new Set([...usgsYears, ...nls.map((s) => s.from), ...njHere.map((p) => p.year)])].sort((a, b) => a - b));
    let want = null, plan = null, photo = null;
    if (scanMode === 'auto' && year < THIS_YEAR) { // this year (or later) means the map as it is now
      // The source closest in time wins; on a tie an aerial photo, then a USGS map, then an NLS scan.
      const cands = [];
      const nlsPick = pickScan(nls, year);
      if (nlsPick) cands.push({ entry: nlsPick, gap: year < nlsPick.from ? nlsPick.from - year : year > nlsPick.to ? year - nlsPick.to : 0, rank: 2 });
      const strictPlan = usgsAny ? await usgs.plan(year, true) : null;
      if (strictPlan) cands.push({ entry: USGS_ENTRY, gap: Math.abs(strictPlan.center.year - year), rank: 1, plan: strictPlan });
      const ph = nj.pick(njHere, year, true);
      if (ph) cands.push({ entry: NJ_ENTRY, gap: nj.gap(ph, year), rank: 0, photo: ph });
      cands.sort((a, b) => a.gap - b.gap || a.rank - b.rank);
      if (cands[0]) ({ entry: want, plan = null, photo = null } = cands[0]);
    } else if (scanMode === 'usgs') {
      plan = usgsAny; if (plan) want = USGS_ENTRY;
    } else if (scanMode === 'nj-aerial') {
      photo = nj.pick(njHere, year, false); if (photo) want = NJ_ENTRY;
    } else if (scanMode !== 'off' && scanMode !== 'auto') want = nls.find((s) => s.id === scanMode) || null;
    if (token !== scanToken || !styleReady) return;
    const isNLS = (e) => e && e !== USGS_ENTRY && e !== NJ_ENTRY;
    if (isNLS(shownScan) && shownScan !== want) removeScan(shownScan);
    if (want !== USGS_ENTRY) usgs.clear();
    if (want !== NJ_ENTRY) nj.clear();
    if (isNLS(want)) addScan(want);
    shownScan = want;
    usgsPlan = plan;
    njPhoto = photo;
    renderScans();
    if (plan) usgs.show(plan);
    if (photo) nj.show(photo);
  }
  const yrs = (s) => (s.from === s.to ? String(s.from) : `${s.from}–${s.to}`);
  function shownLabel() {
    if (!shownScan) return '';
    if (shownScan === USGS_ENTRY && usgsPlan) {
      const c = usgsPlan.center;
      return `${c.year} USGS map: ${c.name} (1:${c.scale.toLocaleString('en-US')})`;
    }
    if (shownScan === NJ_ENTRY && njPhoto) return `${njPhoto.label} NJ aerial photo${njPhoto.note ? ` (${njPhoto.note})` : ''}`;
    return `${shownScan.name}, ${yrs(shownScan)}`;
  }
  function renderScans(here = lastHere) {
    const opt = (val, label, sub) => `<button type="button" class="scan-opt" role="radio" data-v="${esc(val)}" aria-checked="${scanMode === val}"><span>${label}</span><small>${sub}</small></button>`;
    const autoSub = scanMode === 'auto' ? (shownScan ? `Showing ${esc(shownLabel())}` : 'None near this date here') : 'Picks the map or photo closest to your date';
    scanList.innerHTML = opt('auto', 'Match the date', autoSub) + opt('off', 'Off', 'Only the OpenHistoricalMap layers') +
      (here.length
        ? here.slice().sort((a, b) => a.from - b.from).map((s) => opt(s.id, esc(s.name), `${esc(s.area)}, <span class="yrs">${yrs(s)}</span>`)).join('')
        : '<p class="scan-empty">No old maps or photos cover this view yet.</p>');
    scanOpacity.value = scanLevel;
    scanOut.textContent = scanLevel + '%';
    scanOpacity.style.setProperty('--p', ((scanLevel - 10) / 90) * 100 + '%');
    scanNote.hidden = !shownScan;
    if (shownScan) {
      const label = usgsLoading && shownScan === USGS_ENTRY ? 'Loading USGS map…' : (shownScan === USGS_ENTRY || shownScan === NJ_ENTRY ? '' : 'Scan: ') + shownLabel();
      scanNote.textContent = label;
      scanNote.setAttribute('aria-label', `${label}. Change old map or photo`);
    }
  }
  scanList.addEventListener('click', (e) => {
    const b = e.target.closest('.scan-opt'); if (!b) return;
    scanMode = b.dataset.v; store.set('scan', scanMode); updateScan();
  });
  scanOpacity.addEventListener('input', () => {
    scanLevel = +scanOpacity.value; store.set('scanOpacity', scanLevel);
    if (shownScan && shownScan !== USGS_ENTRY && shownScan !== NJ_ENTRY) for (const id of scanLayerIds(shownScan)) if (map.getLayer(id)) map.setPaintProperty(id, 'raster-opacity', scanLevel / 100);
    usgs.setOpacity(scanLevel / 100);
    nj.setOpacity(scanLevel / 100);
    renderScans();
  });
  usgs.setOpacity(scanLevel / 100);
  nj.setOpacity(scanLevel / 100);
  scanNote.addEventListener('click', () => toggleLayers(true));
  // Padding changes (the time sheet resizing) also fire moveend; they don't change the place.
  map.on('moveend', (e) => { if (!e.fromPadding) scheduleScan(); });

  map.on('style.load', () => {
    ohmDates.constrainStyleToDateRange(map); // the style arrives fresh, so constrain every layer once
    applyTime();
    addTodayOverlay();
    shownScan = null; // a new style has no scan layers yet
    usgs.restore();
    nj.restore();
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
    for (const b of eras.querySelectorAll('button')) b.setAttribute('aria-pressed', String(+b.dataset.y === y && !isDay));
  }
  function setDate(d, { save = true } = {}) {
    date = d;
    render();
    if (styleReady) { applyTime(); scheduleScan(); }
    if (save) { setHashParam('date', date); store.set('date', date); }
  }
  function setYear(y) {
    y = Math.round(+y);
    if (!Number.isFinite(y) || y < 1) return;
    y = Math.min(y, THIS_YEAR);
    setDate(String(y));
  }

  // The chips show the years that have old maps or photos under the map's centre, when there are
  // any (so you can jump straight to them), and a general list of dates otherwise.
  let erasKey = '';
  function renderEras(mapYears = []) {
    const list = mapYears.length ? mapYears.slice(-40) : ERAS;
    const key = (mapYears.length ? 'maps:' : 'eras:') + list.join();
    if (key === erasKey) return;
    erasKey = key;
    eras.setAttribute('aria-label', mapYears.length ? 'Years with old maps here' : 'Jump to a year');
    eras.innerHTML = (mapYears.length ? '<span class="eras-label" aria-hidden="true">Maps from</span>' : '') +
      list.map((y) => `<button type="button" data-y="${y}" aria-pressed="false">${y}</button>`).join('') +
      `<button type="button" data-y="${THIS_YEAR}" aria-pressed="false">Today</button>`;
    render();
  }
  renderEras();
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

  // ---------- Your location ----------
  // A blue dot as in Apple Maps, always on the map once the browser shares your position:
  // a halo shows how precise the position is, and a beam shows your direction while you move.
  // The arrow button centres the map on you and keeps it there until you drag the map.
  const locateBtn = $('locateBtn');
  const canLocate = window.isSecureContext && 'geolocation' in navigator;
  const meEl = document.createElement('div');
  meEl.className = 'me';
  meEl.innerHTML = '<div class="me-beam"></div><div class="me-dot"></div>';
  const accEl = document.createElement('div');
  accEl.className = 'me-acc';
  const meMarker = new maplibregl.Marker({ element: meEl, rotationAlignment: 'map', pitchAlignment: 'viewport' });
  const accMarker = new maplibregl.Marker({ element: accEl, rotationAlignment: 'map', pitchAlignment: 'map' });
  let me = null; // last position: { lng, lat, accuracy, heading }
  let watchId = null;
  let follow = false; // keep the map centred on you
  let centreNext = false; // centre the map when the next position arrives
  let zoomInNext = false; // ... and zoom in to it
  let asked = false; // the user pressed the button, so report problems

  function setFollow(on) {
    if (on !== follow) {
      // while following, pinch and scroll zoom around you rather than around the fingers or pointer
      const around = on ? { around: 'center' } : undefined;
      map.scrollZoom.disable(); map.scrollZoom.enable(around);
      map.touchZoomRotate.enable(around);
    }
    follow = on;
    locateBtn.setAttribute('aria-pressed', String(on));
  }
  function setWaiting(on, zoomIn = false) {
    centreNext = on;
    zoomInNext = on && zoomIn;
    locateBtn.classList.toggle('busy', on);
  }
  function sizeAccuracy() {
    if (!me) return;
    const metresPerPx = (40075016.686 * Math.cos((me.lat * Math.PI) / 180)) / (512 * 2 ** map.getZoom());
    const d = (2 * me.accuracy) / metresPerPx;
    accEl.hidden = d < 30 || d > 6000; // hidden when the dot covers it, or when it fills the screen
    accEl.style.width = accEl.style.height = Math.min(d, 6000) + 'px';
  }
  map.on('zoom', sizeAccuracy);
  function goToMe(zoomIn) {
    const at = new maplibregl.LngLat(me.lng, me.lat);
    if (zoomIn) map.fitBounds(maplibregl.LngLatBounds.fromLngLat(at, Math.max(me.accuracy, 60)), { maxZoom: 15.5, duration: 1400 });
    else if (map.getBounds().contains(at)) map.easeTo({ center: at, duration: 600 });
    else map.flyTo({ center: at, zoom: map.getZoom() }); // far away: fly out and back in
  }
  function onPosition(pos) {
    const c = pos.coords;
    const first = !me;
    const moving = c.speed == null || c.speed >= 0.5; // a heading means something only while moving
    me = { lng: c.longitude, lat: c.latitude, accuracy: c.accuracy || 0, heading: Number.isFinite(c.heading) && c.heading >= 0 && moving ? c.heading : null };
    meMarker.setLngLat([me.lng, me.lat]);
    accMarker.setLngLat([me.lng, me.lat]);
    if (first) { accMarker.addTo(map); meMarker.addTo(map); }
    meEl.classList.remove('stale');
    meEl.classList.toggle('heading', me.heading !== null);
    if (me.heading !== null) meMarker.setRotation(me.heading);
    sizeAccuracy();
    if (centreNext) {
      const zoomIn = zoomInNext || map.getZoom() < 13;
      setWaiting(false);
      setFollow(true);
      goToMe(zoomIn);
    } else if (follow && !map.isMoving()) { // (mid-flight or mid-pinch, the next position will do)
      const p = map.project([me.lng, me.lat]), mid = map.project(map.getCenter());
      if (Math.hypot(p.x - mid.x, p.y - mid.y) > 3) goToMe(false);
    }
  }
  function onPositionError(err) {
    if (err.code === 1) { // permission denied: stop, and take the dot away
      stopWatch();
      me = null;
      meMarker.remove(); accMarker.remove();
      setFollow(false);
      if (centreNext && asked) toast('Location is turned off for this site.');
      setWaiting(false);
    } else { // no position right now; the watch carries on
      if (me) meEl.classList.add('stale'); // grey until a fresh position
      if (centreNext && asked) { toast('Couldn’t find your location.'); setWaiting(false); }
    }
  }
  function startWatch() {
    if (watchId === null) watchId = navigator.geolocation.watchPosition(onPosition, onPositionError, { enableHighAccuracy: true, maximumAge: 5000 });
  }
  function stopWatch() {
    if (watchId !== null) navigator.geolocation.clearWatch(watchId);
    watchId = null;
  }
  locateBtn.addEventListener('click', () => {
    if (!canLocate) return toast('Location needs https:// or localhost.');
    asked = true;
    if (me && watchId !== null) { setFollow(true); goToMe(map.getZoom() < 13); return; }
    setWaiting(true);
    startWatch(); // also asks again if permission was refused before
  });
  // Dragging the map, choosing a search result or opening a link stops following you (and
  // cancels a pending jump to you). Zooming, turning and tilting don't.
  function stopFollowing() { setFollow(false); setWaiting(false); }
  map.on('dragstart', stopFollowing);
  addEventListener('hashchange', stopFollowing); // the app's own link updates don't fire this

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
  // A pin on the place you picked, with its name; it goes when the search box is cleared
  const pinEl = document.createElement('div');
  pinEl.className = 'pin';
  pinEl.innerHTML = '<svg viewBox="0 0 30 40" aria-hidden="true"><path d="M15 38.5S27.5 24.5 27.5 14a12.5 12.5 0 0 0-25 0C2.5 24.5 15 38.5 15 38.5z"/><circle cx="15" cy="14" r="4.6"/></svg><span class="pin-label"></span>';
  const pin = new maplibregl.Marker({ element: pinEl, anchor: 'bottom' });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = q.value.trim();
    if (!text) return;
    searchAbort?.abort(); searchAbort = new AbortController();
    results.hidden = false; results.innerHTML = '<li class="empty">Searching…</li>';
    try {
      const b = map.getBounds(); // prefer (but don't require) places in view
      const box = [b.getWest(), b.getNorth(), b.getEast(), b.getSouth()].map((v) => v.toFixed(4)).join(',');
      const url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&viewbox=' + box + '&q=' + encodeURIComponent(text);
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
        stopFollowing();
        map.fitBounds([[bb[2], bb[0]], [bb[3], bb[1]]], { maxZoom: 16, duration: 1600 });
        const name = b.querySelector('b').textContent;
        pinEl.querySelector('.pin-label').textContent = name;
        pinEl.setAttribute('title', r.display_name);
        pin.setLngLat([+r.lon, +r.lat]).addTo(map);
        results.hidden = true; q.value = name; q.blur();
      };
    } catch (err) {
      if (err.name !== 'AbortError') results.innerHTML = '<li class="empty">Search isn’t available right now.</li>';
    }
  });
  q.addEventListener('input', () => { if (!q.value) { results.hidden = true; pin.remove(); } });
  document.addEventListener('pointerdown', (e) => { if (!form.contains(e.target)) results.hidden = true; });

  // ---------- Share ----------
  $('shareBtn').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(location.href); toast('Link copied: this place, in ' + (date.includes('-') ? formatDate(date) : date) + '.'); }
    catch { toast('Copy the address bar to share this view.'); }
  });

  // ---------- Layout: keep the map centred above the time sheet ----------
  let sheetH = 0;
  const sheetObserver = new ResizeObserver(() => {
    const h = sheet.offsetHeight + 16;
    if (Math.abs(h - sheetH) < 2) return;
    sheetH = h;
    document.documentElement.style.setProperty('--sheet-h', h + 'px');
    map.setPadding({ top: 0, left: 0, right: 0, bottom: h }, { fromPadding: true });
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
  // Show the user's location from the start; open on it unless the link already points somewhere
  if (canLocate) {
    if (!hasView) setWaiting(true, true);
    startWatch();
  }
}
