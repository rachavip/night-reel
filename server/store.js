'use strict';
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const DATA = path.join(ROOT, 'data');
const DEMO_DIR = path.join(ROOT, 'demo-media');
const NOTE_DIR = path.join(DATA, 'notes');
const COVER_DIR = path.join(DATA, 'covers');
const UP_DIR = path.join(DATA, 'uploads');
const LIB_FILE = path.join(DATA, 'libraries.json');
const META_FILE = path.join(DATA, 'meta.json');
const SETTINGS_FILE = path.join(DATA, 'settings.json');
const DEFAULT_ADMIN_PASSWORD = 'admin123';

// 作品标识：路径的哈希，稳定且不含非法字符
function keyOf(str) {
  return crypto.createHash('sha1').update(String(str)).digest('hex').slice(0, 16);
}

async function init() {
  await fsp.mkdir(DATA, { recursive: true });
  await fsp.mkdir(NOTE_DIR, { recursive: true });
  await fsp.mkdir(COVER_DIR, { recursive: true });
  await fsp.mkdir(UP_DIR, { recursive: true });
  if (!fs.existsSync(LIB_FILE)) {
    await writeJson(LIB_FILE, []);
    // 首次启动（全新部署）：自动挂上内置演示库，页面不至于空白。
    // 只在 libraries.json 不存在时执行一次，用户之后删掉演示库不会复活。
    if (fs.existsSync(DEMO_DIR)) {
      await addLibrary({ id: 'demo', path: DEMO_DIR, name: '演示与使用说明', addedAt: Date.now() });
    }
  }
  if (!fs.existsSync(META_FILE)) await writeJson(META_FILE, {});
}

async function readJson(file, fallback) {
  try {
    const s = await fsp.readFile(file, 'utf8');
    return JSON.parse(s);
  } catch (e) {
    return fallback;
  }
}
async function writeJson(file, obj) {
  const tmp = file + '.tmp';
  await fsp.writeFile(tmp, JSON.stringify(obj, null, 2), 'utf8');
  await fsp.rename(tmp, file);
}

// 媒体库
async function getLibraries() { return readJson(LIB_FILE, []); }
async function setLibraries(list) { return writeJson(LIB_FILE, list); }

// 设置（后台密码等）。密码没改过就永远是默认值——提示用户改但不强制
async function getSettings() {
  const s = await readJson(SETTINGS_FILE, null);
  if (s && s.adminPassword) return s;
  return { adminPassword: DEFAULT_ADMIN_PASSWORD };
}
async function saveSettings(s) { return writeJson(SETTINGS_FILE, s); }

async function addLibrary(item) {
  const list = await getLibraries();
  if (list.some(x => x.path === item.path)) return list;
  list.push(item);
  await setLibraries(list);
  return list;
}
async function removeLibrary(id) {
  const list = await getLibraries();
  await setLibraries(list.filter(x => x.id !== id));
}

// meta：简介 / 续播 / 封面覆盖，统一放 meta.json
async function getMeta() { return readJson(META_FILE, {}); }
async function getWorkMeta(workKey) {
  const meta = await getMeta();
  return meta[workKey] || {};
}
async function patchWorkMeta(workKey, patch) {
  const meta = await getMeta();
  meta[workKey] = Object.assign({}, meta[workKey], patch);
  await writeJson(META_FILE, meta);
  return meta[workKey];
}

// 笔记：每个分集一个 JSON 文件
function noteFile(workKey, epKey) { return path.join(NOTE_DIR, `${workKey}_${epKey}.json`); }
async function getNotes(workKey, epKey) { return readJson(noteFile(workKey, epKey), []); }
async function saveNotes(workKey, epKey, notes) { return writeJson(noteFile(workKey, epKey), notes); }

module.exports = {
  ROOT, DATA, DEMO_DIR, NOTE_DIR, COVER_DIR, UP_DIR,
  keyOf, init, readJson, writeJson,
  getLibraries, setLibraries, addLibrary, removeLibrary,
  getSettings, saveSettings,
  getMeta, getWorkMeta, patchWorkMeta,
  getNotes, saveNotes,
};
