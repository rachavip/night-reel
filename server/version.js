/* 版本模块：version.json 是唯一版本源。检查更新时对比本机与 GitHub 上的
 * version.json，报告三种状态：远端更新 / 一致 / 本机更新（改动未推送）。 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const VERSION_FILE = path.join(ROOT, 'version.json');
const REPO = 'rachavip/night-reel';
const BRANCH = 'main';
const SOURCES = [
  `https://raw.githubusercontent.com/${REPO}/${BRANCH}/version.json`,
  `https://cdn.jsdelivr.net/gh/${REPO}@${BRANCH}/version.json`
];

function clean(value, max, fallback) {
  const s = String(value == null ? '' : value).replace(/[\u0000-\u001f]/g, '').trim();
  return s ? s.slice(0, max) : fallback;
}

function normalize(data) {
  const d = data || {};
  return {
    version: clean(d.version, 20, '0.0'),
    date: clean(d.date, 40, ''),
    notes: Array.isArray(d.notes)
      ? d.notes.slice(0, 8).map(n => clean(n, 200, '')).filter(Boolean)
      : [],
    highlights: Array.isArray(d.highlights)
      ? d.highlights.slice(0, 4).map(n => clean(n, 120, '')).filter(Boolean)
      : []
  };
}

function local() {
  try {
    return normalize(JSON.parse(fs.readFileSync(VERSION_FILE, 'utf8')));
  } catch (e) {
    return { version: '0.0', date: '', notes: [], highlights: [] };
  }
}

function parts(version) {
  return String(version || '').split(/[.\-]/).map(p => {
    const n = parseInt(p, 10);
    return Number.isFinite(n) ? n : 0;
  });
}

function compare(a, b) {
  const pa = parts(a);
  const pb = parts(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const x = pa[i] || 0;
    const y = pb[i] || 0;
    if (x > y) return 1;
    if (x < y) return -1;
  }
  return 0;
}

async function fetchOne(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch(url, { signal: controller.signal, redirect: 'follow' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return normalize(await res.json());
  } finally {
    clearTimeout(timer);
  }
}

async function checkRemote() {
  const current = local();
  let remote = null;
  for (const url of SOURCES) {
    try {
      remote = await fetchOne(url);
      if (remote.version !== '0.0') break;
      remote = null;
    } catch (e) {
      remote = null;
    }
  }
  if (!remote) {
    return { ok: false, error: '连不上更新源，请稍后再试或到 GitHub 仓库查看', local: current };
  }
  const cmp = compare(remote.version, current.version);
  return {
    ok: true,
    local: current,
    remote: remote,
    state: cmp > 0 ? 'remote-newer' : (cmp < 0 ? 'local-newer' : 'same')
  };
}

module.exports = { local, checkRemote, compare, normalize };
