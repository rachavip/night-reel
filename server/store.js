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
const SHARES_FILE = path.join(DATA, 'shares.json');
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
  // 旧版本可能把父路径和它的子路径同时存成了多个库，启动时自动收编一次
  const libs = await getLibraries();
  if (libs.length) {
    const { kept, dropped } = dedupeLibs(libs);
    if (dropped.length) {
      await setLibraries(kept);
      console.log('已收编嵌套的媒体库：', dropped.map(d => `${d.path} → ${d.inside}`).join('，'));
    }
  }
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
  // Windows 下「写临时文件」和「改名替换」都可能被杀毒软件/别的句柄短暂占用，
  // 两步都放进同一个重试循环，耗尽 4 次（递增等待）才向上抛，避免瞬时 EPERM 崩进程
  for (let tries = 0; ; tries++) {
    try {
      await fsp.writeFile(tmp, JSON.stringify(obj, null, 2), 'utf8');
      await fsp.rename(tmp, file);
      return;
    } catch (e) {
      if ((e.code === 'EPERM' || e.code === 'EACCES' || e.code === 'ENOENT') && tries < 4) {
        await new Promise(r => setTimeout(r, 100 * (tries + 1)));
        continue;
      }
      throw e;
    }
  }
}

// 路径归一：resolve 后统一比较（Windows 不分大小写）
function normPath(p) {
  const r = path.resolve(String(p));
  return process.platform === 'win32' ? r.toLowerCase() : r;
}
// child 是否在 parent 里面（严格按分隔符比对，/media2 不会误判成 /media 的子级）
function isInside(child, parent) {
  const c = normPath(child), p = normPath(parent);
  if (c === p) return false;
  return c.startsWith(p + path.sep);
}
// 挂载别名场景：容器里 /media 与宿主机 /vol1/1000/视频 是同一目录的两个挂载点，
// 字符串路径看不出嵌套，改用 inode（dev+ino）沿祖先链逐级比对
function isInsideFs(child, parent) {
  let ps;
  try { ps = fs.statSync(parent); } catch (e) { return false; }
  let cur = path.resolve(String(child));
  for (let i = 0; i < 16; i++) {
    const up = path.dirname(cur);
    if (up === cur) break; // 到根了
    try {
      const s = fs.statSync(up);
      if (s.dev === ps.dev && s.ino === ps.ino) return true;
    } catch (e) { return false; }
    cur = up;
  }
  return false;
}
// 两个路径是否指向同一个实际目录（挂载别名：/media ≡ /vol1/1000/视频）
function sameFsDir(a, b) {
  try {
    const sa = fs.statSync(a), sb = fs.statSync(b);
    return sa.dev === sb.dev && sa.ino === sb.ino;
  } catch (e) { return false; }
}
// 去嵌套：一个库如果整个躺在另一个库里面，就算重复——收编给父路径统一管理。
// 先比字符串路径，比不出来再用 inode 比对兜底（覆盖 Docker 挂载别名）。
// 返回 { kept 留下的, dropped 被收编的 [{ path, inside 父路径 }] }
function dedupeLibs(list) {
  const kept = [], dropped = [];
  for (const item of list) {
    // 第一步：严格嵌套的（整个躺在别的库里面）→ 收编
    const container = list.find(o => o !== item && (isInside(item.path, o.path) || isInsideFs(item.path, o.path)));
    if (container) { dropped.push({ path: item.path, inside: container.path }); continue; }
    // 第二步：指向同一个实际目录的挂载别名 → 只留先出现的那个
    const twin = kept.find(k => sameFsDir(k.path, item.path));
    if (twin) dropped.push({ path: item.path, inside: twin.path });
    else kept.push(item);
  }
  return { kept, dropped };
}

// 媒体库
async function getLibraries() { return readJson(LIB_FILE, []); }
async function setLibraries(list) { return writeJson(LIB_FILE, list); }

// 设置（后台密码 + 外观）。密码没改过就永远是默认值——提示用户改但不强制
// 外观：siteName 站名 / theme 颜色主题 / wallpaper 壁纸（URL 或压缩后的 dataURL）
const APPEARANCE_DEFAULTS = { siteName: '夜映', theme: 'night', wallpaper: '' };

async function getSettings() {
  const s = await readJson(SETTINGS_FILE, null);
  if (s && s.adminPassword) return s;
  return { adminPassword: DEFAULT_ADMIN_PASSWORD, ...APPEARANCE_DEFAULTS };
}
async function saveSettings(s) { return writeJson(SETTINGS_FILE, s); }
function appearanceOf(s) {
  return {
    siteName: (s && s.siteName) || APPEARANCE_DEFAULTS.siteName,
    theme: (s && s.theme) || APPEARANCE_DEFAULTS.theme,
    wallpaper: (s && s.wallpaper) || APPEARANCE_DEFAULTS.wallpaper,
  };
}

async function addLibrary(item) {
  const list = await getLibraries();
  if (list.some(x => normPath(x.path) === normPath(item.path))) return list;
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

// 分享短码：固定 8 位 base62 纯代码，不含文件名/路径（仿网盘分享码）
async function getShares() { return readJson(SHARES_FILE, {}); }
async function saveShares(obj) { return writeJson(SHARES_FILE, obj); }
function makeCode() {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let s = '';
  for (let i = 0; i < 8; i++) s += A[Math.floor(Math.random() * A.length)];
  return s;
}
async function createShare(key, ep) {
  const shares = await getShares();
  // 同一集复用已有短码，避免重复点击刷出一堆码
  for (const [code, v] of Object.entries(shares)) {
    if (v.key === key && v.ep === ep) return code;
  }
  let code = makeCode();
  while (shares[code]) code = makeCode();
  shares[code] = { key, ep, createdAt: Date.now() };
  await saveShares(shares);
  return code;
}
async function getShare(code) { return (await getShares())[code] || null; }

module.exports = {
  ROOT, DATA, DEMO_DIR, NOTE_DIR, COVER_DIR, UP_DIR,
  keyOf, init, readJson, writeJson,
  getLibraries, setLibraries, addLibrary, removeLibrary,
  normPath, isInside, isInsideFs, sameFsDir, dedupeLibs,
  getSettings, saveSettings, appearanceOf, APPEARANCE_DEFAULTS,
  getMeta, getWorkMeta, patchWorkMeta,
  getNotes, saveNotes,
  getShares, saveShares, createShare, getShare,
};
