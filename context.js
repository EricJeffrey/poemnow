'use strict';

/*
 * 此刻·诗 —— 纯前端上下文
 * 浏览器定位 + Open-Meteo 天气/地理编码 + BigDataCloud 逆地理编码
 * 不依赖任何自有后端接口, 失败时返回 null 由页面降级。
 */
(function (global) {
  const WEATHER_API = 'https://api.open-meteo.com/v1/forecast';
  const GEO_API = 'https://geocoding-api.open-meteo.com/v1/search';
  const REVERSE_API = 'https://api.bigdatacloud.net/data/reverse-geocode-client';
  const WEATHER_TTL = 30 * 60 * 1000;
  const GEO_TTL = 24 * 60 * 60 * 1000;

  /* WMO 天气代码 -> [中文描述, 分类] */
  const WMO = {
    0: ['晴', 'sunny'],
    1: ['大部晴朗', 'cloud'], 2: ['局部多云', 'cloud'], 3: ['阴', 'cloud'],
    45: ['雾', 'fog'], 48: ['冻雾', 'fog'],
    51: ['毛毛雨', 'rain'], 53: ['毛毛雨', 'rain'], 55: ['浓毛毛雨', 'rain'],
    56: ['冻毛毛雨', 'rain'], 57: ['浓冻毛毛雨', 'rain'],
    61: ['小雨', 'rain'], 63: ['中雨', 'rain'], 65: ['大雨', 'rain'],
    66: ['冻雨', 'rain'], 67: ['强冻雨', 'rain'],
    71: ['小雪', 'snow'], 73: ['中雪', 'snow'], 75: ['大雪', 'snow'], 77: ['米雪', 'snow'],
    80: ['小阵雨', 'rain'], 81: ['阵雨', 'rain'], 82: ['强阵雨', 'rain'],
    85: ['小阵雪', 'snow'], 86: ['阵雪', 'snow'],
    95: ['雷阵雨', 'rain'], 96: ['雷雨伴冰雹', 'rain'], 99: ['强雷雨伴冰雹', 'rain'],
  };

  function wmoDescribe(code) {
    const hit = WMO[Number(code)];
    return hit ? [hit[0], hit[1]] : ['多云', 'cloud'];
  }

  function classifyWeather(code, temp, feelsLike) {
    const [text, baseCat] = wmoDescribe(code);
    let cat = baseCat;
    if (temp >= 35 || feelsLike >= 38) cat = 'hot';
    if (temp <= -8 || feelsLike <= -12) cat = 'cold';
    return { text, cat };
  }

  function sessionGet(key, ttl) {
    try {
      const raw = global.sessionStorage.getItem(key);
      if (!raw) return null;
      const hit = JSON.parse(raw);
      if (!hit || Date.now() - hit.ts > ttl) return null;
      return hit.v;
    } catch (_) { return null; }
  }

  function sessionSet(key, value) {
    try { global.sessionStorage.setItem(key, JSON.stringify({ ts: Date.now(), v: value })); } catch (_) {}
  }

  async function fetchJson(url, timeoutMs) {
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs || 5000) : null;
    try {
      const res = await fetch(url, {
        signal: ctrl ? ctrl.signal : undefined,
        headers: { Accept: 'application/json' },
      });
      if (res && res.ok === false) throw new Error('HTTP ' + res.status);
      return await res.json();
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function normalizeCity(name) {
    const s = String(name || '').trim();
    if (!s) return '';
    return s.length > 2 ? s.replace(/市$/, '') : s;
  }

  function getGeo() {
    return new Promise((resolve) => {
      if (!global.isSecureContext || !global.navigator || !global.navigator.geolocation) {
        resolve(null);
        return;
      }
      try {
        global.navigator.geolocation.getCurrentPosition(
          (p) => resolve({ lat: p.coords.latitude, lon: p.coords.longitude }),
          () => resolve(null),
          { timeout: 3500, maximumAge: 600000 }
        );
      } catch (_) { resolve(null); }
    });
  }

  async function reverseCity(lat, lon) {
    const la = Number(lat), lo = Number(lon);
    if (!Number.isFinite(la) || !Number.isFinite(lo)) return null;
    const key = `poetry_rev_v1_${la.toFixed(2)},${lo.toFixed(2)}`;
    const cached = sessionGet(key, GEO_TTL);
    if (cached) return cached;
    try {
      const url = `${REVERSE_API}?latitude=${encodeURIComponent(la)}` +
        `&longitude=${encodeURIComponent(lo)}&localityLanguage=zh`;
      const d = await fetchJson(url, 4500);
      const name = normalizeCity(d && (d.city || d.locality || d.principalSubdivision));
      if (!name) return null;
      const out = { name };
      sessionSet(key, out);
      return out;
    } catch (_) { return null; }
  }

  async function fetchWeather(lat, lon) {
    const la = Number(lat), lo = Number(lon);
    if (!Number.isFinite(la) || !Number.isFinite(lo)) return null;
    const key = `poetry_weather_v1_${la.toFixed(1)},${lo.toFixed(1)}`;
    const cached = sessionGet(key, WEATHER_TTL);
    if (cached) return cached;
    try {
      const url = `${WEATHER_API}?latitude=${encodeURIComponent(la)}` +
        `&longitude=${encodeURIComponent(lo)}` +
        '&current=temperature_2m,apparent_temperature,weather_code,relative_humidity_2m,wind_speed_10m' +
        '&timezone=auto';
      const d = await fetchJson(url, 5000);
      const c = d && d.current;
      if (!c) return null;
      const temp = Math.round(c.temperature_2m);
      const feelsLike = Math.round(c.apparent_temperature);
      const w = classifyWeather(c.weather_code, temp, feelsLike);
      const out = {
        text: w.text,
        temp,
        feelsLike,
        humidity: c.relative_humidity_2m,
        windDir: null,
        windScale: null,
        windSpeed: c.wind_speed_10m,
        cat: w.cat,
      };
      sessionSet(key, out);
      return out;
    } catch (_) { return null; }
  }

  async function fetchContext() {
    let override = null;
    try { override = JSON.parse(global.localStorage.getItem('poetry_city_override') || 'null'); } catch (_) {}
    const hasOverride = override && Number.isFinite(Number(override.lat)) && Number.isFinite(Number(override.lon));
    const geo = hasOverride
      ? { lat: Number(override.lat), lon: Number(override.lon) }
      : await getGeo();
    if (!geo) return null;
    const lat = Number(geo.lat), lon = Number(geo.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    const cityReq = hasOverride && override.name
      ? Promise.resolve({ name: override.name })
      : reverseCity(lat, lon);
    const [rev, weather] = await Promise.all([cityReq, fetchWeather(lat, lon)]);
    return {
      city: (rev && rev.name) || '当前位置',
      lat,
      lon,
      weather,
      weatherCat: weather ? weather.cat : null,
    };
  }

  async function geocodeCity(name) {
    const q = String(name || '').trim();
    if (!q) return { ok: false, reason: 'empty' };
    const key = `poetry_geo_v1_${q}`;
    const cached = sessionGet(key, GEO_TTL);
    if (cached) return cached;
    try {
      const url = `${GEO_API}?name=${encodeURIComponent(q)}&count=1&language=zh&format=json`;
      const d = await fetchJson(url, 6000);
      const r = d && d.results && d.results[0];
      if (!r) return { ok: false, reason: 'not-found' };
      const out = {
        ok: true,
        name: r.name,
        lat: Number(r.latitude),
        lon: Number(r.longitude),
        admin: r.admin1 || '',
        country: r.country || '',
      };
      sessionSet(key, out);
      return out;
    } catch (_) { return { ok: false, reason: 'network' }; }
  }

  async function autoWeather() {
    try {
      const dbg = JSON.parse(global.localStorage.getItem('poetry_debug') || '{}');
      if (dbg.w === 'rain' || dbg.w === 'snow') return dbg.w;
    } catch (_) {}
    let override = null;
    try { override = JSON.parse(global.localStorage.getItem('poetry_city_override') || 'null'); } catch (_) {}
    const hasOverride = override && Number.isFinite(Number(override.lat)) && Number.isFinite(Number(override.lon));
    const geo = hasOverride
      ? { lat: Number(override.lat), lon: Number(override.lon) }
      : await getGeo();
    if (!geo) return 'clear';
    const weather = await fetchWeather(geo.lat, geo.lon);
    const cat = weather && weather.cat;
    return cat === 'rain' || cat === 'snow' ? cat : 'clear';
  }

  global.PoetryContext = {
    getGeo,
    reverseCity,
    fetchWeather,
    fetchContext,
    geocodeCity,
    autoWeather,
    wmoDescribe,
    classifyWeather,
  };
})(window);
