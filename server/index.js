'use strict';
const express = require('express');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const { spawn } = require('child_process');
const scan = require('./scan');
const store = require('./store');
const coverMod = require('./cover');

// 全局兜底：偶发的文件占用（杀毒软件瞬时锁定）等异步错误只记日志，不炸进程
process.on('unhandledRejection', e => console.error('[unhandled]', e && e.message || e));
process.on('uncaughtException', e => console.error('[uncaught]', e && e.message || e));

const app = express();
const PORT = process.env.PORT || 8422;

app.use(express.json({ limit: '8mb' }));
app.use(express.static(path.join(__dirname, '..', 'public')));

// JSON 接口一律禁缓存：不带 Cache-Control 时 Chrome 会启发式缓存，
// 修复文件/刷新库之后旧数据（如体检徽章）残留在页面里（实测踩坑）。
// 媒体/图片走 sendFile 自带 ETag 协商，不在禁缓存之列。
app.use('/api', (req, res, next) => {
  if (!/^\/api\/(media|image)\b/.test(req.originalUrl || req.url)) {
    res.set('Cache-Control', 'no-store');
  }
  next();
});

// 分享短码：访问 /s/<8位码> → 查映射后返回播放页，前端按路径解析码并定位到对应集。
// 短码是固定位数的纯字符，不含文件名/路径（仿百度网盘/夸克分享码），只在本局域网有效。
app.get('/s/:code', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'player.html'));
});

// 访问即自检：服务 7×24 常驻，「程序启动」可能几个月碰不上一次，
// 所以媒体库校正不能只挂在启动上——改成有人访问接口时顺手查一遍。
// 节流：60 秒最多跑一次，代价只有毫秒级的挂载表读取，用户无感。
let lastAnchorAt = 0;
app.use('/api', async (req, res, next) => {
  try {
    if (Date.now() - lastAnchorAt > 60000) {
      lastAnchorAt = Date.now();
      await reanchorLibs();
    }
  } catch (e) {
    console.error('[访问自检] 失败（不影响本次请求）:', e && e.message || e);
  }
  next();
});

store.init().catch(e => console.error('data init failed:', e));

// 分享短码：生成（同一集复用旧码）+ 短链页反查
app.post('/api/share', async (req, res) => {
  try {
    const k = String(req.body.key || '');
    const ep = Number(req.body.ep);
    if (!k || !Number.isInteger(ep) || ep < 0) return res.status(400).json({ error: '参数不全' });
    const code = await store.createShare(k, ep);
    res.json({ code });
  } catch (e) {
    res.status(500).json({ error: e.message || '生成失败' });
  }
});
app.get('/api/share/:code', async (req, res) => {
  const s = await store.getShare(String(req.params.code || ''));
  if (!s) return res.status(404).json({ error: '链接不存在' });
  res.json(s);
});

// 版本（附带运行环境，前端按环境显示不同的路径提示）
const versionStore = require('./version');
function detectEnv() {
  if (fs.existsSync('/.dockerenv')) return 'docker';
  if (process.platform === 'win32') return 'windows';
  return 'linux';
}
app.get('/api/version', (req, res) => {
  res.json({ ...versionStore.local(), env: detectEnv() });
});
app.get('/api/version/check', async (req, res) => {
  res.json(await versionStore.checkRemote());
});

// ---------- 设置后台登录（/settings 页用） ----------
const crypto = require('crypto');
const authTokens = new Set(); // 内存态会话令牌，重启即失效，重新登录即可
function requireAuth(req, res, next) {
  const t = req.headers['x-auth-token'];
  if (t && authTokens.has(t)) return next();
  res.status(401).json({ error: '未登录或登录已过期，请重新登录' });
}

app.post('/api/auth/login', async (req, res) => {
  const { password } = req.body || {};
  const s = await store.getSettings();
  const a = Buffer.from(String(password || ''));
  const b = Buffer.from(String(s.adminPassword));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(401).json({ error: '密码不对，再试试' });
  }
  const token = crypto.randomBytes(24).toString('hex');
  authTokens.add(token);
  res.json({ token, isDefault: s.adminPassword === 'admin123' });
});

// 修改后台密码：要验原密码；新密码至少 6 位。不改就一直用默认的
app.post('/api/auth/change', requireAuth, async (req, res) => {
  const { oldPassword, newPassword } = req.body || {};
  const s = await store.getSettings();
  const a = Buffer.from(String(oldPassword || ''));
  const b = Buffer.from(String(s.adminPassword));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(401).json({ error: '原密码不对' });
  }
  if (!newPassword || String(newPassword).length < 6) {
    return res.status(400).json({ error: '新密码至少 6 位' });
  }
  await store.saveSettings({ ...s, adminPassword: String(newPassword) });
  res.json({ ok: true, isDefault: String(newPassword) === 'admin123' });
});

app.get('/api/auth/check', requireAuth, (req, res) => res.json({ ok: true }));

// ---------- 外观（站名 / 主题 / 壁纸） ----------
// 读取公开：任何页面加载时都要拿到站名和主题；写入要进后台
const THEME_WHITELIST = ['night', 'paper', 'ink'];
app.get('/api/appearance', async (req, res) => {
  res.json(store.appearanceOf(await store.getSettings()));
});
app.post('/api/appearance', requireAuth, async (req, res) => {
  const { siteName, theme, wallpaper } = req.body || {};
  const patch = {};
  if (siteName !== undefined) {
    const name = String(siteName).trim().slice(0, 12);
    if (!name) return res.status(400).json({ error: '站名不能为空' });
    patch.siteName = name;
  }
  if (theme !== undefined) {
    if (!THEME_WHITELIST.includes(theme)) return res.status(400).json({ error: '未知主题' });
    patch.theme = theme;
  }
  if (wallpaper !== undefined) {
    const wp = String(wallpaper);
    // dataURL 壁纸压缩后限制 3MB，URL 不限；空串表示清除
    if (wp && !(wp.startsWith('http') || wp.startsWith('data:image/')) ) {
      return res.status(400).json({ error: '壁纸必须是图片链接或图片文件' });
    }
    if (wp.startsWith('data:image/') && wp.length > 4 * 1024 * 1024) {
      return res.status(400).json({ error: '壁纸图片太大（压缩后仍超 3MB）' });
    }
    patch.wallpaper = wp;
  }
  const s = await store.getSettings();
  await store.saveSettings({ ...s, ...patch });
  res.json(store.appearanceOf({ ...s, ...patch }));
});

// 设置页路由（前端静态文件由 express.static 兜底 /settings.html）
app.get('/settings', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'settings.html'));
});

// 媒体库列表（涉及磁盘路径，进后台才看）。alive 标记路径在当前环境是否真实存在
app.get('/api/libraries', requireAuth, async (req, res) => {
  const libs = await store.getLibraries();
  res.json(libs.map(l => ({ ...l, alive: fs.existsSync(l.path) })));
});

// Docker 挂载映射：用户填宿主机原生路径（如 /vol1/1000/视频）时，翻译成容器内挂载点（/media）。
//
// ⚠️ 关键教训（2026-12-05）：之前只读 /proc/mounts 的第 1 段当宿主机源路径——那是错的！
// /proc/mounts 里 bind mount 的源显示为设备名/底层路径，根本不是 compose 里的宿主机路径，
// 所以中文路径换算从 v1.7 到 v1.9 一直失效，本地 Windows 环境又测不到这个分支。
// 真正记录宿主机路径的是 /proc/self/mountinfo 第 4 段 root，格式：
//   ID parent major:minor root mountpoint options - fstype source superoptions
// 例：... /vol1/1000/视频 /media rw,... - overlay overlay ...
// 两个文件里的空格和非 ASCII 字符都做 \nnn 八进制转义，逐字节还原成 UTF-8。
function decodeMountField(s) {
  const bytes = [];
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\') {
      const oct = s.slice(i + 1, i + 4);
      if (/^\d{3}$/.test(oct)) { bytes.push(parseInt(oct, 8)); i += 3; continue; }
    }
    for (const b of Buffer.from(s[i], 'utf8')) bytes.push(b);
  }
  return Buffer.from(bytes).toString('utf8');
}

// 收集容器内所有挂载映射 { src 宿主机路径, dst 容器内挂载点 }
function readMountMap() {
  const mounts = [];
  // 主数据源：mountinfo 第 4 段 root = 宿主机路径，第 5 段 = 容器内挂载点
  try {
    const raw = fs.readFileSync('/proc/self/mountinfo', 'utf8');
    for (const line of raw.split('\n')) {
      const f = line.split(' ').filter(Boolean);
      // mountinfo 至少有 10 段，第 7 段是独立的 '-' 分隔符
      const sep = f.indexOf('-');
      if (f.length < 6 || sep < 5) continue;
      const src = decodeMountField(f[3]);   // root：宿主机上的源路径
      const dst = decodeMountField(f[4]);   // mount point：容器内路径
      if (src.startsWith('/') && dst.startsWith('/')) mounts.push({ src, dst });
    }
  } catch (e) {}
  // 兜底数据源：/proc/mounts 第 1 段（部分环境这里也是宿主机路径）
  try {
    const raw = fs.readFileSync('/proc/mounts', 'utf8');
    for (const line of raw.split('\n')) {
      const f = line.split(' ').filter(Boolean);
      if (f.length < 2) continue;
      const src = decodeMountField(f[0]);
      const dst = decodeMountField(f[1]);
      if (src.startsWith('/') && dst.startsWith('/')) mounts.push({ src, dst });
    }
  } catch (e) {}
  // 长源路径优先：挂载有嵌套时（/a 和 /a/b 都挂了），填 /a/b/x 应命中更具体的 /a/b
  return mounts.sort((a, b) => b.src.length - a.src.length);
}

function hostToContainer(dir) {
  if (detectEnv() !== 'docker') return null;
  const want = path.resolve(String(dir));
  // 路径段级匹配（2026-12-05 用 NAS 容器真实 mountinfo 确诊）：
  // 飞牛 NAS 上挂载源是 /1000/视频，用户在网页填的是 /vol1/1000/视频——
  // 字符串前缀对不上，但挂载源的「路径段序列」是用户路径里一段完整的连续子序列。
  // 按段匹配既能吃掉 /vol1 这类外层前缀，又不会把 视频2 误认成 视频。
  const wSegs = want.split(path.sep).filter(Boolean);
  for (const m of readMountMap()) {
    try {
      const sSegs = path.resolve(m.src).split(path.sep).filter(Boolean);
      if (!sSegs.length) continue;
      for (let i = 0; i + sSegs.length <= wSegs.length; i++) {
        if (!sSegs.every((seg, j) => seg === wSegs[i + j])) continue;
        const tail = wSegs.slice(i + sSegs.length);
        const cand = tail.length ? path.join(m.dst, ...tail) : m.dst;
        // 子路径要确认容器内真实存在，避免把不存在的层级翻译进去
        if (!tail.length || fs.existsSync(cand)) return cand;
      }
    } catch (e) {}
  }
  return null;
}

// 诊断：容器挂载表原文 + 翻译测试（只读，需登录；排查路径换算问题用）
app.post('/api/debug/mounts', requireAuth, (req, res) => {
  if (detectEnv() !== 'docker') return res.json({ env: detectEnv(), note: '非 Docker 环境，无挂载表' });
  let info = '', mounts = '';
  try { info = fs.readFileSync('/proc/self/mountinfo', 'utf8'); } catch (e) { info = '读取失败: ' + e.message; }
  try { mounts = fs.readFileSync('/proc/mounts', 'utf8'); } catch (e) { mounts = '读取失败: ' + e.message; }
  const test = (req.body && req.body.dir) ? String(req.body.dir) : '/vol1/1000/视频';
  res.json({
    env: 'docker',
    map: readMountMap(),
    test: test,
    translated: hostToContainer(test),
    mountinfoRaw: info,
    mountsRaw: mounts,
  });
});

// 试扫一层：添加路径预览
app.post('/api/probe', requireAuth, async (req, res) => {
  let { dir } = req.body || {};
  if (!dir) return res.status(400).json({ error: 'dir required' });
  dir = path.normalize(dir);
  let translatedFrom = null;
  if (!fs.existsSync(dir)) {
    // 容器里看不到这个路径：八成填的是宿主机原生路径，试着按挂载表自动翻译
    const mapped = hostToContainer(dir);
    if (mapped) {
      translatedFrom = dir;
      dir = mapped;
    }
  }
  if (!fs.existsSync(dir)) {
    const env = detectEnv();
    const msg = env === 'docker'
      ? '容器内不存在此路径，也不是 compose 挂载进来的目录。compose 里把宿主机目录挂到 /media 后，这里直接填 /media 即可；填宿主机原生路径（如 /vol1/1000/视频）会自动换算。可以输入 / 点试扫，查看容器里实际有哪些目录。'
      : env === 'windows'
        ? '路径不存在，请检查盘符和拼写（如 G:\\BaiduNetdiskDownload 或 \\\\flyos\\Media）。'
        : '路径不存在，请检查拼写。';
    return res.status(400).json({ error: msg });
  }
  try {
    const result = await scan.probe(dir);
    if (translatedFrom) result.translatedFrom = translatedFrom;
    res.json(result);
  } catch (e) {
    res.status(500).json({ error: String(e.message || e) });
  }
});

// 添加媒体库（可批量）。路径嵌套规则：
// 1. 新路径已在某个库里面 → 跳过（父路径已经把它管起来了，不重复收录）
// 2. 新路径是某些库的父级 → 子库自动收编，统一由父路径管理
app.post('/api/libraries', requireAuth, async (req, res) => {
  const items = (req.body.items || []).filter(it => it.path);
  const existing = await store.getLibraries();
  // 先解析每条输入：容器里看不到的路径（宿主机原生路径）按挂载表翻译，
  // 并记下用户填的原始路径（displayPath）——界面优先显示它，用户填什么就显示什么
  const eff = items.map(it => {
    let rawPath = it.path, displayPath = null;
    if (!fs.existsSync(rawPath)) {
      const mapped = hostToContainer(rawPath);
      if (mapped) { displayPath = path.normalize(rawPath); rawPath = mapped; }
    }
    const normalized = path.normalize(rawPath);
    const shown = displayPath || normalized;
    return {
      eff: normalized,
      display: shown,
      translated: !!displayPath,
      // 已有相同路径（含翻译后指向同一目录的）→ 明确报「已有相同路径」，不静默吞掉
      dup: existing.some(l => store.normPath(l.path) === store.normPath(normalized)
        || (l.displayPath && store.normPath(l.displayPath) === store.normPath(shown))),
    };
  });
  for (const e of eff) {
    if (e.dup) continue;
    await store.addLibrary({
      id: store.keyOf(e.eff),
      path: e.eff,
      name: path.basename(e.display),
      displayPath: e.translated ? e.display : null,
      addedAt: Date.now(),
    });
  }
  // 批内批外统一去嵌套：子路径库收编进父路径库
  const libs = await store.getLibraries();
  const { kept, dropped } = store.dedupeLibs(libs);
  if (dropped.length) await store.setLibraries(kept);
  const keptSet = new Set(kept.map(l => store.normPath(l.path)));
  // 报告里的路径尽量用用户填的原始路径
  const dispOf = p => {
    const norm = store.normPath(p);
    const hit = eff.find(e => store.normPath(e.eff) === norm);
    if (hit) return hit.display;
    const lib = kept.find(l => store.normPath(l.path) === norm);
    return lib ? (lib.displayPath || lib.path) : p;
  };
  const added = eff.filter(e => !e.dup && keptSet.has(store.normPath(e.eff))).map(e => e.display);
  const absorbed = dropped.map(d => ({ path: dispOf(d.path), inside: dispOf(d.inside) }));
  const duplicates = eff.filter(e => e.dup).map(e => e.display);
  res.json({ list: kept, added, duplicates, absorbed });
});

app.delete('/api/libraries/:id', requireAuth, async (req, res) => {
  await store.removeLibrary(req.params.id);
  res.json({ ok: true });
});

// 主页作品列表（刷新库时重扫 L1）
app.get('/api/works', async (req, res) => {
  const libs = await store.getLibraries();
  const works = [];
  for (const lib of libs) {
    const ents = await scan.safeReaddir(lib.path);
    for (const ent of ents) {
      if (!ent.isDirectory() || ent.name.startsWith('.')) continue;
      const full = path.join(lib.path, ent.name);
      const key = store.keyOf(full);
      const meta = await store.getWorkMeta(key);
      // 卡片上的集数：缓存里有就读缓存，没有就即时数一层（快）
      let count = meta.count;
      if (count === undefined) {
        const inner = await scan.safeReaddir(full);
        count = inner.filter(i => i.isFile() && scan.isMedia(i.name)).length || inner.filter(i => i.isDirectory()).length;
      }
      const cover = meta.cover || (await scan.findCover(full)) || meta.coverPath || null;
      works.push({
        key, name: ent.name, path: full,
        count,
        type: meta.type || (count ? 'mixed' : 'mixed'),
        cover: cover ? '/api/image?path=' + encodeURIComponent(cover) : null,
        intro: meta.intro || null,
        addedAt: lib.addedAt || 0,
      });
    }
  }
  works.sort((a, b) => scan.naturalCompare(a.name, b.name));
  res.json(works);
});

// 刷新库：重扫 L1，增量补作品、更新集数与简介初稿
app.post('/api/refresh', async (req, res) => {
  const libs = await store.getLibraries();
  let added = 0, updated = 0;
  for (const lib of libs) {
    const ents = await scan.safeReaddir(lib.path);
    for (const ent of ents) {
      if (!ent.isDirectory() || ent.name.startsWith('.')) continue;
      const full = path.join(lib.path, ent.name);
      const key = store.keyOf(full);
      const meta = await store.getWorkMeta(key);
      const inner = await scan.safeReaddir(full);
      const entries = await scan.listEntries(full);
      const count = entries.length;
      let cover = await scan.findCover(full);
      if (!cover) cover = await coverMod.ensureVideoCover(key, full); // 目录里没图 → ffmpeg 抽视频首帧
      const patch = { count, type: scan.workType(entries) };
      if (cover) patch.coverPath = cover;
      if (!meta.intro) patch.intro = scan.makeIntro(ent.name, entries);
      if (!meta.count) added++; else updated++;
      await store.patchWorkMeta(key, patch);
    }
  }
  res.json({ added, updated });
});

// 作品详情：分集列表（按需扫描）
app.get('/api/work/:key/entries', async (req, res) => {
  const works = await buildWorkMap();
  const work = works[req.params.key];
  if (!work) return res.status(404).json({ error: 'work not found' });
  const entries = await scan.listEntries(work.path);
  const meta = await store.getWorkMeta(work.key);
  // 简介：若没有则生成并保存初稿
  let intro = meta.intro;
  if (!intro) {
    intro = scan.makeIntro(work.name, entries);
    await store.patchWorkMeta(work.key, { intro });
  }
  res.json({
    work: { key: work.key, name: work.name, path: work.path, intro, cover: meta.cover || null },
    entries: entries.map(e => ({
      kind: e.kind, name: e.name, title: e.title, path: e.path,
      num: e.num, empty: !!e.empty,
      type: e.type || (e.files && e.files.length ? e.files[0].type : null),
      issue: e.issue || null,      // 容器体检标记：'ts'=TS 冒充 / 'bad'=自称 MP4 却无 ftyp（前端分集列表红字提示用）
      count: e.count || 0,
      files: e.files || [],        // 文件夹分集的直接文件（兼容旧前端）
      children: e.children || [],  // 深层树（递归子文件夹），前端按树渲染分集列表
    })),
  });
});

// 简介：读取 / 保存（手动覆盖优先）
app.get('/api/work/:key/intro', async (req, res) => {
  const meta = await store.getWorkMeta(req.params.key);
  res.json({ intro: meta.intro || '' });
});
app.put('/api/work/:key/intro', async (req, res) => {
  const { intro } = req.body || {};
  await store.patchWorkMeta(req.params.key, { intro: String(intro || '') });
  res.json({ ok: true });
});

// 分集内部文件（L3 / Tab 切换）
app.get('/api/entry/files', async (req, res) => {
  const dir = req.query.path;
  if (!dir) return res.status(400).json({ error: 'path required' });
  res.json(await scan.listFolderFiles(dir));
});

// ---------- 容器体检修复：TS 冒充 MP4 等容器错配，ffmpeg 无损转成真 MP4 ----------
// ffmpeg 走 ffmpeg-static（封面抽帧已在用，镜像里本来就有，不加体积）。
// -c copy 原样搬运音视频流（不重编码、秒级、零画质损失），只把数据搬进正确的 MP4 盒子。
let repairFfmpeg = null;
try { repairFfmpeg = require('ffmpeg-static'); } catch (_) {}

app.post('/api/repair', async (req, res) => {
  try {
    let p = String(req.body.path || '');
    if (!p) return res.status(400).json({ error: 'path required' });
    p = path.resolve(p);
    // 安全闸门：只允许修复已登记媒体库目录内的文件
    const libs = await store.getLibraries();
    if (!libs.some(l => p.startsWith(path.resolve(l.path) + path.sep))) {
      return res.status(403).json({ error: '只能修复媒体库内的文件' });
    }
    if (!fs.existsSync(p) || !fs.statSync(p).isFile()) return res.status(404).json({ error: '文件不存在' });
    const issue = scan.containerIssue(p, scan.typeOf(p));
    if (!issue) return res.status(400).json({ error: '此文件体检正常，无需修复' });
    if (!repairFfmpeg || !fs.existsSync(repairFfmpeg)) {
      return res.status(500).json({ error: 'ffmpeg 组件不可用' });
    }
    // 先转到同目录临时文件，成功后改名替换原文件；失败自动清理，原文件不受影响
    const tmp = path.join(path.dirname(p), `.nr-fix-${process.pid}-${Date.now()}.mp4`);
    const args = ['-y', '-i', p, '-map', '0:v?', '-map', '0:a?', '-c', 'copy',
      '-ignore_unknown', '-movflags', '+faststart', '-f', 'mp4', tmp];
    const ok = await new Promise(resolve => {
      const proc = spawn(repairFfmpeg, args, { stdio: 'ignore', windowsHide: true });
      const t = setTimeout(() => { try { proc.kill(); } catch (_) {} }, 30 * 60 * 1000); // 超大文件 30 分钟兜底
      proc.on('error', () => { clearTimeout(t); resolve(false); });
      proc.on('close', code => { clearTimeout(t); resolve(code === 0); });
    });
    if (!ok) {
      await fsp.rm(tmp, { force: true }).catch(() => {});
      return res.status(500).json({ error: '无损转码失败：文件可能损坏过重，或编码装不进 MP4 容器' });
    }
    const size = (await fsp.stat(tmp).catch(() => null));
    if (!size || !size.size) {
      await fsp.rm(tmp, { force: true }).catch(() => {});
      return res.status(500).json({ error: '转码产物为空，原文件未动' });
    }
    await fsp.rename(tmp, p); // 修复完成：直接替换原文件
    res.json({ ok: true, size: size.size });
  } catch (e) {
    res.status(500).json({ error: e.message || '修复失败' });
  }
});

// 笔记
app.get('/api/notes', async (req, res) => {
  const { work, ep } = req.query;
  if (!work || !ep) return res.json([]);
  res.json(await store.getNotes(work, ep));
});
app.put('/api/notes', async (req, res) => {
  const { work, ep, notes } = req.body || {};
  if (!work || !ep || !Array.isArray(notes)) return res.status(400).json({ error: 'bad payload' });
  await store.saveNotes(work, ep, notes);
  res.json({ ok: true });
});

// 续播
app.get('/api/progress', async (req, res) => {
  const { work, ep } = req.query;
  const meta = await store.getWorkMeta(work);
  res.json({ position: (meta.progress && meta.progress[ep]) || 0 });
});
app.put('/api/progress', async (req, res) => {
  const { work, ep, position } = req.body || {};
  const meta = await store.getWorkMeta(work);
  const progress = meta.progress || {};
  progress[ep] = Number(position) || 0;
  await store.patchWorkMeta(work, { progress });
  res.json({ ok: true });
});

// 封面图（本地文件）— 只 Serve data/covers 与媒体库目录内的图片，避免任意文件读取
app.get('/api/image', async (req, res) => {
  const p = req.query.path;
  if (!p) return res.status(400).end();
  const abs = path.resolve(p);
  const ext = path.extname(abs).slice(1).toLowerCase();
  const isImg = ['jpg','jpeg','png','webp','gif','bmp'].includes(ext);
  // 允许：data 目录内、或已登记媒体库目录内的图片文件
  let inLib = false;
  if (isImg) {
    const libs = await store.getLibraries();
    inLib = libs.some(l => abs.startsWith(path.resolve(l.path) + path.sep));
  }
  if (!(abs.startsWith(store.DATA + path.sep) || inLib)) return res.status(403).end();
  res.sendFile(abs, err => { if (err && !res.headersSent) res.status(404).end(); });
});

// 媒体文件流：统一走 sendFile（自动处理 Range/206、ETag、Last-Modified，
// 与静态文件同一实现——手工拼 200 头的旧写法会让 Chrome 媒体引擎探测后放弃续传，视频卡 0:00）
app.get('/api/media', async (req, res) => {
  let p = req.query.path;
  if (!p) return res.status(400).end();
  p = path.resolve(p);
  if (!fs.existsSync(p) || !fs.statSync(p).isFile()) return res.status(404).end();
  const ext = path.extname(p).slice(1).toLowerCase();
  const mime = {
    mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
    mkv: 'video/x-matroska', avi: 'video/x-msvideo', ts: 'video/mp2t',
    mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac', wav: 'audio/wav', ogg: 'audio/ogg', opus: 'audio/opus',
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
    pdf: 'application/pdf', txt: 'text/plain; charset=utf-8', md: 'text/plain; charset=utf-8',
    html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8',
  }[ext] || 'application/octet-stream';
  res.type(mime);
  res.sendFile(p, err => { if (err && !res.headersSent) res.status(404).end(); });
});

// 路径式媒体地址（无查询串）：Chrome 新版媒体引擎对带问号的 URL 会在首次探测后
// 直接放弃、不再发起 Range 续传，视频/音频永远卡 0:00——前端统一改用本路由。
// 地址形如 /media-file/<encodeURIComponent(绝对路径)>
app.get('/media-file/*', (req, res) => {
  let p = req.params[0] || '';
  if (!p) return res.status(400).end();
  p = path.resolve(p);
  if (!fs.existsSync(p) || !fs.statSync(p).isFile()) return res.status(404).end();
  const ext = path.extname(p).slice(1).toLowerCase();
  const mime = {
    mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
    mkv: 'video/x-matroska', avi: 'video/x-msvideo', ts: 'video/mp2t',
    mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac', wav: 'audio/wav', ogg: 'audio/ogg', opus: 'audio/opus',
    jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
    pdf: 'application/pdf', txt: 'text/plain; charset=utf-8', md: 'text/plain; charset=utf-8',
    html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8',
  }[ext] || 'application/octet-stream';
  res.type(mime);
  // 告诉下载器真实文件名：IDM 等下载工具取名字时只看 URL 末段（这里是整条编码路径，
  // 解出来是一串乱码）或 Content-Disposition 头。补上头后 IDM 弹窗里就是原始文件名。
  // 用 inline 不用 attachment，浏览器仍然直接在网页里播放，不受影响。
  const base = path.basename(p);
  const ascii = base.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_');
  res.setHeader('Content-Disposition',
    `inline; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(base)}`);
  res.sendFile(p, err => { if (err && !res.headersSent) res.status(404).end(); });
});

async function buildWorkMap() {
  const libs = await store.getLibraries();
  const map = {};
  for (const lib of libs) {
    const ents = await scan.safeReaddir(lib.path);
    for (const ent of ents) {
      if (!ent.isDirectory() || ent.name.startsWith('.')) continue;
      const full = path.join(lib.path, ent.name);
      map[store.keyOf(full)] = { key: store.keyOf(full), name: ent.name, path: full };
    }
  }
  return map;
}

// ── 媒体库自动收紧（挂载变更自愈，访问时触发）──
// 库记录存的是容器内路径，而容器路径的含义取决于当次挂载表：
// 挂载从 /vol1/1000/视频 扩大到 /vol1/1000 时，老记录里的 /media 会从
// 「视频文件夹」静默膨胀成「整个文件根目录」，主页就会冒出用户从没添加过的文件夹。
// 对策：添加库时记录了 displayPath（用户当初填的真实宿主机路径），它不随挂载变——
// 每次有人访问（见上方 60 秒节流的中间件）就按当前挂载表重新翻译 displayPath，
// 和库里存的不一致就收紧回去。库永远锚定用户亲手添加的那个文件夹，用户无感知。
async function reanchorLibs() {
  if (detectEnv() !== 'docker') return;
  try {
    const libs = await store.getLibraries();
    let changed = false;
    for (const lib of libs) {
      if (!lib.displayPath) continue; // 没记原始路径的老数据无从校正，保持原样
      const mapped = hostToContainer(lib.displayPath);
      if (mapped && store.normPath(mapped) !== store.normPath(lib.path)) {
        console.log(`[启动自检] 媒体库「${lib.name}」随挂载变更从 ${lib.path} 收紧回 ${mapped}`);
        lib.path = mapped;
        lib.id = store.keyOf(mapped);
        changed = true;
      }
    }
    if (changed) {
      // 收紧后顺手做一次去嵌套（万一收紧出的路径躺在别的库里）
      const { kept, dropped } = store.dedupeLibs(libs);
      await store.setLibraries(dropped.length ? kept : libs);
    }
  } catch (e) {
    console.error('[启动自检] 媒体库收紧失败（不影响启动）:', e.message);
  }
}

app.listen(PORT, () => {
  console.log(`夜映 NightReel 已启动: http://localhost:${PORT}`);
  reanchorLibs(); // 启动时先查一遍；之后由访问中间件按节流持续自检
});
