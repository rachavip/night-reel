'use strict';
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');

// 扩展名 → 类型。类型值同时用于前端渲染器选择。
const EXT = {
  video: ['mp4', 'mkv', 'avi', 'mov', 'wmv', 'flv', 'webm', 'm4v', 'ts', 'rmvb', 'mpg', 'mpeg', '3gp', 'vob'],
  audio: ['mp3', 'm4a', 'aac', 'flac', 'wav', 'ape', 'wma', 'ogg', 'opus', 'alac', 'aiff', 'mid'],
  image: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg', 'avif', 'tif', 'tiff', 'heic'],
  book:  ['pdf', 'epub', 'mobi', 'azw3', 'txt', 'md', 'djvu'],
  // 文档笔记类：Office 全家桶 + csv/tsv。docx/pptx/xlsx 系列网页端可渲染；
  // doc/ppt/xls 老格式渲染质量差或无法解析，走「本地程序打开」兜底
  doc:   ['docx', 'docm', 'dotx', 'dotm', 'doc', 'rtf',
          'pptx', 'pptm', 'ppsx', 'ppsm', 'potx', 'potm', 'ppam', 'ppt',
          'xlsx', 'xlsm', 'xlsb', 'xltx', 'xltm', 'xls', 'xlt', 'csv', 'tsv'],
  web:   ['html', 'htm', 'url', 'mhtml'],
  archive: ['zip', 'rar', '7z'],
};
const EXT_MAP = {};
for (const [t, list] of Object.entries(EXT)) for (const e of list) EXT_MAP[e] = t;
const MEDIA_TYPES = new Set(['video', 'audio', 'image', 'book', 'doc', 'web', 'archive']);
const COVER_NAMES = ['cover.jpg', 'cover.jpeg', 'cover.png', 'poster.jpg', 'poster.png', 'folder.jpg', 'folder.png'];

function typeOf(name) {
  const ext = path.extname(name).slice(1).toLowerCase();
  return EXT_MAP[ext] || null;
}
function isMedia(name) { return !!typeOf(name); }
function isMediaExt(ext) { return !!EXT_MAP[String(ext).toLowerCase()]; }

// 视频容器体检：后缀是 .mp4 但内容其实是 MPEG-TS 流时，浏览器原生 <video> 解不开。
// 只读前 16 字节，成本可忽略；扫描时打标记，用户转码后重新扫描标记自动消失。
function containerIssue(full, type) {
  if (type !== 'video') return null;
  try {
    const fd = fs.openSync(full, 'r');
    const buf = Buffer.alloc(16);
    let n = 0;
    try { n = fs.readSync(fd, buf, 0, 16, 0); } finally { fs.closeSync(fd); }
    if (n < 8) return null;
    const ext = path.extname(full).slice(1).toLowerCase();
    // TS 流以 0x47 同步字节开头（每 188 字节一包），扩展名却是 mp4/mov → 标记
    if (buf[0] === 0x47 && !['ts', 'm2ts', 'mts'].includes(ext)) return 'ts';
    // 自称 MP4 却没有 ftyp box → 容器不匹配
    if (['mp4', 'm4v', 'mov'].includes(ext) && buf.toString('latin1', 4, 8) !== 'ftyp') return 'bad';
    return null;
  } catch (_) { return null; }
}

// 从名称开头提取数字序号：支持 001 / Day01 / 第1课 / 01. / S01E02 等
// 返回 { num, prefix }，num 为数值，prefix 为数字前的部分（用于分组）
function extractNumber(name) {
  const base = name.replace(/\.[^.]+$/, ''); // 去扩展名
  let m = base.match(/^(\d+)/);
  if (m) return { num: parseInt(m[1], 10), prefix: '' };
  m = base.match(/^day\s*(\d+)/i);
  if (m) return { num: parseInt(m[1], 10), prefix: 'Day' };
  m = base.match(/^第\s*(\d+)/);
  if (m) return { num: parseInt(m[1], 10), prefix: '第' };
  m = base.match(/^s(\d+)e(\d+)/i);
  if (m) return { num: parseInt(m[1], 10) * 1000 + parseInt(m[2], 10), prefix: 'S' };
  return { num: null, prefix: '' };
}

function naturalCompare(a, b) {
  const na = extractNumber(a), nb = extractNumber(b);
  if (na.num !== null && nb.num !== null && na.num !== nb.num) return na.num - nb.num;
  if ((na.num === null) !== (nb.num === null)) return na.num === null ? 1 : -1;
  return a.localeCompare(b, 'zh-CN', { numeric: true, sensitivity: 'base' });
}

// 清理标题：去掉编号前缀和扩展名，**不截断**——完整文件名必须保留（2026-12-06 用户明确）
// 显示规范化：全角斜杠／在中文字体里渲染成突兀的长斜线，统一显示为半角 /
function shortTitle(name) {
  let s = name.replace(/\.[^.]+$/, '');
  s = s.replace(/^\d+[\s._-]+/, '');
  s = s.replace(/^day\s*\d+[\s._-]*/i, '');
  s = s.replace(/^第\s*\d+\s*[课集节回期]?[\s._：-]*/, '');
  s = s.replace(/\uFF0F/g, '/');
  s = s.trim();
  if (!s) s = name.replace(/\.[^.]+$/, '').replace(/\uFF0F/g, '/');
  return s;
}

async function safeReaddir(dir) {
  try {
    const ents = await fsp.readdir(dir, { withFileTypes: true });
    return ents;
  } catch (e) {
    return [];
  }
}

// 试扫一层：列出子文件夹及预判（添加媒体库时用）
async function probe(dir) {
  const ents = await safeReaddir(dir);
  const folders = [];
  for (const ent of ents) {
    if (!ent.isDirectory()) continue;
    const full = path.join(dir, ent.name);
    let mediaCount = 0;
    let childDirs = 0;
    let subMedia = 0;
    const inner = await safeReaddir(full);
    for (const it of inner) {
      if (it.isDirectory()) childDirs++;
      else if (isMedia(it.name)) mediaCount++;
    }
    // 若本层没有直接媒体，抽查一层子文件夹（最多 5 个）判断是否为分集容器
    if (mediaCount === 0 && childDirs > 0) {
      const dirs = inner.filter(i => i.isDirectory()).slice(0, 5);
      for (const d of dirs) {
        const sub = await safeReaddir(path.join(full, d.name));
        subMedia += sub.filter(i => i.isFile() && isMedia(i.name)).length;
      }
    }
    const total = mediaCount + subMedia;
    folders.push({
      name: ent.name,
      path: full,
      mediaCount: total,
      childDirs,
      suggestion: total > 0 ? 'add' : 'skip',
      systemLike: /^(chrome|docker|node_modules|\.|系统|配置|影视源|软件|视频源)/i.test(ent.name),
    });
  }
  folders.sort((a, b) => naturalCompare(a.name, b.name));
  if (folders.length > 30) await new Promise(r => setImmediate(r));
  return { dir, folders };
}

// 递归扫一层目录 → 树形子节点（文件夹在前、文件在后，各级自然排序）
// 不限层数，想钻多深钻多深；跳过软链接（快捷方式），防止目录环套环把扫描绕死
async function buildChildren(dir, depth = 1, visited = new Set()) {
  const key = path.resolve(dir);
  if (visited.has(key)) return []; // 防环：同一个目录在一次扫描里只进一次
  visited.add(key);
  const ents = await safeReaddir(dir);
  const folders = [];
  const files = [];
  for (const ent of ents) {
    if (ent.name.startsWith('.')) continue;
    if (ent.isSymbolicLink()) continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      const children = await buildChildren(full, depth + 1, visited);
      // 深层文件总数（含所有后代）
      const count = children.reduce((n, c) => n + (c.kind === 'file' ? 1 : c.count), 0);
      const childTypes = new Set(children.map(c => c.type).filter(Boolean));
      const PRIORITY = ['video', 'audio', 'image', 'book', 'web', 'archive'];
      folders.push({
        kind: 'folder',
        name: ent.name,
        path: full,
        title: shortTitle(ent.name),
        ...extractNumber(ent.name),
        type: PRIORITY.find(t => childTypes.has(t)) || null,
        count,
        empty: children.length === 0,
        children,
      });
    } else if (ent.isFile() && isMedia(ent.name)) {
      files.push({
        kind: 'file',
        name: ent.name,
        path: full,
        type: typeOf(ent.name),
        title: shortTitle(ent.name),
        issue: containerIssue(full, typeOf(ent.name)),
        ...extractNumber(ent.name),
      });
    }
  }
  folders.sort((a, b) => naturalCompare(a.name, b.name));
  files.sort((a, b) => naturalCompare(a.name, b.name));
  return [...folders, ...files];
}

// 扫描一个作品目录 → 分集列表（L2）
// 规则：目录内的媒体文件 + 子文件夹都算一集；空文件夹保留条目；缺号由调用方按 num 处理
// 文件夹分集带 children（递归树，不限层数），前端按树渲染分集列表
async function listEntries(dir) {
  const ents = await safeReaddir(dir);
  const items = [];
  for (const ent of ents) {
    if (ent.name.startsWith('.')) continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      const inner = await safeReaddir(full);
      const files = inner.filter(i => i.isFile() && isMedia(i.name));
      const subDirs = inner.filter(i => i.isDirectory());
      // 子级文件：抽文件名编号（无编号 num=null）；按名称自然排序——有编号的按 001002… 顺序，无编号的按默认顺序
      const fileList = files.map(f => ({
        name: f.name,
        path: path.join(full, f.name),
        type: typeOf(f.name),
        title: shortTitle(f.name),
        issue: containerIssue(path.join(full, f.name), typeOf(f.name)),
        num: extractNumber(f.name).num,
      })).sort((a, b) => naturalCompare(a.name, b.name));
      // 主类型优先级：视频 > 音频 > 图书 > 图片 > 网页 > 压缩包
      const PRIORITY = ['video', 'audio', 'image', 'book', 'web', 'archive'];
      const topType = PRIORITY.find(t => fileList.some(f => f.type === t)) || null;
      // 深层树（递归扫子文件夹，不限层数），前端按树渲染；count 为深层文件总数
      const children = await buildChildren(full);
      const deepCount = children.reduce((n, c) => n + (c.kind === 'file' ? 1 : c.count), 0);
      items.push({
        kind: 'folder',
        name: ent.name,
        path: full,
        title: shortTitle(ent.name),
        ...extractNumber(ent.name),
        type: topType,
        count: deepCount,
        empty: files.length === 0 && subDirs.length === 0,
        files: fileList,
        subDirs: subDirs.map(d => d.name),
        children,
      });
    } else if (ent.isFile() && isMedia(ent.name)) {
      items.push({
        kind: 'file',
        name: ent.name,
        path: full,
        title: shortTitle(ent.name),
        type: typeOf(ent.name),
        issue: containerIssue(full, typeOf(ent.name)),
        ...extractNumber(ent.name),
      });
    }
  }
  // 排序规则（用户定义）：文件夹在前（按文件名字母/自然顺序），单文件在后（自然排序）
  const folders = items.filter(i => i.kind === 'folder').sort((a, b) => naturalCompare(a.name, b.name));
  const looseFiles = items.filter(i => i.kind === 'file').sort((a, b) => naturalCompare(a.name, b.name));
  return [...folders, ...looseFiles];
}

// 扫描一个分集文件夹内部 → Tab 列表（L3）或附件
async function listFolderFiles(dir) {
  const ents = await safeReaddir(dir);
  const files = [];
  const dirs = [];
  for (const ent of ents) {
    if (ent.name.startsWith('.')) continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      const inner = await safeReaddir(full);
      const media = inner.filter(i => i.isFile() && isMedia(i.name));
      dirs.push({
        name: ent.name, path: full, title: shortTitle(ent.name),
        files: media.map(f => ({ name: f.name, path: path.join(full, f.name), type: typeOf(f.name), title: shortTitle(f.name), issue: containerIssue(path.join(full, f.name), typeOf(f.name)) })),
      });
    } else if (isMedia(ent.name)) {
      files.push({ name: ent.name, path: full, type: typeOf(ent.name), title: shortTitle(ent.name), issue: containerIssue(full, typeOf(ent.name)) });
    }
  }
  files.sort((a, b) => naturalCompare(a.name, b.name));
  // 子文件夹也要自然排序（否则 Day1 → Day10 → Day11 → … → Day2 乱序）
  dirs.sort((a, b) => naturalCompare(a.name, b.name));
  // 去掉空目录
  const activeDirs = dirs.filter(d => d.files.length > 0);
  return { files, dirs: activeDirs };
}

// 生成简介初稿
function makeIntro(workName, entries) {
  const counts = {};
  for (const e of entries) {
    const t = e.kind === 'folder'
      ? (e.type || (e.subDirs.length ? 'mixed' : 'empty'))
      : e.type;
    counts[t] = (counts[t] || 0) + 1;
  }
  const label = { video: '视频', audio: '音频', image: '图片', book: '图书', web: '网页', archive: '压缩包', mixed: '混合', empty: '空条目' };
  const parts = Object.entries(counts).map(([k, v]) => `${v} ${label[k] || k}`);
  const ep = entries.length;
  return `本作品「${workName}」共 ${ep} 个分集：${parts.join('、')}。内容由本地目录自动识别生成，可手动编辑补充。`;
}

// 找封面：固定名 cover/poster/folder → cover|poster|thumb 开头的图 → 目录内第一张图 → 子文件夹往下找两层
const IMG_EXTS = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp'];
function imgEnts(ents) {
  return ents
    .filter(e => e.isFile() && IMG_EXTS.includes(path.extname(e.name).slice(1).toLowerCase()))
    .sort((a, b) => naturalCompare(a.name, b.name));
}
async function findCover(dir, depth = 0) {
  const ents = await safeReaddir(dir);
  for (const n of COVER_NAMES) {
    if (ents.some(e => e.name.toLowerCase() === n)) return path.join(dir, n);
  }
  const imgs = imgEnts(ents);
  const named = imgs.find(e => /^(cover|poster|thumb)/i.test(e.name));
  if (named) return path.join(dir, named.name);
  if (imgs.length) return path.join(dir, imgs[0].name);
  if (depth < 2) {
    const dirs = ents.filter(e => e.isDirectory() && !e.name.startsWith('.'))
      .sort((a, b) => naturalCompare(a.name, b.name));
    for (const d of dirs.slice(0, 8)) {
      const hit = await findCover(path.join(dir, d.name), depth + 1);
      if (hit) return hit;
    }
  }
  return null;
}

// 作品类型：按分集类型统计取多数
function workType(entries) {
  const counts = {};
  for (const e of entries) {
    const t = e.kind === 'folder' ? (e.files.length ? e.files[0].type : null) : e.type;
    if (t) counts[t] = (counts[t] || 0) + 1;
  }
  const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  return top ? top[0] : 'mixed';
}

module.exports = {
  EXT, EXT_MAP, MEDIA_TYPES, typeOf, isMedia, isMediaExt,
  extractNumber, naturalCompare, shortTitle, buildChildren,
  probe, listEntries, listFolderFiles, makeIntro, findCover, workType, safeReaddir,
  containerIssue,
};
