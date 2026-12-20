'use strict';

/* ================= 数据 ================= */
const TERM_TABLE = [ // [月, 日, 名] (近似值, 误差 ±1 天)
  [1, 5, '小寒'], [1, 20, '大寒'], [2, 4, '立春'], [2, 19, '雨水'],
  [3, 6, '惊蛰'], [3, 21, '春分'], [4, 5, '清明'], [4, 20, '谷雨'],
  [5, 6, '立夏'], [5, 21, '小满'], [6, 6, '芒种'], [6, 21, '夏至'],
  [7, 7, '小暑'], [7, 23, '大暑'], [8, 8, '立秋'], [8, 23, '处暑'],
  [9, 8, '白露'], [9, 23, '秋分'], [10, 8, '寒露'], [10, 23, '霜降'],
  [11, 7, '立冬'], [11, 22, '小雪'], [12, 7, '大雪'], [12, 22, '冬至'],
];
const TERM_SEASON = {
  立春: 'spring', 雨水: 'spring', 惊蛰: 'spring', 春分: 'spring', 清明: 'spring', 谷雨: 'spring',
  立夏: 'summer', 小满: 'summer', 芒种: 'summer', 夏至: 'summer', 小暑: 'summer', 大暑: 'summer',
  立秋: 'autumn', 处暑: 'autumn', 白露: 'autumn', 秋分: 'autumn', 寒露: 'autumn', 霜降: 'autumn',
  立冬: 'winter', 小雪: 'winter', 大雪: 'winter', 冬至: 'winter', 小寒: 'winter', 大寒: 'winter',
};
const SEASON_CN = { spring: '春', summer: '夏', autumn: '秋', winter: '冬' };
const TIME_CN = { dawn: '晓', day: '昼', dusk: '暮', night: '夜' };

// 农历节日公历对照 (2024–2026, 已核实; 表外年份静默降级为不显示节日)
const FEST_TABLE = {
  '2024-02-10': '春节', '2024-02-24': '元宵', '2024-06-10': '端午', '2024-08-10': '七夕',
  '2024-09-17': '中秋', '2024-10-11': '重阳', '2025-01-07': '腊八', '2025-01-28': '除夕',
  '2025-01-29': '春节', '2025-02-12': '元宵', '2025-05-31': '端午', '2025-08-29': '七夕',
  '2025-10-06': '中秋', '2025-10-29': '重阳', '2026-01-26': '腊八', '2026-02-16': '除夕',
  '2026-02-17': '春节', '2026-03-03': '元宵', '2026-06-19': '端午', '2026-09-25': '中秋',
};

function md(m, d) { return (m < 10 ? '0' + m : '' + m) + '-' + (d < 10 ? '0' + d : '' + d); }

function monthSeason(m) {
  return m >= 2 && m <= 4 ? 'spring' : m >= 5 && m <= 7 ? 'summer' : m >= 8 && m <= 10 ? 'autumn' : 'winter';
}

/* 优先用本地农历库 (lunar-javascript, 精确), 加载失败降级到内置近似表 */
function computeDateContext(now = new Date()) {
  try {
    const L = window.Lunar;
    if (L && L.Lunar) {
      const lunar = L.Lunar.fromDate(now);
      const solar = L.Solar.fromDate(now);
      const todayTerm = lunar.getJieQi();
      const termName = todayTerm || lunar.getPrevJieQi().getName();
      const season = TERM_SEASON[termName] || monthSeason(now.getMonth() + 1);
      const recognized = ['春节', '元宵', '清明', '端午', '七夕', '中秋', '重阳', '冬至', '除夕', '腊八'];
      const fests = [...lunar.getFestivals(), ...solar.getFestivals()]
        .map(f => String(f).replace(/节$/, ''));
      const festival = fests.find(f => recognized.includes(f)) || null;
      const h = now.getHours();
      const timeBand = h >= 5 && h < 8 ? 'dawn' : h >= 8 && h < 16 ? 'day' : h >= 16 && h < 19 ? 'dusk' : 'night';
      return { season, seasonCn: SEASON_CN[season], termName, isTermDay: !!todayTerm, festival, timeBand, timeCn: TIME_CN[timeBand] };
    }
  } catch (_) {}
  return dateContextFallback(now);
}

function dateContextFallback(now = new Date()) {
  const y = now.getFullYear(), mo = now.getMonth() + 1, da = now.getDate();
  const todayMd = md(mo, da);
  // 当前节气 = 今天或之前最近的节气
  let term = TERM_TABLE[23], termIdx = 23;
  const monthDayList = TERM_TABLE.map((t, i) => ({ i, m: t[0], d: t[1] }));
  for (const t of monthDayList) {
    if (mo > t.m || (mo === t.m && da >= t.d)) { term = TERM_TABLE[t.i]; termIdx = t.i; }
  }
  const isTermDay = term[0] === mo && term[1] === da;
  const termName = term[2];
  const season = TERM_SEASON[termName];
  const festival = FEST_TABLE[`${y}-${todayMd}`] || null;
  const h = now.getHours();
  const timeBand = h >= 5 && h < 8 ? 'dawn' : h >= 8 && h < 16 ? 'day' : h >= 16 && h < 19 ? 'dusk' : 'night';
  return { season, seasonCn: SEASON_CN[season], termName, isTermDay, festival, timeBand, timeCn: TIME_CN[timeBand] };
}

/* ================= 状态 ================= */
const state = {
  poems: [],
  emb: null, // {dim, poemVecs:[Float32Array], sceneMap:Map}
  order: [],
  scored: [],
  idx: 0,
  sig: '',
  city: null,
  weather: null,
  weatherCatRaw: null,
  dateCtxRaw: null,
  eff: null,
  debug: { w: '', s: '', t: '', f: '' },
};

const $ = (id) => document.getElementById(id);

function loadDebug() {
  try {
    return Object.assign({ w: '', s: '', t: '', f: '' }, JSON.parse(localStorage.getItem('poetry_debug') || '{}'));
  } catch (_) { return { w: '', s: '', t: '', f: '' }; }
}
function saveDebug(d) { localStorage.setItem('poetry_debug', JSON.stringify(d)); }

function effectiveContext() {
  const dateCtx = Object.assign({}, state.dateCtxRaw);
  if (state.debug.s) { dateCtx.season = state.debug.s; dateCtx.seasonCn = SEASON_CN[state.debug.s]; }
  if (state.debug.t) { dateCtx.timeBand = state.debug.t; dateCtx.timeCn = TIME_CN[state.debug.t]; }
  if (state.debug.f) dateCtx.festival = state.debug.f === 'none' ? null : state.debug.f;
  const weatherCat = state.debug.w || state.weatherCatRaw || null;
  return { weatherCat, dateCtx };
}

function toast(msg, ms = 2400) {
  const t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  t.classList.add('show');
  clearTimeout(toast._tm);
  toast._tm = setTimeout(() => t.classList.remove('show'), ms);
}

/* ================= 上下文获取 ================= */
async function fetchContext() {
  try {
    if (window.PoetryContext && PoetryContext.fetchContext) return await PoetryContext.fetchContext();
  } catch (_) {}
  return null;
}

/* ================= 推荐打分 ================= */
function scorePoem(p, ctx) {
  let s = 0;
  const t = p.tags || {};
  if (ctx.weatherCat && (t.weather || []).includes(ctx.weatherCat)) s += 50;
  const st = t.season || [];
  if (st.includes(ctx.season)) s += 30;
  else if (st.length) s -= 30; // 明确写了别的季节: 冬天推春诗是硬伤
  if ((t.time || []).includes(ctx.timeBand)) s += 20;
  if (ctx.dateCtx.festival && (t.festival || []).includes(ctx.dateCtx.festival)) s += 40;
  // 软关联: 阴天时烟雨/风物也沾边
  if (ctx.weatherCat === 'cloud' && (t.weather || []).some(w => ['fog', 'wind', 'rain'].includes(w))) s += 10;
  if (ctx.weatherCat === 'hot' && (t.weather || []).includes('sunny')) s += 10;
  return s;
}

/* ===== embedding 混合打分 ===== */
function b64ToVec(b64, dim) {
  const bin = atob(b64);
  const arr = new Float32Array(dim);
  for (let i = 0; i < dim; i++) arr[i] = (bin.charCodeAt(i) - 128) / 127;
  return arr;
}

function vecDot(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

function sceneVecFor(ctx) {
  if (!state.emb) return null;
  const keyOf = (w, f) =>
    `w:${w || 'none'}|s:${ctx.season}|t:${ctx.timeBand}|f:${f || 'none'}`;
  const map = state.emb.sceneMap;
  // 精确 -> 去节日 -> 去天气 (组合已全量枚举, 一般直接命中)
  const key =
    map.has(keyOf(ctx.weatherCat, ctx.dateCtx.festival)) ? keyOf(ctx.weatherCat, ctx.dateCtx.festival)
    : map.has(keyOf(ctx.weatherCat, 'none')) ? keyOf(ctx.weatherCat, 'none')
    : keyOf('none', 'none');
  const b64 = map.get(key);
  return b64 ? b64ToVec(b64, state.emb.dim) : null;
}

function buildOrder() {
  const ctx = {
    weatherCat: state.eff.weatherCat,
    season: state.eff.dateCtx.season,
    timeBand: state.eff.dateCtx.timeBand,
    dateCtx: state.eff.dateCtx,
  };
  const sceneVec = sceneVecFor(ctx);
  const seasonConflict = (p) => {
    const st = p.tags?.season || [];
    return st.length > 0 && !st.includes(ctx.season);
  };
  state.scored = state.poems
    .map((p, i) => {
      let s = scorePoem(p, ctx);
      if (sceneVec) {
        const sim = vecDot(sceneVec, state.emb.poemVecs[i]);
        let simPts = Math.round(Math.max(0, sim) * 60);
        if (seasonConflict(p)) simPts = Math.round(simPts * 0.5); // 季节冲突时意境分减半
        s += simPts;
      }
      return { i, s: Math.max(0, s) };
    })
    .sort((a, b) => b.s - a.s);
  state.order = state.scored.map((x) => x.i);
}

/* ================= 渲染 ================= */
function ctxLineText() {
  const parts = [];
  parts.push(state.city || '');
  if (state.weather) parts.push(`${state.weather.text} ${state.weather.temp}°`);
  if (!state.city && !state.weather) parts.push('按季节推荐');
  if (state.eff) {
    const d = state.eff.dateCtx;
    if (d.isTermDay) parts.push(`今日${d.termName}`);
    if (d.festival) parts.push(d.festival);
    parts.push(d.seasonCn);
    parts.push(d.timeCn);
  }
  const dbg = [];
  if (state.debug.w) dbg.push('天气');
  if (state.debug.s) dbg.push('季节');
  if (state.debug.t) dbg.push('时段');
  if (state.debug.f) dbg.push('节日');
  if (dbg.length) parts.push(`调试:${dbg.join('/')}中`);
  return parts.filter(Boolean).join(' · ');
}

/* 诗句宽度测量: 优先 canvas 精确测量, 无 canvas 环境(测试)按全角字宽估算 */
const FitText = (() => {
  let ctx = null;
  try {
    const c = document.createElement('canvas');
    ctx = c.getContext ? c.getContext('2d') : null;
  } catch (_) { ctx = null; }
  const FAMILY = "'Noto Serif SC','Songti SC','SimSun',serif";
  function lineWidth(text, size) {
    const chars = Math.max(1, [...text].length);
    let w;
    if (ctx) {
      ctx.font = size + 'px ' + FAMILY;
      w = ctx.measureText(text).width;
    } else {
      w = chars * size;
    }
    return w + chars * size * 0.10; // letter-spacing: 0.1em
  }
  return { lineWidth };
})();

/* 手机上不折行: 按最长行缩放 #p-body 字号, 实在放不下时保留最小字号自然换行 */
function fitPoemBody() {
  const body = $('p-body'), card = $('card');
  if (!body || !card) return;
  const cs = getComputedStyle(card);
  const pad = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
  const avail = card.clientWidth - pad - 4;
  if (!(avail > 40)) return; // 页面隐藏/无布局时跳过
  const lines = (body.textContent || '').split('\n').filter(s => s.trim());
  if (!lines.length) return;
  const widest = s => Math.max(...lines.map(l => FitText.lineWidth(l, s)));
  const MAX = Math.min(30, Math.max(19, innerWidth * 0.044)); // 与 CSS clamp 保持一致
  const MIN = 13;
  let size = MAX;
  if (widest(size) > avail) {
    size = MAX * avail / widest(size);
    while (size > MIN && widest(size) > avail) size -= 0.5;
    size = Math.max(MIN, size);
  }
  body.style.fontSize = size.toFixed(1) + 'px';
}

function renderPoem(p) {
  $('p-title').textContent = p.title;
  $('p-author').textContent = `${p.dynasty} · ${p.author}` + (p.form ? ` · ${p.form}` : '');
  $('p-body').textContent = p.paragraphs.join('\n');
  fitPoemBody();
}

function showCurrent() {
  const p = state.poems[state.order[state.idx]];
  renderPoem(p);
  $('card').scrollTop = 0;
}

function refreshView() {
  state.eff = effectiveContext();
  document.body.dataset.cat = state.eff.weatherCat || '';
  document.body.dataset.tod = state.eff.dateCtx.timeBand === 'night' ? 'night' : 'day';
  FX.set(state.eff.weatherCat);
  $('ctx-text').textContent = ctxLineText();
  const sigKey = [
    state.city, state.eff.weatherCat,
    state.eff.dateCtx.season, state.eff.dateCtx.timeBand,
    state.eff.dateCtx.termName, state.eff.dateCtx.festival,
  ].filter(Boolean).join('|');
  if (sigKey !== state.sig) {
    state.sig = sigKey;
    buildOrder();
    const saved = parseInt(sessionStorage.getItem('poetry_idx_' + state.sig) || '0', 10);
    state.idx = Math.min(saved, state.order.length - 1);
  }
  showCurrent();
}

/* ================= 天气特效 (浓郁版) ================= */
const FX = (() => {
  const canvas = $('fx');
  const g = canvas.getContext('2d');
  let parts = [], blobs = [], kind = '', raf = 0, W = 0, H = 0;

  function resize() {
    W = canvas.width = innerWidth * devicePixelRatio;
    H = canvas.height = innerHeight * devicePixelRatio;
    canvas.style.width = innerWidth + 'px';
    canvas.style.height = innerHeight + 'px';
  }

  function spawn(k) {
    parts = []; blobs = [];
    const rand = (a, b) => a + Math.random() * (b - a);
    if (k === 'rain') {
      for (let i = 0; i < 300; i++) parts.push({ x: rand(0, W), y: rand(0, H), len: rand(14, 34), sp: rand(11, 22), drift: rand(-1.5, 0.5), o: rand(0.25, 0.6) });
    } else if (k === 'snow') {
      for (let i = 0; i < 230; i++) parts.push({ x: rand(0, W), y: rand(0, H), r: rand(2, 6.5), sp: rand(0.7, 2.4), sway: rand(0.5, 2), ph: rand(0, 6.28), o: rand(0.4, 0.9) });
    } else if (k === 'wind') {
      for (let i = 0; i < 90; i++) parts.push({ x: rand(0, W), y: rand(0, H), len: rand(60, 180), sp: rand(8, 20), o: rand(0.08, 0.25) });
    } else if (k === 'fog') {
      for (let i = 0; i < 9; i++) blobs.push({ x: rand(0, W), y: rand(0, H), r: rand(W * 0.18, W * 0.4), sp: rand(0.15, 0.5), o: rand(0.05, 0.12), ph: rand(0, 6.28) });
    } else if (k === 'sunny' || k === 'hot') {
      // 太阳光晕改由 CSS 提供, 画布只保留细小光尘
      for (let i = 0; i < 40; i++) parts.push({ x: rand(0, W), y: rand(0, H), r: rand(1, 2.5), sp: rand(0.2, 0.8), ph: rand(0, 6.28), o: rand(0.15, 0.4) });
    } else if (k === 'cloud') {
      for (let i = 0; i < 6; i++) blobs.push({ x: rand(0, W), y: rand(0, H), r: rand(W * 0.2, W * 0.45), sp: rand(0.08, 0.25), o: rand(0.04, 0.08), ph: rand(0, 6.28) });
    } else if (k === 'cold') {
      for (let i = 0; i < 90; i++) parts.push({ x: rand(0, W), y: rand(0, H), r: rand(0.8, 2), sp: rand(0.3, 1), sway: rand(0.3, 1), ph: rand(0, 6.28), o: rand(0.15, 0.4) });
    }
  }

  function drawRain() {
    g.strokeStyle = 'rgba(90,110,130,1)';
    for (const p of parts) {
      g.globalAlpha = p.o;
      g.lineWidth = 1.2 * devicePixelRatio;
      g.beginPath();
      g.moveTo(p.x, p.y);
      g.lineTo(p.x + p.drift * 2, p.y + p.len);
      g.stroke();
      p.y += p.sp * devicePixelRatio;
      p.x += p.drift * devicePixelRatio;
      if (p.y > H) { p.y = -p.len; p.x = Math.random() * W; }
    }
    g.globalAlpha = 1;
  }

  function drawSnow(t) {
    g.fillStyle = 'rgba(255,255,255,1)';
    for (const p of parts) {
      g.globalAlpha = p.o;
      g.beginPath();
      const x = p.x + Math.sin(t / 900 + p.ph) * p.sway * 18 * devicePixelRatio;
      g.arc(x, p.y, p.r * devicePixelRatio, 0, 6.28);
      g.fill();
      p.y += p.sp * devicePixelRatio;
      if (p.y > H + 10) { p.y = -10; p.x = Math.random() * W; }
    }
    g.globalAlpha = 1;
  }

  function drawWind() {
    g.strokeStyle = 'rgba(120,115,90,1)';
    for (const p of parts) {
      g.globalAlpha = p.o;
      g.lineWidth = 1 * devicePixelRatio;
      g.beginPath();
      g.moveTo(p.x, p.y);
      g.quadraticCurveTo(p.x + p.len / 2, p.y - 8 * devicePixelRatio, p.x + p.len, p.y);
      g.stroke();
      p.x += p.sp * devicePixelRatio;
      if (p.x > W + p.len) { p.x = -p.len; p.y = Math.random() * H; }
    }
    g.globalAlpha = 1;
  }

  function drawFog(t) {
    for (const b of blobs) {
      const x = b.x + Math.sin(t / 4000 + b.ph) * 60 * devicePixelRatio;
      const grad = g.createRadialGradient(x, b.y, 0, x, b.y, b.r);
      grad.addColorStop(0, `rgba(200,196,188,${b.o})`);
      grad.addColorStop(1, 'rgba(200,196,188,0)');
      g.fillStyle = grad;
      g.beginPath();
      g.arc(x, b.y, b.r, 0, 6.28);
      g.fill();
      b.x += b.sp * devicePixelRatio;
      if (b.x - b.r > W) b.x = -b.r;
    }
  }

  function drawGlow(t, warm) {
    for (const b of blobs) {
      const grad = g.createRadialGradient(b.x, b.y, 0, b.x, b.y, b.r);
      const col = warm ? '255,190,110' : '255,240,200';
      grad.addColorStop(0, `rgba(${col},${b.o})`);
      grad.addColorStop(1, `rgba(${col},0)`);
      g.fillStyle = grad;
      g.beginPath();
      g.arc(b.x, b.y, b.r, 0, 6.28);
      g.fill();
    }
    if (parts.length) {
      g.fillStyle = warm ? 'rgba(200,140,70,1)' : 'rgba(220,190,120,1)';
      for (const p of parts) {
        g.globalAlpha = p.o * (0.6 + 0.4 * Math.sin(t / 700 + p.ph));
        g.beginPath();
        g.arc(p.x, p.y, p.r * devicePixelRatio, 0, 6.28);
        g.fill();
        p.y -= p.sp * devicePixelRatio;
        if (p.y < -10) { p.y = H + 10; p.x = Math.random() * W; }
      }
      g.globalAlpha = 1;
    }
  }

  function loop(t) {
    if (!g) return;
    g.clearRect(0, 0, W, H);
    if (kind === 'rain') drawRain();
    else if (kind === 'snow' || kind === 'cold') drawSnow(t);
    else if (kind === 'wind') drawWind();
    else if (kind === 'fog') drawFog(t);
    else if (kind === 'sunny') drawGlow(t, false);
    else if (kind === 'hot') drawGlow(t, true);
    else if (kind === 'cloud') drawFog(t);
    raf = requestAnimationFrame(loop);
  }

  return {
    set(k) {
      if (k === kind) return;
      kind = k || '';
      cancelAnimationFrame(raf);
      resize();
      spawn(kind);
      if (kind) raf = requestAnimationFrame(loop);
      else if (g) g.clearRect(0, 0, W, H);
    },
    init() { addEventListener('resize', () => { resize(); spawn(kind); }); },
  };
})();

/* ================= 城市切换 ================= */
function bindCityDialog() {
  const dlg = $('city-dlg'), input = $('city-input');
  $('ctx-line').addEventListener('click', () => { dlg.hidden = false; input.focus(); });
  $('city-cancel').addEventListener('click', () => { dlg.hidden = true; });
  const submit = async () => {
    const name = input.value.trim();
    if (!name) { toast('先输入城市名'); return; }
    $('city-ok').disabled = true;
    try {
      const data = window.PoetryContext
        ? await PoetryContext.geocodeCity(name)
        : { ok: false, reason: 'network' };
      if (data.ok) {
        localStorage.setItem('poetry_city_override', JSON.stringify({ name: data.name, lat: +data.lat, lon: +data.lon }));
        dlg.hidden = true;
        toast(`已切换到 ${data.name}`);
        location.reload();
      } else {
        toast(data.reason === 'not-found' ? '没找到这个城市' : '网络出错了');
      }
    } catch (_) { toast('网络出错了'); }
    $('city-ok').disabled = false;
  };
  $('city-ok').addEventListener('click', submit);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
}

/* ================= 启动 ================= */
function bindNav() {
  const pages = { poem: $('page-poem'), jieqi: $('page-jieqi'), map: $('page-map') };
  const frames = { jieqi: $('frame-jieqi'), map: $('frame-map') };
  const loaded = new Set();
  function show(name) {
    document.querySelectorAll('.nav-btn').forEach(b =>
      b.classList.toggle('active', b.dataset.page === name));
    for (const [k, el] of Object.entries(pages)) el.hidden = k !== name;
    if (name === 'poem') {
      requestAnimationFrame(fitPoemBody);
    } else if (!loaded.has(name)) {
      const f = frames[name];
      f.src = f.dataset.src;
      loaded.add(name);
    }
  }
  document.querySelectorAll('.nav-btn').forEach(b =>
    b.addEventListener('click', () => show(b.dataset.page)));
  show('poem');
}

/* 视口/字体就绪后重排诗句字号 */
let fitTimer = 0;
addEventListener('resize', () => { clearTimeout(fitTimer); fitTimer = setTimeout(fitPoemBody, 120); });
if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => fitPoemBody()).catch(() => {});

async function main() {
  FX.init();
  bindCityDialog();
  bindNav();
  const [poemsRes, ctx] = await Promise.all([
    fetch('data/poems.json').then(r => r.json()),
    fetchContext().catch(() => null),
  ]);
  state.poems = poemsRes;
  state.city = ctx && ctx.city;
  state.weather = ctx && ctx.weather;
  state.weatherCatRaw = ctx && ctx.weatherCat;
  state.dateCtxRaw = computeDateContext();
  state.debug = loadDebug();

  refreshView();

  // embedding 后台加载, 就绪后重排 (规则分先行, 无感升级)
  fetch('data/embeddings.json')
    .then(r => r.json())
    .then(d => {
      state.emb = {
        dim: d.dim,
        poemVecs: d.poems.map(b64 => b64ToVec(b64, d.dim)),
        sceneMap: new Map(Object.entries(d.scenes)),
      };
      refreshView();
    })
    .catch(() => {});
}


// Escape 统一关闭弹层与抽屉
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  $('city-dlg').hidden = true;
});

main();
