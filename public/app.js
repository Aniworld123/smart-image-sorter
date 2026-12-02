/* Smart Image Sorter — app logic (vanilla JS, no build step) */
(() => {
  'use strict';

  /* ------------------------------------------------------------------ */
  /* Tiny helpers                                                        */
  /* ------------------------------------------------------------------ */
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const enc = encodeURIComponent;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icon = (name, cls = '') => `<svg class="icon ${cls}"><use href="#i-${name}"/></svg>`;
  const fmtBytes = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`);
  const CAT_COLORS = ['#F97316', '#0EA5E9', '#10B981', '#8B5CF6', '#EF4444', '#D97706', '#14B8A6', '#EC4899', '#64748B', '#84CC16', '#F43F5E', '#3B82F6'];
  const catColor = (i) => CAT_COLORS[i % CAT_COLORS.length];

  async function api(path, opts = {}) {
    const r = await fetch(path, { headers: { 'content-type': 'application/json' }, ...opts });
    const text = await r.text();
    let data;
    try { data = text ? JSON.parse(text) : {}; } catch { data = { error: text.slice(0, 200) }; }
    if (!r.ok && !data.error) data.error = `HTTP ${r.status}`;
    return data;
  }

  let toastTimer = null;
  function toast(msg, kind = 'ok') {
    const el = $('#toast');
    el.textContent = msg;
    el.className = `toast ${kind}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), kind === 'error' ? 6000 : 3500);
  }

  /* ------------------------------------------------------------------ */
  /* i18n                                                                */
  /* ------------------------------------------------------------------ */
  function detectLang() { try { return navigator.language.toLowerCase().startsWith('vi') ? 'vi' : 'en'; } catch { return 'en'; } }
  let LANG = localStorage.getItem('sis.lang') || detectLang();
  function t(key, vars) {
    const dict = I18N[LANG] || I18N.en;
    let s = dict[key] ?? I18N.en[key] ?? key;
    if (vars) for (const k of Object.keys(vars)) s = s.split(`{${k}}`).join(String(vars[k] ?? ''));
    return s;
  }
  function applyI18n() {
    document.documentElement.lang = LANG;
    $$('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
    $$('[data-i18n-ph]').forEach((el) => { el.placeholder = t(el.dataset.i18nPh); });
    $$('[data-i18n-title]').forEach((el) => { el.title = t(el.dataset.i18nTitle); });
    document.title = `${t('app.name')} · ${t('app.tagline')}`;
    $$('.lang-switch button').forEach((b) => b.classList.toggle('active', b.dataset.lang === LANG));
  }

  /* ------------------------------------------------------------------ */
  /* State & persistence                                                 */
  /* ------------------------------------------------------------------ */
  const state = {
    lang: LANG, folder: '', output: '', recursive: true, engine: 'builtin', preset: 'people_scenes',
    provider: 'openai', apiBase: '', apiModel: '', apiKey: '', rememberKey: false, concurrency: 3,
    categories: null, extra: '', onlyNew: true, mode: 'copy', groupByDate: false, includeUncat: false, sortBy: 'name',
    images: [], results: new Map(), filter: 'all', selection: new Set(),
    running: false, stopRequested: false, detector: null, builtinStatus: { kind: 'idle', vars: {} },
    lbList: [], lbIndex: -1, cardMap: new Map(), providers: {}, health: null, sortResult: null,
  };

  function loadSettings() {
    try { Object.assign(state, JSON.parse(localStorage.getItem('sis.settings') || '{}')); } catch { /* ignore */ }
    LANG = state.lang || localStorage.getItem('sis.lang') || LANG;
  }
  function collectSettings() {
    return {
      lang: LANG, folder: $('#folder-input').value.trim(), output: $('#output-input').value.trim(),
      recursive: $('#opt-recursive').checked, engine: state.engine, preset: state.preset, categories: state.categories,
      provider: $('#api-provider').value, apiBase: $('#api-base').value.trim(), apiModel: $('#api-model').value.trim(),
      apiKey: $('#api-remember').checked ? $('#api-key').value.trim() : '', rememberKey: $('#api-remember').checked,
      concurrency: Number($('#api-concurrency').value) || 3, extra: $('#extra-instructions').value, onlyNew: $('#opt-only-new').checked,
      mode: state.mode, groupByDate: $('#opt-group-date').checked, includeUncat: $('#opt-include-uncat').checked, sortBy: $('#sort-by').value,
    };
  }
  function saveSettings() { try { localStorage.setItem('sis.settings', JSON.stringify(collectSettings())); } catch { /* quota */ } }

  /* ------------------------------------------------------------------ */
  /* Category presets                                                    */
  /* ------------------------------------------------------------------ */
  const PRESETS = {
    people_scenes: {
      en: [
        { id: 'people', name: 'People', desc: 'Photos where one or more persons are clearly visible: portraits, selfies, groups, crowds, people at events.' },
        { id: 'scenes', name: 'Scenes', desc: 'Photos without people: landscapes, city views, interiors, food, animals, objects, screenshots.' },
      ],
      vi: [
        { id: 'people', name: 'Có người', desc: 'Ảnh có một hoặc nhiều người xuất hiện rõ: chân dung, ảnh tự chụp, nhóm, đám đông, sự kiện.' },
        { id: 'scenes', name: 'Khung cảnh', desc: 'Ảnh không có người: phong cảnh, phố, nội thất, đồ ăn, động vật, đồ vật, ảnh chụp màn hình.' },
      ],
    },
    detailed: {
      en: [
        { id: 'people', name: 'People', desc: 'Photos with one or more visible persons (portraits, groups, selfies, crowds).' },
        { id: 'nature', name: 'Nature', desc: 'Landscapes, beach, mountains, forest, sky, parks, gardens — outdoors without people.' },
        { id: 'urban', name: 'Urban', desc: 'City streets, buildings, architecture, public places, infrastructure — outdoors without people.' },
        { id: 'indoor', name: 'Indoor', desc: 'Interiors: rooms, office, kitchen, furniture, decoration, everyday objects.' },
        { id: 'food', name: 'Food', desc: 'Meals, dishes, drinks, fruits, restaurant plates.' },
        { id: 'animals', name: 'Animals', desc: 'Pets, birds, wild animals (no people).' },
        { id: 'vehicles', name: 'Vehicles', desc: 'Cars, motorbikes, bicycles, buses, trains, boats, planes (no people).' },
        { id: 'screenshots', name: 'Screenshots', desc: 'Phone or desktop screen captures, UI captures, chats, maps.' },
        { id: 'other', name: 'Other', desc: 'Anything that does not fit above: documents, memes, text, products, art.' },
      ],
      vi: [
        { id: 'people', name: 'Có người', desc: 'Ảnh có một hoặc nhiều người xuất hiện (chân dung, nhóm, tự chụp, đám đông).' },
        { id: 'nature', name: 'Thiên nhiên', desc: 'Phong cảnh, biển, núi, rừng, bầu trời, công viên, vườn — ngoài trời, không có người.' },
        { id: 'urban', name: 'Đô thị', desc: 'Phố xá, tòa nhà, kiến trúc, nơi công cộng, hạ tầng — ngoài trời, không có người.' },
        { id: 'indoor', name: 'Trong nhà', desc: 'Nội thất: phòng, văn phòng, bếp, đồ nội thất, đồ trang trí, đồ dùng.' },
        { id: 'food', name: 'Đồ ăn', desc: 'Món ăn, đồ uống, trái cây, món ở nhà hàng.' },
        { id: 'animals', name: 'Động vật', desc: 'Thú cưng, chim, động vật hoang dã (không có người).' },
        { id: 'vehicles', name: 'Phương tiện', desc: 'Ô tô, xe máy, xe đạp, xe buýt, tàu, thuyền, máy bay (không có người).' },
        { id: 'screenshots', name: 'Ảnh chụp màn hình', desc: 'Ảnh chụp màn hình điện thoại/máy tính, giao diện app, tin nhắn, bản đồ.' },
        { id: 'other', name: 'Khác', desc: 'Không thuộc danh mục nào ở trên: tài liệu, ảnh chế, văn bản, sản phẩm, nghệ thuật.' },
      ],
    },
  };
  const SCENE_IDS = new Set(['scenes', 'nature', 'urban', 'indoor', 'other', 'food', 'animals', 'vehicles', 'screenshots']);

  function slug(name) {
    return String(name).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'cat';
  }
  function parseCustom(raw) {
    const seen = new Set();
    return String(raw).split(/[,\n;]/).map((s) => s.trim()).filter(Boolean).map((name, i) => {
      let id = slug(name); let k = 2;
      while (seen.has(id)) id = `${slug(name)}-${k++}`;
      seen.add(id);
      return { id, name, desc: '' };
    });
  }

  function applyPreset(key, { silent } = {}) {
    const changed = key !== state.preset;
    state.preset = key;
    $('#preset-select').value = key;
    if (key === 'custom') {
      const raw = $('#cat-add-input').value.trim();
      if (raw) { state.categories = parseCustom(raw); $('#cat-add-input').value = ''; }
      else if (!Array.isArray(state.categories) || !state.categories.length) state.categories = (LANG === 'vi')
        ? [{ id: 'gia-dinh', name: 'Gia đình', desc: '' }, { id: 'du-lich', name: 'Du lịch', desc: '' }, { id: 'khac', name: 'Khác', desc: '' }]
        : [{ id: 'family', name: 'Family', desc: '' }, { id: 'travel', name: 'Travel', desc: '' }, { id: 'other', name: 'Other', desc: '' }];
    } else {
      state.categories = (PRESETS[key][LANG] || PRESETS[key].en).map((c) => ({ ...c }));
    }
    if (changed && state.results.size) { state.results.clear(); if (!silent) toast(t('toast.cleared'), 'warn'); }
    renderCategoryChips();
    refreshSelects();
    renderGrid();
    saveSettings();
  }
  function renderCategoryChips() {
    const wrap = $('#cat-chips');
    wrap.innerHTML = '';
    state.categories.forEach((c, i) => {
      const chip = document.createElement('span');
      chip.className = 'chip';
      chip.style.setProperty('--c', catColor(i));
      chip.innerHTML = `<span class="dot"></span>${esc(c.name)}${state.categories.length > 2 ? `<button type="button" class="chip-x" title="${esc(t('common.remove'))}">×</button>` : ''}`;
      chip.querySelector('.chip-x')?.addEventListener('click', () => {
        state.categories.splice(i, 1);
        renderCategoryChips(); refreshSelects(); renderGrid(); saveSettings();
      });
      wrap.appendChild(chip);
    });
    const btn = $('#btn-cat-add');
    const key = state.preset === 'custom' ? 'step2.applyCustom' : 'step2.addCat';
    btn.dataset.i18n = key;
    btn.textContent = t(key);
  }
  function addCategoriesFromInput() {
    const raw = $('#cat-add-input').value.trim();
    if (!raw) return;
    if (state.preset === 'custom') { state.categories = parseCustom(raw); }
    else {
      const names = raw.split(/[,\n;]/).map((s) => s.trim()).filter(Boolean);
      for (const n of names) if (!state.categories.some((c) => c.name.toLowerCase() === n.toLowerCase())) state.categories.push(...parseCustom(n));
    }
    $('#cat-add-input').value = '';
    renderCategoryChips(); refreshSelects(); renderGrid(); saveSettings();
  }
  const catById = (id) => state.categories.find((c) => c.id === id);
  const catName = (id) => catById(id)?.name || '';
  const catIndex = (id) => state.categories.findIndex((c) => c.id === id);
  function catIdOf(p) { const r = state.results.get(p); return r && catById(r.cat) ? r.cat : null; }
  function catOptionsHtml(selected) {
    return `<option value="">${esc(t('cat.clear'))}</option>` + state.categories.map((c) => `<option value="${esc(c.id)}"${c.id === selected ? ' selected' : ''}>${esc(c.name)}</option>`).join('');
  }
  function refreshSelects() {
    $('#view-cat').innerHTML = catOptionsHtml(state.lbIndex >= 0 ? (catIdOf(state.lbList[state.lbIndex]?.path) || '') : '');
    $('#bulk-cat').innerHTML = catOptionsHtml('');
    for (const [p, el] of state.cardMap) {
      const sel = el.querySelector('select[data-cat]');
      const cur = catIdOf(p) || sel.value;
      sel.innerHTML = catOptionsHtml(cur);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Image helpers                                                       */
  /* ------------------------------------------------------------------ */
  const imageUrl = (p) => `/api/image?path=${enc(p)}`;
  function loadImage(it) {
    return new Promise((res, rej) => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => res(img);
      img.onerror = () => rej(new Error(`cannot decode ${it.name}`));
      img.src = imageUrl(it.path);
    });
  }
  function drawScaled(img, max) {
    const w = img.naturalWidth || img.width || 1;
    const h = img.naturalHeight || img.height || 1;
    const s = Math.min(1, max / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * s));
    c.height = Math.max(1, Math.round(h * s));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c;
  }
  async function imageToDataUrl(it, max = 1024) {
    try { const img = await loadImage(it); return drawScaled(img, max).toDataURL('image/jpeg', 0.85); }
    catch {
      const r = await api(`${imageUrl(it.path)}&b64=1`);
      if (!r.dataUrl) throw new Error(r.error || 'cannot read image');
      return r.dataUrl;
    }
  }

  /* ------------------------------------------------------------------ */
  /* Built-in engine (TensorFlow.js COCO-SSD + heuristics)               */
  /* ------------------------------------------------------------------ */
  const COCO_MAP = {
    person: ['people'],
    bird: ['animals'], cat: ['animals'], dog: ['animals'], horse: ['animals'], sheep: ['animals'], cow: ['animals'], elephant: ['animals'], bear: ['animals'], zebra: ['animals'], giraffe: ['animals'],
    bicycle: ['vehicles'], car: ['vehicles'], motorcycle: ['vehicles'], airplane: ['vehicles'], bus: ['vehicles'], train: ['vehicles'], truck: ['vehicles'], boat: ['vehicles'],
    banana: ['food'], apple: ['food'], sandwich: ['food'], orange: ['food'], broccoli: ['food'], carrot: ['food'], 'hot dog': ['food'], pizza: ['food'], donut: ['food'], cake: ['food'],
    'traffic light': ['urban'], 'fire hydrant': ['urban'], 'stop sign': ['urban'], bench: ['urban'], 'parking meter': ['urban'],
    chair: ['indoor'], couch: ['indoor'], 'potted plant': ['indoor'], bed: ['indoor'], 'dining table': ['indoor'], toilet: ['indoor'], tv: ['indoor'], laptop: ['indoor'], mouse: ['indoor'], remote: ['indoor'], keyboard: ['indoor'], 'cell phone': ['indoor'], microwave: ['indoor'], oven: ['indoor'], toaster: ['indoor'], sink: ['indoor'], refrigerator: ['indoor'], book: ['indoor'], clock: ['indoor'], vase: ['indoor'], scissors: ['indoor'], 'teddy bear': ['indoor'], 'hair drier': ['indoor'], toothbrush: ['indoor'], umbrella: ['indoor'], handbag: ['indoor'], tie: ['indoor'], suitcase: ['indoor'], backpack: ['indoor'], bottle: ['indoor'], 'wine glass': ['indoor'], cup: ['indoor'], fork: ['indoor'], knife: ['indoor'], spoon: ['indoor'], bowl: ['indoor'],
    frisbee: ['nature'], skis: ['nature'], snowboard: ['nature'], kite: ['nature'], 'sports ball': ['nature'], 'baseball bat': ['nature'], 'baseball glove': ['nature'], skateboard: ['nature'], surfboard: ['nature'], 'tennis racket': ['nature'],
  };
  const URBAN_HINTS = new Set(['traffic light', 'stop sign', 'fire hydrant', 'parking meter', 'bench', 'bus', 'train']);

  function screenshotScore(it, w, h) {
    const name = it.name.toLowerCase();
    if (/screenshot|screen[ _-]?shot|chup\s*man\s*hinh|chụp màn hình|captura|截屏|截图/.test(name)) return 0.9;
    if (it.ext !== '.png' || w < 700) return 0;
    const ar = w / h;
    const phonePortrait = ar > 0.44 && ar < 0.57;   // 9:19.5 … 9:16
    const phoneLandscape = ar > 1.9 && ar < 2.2;
    return phonePortrait || phoneLandscape ? 0.7 : 0;
  }

  function decideFromDetections(preds, W, H, ids) {
    const scores = {}; const why = {};
    for (const p of preds) {
      if (!p || p.score < 0.3) continue;
      if (p.class === 'person') {
        const area = (p.bbox[2] * p.bbox[3]) / Math.max(1, W * H);
        let s = p.score; if (area < 0.015) s *= 0.75;
        if ((scores.people || 0) < s) { scores.people = s; why.people = `person ${(p.score * 100).toFixed(0)}%`; }
        continue;
      }
      for (const c of COCO_MAP[p.class] || []) if ((scores[c] || 0) < p.score) { scores[c] = p.score; why[c] = p.class; }
    }
    if (ids.has('people') && (scores.people || 0) >= 0.4) return { id: 'people', score: scores.people, reason: why.people };
    for (const id of ['animals', 'food', 'vehicles']) if (ids.has(id) && (scores[id] || 0) >= 0.45) return { id, score: scores[id], reason: why[id] };
    let best = null;
    for (const id of ['indoor', 'urban', 'nature']) if (ids.has(id) && (scores[id] || 0) >= 0.45 && (!best || scores[id] > scores[best])) best = id;
    if (best) return { id: best, score: scores[best], reason: why[best] };
    if (ids.has('people') && (scores.people || 0) >= 0.3) return { id: 'people', score: scores.people, reason: why.people };
    return null;
  }

  function colorStats(img) {
    const c = drawScaled(img, 64);
    const { width: W, height: H } = c;
    const d = c.getContext('2d').getImageData(0, 0, W, H).data;
    let sky = 0, green = 0, bright = 0, sat = 0;
    const topRows = Math.floor(H / 3); let topPixels = 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4; const r = d[i], g = d[i + 1], b = d[i + 2];
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b); const l = (mx + mn) / 2; const s = mx === 0 ? 0 : (mx - mn) / mx;
        sat += s; if (l > 205) bright++;
        if (y < topRows) { topPixels++; if (b > r + 12 && b >= g && l > 80) sky++; }
        if (g > r + 12 && g > b + 12 && g > 45) green++;
      }
    }
    const n = W * H;
    return { sky: sky / Math.max(1, topPixels), green: green / n, bright: bright / n, sat: sat / n };
  }

  function sceneHeuristics(stats, preds) {
    if (stats.sky >= 0.3 || stats.green >= 0.2 || (stats.sky >= 0.18 && stats.green >= 0.08)) {
      return { id: 'nature', score: Math.min(0.9, 0.55 + Math.max(stats.sky * 0.5, stats.green)), reason: stats.sky >= 0.18 ? 'sky tones' : 'green tones' };
    }
    const urban = (preds || []).find((p) => URBAN_HINTS.has(p.class) && p.score > 0.4);
    if (urban) return { id: 'urban', score: 0.6, reason: urban.class };
    if (stats.bright > 0.6 && stats.sat < 0.15) return { id: 'other', score: 0.5, reason: 'flat / low colour' };
    return { id: 'indoor', score: 0.5, reason: 'no outdoor cues' };
  }

  function pickCategoryId(id) {
    if (catById(id)) return id;
    if (SCENE_IDS.has(id) && catById('scenes')) return 'scenes';
    if (id === 'people' && state.categories.length) return state.categories[0].id;
    return state.categories[state.categories.length - 1]?.id ?? null;
  }

  async function classifyBuiltin(it, detector) {
    const img = await loadImage(it);
    const W = img.naturalWidth || img.width || 1; const H = img.naturalHeight || img.height || 1;
    const ids = new Set(state.categories.map((c) => c.id));
    if (ids.has('screenshots')) {
      const ss = screenshotScore(it, W, H);
      if (ss >= 0.7) return { cat: 'screenshots', conf: ss, reason: 'file name / dimensions', source: 'builtin' };
    }
    const preds = await detector.detect(drawScaled(img, 800));
    let d = decideFromDetections(preds, W, H, ids);
    if (!d) {
      if (ids.has('nature') || ids.has('indoor') || ids.has('urban') || ids.has('other')) d = sceneHeuristics(colorStats(img), preds);
      else d = { id: 'scenes', score: 0.6, reason: 'no person detected' };
    }
    const cat = pickCategoryId(d.id);
    return { cat, conf: Math.round(d.score * 100) / 100, reason: d.reason || '', source: 'builtin' };
  }

  function setBuiltinStatus(kind, vars = {}) { state.builtinStatus = { kind, vars }; renderBuiltinStatus(); }
  function renderBuiltinStatus() {
    const el = $('#builtin-status'); const { kind, vars } = state.builtinStatus;
    el.className = `status ${kind}`;
    el.textContent = t(`builtin.status.${kind}`, vars);
  }
  async function pollModels(untilReady) {
    for (;;) {
      let st = {};
      try { st = await api('/api/models/status'); } catch { /* server down */ }
      const m = st['coco-ssd'] || {};
      if (m.status === 'ready') { setBuiltinStatus('ready'); return true; }
      if (m.status === 'error') { setBuiltinStatus('error', { msg: m.error || 'download failed' }); return false; }
      if (m.status === 'skipped') { setBuiltinStatus('skipped'); return false; }
      if (m.status === 'downloading') {
        const pct = m.total ? Math.round((m.received / m.total) * 100) : 0;
        setBuiltinStatus('downloading', { pct, mb: (m.received / 1048576).toFixed(1) });
      } else setBuiltinStatus('idle');
      if (!untilReady) return false;
      await sleep(1000);
    }
  }
  async function ensureDetector() {
    if (state.detector) return state.detector;
    if (typeof tf === 'undefined' || typeof cocoSsd === 'undefined') { setBuiltinStatus('error', { msg: 'TensorFlow.js failed to load' }); throw new Error('tf missing'); }
    setBuiltinStatus('loading');
    if (!(await pollModels(true))) throw new Error(t('step2.modelNotReady'));
    try { if (!(await tf.setBackend('webgl'))) await tf.setBackend('cpu'); } catch { try { await tf.setBackend('cpu'); } catch { /* ignore */ } }
    await tf.ready();
    state.detector = await cocoSsd.load({ base: 'lite_mobilenet_v2', modelUrl: '/models/coco-ssd/model.json' });
    setBuiltinStatus('ready');
    return state.detector;
  }

  /* ------------------------------------------------------------------ */
  /* AI API engine                                                       */
  /* ------------------------------------------------------------------ */
  function getApiConfig() {
    const p = state.providers[$('#api-provider').value] || {};
    return {
      provider: $('#api-provider').value,
      baseUrl: $('#api-base').value.trim() || p.base || '',
      model: $('#api-model').value.trim() || p.model || '',
      apiKey: $('#api-key').value.trim(),
      concurrency: Number($('#api-concurrency').value) || 3,
    };
  }
  function validateApi(cfg) {
    if (!cfg.baseUrl) return t('api.errBase');
    if (!cfg.model) return t('api.errModel');
    if (!cfg.apiKey && !(state.providers[cfg.provider] || {}).noKey) return t('api.errKey');
    return null;
  }
  function matchCategory(raw) {
    if (!raw) return null;
    const n = String(raw).trim().toLowerCase();
    let c = state.categories.find((x) => x.name.toLowerCase() === n || x.id === n);
    if (!c) c = state.categories.find((x) => n.includes(x.name.toLowerCase()));
    if (!c) c = state.categories.find((x) => x.name.toLowerCase().includes(n));
    return c ? c.id : null;
  }
  async function classifyApi(it, cfg) {
    const image = await imageToDataUrl(it, 1024);
    const res = await api('/api/ai/classify', {
      method: 'POST',
      body: JSON.stringify({ provider: cfg.provider, baseUrl: cfg.baseUrl, apiKey: cfg.apiKey, model: cfg.model, image, categories: state.categories.map((c) => ({ name: c.name, desc: c.desc || '' })), extra: $('#extra-instructions').value.trim(), lang: LANG }),
    });
    if (res.error) throw new Error(res.error);
    const cat = matchCategory(res.category);
    return { cat, conf: Math.round((res.confidence ?? 0.5) * 100) / 100, reason: res.reason || '', source: 'api', raw: res.category };
  }

  /* ------------------------------------------------------------------ */
  /* Classification runner                                               */
  /* ------------------------------------------------------------------ */
  function setProgress(done, total) {
    $('#progress-wrap').classList.toggle('hidden', total === 0);
    $('#progress-bar').style.width = `${total ? Math.round((done / total) * 100) : 0}%`;
    $('#progress-text').textContent = t('step2.progress', { done, total });
  }
  function toggleRunUI(running) {
    $('#btn-classify').classList.toggle('hidden', running);
    $('#btn-stop').classList.toggle('hidden', !running);
    $('#btn-classify').disabled = running;
  }
  async function runClassification(only) {
    if (state.running) return;
    const targets = only ? state.images.filter((it) => only.has(it.path)) : state.images.filter((it) => !(state.onlyNew && catIdOf(it.path)));
    if (!targets.length) { toast(state.images.length ? t('step2.allDone') : t('step2.noImages'), 'warn'); return; }
    let cfg = null;
    if (state.engine === 'api') {
      cfg = getApiConfig();
      const err = validateApi(cfg);
      if (err) { toast(err, 'error'); return; }
    } else if (state.preset === 'custom') toast(t('step2.customBuiltin'), 'warn');

    state.running = true; state.stopRequested = false; toggleRunUI(true);
    const t0 = performance.now(); let done = 0; let errors = 0; const total = targets.length;
    setProgress(0, total);
    const after = (it) => { done++; setProgress(done, total); updateCard(it.path); if (state.lbIndex >= 0 && state.lbList[state.lbIndex]?.path === it.path) renderViewer(); };
    try {
      if (state.engine === 'builtin') {
        const det = await ensureDetector();
        for (const it of targets) {
          if (state.stopRequested) break;
          try { state.results.set(it.path, await classifyBuiltin(it, det)); } catch (e) { errors++; console.warn('[builtin]', it.name, e); }
          after(it);
          await sleep(0);
        }
      } else {
        let idx = 0;
        const worker = async () => {
          while (!state.stopRequested && idx < targets.length) {
            const it = targets[idx++];
            try { state.results.set(it.path, await classifyApi(it, cfg)); } catch (e) { errors++; console.warn('[api]', it.name, e); }
            after(it);
          }
        };
        await Promise.all(Array.from({ length: Math.max(1, Math.min(8, cfg.concurrency)) }, worker));
      }
    } catch (e) {
      console.error(e);
      toast(e?.message || String(e), 'error');
    } finally {
      state.running = false; toggleRunUI(false); renderStats(); refreshSelects();
    }
    const secs = ((performance.now() - t0) / 1000).toFixed(1);
    if (state.stopRequested) toast(t('step2.stopped', { n: done, total }), 'warn');
    else toast(t('step2.done', { n: done, s: secs, e: errors }), errors && !done ? 'error' : 'ok');
  }

  function assign(path, catId, source = 'manual') {
    if (!catId) state.results.delete(path);
    else state.results.set(path, { cat: catId, conf: 1, reason: '', source });
    updateCard(path); renderStats();
    if (state.lbIndex >= 0 && state.lbList[state.lbIndex]?.path === path) renderViewer();
  }

  /* ------------------------------------------------------------------ */
  /* Scan + grid                                                         */
  /* ------------------------------------------------------------------ */
  function showScanResult(msg, kind) { const el = $('#scan-result'); el.className = `hint ${kind}`; el.textContent = msg; }
  async function doScan(folder) {
    folder = (folder ?? $('#folder-input').value).trim();
    if (!folder) { toast(t('step1.invalid', { p: '' }), 'warn'); $('#folder-input').focus(); return; }
    const btn = $('#btn-scan'); const span = btn.querySelector('span'); const old = span.textContent;
    btn.disabled = true; span.textContent = t('step1.scanning');
    try {
      const res = await api('/api/scan', { method: 'POST', body: JSON.stringify({ folder, recursive: $('#opt-recursive').checked }) });
      if (res.error) { showScanResult(t('step1.invalid', { p: res.path || folder }), 'error'); return; }
      state.folder = res.root; state.images = res.images || [];
      state.results.clear(); state.selection.clear(); state.filter = 'all'; state.sortResult = null;
      $('#sort-result').classList.add('hidden');
      $('#folder-input').value = res.root;
      const out = $('#output-input').value.trim();
      if (!out || /[/\\]_sorted$/.test(out)) $('#output-input').value = `${res.root}/_sorted`;
      const msgs = [];
      if (!res.count) msgs.push(t('step1.notFound'));
      else msgs.push(t('step1.found', { n: res.count, size: fmtBytes(res.totalBytes || 0), ms: res.ms }));
      if (res.truncated) msgs.push(t('step1.limit', { n: res.limit }));
      if (res.skipped) msgs.push(t('step1.skipped', { n: res.skipped }));
      showScanResult(msgs.join(' · '), res.count ? 'ok' : 'warn');
      renderGrid(); saveSettings();
    } finally { btn.disabled = false; span.textContent = old; }
  }

  function visibleImages() {
    let list = state.filter === 'all' ? state.images.slice()
      : state.filter === 'none' ? state.images.filter((it) => !catIdOf(it.path))
        : state.images.filter((it) => catIdOf(it.path) === state.filter);
    const sb = $('#sort-by').value;
    if (sb === 'date') list.sort((a, b) => String(b.date).localeCompare(String(a.date)));
    else if (sb === 'category') list.sort((a, b) => { const ia = catIndex(catIdOf(a.path)), ib = catIndex(catIdOf(b.path)); return ((ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib)) || a.name.localeCompare(b.name); });
    return list;
  }

  function renderGrid() {
    const grid = $('#grid'); grid.innerHTML = ''; state.cardMap.clear();
    const list = visibleImages();
    if (!state.images.length) {
      grid.innerHTML = `<div class="empty">${icon('image')}<h3>${esc(t('empty.title'))}</h3><p>${esc(t('empty.body'))}</p></div>`;
      renderStats();
      return;
    }
    if (!list.length) {
      const label = state.filter === 'none' ? t('toolbar.unclassified') : (catName(state.filter) || '');
      grid.innerHTML = `<div class="empty">${icon('check')}<h3>${esc(t('empty.filtered', { label }))}</h3></div>`;
      renderStats();
      return;
    }
    const frag = document.createDocumentFragment();
    for (const it of list) {
      const el = document.createElement('div');
      el.className = 'card-img'; el.dataset.path = it.path;
      el.innerHTML = `
        <img loading="lazy" decoding="async" src="${esc(imageUrl(it.path))}" alt="${esc(it.name)}">
        <label class="check"><input type="checkbox" data-sel ${state.selection.has(it.path) ? 'checked' : ''}></label>
        <span class="badge"></span>
        <div class="name" title="${esc(it.name)}">${esc(it.name)}</div>
        <div class="quick"><select data-cat aria-label="${esc(t('grid.assign'))}"></select></div>
        <div class="unsupported">${icon('image')}<span>${esc(t('grid.unsupported'))}</span></div>`;
      el.classList.toggle('selected', state.selection.has(it.path));
      frag.appendChild(el);
      state.cardMap.set(it.path, el);
    }
    grid.appendChild(frag);
    for (const it of list) updateCard(it.path);
    renderStats();
  }

  function updateCard(path) {
    const el = state.cardMap.get(path); if (!el) return;
    const id = catIdOf(path);
    const badge = el.querySelector('.badge'); const sel = el.querySelector('select[data-cat]');
    const cur = sel.value;
    sel.innerHTML = catOptionsHtml(id || '');
    if (id) {
      const r = state.results.get(path); const i = catIndex(id);
      badge.className = `badge show${(r.conf ?? 1) < 0.5 ? ' low' : ''}`;
      badge.style.setProperty('--c', catColor(i));
      badge.innerHTML = `<span class="dot"></span>${esc(catName(id))}<span class="pct">${Math.round((r.conf ?? 0) * 100)}%</span>`;
      el.classList.add('done');
    } else { badge.className = 'badge'; badge.innerHTML = ''; el.classList.remove('done'); }
    void cur;
  }

  function renderStats() {
    const total = state.images.length; let classified = 0; const counts = {};
    for (const it of state.images) { const id = catIdOf(it.path); if (id) { classified++; counts[id] = (counts[id] || 0) + 1; } }
    $('#stats').innerHTML = total
      ? `<span><b>${total}</b> ${esc(t('toolbar.images'))}</span><span><b>${classified}</b> ${esc(t('toolbar.classified'))}</span><span><b>${total - classified}</b> ${esc(t('toolbar.unclassified'))}</span>`
      : '';
    const fc = $('#filter-chips'); fc.innerHTML = '';
    const mk = (key, label, n, color) => {
      const b = document.createElement('button'); b.type = 'button';
      b.className = `chip btn-chip${state.filter === key ? ' active' : ''}`;
      if (color) b.style.setProperty('--c', color);
      b.dataset.filter = key;
      b.innerHTML = `<span class="dot"></span>${esc(label)} <span class="n">${n}</span>`;
      fc.appendChild(b);
    };
    if (total) {
      mk('all', t('toolbar.all'), total);
      state.categories.forEach((c, i) => mk(c.id, c.name, counts[c.id] || 0, catColor(i)));
      mk('none', t('toolbar.unclassified'), total - classified, '#A8A29E');
    }
    const bar = $('#bulk-bar');
    bar.classList.toggle('hidden', !state.selection.size);
    $('#bulk-count').textContent = t('toolbar.bulk', { n: state.selection.size });
    $('#step-source').classList.toggle('active', total > 0);
    $('#step-classify').classList.toggle('active', classified > 0);
  }

  /* ------------------------------------------------------------------ */
  /* Viewer (lightbox)                                                   */
  /* ------------------------------------------------------------------ */
  function openViewer(path) {
    state.lbList = visibleImages();
    state.lbIndex = state.lbList.findIndex((it) => it.path === path);
    if (state.lbIndex < 0) { const it = state.images.find((x) => x.path === path); state.lbList = it ? [it] : []; state.lbIndex = 0; }
    if (!state.lbList.length) return;
    $('#modal-view').classList.remove('hidden');
    renderViewer();
  }
  function renderViewer() {
    const it = state.lbList[state.lbIndex]; if (!it) return;
    const img = $('#view-img');
    img.classList.remove('hidden');
    img.onerror = () => { img.classList.add('hidden'); toast(t('grid.noDisplay'), 'warn'); };
    img.src = imageUrl(it.path);
    $('#view-name').textContent = it.name;
    $('#view-meta').innerHTML = `<span><b>${esc(t('grid.size'))}:</b> ${fmtBytes(it.size)}</span><span><b>${esc(t('grid.date'))}:</b> ${esc((it.date || '').slice(0, 10))}</span><span><b>${esc(t('grid.path'))}:</b> ${esc(it.rel)}</span>`;
    $('#view-cat').innerHTML = catOptionsHtml(catIdOf(it.path) || '');
    $('#view-counter').textContent = t('grid.of', { i: state.lbIndex + 1, n: state.lbList.length });
    renderViewResult(it);
  }
  function renderViewResult(it) {
    const el = $('#view-result'); const r = state.results.get(it.path);
    if (!r || !catIdOf(it.path)) { el.innerHTML = `<span class="muted">${esc(t('grid.notClassified'))}</span>`; return; }
    el.innerHTML = `<div><b>${esc(catName(r.cat))}</b> · ${esc(t(`grid.source.${r.source || 'manual'}`))}</div><div>${esc(t('grid.confidence'))}: <b>${Math.round((r.conf ?? 0) * 100)}%</b>${r.reason ? `<br>${esc(t('grid.reason'))}: <span class="muted">${esc(r.reason)}</span>` : ''}</div>`;
  }
  function viewerStep(delta) {
    if (!state.lbList.length) return;
    state.lbIndex = (state.lbIndex + delta + state.lbList.length) % state.lbList.length;
    renderViewer();
  }
  function closeViewer() { $('#modal-view').classList.add('hidden'); state.lbIndex = -1; }

  /* ------------------------------------------------------------------ */
  /* Folder browser                                                      */
  /* ------------------------------------------------------------------ */
  let browsePath = '';
  async function loadBrowse(p) {
    const r = await api(`/api/folders${p ? `?path=${enc(p)}` : ''}`);
    browsePath = r.path || p || '';
    $('#browse-path').value = browsePath;
    const list = $('#browse-list');
    if (!r.dirs?.length) { list.innerHTML = `<div class="browse-empty">${esc(t('browse.empty'))}</div>`; return; }
    list.innerHTML = r.dirs.map((d) => `<div class="browse-item" data-path="${esc(d.path)}">${icon('folder')}<span>${esc(d.name)}</span><span class="chev">${icon('right')}</span></div>`).join('');
  }
  function openBrowse() { $('#modal-browse').classList.remove('hidden'); loadBrowse(state.folder || ''); }

  /* ------------------------------------------------------------------ */
  /* Confirm dialog                                                      */
  /* ------------------------------------------------------------------ */
  let confirmResolve = null;
  function confirmDialog({ title, body, warn, yes }) {
    $('#confirm-title').textContent = title;
    $('#confirm-body').innerHTML = body || '';
    const w = $('#confirm-warn');
    if (warn) { w.textContent = warn; w.classList.remove('hidden'); } else w.classList.add('hidden');
    $('#confirm-yes').textContent = yes || 'OK';
    $('#modal-confirm').classList.remove('hidden');
    return new Promise((res) => { confirmResolve = res; });
  }
  function closeConfirm(v) { $('#modal-confirm').classList.add('hidden'); if (confirmResolve) { confirmResolve(v); confirmResolve = null; } }

  /* ------------------------------------------------------------------ */
  /* Sort / undo / export                                                */
  /* ------------------------------------------------------------------ */
  function collectSortItems() {
    const items = [];
    for (const it of state.images) {
      const id = catIdOf(it.path);
      if (id) items.push({ path: it.path, category: catName(id), date: it.date });
      else if ($('#opt-include-uncat').checked) items.push({ path: it.path, category: t('cat.uncategorized'), date: it.date });
    }
    return items;
  }
  async function doSort() {
    const items = collectSortItems();
    if (!items.length) { toast(t('step3.nothing'), 'warn'); return; }
    const output = $('#output-input').value.trim() || `${state.folder}/_sorted`;
    const cats = {}; for (const i of items) cats[i.category] = (cats[i.category] || 0) + 1;
    const tree = `${esc(basename(output))}/\n` + Object.keys(cats).sort().map((k) => `├─ ${esc(k)}/  (${cats[k]})`).join('\n');
    const body = `<div class="confirm-body-main">${esc(t('step3.confirm.body', { n: items.length, k: Object.keys(cats).length, mode: t(`mode.${state.mode}`), out: output }))}</div><div class="confirm-tree">${tree}</div>`;
    const ok = await confirmDialog({ title: t('step3.confirm.title'), body, warn: state.mode === 'move' ? t('step3.moveWarn') : t('step3.copyWarn'), yes: t('step3.confirmYes') });
    if (!ok) return;
    const btn = $('#btn-sort'); btn.disabled = true;
    try {
      const res = await api('/api/sort', { method: 'POST', body: JSON.stringify({ items, output, mode: state.mode, groupByDate: $('#opt-group-date').checked }) });
      if (res.error) { toast(res.error, 'error'); return; }
      state.sortResult = res;
      renderSortResult(res);
      if (state.mode === 'move') {
        const moved = new Set(items.map((i) => i.path));
        state.images = state.images.filter((it) => !moved.has(it.path));
        for (const p of moved) { state.results.delete(p); state.selection.delete(p); }
        renderGrid();
      }
      closeViewer();
    } finally { btn.disabled = false; }
  }
  const basename = (p) => String(p).split(/[\\/]/).pop() || p;
  function renderSortResult(res) {
    const el = $('#sort-result'); el.classList.remove('hidden', 'error');
    const groups = {};
    for (const d of res.done || []) {
      const rel = d.to.startsWith(res.output) ? d.to.slice(res.output.length).replace(/^[\\/]+/, '') : d.to;
      const parts = rel.split(/[\\/]/); const key = parts.slice(0, -1).join('/') || '.';
      groups[key] = (groups[key] || 0) + 1;
    }
    const tree = `${basename(res.output)}/\n` + Object.keys(groups).sort().map((k) => `├─ ${k}/  (${groups[k]})`).join('\n');
    el.innerHTML = `<h4>✓ ${esc(t('step3.result', { n: res.count, mode: t(`mode.${res.mode}`), s: ((res.ms || 0) / 1000).toFixed(1), e: (res.errors || []).length }))}</h4>
      <div class="tree">${esc(tree)}</div>
      ${res.errors?.length ? `<div class="hint error">${res.errors.slice(0, 3).map((e) => esc(e.error)).join('<br>')}</div>` : ''}
      <div class="row">
        <button type="button" class="btn small" id="btn-open-out">${icon('external')} ${esc(t('step3.open'))}</button>
        <button type="button" class="btn small danger" id="btn-undo">${icon('undo')} ${esc(t('step3.undo'))}</button>
      </div>`;
    $('#btn-open-out').addEventListener('click', () => api('/api/open', { method: 'POST', body: JSON.stringify({ path: res.output }) }));
    $('#btn-undo').addEventListener('click', doUndo);
  }
  async function doUndo() {
    const res = state.sortResult; if (!res) return;
    const n = res.count || 0;
    const ok = await confirmDialog({
      title: t('step3.undoTitle'),
      body: `<div class="confirm-body-main">${esc(t(res.mode === 'move' ? 'step3.undoMove' : 'step3.undoCopy', { n }))}</div><div class="confirm-tree">${esc(res.output)}</div>`,
      yes: t('step3.undoYes'),
    });
    if (!ok) return;
    const r = await api('/api/undo', { method: 'POST', body: JSON.stringify({ output: res.output }) });
    if (r.error) { toast(r.error, 'error'); return; }
    toast(t('step3.undone', { n: r.restored, m: r.removed }), 'ok');
    $('#sort-result').classList.add('hidden');
    state.sortResult = null;
  }
  function download(blob, name) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  function exportCsv() {
    if (!state.images.length) { toast(t('step2.noImages'), 'warn'); return; }
    const rows = [['name', 'folder', 'category', 'confidence', 'source', 'date', 'path']];
    for (const it of state.images) {
      const r = state.results.get(it.path);
      rows.push([it.name, it.rel.replace(/[/\\][^/\\]*$/, ''), catIdOf(it.path) ? catName(catIdOf(it.path)) : '', r ? (r.conf ?? '') : '', r ? (r.source || '') : '', (it.date || '').slice(0, 19).replace('T', ' '), it.path]);
    }
    const csv = rows.map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    download(new Blob([`\ufeff${csv}`], { type: 'text/csv;charset=utf-8' }), `image-sort-${stamp}.csv`);
  }

  /* ------------------------------------------------------------------ */
  /* Engine / mode / language switching                                  */
  /* ------------------------------------------------------------------ */
  function setEngine(engine, persist = true) {
    state.engine = engine;
    $$('#engine-seg button').forEach((b) => b.classList.toggle('active', b.dataset.engine === engine));
    $('#builtin-panel').classList.toggle('hidden', engine !== 'builtin');
    $('#api-panel').classList.toggle('hidden', engine !== 'api');
    if (persist) saveSettings();
  }
  function setMode(mode, persist = true) {
    state.mode = mode;
    $$('#mode-seg button').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
    if (persist) saveSettings();
  }
  function setLang(lang) {
    LANG = lang; localStorage.setItem('sis.lang', lang);
    // Built-in preset still untouched? → re-instantiate its names in the new language (ids stay, results stay).
    const preset = PRESETS[state.preset];
    if (preset && Array.isArray(state.categories) && state.categories.length === preset[lang].length && state.categories.every((c, i) => c.id === preset[lang][i].id)) {
      state.categories = preset[lang].map((c) => ({ ...c }));
    }
    applyI18n(); renderBuiltinStatus(); renderCategoryChips(); renderGrid(); refreshSelects();
    if (state.lbIndex >= 0) renderViewer();
    saveSettings();
  }
  function populateProviders() {
    const sel = $('#api-provider');
    sel.innerHTML = Object.entries(state.providers).map(([k, p]) => `<option value="${esc(k)}">${esc(p.label || k)}</option>`).join('');
    sel.value = state.providers[state.provider] ? state.provider : 'openai';
  }
  function applyProviderDefaults(force) {
    const p = state.providers[$('#api-provider').value] || {};
    if (force || !$('#api-base').value) $('#api-base').value = p.base || '';
    if (force || !$('#api-model').value) $('#api-model').value = p.model || '';
    $('#api-key-wrap').classList.toggle('hidden', !!p.noKey);
    $('#api-docs').classList.toggle('hidden', !p.docs);
    if (p.docs) $('#api-docs').href = p.docs;
    $('#api-test-result').textContent = '';
  }
  async function testApi() {
    const cfg = getApiConfig(); const err = validateApi(cfg);
    const out = $('#api-test-result');
    if (err) { out.textContent = err; out.className = 'hint error'; return; }
    out.textContent = t('api.testing'); out.className = 'hint';
    const r = await api('/api/ai/test', { method: 'POST', body: JSON.stringify(cfg) });
    if (r.ok) { out.textContent = t('api.ok', { model: r.model || cfg.model }); out.className = 'hint ok'; }
    else { out.textContent = t('api.fail', { msg: r.error || 'unknown' }); out.className = 'hint error'; }
  }

  /* ------------------------------------------------------------------ */
  /* Events                                                              */
  /* ------------------------------------------------------------------ */
  function bindEvents() {
    $$('.lang-switch button').forEach((b) => b.addEventListener('click', () => setLang(b.dataset.lang)));
    $('#btn-scan').addEventListener('click', () => doScan());
    $('#folder-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') doScan(); });
    $('#btn-browse').addEventListener('click', openBrowse);
    $('#btn-samples').addEventListener('click', async () => {
      const r = await api('/api/samples');
      if (!r.path) { toast('samples/ folder not found', 'warn'); return; }
      $('#folder-input').value = r.path; doScan(r.path);
    });
    $('#opt-recursive').addEventListener('change', saveSettings);
    $('#opt-only-new').addEventListener('change', saveSettings);
    $('#opt-group-date').addEventListener('change', saveSettings);
    $('#opt-include-uncat').addEventListener('change', saveSettings);
    $('#extra-instructions').addEventListener('input', saveSettings);
    $('#output-input').addEventListener('input', saveSettings);
    $('#folder-input').addEventListener('input', saveSettings);
    $('#sort-by').addEventListener('change', renderGrid);

    $$('#engine-seg button').forEach((b) => b.addEventListener('click', () => setEngine(b.dataset.engine)));
    $$('#mode-seg button').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
    $('#api-provider').addEventListener('change', () => { applyProviderDefaults(true); saveSettings(); });
    $('#api-base').addEventListener('input', saveSettings);
    $('#api-model').addEventListener('input', saveSettings);
    $('#api-key').addEventListener('input', saveSettings);
    $('#api-concurrency').addEventListener('change', saveSettings);
    $('#api-remember').addEventListener('change', (e) => { toast(e.target.checked ? t('toast.keyRemembered') : t('toast.keyForgotten'), e.target.checked ? 'warn' : 'ok'); saveSettings(); });
    $('#btn-test').addEventListener('click', testApi);

    $('#preset-select').addEventListener('change', (e) => applyPreset(e.target.value));
    $('#btn-cat-add').addEventListener('click', addCategoriesFromInput);
    $('#cat-add-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') addCategoriesFromInput(); });
    $('#btn-classify').addEventListener('click', () => runClassification());
    $('#btn-stop').addEventListener('click', () => { state.stopRequested = true; });

    $('#grid').addEventListener('click', (e) => {
      const card = e.target.closest('.card-img'); if (!card) return;
      if (e.target.closest('select, input, label, .quick')) return;
      openViewer(card.dataset.path);
    });
    $('#grid').addEventListener('change', (e) => {
      const card = e.target.closest('.card-img'); if (!card) return;
      if (e.target.matches('select[data-cat]')) assign(card.dataset.path, e.target.value || null);
      else if (e.target.matches('input[data-sel]')) {
        if (e.target.checked) state.selection.add(card.dataset.path); else state.selection.delete(card.dataset.path);
        card.classList.toggle('selected', e.target.checked); renderStats();
      }
    });
    $('#grid').addEventListener('error', (e) => { if (e.target.tagName === 'IMG') e.target.closest('.card-img')?.classList.add('error'); }, true);

    $('#filter-chips').addEventListener('click', (e) => { const b = e.target.closest('[data-filter]'); if (!b) return; state.filter = b.dataset.filter; renderGrid(); });
    $('#btn-select-all').addEventListener('click', () => { const all = visibleImages().every((it) => state.selection.has(it.path)); if (all) state.selection.clear(); else visibleImages().forEach((it) => state.selection.add(it.path)); renderGrid(); });
    $('#btn-export').addEventListener('click', exportCsv);
    $('#btn-reset').addEventListener('click', async () => {
      if (!state.results.size) return;
      if (await confirmDialog({ title: t('toolbar.resetResults'), body: `<div class="confirm-body-main">${state.results.size}</div>` })) { state.results.clear(); renderGrid(); toast(t('toast.resultsReset')); }
    });
    $('#btn-bulk-apply').addEventListener('click', () => { const v = $('#bulk-cat').value; for (const p of state.selection) assign(p, v || null); state.selection.clear(); renderGrid(); });
    $('#btn-bulk-clear').addEventListener('click', () => { state.selection.clear(); renderGrid(); });

    $('#btn-sort').addEventListener('click', doSort);

    // viewer
    $('#btn-prev').addEventListener('click', () => viewerStep(-1));
    $('#btn-next').addEventListener('click', () => viewerStep(1));
    $('#btn-view-close').addEventListener('click', closeViewer);
    $('#view-cat').addEventListener('change', (e) => { if (state.lbIndex >= 0) assign(state.lbList[state.lbIndex].path, e.target.value || null); });
    $('#btn-reclassify').addEventListener('click', () => { if (state.lbIndex >= 0) runClassification(new Set([state.lbList[state.lbIndex].path])); });

    // browse
    $('#browse-list').addEventListener('click', (e) => { const it = e.target.closest('.browse-item'); if (it) loadBrowse(it.dataset.path); });
    $('#browse-up').addEventListener('click', async () => { const r = await api(`/api/folders?path=${enc(browsePath)}`); if (r.parent) loadBrowse(r.parent); });
    $('#browse-home').addEventListener('click', () => loadBrowse(''));
    $('#browse-go').addEventListener('click', () => loadBrowse($('#browse-path').value.trim()));
    $('#browse-path').addEventListener('keydown', (e) => { if (e.key === 'Enter') loadBrowse(e.target.value.trim()); });
    $('#browse-choose').addEventListener('click', () => { $('#folder-input').value = browsePath; $('#modal-browse').classList.add('hidden'); saveSettings(); doScan(browsePath); });

    // generic modal close
    document.addEventListener('click', (e) => {
      const c = e.target.closest('[data-close]'); if (!c) return;
      const modal = c.closest('.modal'); if (!modal) return;
      if (modal.id === 'modal-confirm') closeConfirm(false);
      else if (modal.id === 'modal-view') closeViewer();
      else modal.classList.add('hidden');
    });
    $('#confirm-yes').addEventListener('click', () => closeConfirm(true));

    // keyboard
    document.addEventListener('keydown', (e) => {
      if (!$('#modal-confirm').classList.contains('hidden')) { if (e.key === 'Escape') closeConfirm(false); return; }
      if (!$('#modal-view').classList.contains('hidden')) {
        if (e.key === 'Escape') closeViewer();
        else if (e.key === 'ArrowLeft') viewerStep(-1);
        else if (e.key === 'ArrowRight') viewerStep(1);
        else if (/^[0-9]$/.test(e.key) && state.lbIndex >= 0) {
          const n = Number(e.key);
          const cat = n === 0 ? null : state.categories[n - 1]?.id || null;
          assign(state.lbList[state.lbIndex].path, cat);
        }
        return;
      }
      if (e.key === 'Escape' && !$('#modal-browse').classList.contains('hidden')) $('#modal-browse').classList.add('hidden');
    });
  }

  /* ------------------------------------------------------------------ */
  /* Init                                                                */
  /* ------------------------------------------------------------------ */
  (async function init() {
    loadSettings();
    applyI18n();
    bindEvents();
    try {
      state.health = await api('/api/health');
      state.providers = state.health.providers || {};
      if (state.health.repo) $('#repo-link').href = state.health.repo;
    } catch (e) { toast(`Server unreachable: ${e.message}`, 'error'); }

    populateProviders();
    $('#api-provider').value = state.providers[state.provider] ? state.provider : 'openai';
    $('#api-base').value = state.apiBase || '';
    $('#api-model').value = state.apiModel || '';
    applyProviderDefaults(false);
    $('#api-key').value = state.apiKey || '';
    $('#api-remember').checked = !!state.rememberKey;
    $('#api-concurrency').value = String(state.concurrency || 3);

    $('#folder-input').value = state.folder || '';
    $('#output-input').value = state.output || '';
    $('#opt-recursive').checked = state.recursive !== false;
    $('#opt-only-new').checked = state.onlyNew !== false;
    $('#opt-group-date').checked = !!state.groupByDate;
    $('#opt-include-uncat').checked = !!state.includeUncat;
    $('#extra-instructions').value = state.extra || '';
    $('#sort-by').value = state.sortBy || 'name';
    setMode(state.mode || 'copy', false);
    setEngine(state.engine || 'builtin', false);

    if (Array.isArray(state.categories) && state.categories.length >= 2 && state.categories.every((c) => c && c.id && c.name)) {
      state.preset = PRESETS[state.preset] || state.preset === 'custom' ? state.preset : 'custom';
      $('#preset-select').value = state.preset;
      renderCategoryChips();
    } else applyPreset(PRESETS[state.preset] ? state.preset : 'people_scenes', { silent: true });

    renderGrid();
    pollModels(false);

    // First visit without a folder → offer (and load) the bundled samples so the UI is never empty.
    if (!state.folder && state.health?.samples) {
      $('#folder-input').value = state.health.samples;
      doScan(state.health.samples);
    }
  })();
})();
