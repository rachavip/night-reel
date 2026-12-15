'use strict';
const $ = id => document.getElementById(id);
// 两种入口：普通 ?key=X&ep=N，以及网盘式分享短码 /s/<8位码>（局域网内纯代码，不含文件名/路径）
const _shareCode = (location.pathname.match(/\/s\/([A-Za-z0-9]+)\/?$/) || [])[1] || '';
let key = _shareCode ? '' : (new URLSearchParams(location.search).get('key') || '');
let _shareEp = null;
let entries = [];
let curIndex = -1;
let tabs = [];
let curTab = 0;
let notes = [];
let noteSort = 'time';
let player = null;
let mts = null;              // mpegts.js 播放器实例（TS 冒充 MP4 的网页直播用）
let playProbeTimer = null;   // 不支持格式延时探测：给浏览器插件留出接管时间
let playProbeToken = 0;      // 切集/停播时让旧探测失效，避免误报
let lastPosition = 0;
let mirrorOn = false;     // 镜像画面（左右翻转）
let loopOne = false;      // 单集循环
let autoPlayOn = true;    // 自动开播
let aspectMode = 'auto';  // 视频比例：auto / 4:3 / 16:9
let lampOff = false;      // 关灯模式
let chainPlay = false;    // 连播链上的自动切换，不受「自动开播」限制

const TYPE_LABEL = { video: '视频', audio: '音频', image: '图片', book: '图书', web: '网页', archive: '压缩包', mixed: '混合', empty: '空', folder: '文件夹' };
const TYPE_COLOR = { video: '#2563eb', audio: '#16a34a', image: '#db2777', book: '#d97706', web: '#7c3aed', archive: '#b45309', mixed: '#6b7280', empty: '#9ca3af', folder: '#0891b2' };

// 文件类型图标（致敬经典软件，素材在 public/icons/）：音频=千千静听 视频=快播
// PDF=Adobe Reader epub=EPUB 压缩包=WinRAR；没有对应图标的类型回退到文字芯片
const FILE_ICON = {
  mp3: '/icons/icon-audio.png', m4a: '/icons/icon-audio.png', aac: '/icons/icon-audio.png',
  flac: '/icons/icon-audio.png', wav: '/icons/icon-audio.png', ape: '/icons/icon-audio.png',
  wma: '/icons/icon-audio.png', ogg: '/icons/icon-audio.png', opus: '/icons/icon-audio.png',
  mp4: '/icons/icon-video.png', mkv: '/icons/icon-video.png', avi: '/icons/icon-video.png',
  mov: '/icons/icon-video.png', wmv: '/icons/icon-video.png', flv: '/icons/icon-video.png',
  webm: '/icons/icon-video.png', m4v: '/icons/icon-video.png', rmvb: '/icons/icon-video.png', ts: '/icons/icon-video.png',
  pdf: '/icons/icon-pdf.png',
  epub: '/icons/icon-epub.png', mobi: '/icons/icon-epub.png', azw3: '/icons/icon-epub.png',
  zip: '/icons/icon-zip.png', rar: '/icons/icon-zip.png', '7z': '/icons/icon-zip.png',
};
function fileIcon(name, type) {
  const ext = (String(name).split('.').pop() || '').toLowerCase();
  return FILE_ICON[ext] || (type === 'audio' ? '/icons/icon-audio.png'
    : type === 'video' ? '/icons/icon-video.png'
    : type === 'archive' ? '/icons/icon-zip.png' : null);
}
// 文件夹图标（矢量，照设计稿画：有货的探纸角 / 空的半透明无纸角）
function folderSvg(empty) {
  if (empty) {
    return `<svg class="ep-fic" viewBox="0 0 16 13" width="16" height="13" opacity=".45" aria-hidden="true"><rect x="0" y="0" width="16" height="12" rx="2" fill="#E9A93B"/><rect x="0" y="3" width="16" height="10" rx="2" fill="#FFD970"/></svg>`;
  }
  return `<svg class="ep-fic" viewBox="0 0 16 14" width="16" height="14" aria-hidden="true"><rect x="4" y="0" width="8" height="5" rx="1" fill="#dfe6ee"/><rect x="0" y="2" width="16" height="12" rx="2" fill="#E9A93B"/><rect x="0" y="5" width="16" height="9" rx="2" fill="#FFD970"/></svg>`;
}

// 折叠状态按文件夹路径记录；默认全部展开（思维导图式：单击该层文件夹行切换收起/展开）
const foldedSet = new Set();

// 深度优先展平某棵子树里的所有文件（顺序与树展示顺序一致），作为播放 tabs
function flattenFiles(nodes, group, out = []) {
  for (const n of nodes || []) {
    if (n.kind === 'file') out.push({ name: n.name, path: n.path, type: n.type, title: n.title, group, issue: n.issue });
    else flattenFiles(n.children, n.title || n.name, out);
  }
  return out;
}

function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 2200);
}
function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
function fmtTime(sec) {
  sec = Math.floor(sec || 0);
  const m = Math.floor(sec / 60), s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
async function api(url, options) {
  const r = await fetch(url, options);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || '请求失败');
  return j;
}
function curEntry() { return entries[curIndex] || null; }
function epKey(e) { return String(e.num === null ? e.name : e.num); }
// 媒体地址：目录与文件名分开编码，末段就是原始文件名——下载器（IDM 等）从 URL
// 末段就能取到正确名字，不用再从整条编码路径里瞎猜（猜出来是乱码）
function mediaFileUrl(p) {
  const s = String(p || '');
  const i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
  return '/media-file/' + encodeURIComponent(s.slice(0, i)) + '/' + encodeURIComponent(s.slice(i + 1));
}

async function load() {
  try {
    // 短码入口：先反查出作品 key 与集号，再走正常加载
    if (_shareCode) {
      const s = await api(`/api/share/${encodeURIComponent(_shareCode)}`);
      key = s.key; _shareEp = Number(s.ep);
    }
    const r = await api(`/api/work/${encodeURIComponent(key)}/entries?_t=${Date.now()}`);
    $('workTitle').textContent = r.work.name;
    $('workPath').textContent = r.work.path;
    entries = r.entries;
    renderIntro(r.work.intro || '');
    renderEpList();
    $('epCount').textContent = `${entries.length} 条`;
    // 默认选第一个非空条目；短码 /s/X 或 &ep=N 时直接打开第 N 条（0 起，深链/分享用）
    const epParam = _shareEp !== null ? _shareEp : Number(new URLSearchParams(location.search).get('ep'));
    const idx = (Number.isInteger(epParam) && epParam >= 0 && epParam < entries.length && !entries[epParam].empty)
      ? epParam
      : entries.findIndex(e => !e.empty);
    if (idx >= 0) await selectEntry(idx);
  } catch (e) {
    toast('加载失败：' + e.message);
  }
}

function renderIntro(text) {
  $('introText').textContent = text || '暂无简介';
  $('introInput').value = text || '';
}
$('introEdit').onclick = () => $('introBox').classList.add('editing');
$('introCancel').onclick = () => { $('introBox').classList.remove('editing'); $('introInput').value = $('introText').textContent; };
$('introSave').onclick = async () => {
  try {
    await api(`/api/work/${encodeURIComponent(key)}/intro`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ intro: $('introInput').value }),
    });
    $('introBox').classList.remove('editing');
    renderIntro($('introInput').value);
    toast('简介已保存');
  } catch (e) { toast('保存失败：' + e.message); }
};

// 分集列表的体检徽章：TS 流已能内置直播 → 蓝色「TS 直连」；真容器错配 → 红标。
// 两者都给「转码」按钮：点了直接走服务器无损换容器（不重编码、原画质），不依赖播放区修复面板。
function issueBadge(node) {
  if (!node.issue) return '';
  const fix = `<button class="ep-fix-btn" data-fix="${esc(node.path)}" title="无损转成标准 MP4（原画质原音质，几秒到几分钟）">转码</button>`;
  if (node.issue === 'ts') {
    return `<span class="ep-badge ep-ts" title="这是 TS 视频流（文件名是 mp4 但内容不是标准 MP4）。夜映可直接直播；点「转码」可无损转成标准 MP4">TS 直连</span>${fix}`;
  }
  return `<span class="ep-badge ep-bad" title="容器与扩展名不符，浏览器无法直接播放。点「转码」可无损修复成标准 MP4">不支持播放</span>${fix}`;
}

function renderEpList(filter = '') {
  const f = filter.toLowerCase();
  const selfMatch = n => !f || (n.title + n.name).toLowerCase().includes(f);
  // 过滤时文件夹自身或任一后代命中就保留，且全部强制展开
  function treeMatch(n) {
    if (!f) return true;
    if (n.kind === 'file') return selfMatch(n);
    return selfMatch(n) || (n.children || []).some(treeMatch);
  }
  let fidSeq = 0;
  // 渲染一个树节点（文件夹或文件）；flatIdx 提供文件路径 → 播放序号映射
  function renderNode(node, depth, entryIdx, flatIdx) {
    const indent = `margin-left:${depth * 18}px`;
    if (node.kind === 'folder') {
      const hasKids = !node.empty && (node.children || []).length > 0;
      const folded = !f && foldedSet.has(node.path);
      const badge = node.empty ? '空' : (node.count ? `${node.count} 项` : '');
      const fid = 'F' + (fidSeq++);
      let h = `<div class="ep-item ep-folder ${node.empty ? 'empty' : ''}" style="${indent}" data-fold="${fid}" data-path="${esc(node.path)}" title="${esc(node.name)}">
        <span class="ep-arrow ${folded ? 'folded' : ''} ${hasKids ? '' : 'none'}"></span>
        ${folderSvg(node.empty)}
        <span class="ep-name" style="flex:1">${esc(node.title || node.name)}</span>
        ${badge ? `<span class="ep-badge">${badge}</span>` : ''}
      </div>`;
      if (hasKids && (!folded || f)) {
        const kids = node.children
          .filter(c => treeMatch(c))
          .map(c => renderNode(c, depth + 1, entryIdx, flatIdx))
          .join('');
        h += `<div class="ep-tree ${folded ? 'collapsed' : ''}" data-fold="${fid}">${kids}</div>`;
      }
      return h;
    }
    // 文件节点：类型图标 + 文件名；没有对应图标的类型回退到文字芯片
    const fi = flatIdx.get(node.path);
    const active = entryIdx === curIndex && curTab === fi;
    const ic = fileIcon(node.name, node.type);
    const bad = issueBadge(node);
    return `<div class="ep-item ep-child ${active ? 'active' : ''}" style="${indent}" data-i="${entryIdx}" data-file="${fi}" title="${esc(node.name)}">
      ${ic ? `<img class="ep-file-ic" src="${ic}" alt="">` : `<span class="ep-type">${TYPE_LABEL[node.type] || '文件'}</span>`}
      <span style="flex:1">${esc(node.title || node.name)}</span>
      ${bad}
    </div>`;
  }
  let html = '';
  entries.forEach((e, i) => {
    if (f && !treeMatch(e)) return;
    if (e.kind === 'folder') {
      const flat = flattenFiles(e.children || []);
      const flatIdx = new Map(flat.map((t, idx) => [t.path, idx]));
      html += renderNode(e, 0, i, flatIdx);
    } else {
      // 顶层散装文件：类型图标 + 名称
      const ic = fileIcon(e.name, e.type);
      const bad = issueBadge(e);
      html += `<div class="ep-item ${i === curIndex ? 'active' : ''} ${e.empty ? 'empty' : ''}" data-i="${i}" data-file="-1" title="${esc(e.name)}">
        ${ic ? `<img class="ep-file-ic" src="${ic}" alt="">` : `<span class="ep-type">${TYPE_LABEL[e.type] || '分集'}</span>`}
        <span style="flex:1">${esc(e.title || e.name)}</span>
        ${bad}
      </div>`;
    }
  });
  $('epList').innerHTML = html || '<div class="empty-hint">没有匹配的分集</div>';
  $('epList').querySelectorAll('.ep-item').forEach(el => {
    el.onclick = () => {
      // 单击文件夹行：收缩/展开该层下级（思维导图式，不触发播放）；空文件夹无下级，点击无动作
      if (el.dataset.fold !== undefined) {
        const fid = el.dataset.fold;
        const p = el.dataset.path;
        if (foldedSet.has(p)) foldedSet.delete(p); else foldedSet.add(p);
        el.querySelector('.ep-arrow')?.classList.toggle('folded');
        const tree = $('epList').querySelector(`.ep-tree[data-fold="${fid}"]`);
        if (tree) tree.classList.toggle('collapsed');
        return;
      }
      selectEntry(Number(el.dataset.i), Number(el.dataset.file), true);
    };
  });
  // 「转码」按钮：阻止冒泡避免误触发整行播放；直接走服务器无损换容器，完成后刷新列表让徽章消失
  $('epList').querySelectorAll('.ep-fix-btn').forEach(btn => {
    btn.onclick = async ev => {
      ev.stopPropagation();
      ev.preventDefault();
      if (btn.disabled) return;
      const file = btn.dataset.fix;
      btn.disabled = true;
      btn.textContent = '转码中…';
      try {
        await api('/api/repair', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: file }),
        });
        toast('转码完成，正在刷新…');
        await refreshEntries();
      } catch (e) {
        btn.disabled = false;
        btn.textContent = '转码';
        toast('转码失败：' + e.message);
      }
    };
  });
}
$('epSearch').addEventListener('input', e => renderEpList(e.target.value.trim()));

// ── B 站式悬浮控制条：鼠标在画面上动就出现，停手 2.5 秒淡出；暂停时常显 ──
let ctrlTimer = 0;
function showControls() {
  const bar = $('controls');
  if (bar.hidden) return;
  bar.classList.add('on');
  $('topTitle').classList.add('on');
  if (ctrlTimer) clearTimeout(ctrlTimer);
  ctrlTimer = setTimeout(() => {
    if (player && !player.paused) { bar.classList.remove('on'); $('topTitle').classList.remove('on'); }
  }, 2500);
}
$('playerBox').addEventListener('mousemove', showControls);
$('playerBox').addEventListener('mouseleave', () => {
  if (player && !player.paused) { $('controls').classList.remove('on'); $('topTitle').classList.remove('on'); }
});

// ── 中央播放/暂停反馈动画 + 双击手势提示（B 站式）──
function showFeedback(kind) {
  const el = $('ctrlFeedback');
  el.innerHTML = kind === 'play'
    ? '<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z" fill="currentColor"/></svg>'
    : '<svg viewBox="0 0 24 24"><path d="M7 5h4v14H7zM13 5h4v14h-4z" fill="currentColor"/></svg>';
  el.hidden = false;
  el.style.animation = 'none'; el.offsetHeight; el.style.animation = '';
  clearTimeout(showFeedback._t);
  showFeedback._t = setTimeout(() => { el.hidden = true; }, 520);
}
function showHint(text, side) {
  const el = $('ctrlHint');
  el.textContent = text;
  el.className = `ctrl-hint ${side}`;
  el.hidden = false;
  clearTimeout(showHint._t);
  showHint._t = setTimeout(() => { el.hidden = true; }, 800);
}
// 单击画面=播放/暂停；双击左 1/3=快退 5s、右 1/3=快进 5s、中间=全屏（B 站手势；音频同样生效）
(() => {
  let clickTimer = 0;
  const isMedia = () => player && (player.tagName === 'VIDEO' || player.tagName === 'AUDIO');
  $('stage').addEventListener('click', () => {
    if (!isMedia()) return;
    clearTimeout(clickTimer);
    clickTimer = setTimeout(() => $('playBtn').click(), 240);
  });
  $('stage').addEventListener('dblclick', e => {
    if (!isMedia()) return;
    clearTimeout(clickTimer);
    e.preventDefault();
    const r = $('stage').getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    if (x < 0.33) {
      player.currentTime = Math.max(0, player.currentTime - 5);
      showHint('快退 5s', 'left');
    } else if (x > 0.67) {
      player.currentTime = Math.min(player.duration || 1e9, player.currentTime + 5);
      showHint('快进 5s', 'right');
    } else if (!$('fullBtn').hidden) {
      $('fullBtn').click();
    }
  });
})();

// ── 快捷键：空格=播放/暂停，←→=快退/快进 5 秒，↑↓=音量，F=全屏；输入框里不抢键 ──
document.addEventListener('keydown', e => {
  const t = e.target;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
  if (!player) return;
  const hasDur = isFinite(player.duration) && player.duration > 0;
  switch (e.code) {
    case 'Space':
      e.preventDefault();
      $('playBtn').onclick();
      break;
    case 'ArrowLeft':
      e.preventDefault();
      if (hasDur) player.currentTime = Math.max(0, player.currentTime - 5);
      break;
    case 'ArrowRight':
      e.preventDefault();
      if (hasDur) player.currentTime = Math.min(player.duration, player.currentTime + 5);
      break;
    case 'ArrowUp':
      e.preventDefault();
      player.volume = Math.min(1, player.volume + 0.05);
      player.muted = false;
      syncVolumeUI();
      break;
    case 'ArrowDown':
      e.preventDefault();
      player.volume = Math.max(0, player.volume - 0.05);
      syncVolumeUI();
      break;
    case 'KeyF':
      if (!$('fullBtn').hidden) $('fullBtn').onclick();
      break;
    case 'KeyW':
      toggleWide();
      break;
  }
});

// ── 播放设置菜单：镜像画面 / 单集循环 / 自动开播 / 视频比例 / 更多播放设置面板 ──
function applyMirror() {
  if (!player || player.tagName !== 'VIDEO') return;
  player.style.transform = mirrorOn ? 'scaleX(-1)' : '';
}
function applyAspect() {
  if (!player || player.tagName !== 'VIDEO') return;
  const stage = $('stage');
  const sw = stage.clientWidth, sh = stage.clientHeight;
  if (aspectMode === '16:9') {
    // 强制 16:9：取容器内最大 16:9 框，内容拉伸填满（对齐 B 站「强制比例」语义）
    const w = Math.min(sw, sh * 16 / 9), h = w * 9 / 16;
    player.style.width = w + 'px'; player.style.height = h + 'px'; player.style.objectFit = 'fill';
  } else if (aspectMode === '4:3') {
    // 强制 4:3：取容器内最大 4:3 框
    const h = Math.min(sh, sw * 3 / 4), w = h * 4 / 3;
    player.style.width = w + 'px'; player.style.height = h + 'px'; player.style.objectFit = 'fill';
  } else {
    // 自动：按视频原始比例，不足处留黑边
    player.style.width = '100%'; player.style.height = '100%'; player.style.objectFit = 'contain';
  }
}
window.addEventListener('resize', () => { if (player) applyAspect(); });
// 所有设置 UI 双向同步：⚙ 小弹层 + 大面板一起刷
function syncSetUI() {
  $('tglMirror').classList.toggle('on', mirrorOn);
  $('tglLoop').classList.toggle('on', loopOne);
  $('tglAutoplay').classList.toggle('on', autoPlayOn);
  $('psMirror').classList.toggle('on', mirrorOn);
  $('psLoop').classList.toggle('on', loopOne);
  $('psLamp').classList.toggle('on', lampOff);
  document.body.classList.toggle('lamp-off', lampOff);
  $('psPlayMode').querySelectorAll('button').forEach(b =>
    b.classList.toggle('cur', (b.dataset.mode === 'auto') === autoPlayOn));
  const an = $('lpAutoNext'); if (an) an.classList.toggle('on', autoPlayOn);
  ['aspectOpts', 'psAspect'].forEach(id =>
    $(id).querySelectorAll('button').forEach(b =>
      b.classList.toggle('cur', b.dataset.aspect === aspectMode)));
}
$('ctrlGear').onclick = e => {
  e.stopPropagation();
  $('settingsPop').hidden = !$('settingsPop').hidden;
};
document.addEventListener('click', e => {
  if (!$('settingsPop').hidden && !e.target.closest('.ctrl-settings')) $('settingsPop').hidden = true;
});
$('tglMirror').onclick = () => {
  mirrorOn = !mirrorOn;
  applyMirror();
  syncSetUI();
};
$('tglLoop').onclick = () => {
  loopOne = !loopOne;
  if (player) player.loop = loopOne;
  syncSetUI();
};
$('tglAutoplay').onclick = () => {
  autoPlayOn = !autoPlayOn;
  syncSetUI();
};
// 视频比例：⚙ 弹层与大面板两组按钮共用逻辑
$('aspectOpts').querySelectorAll('button').forEach(b => {
  b.onclick = e => { e.stopPropagation(); aspectMode = b.dataset.aspect; applyAspect(); syncSetUI(); };
});
$('psAspect').querySelectorAll('button').forEach(b => {
  b.onclick = () => { aspectMode = b.dataset.aspect; applyAspect(); syncSetUI(); };
});
// 播放方式（大面板）：自动切集 / 播完暂停
$('psPlayMode').querySelectorAll('button').forEach(b => {
  b.onclick = () => { autoPlayOn = b.dataset.mode === 'auto'; syncSetUI(); };
});
// 大面板开关与 ⚙ 小弹层开关状态互通
$('psMirror').onclick = () => { mirrorOn = !mirrorOn; applyMirror(); syncSetUI(); };
$('psLoop').onclick = () => { loopOne = !loopOne; if (player) player.loop = loopOne; syncSetUI(); };
$('psLamp').onclick = () => { lampOff = !lampOff; syncSetUI(); };
// 更多播放设置面板开合：点遮罩/关闭按钮退出
$('popMore').onclick = () => { $('settingsPop').hidden = true; syncSetUI(); $('playSetMask').hidden = false; };
$('psClose').onclick = () => { $('playSetMask').hidden = true; };
$('playSetMask').onclick = e => { if (e.target === e.currentTarget) $('playSetMask').hidden = true; };
// 自动下一页开关（照 OpenList）：与 ⚙ 里的「自动切集」是同一个状态
$('lpAutoNext').onclick = () => { autoPlayOn = !autoPlayOn; syncSetUI(); };
// 唤起失败兜底面板：收起
$('lpFbClose').onclick = hideSoftTip;
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    if (!$('playSetMask').hidden) $('playSetMask').hidden = true;
    else if (document.body.classList.contains('wide')) document.body.classList.remove('wide');
  }
});
$('wideBtn').onclick = toggleWide;

// ── 宽屏（网页全屏）：播放器铺满浏览器窗口，Esc 退出 ──
function toggleWide() {
  document.body.classList.toggle('wide');
  if (document.body.classList.contains('wide')) toast('宽屏模式，按 Esc 退出');
}

// ── 音量 UI 同步：竖条高度 + 顶部数字 + 喇叭/静音图标 ──
function syncVolumeUI() {
  if (!player) return;
  const pct = Math.round(player.muted ? 0 : player.volume * 100);
  $('volNum').textContent = pct;
  $('volFill').style.height = pct + '%';
  $('icVol').hidden = player.muted || player.volume === 0;
  $('icMute').hidden = !(player.muted || player.volume === 0);
}

// ── 倍速菜单：悬停弹出竖排菜单，点选即生效（B 站式）；点击按钮也可切换显隐 ──
(() => {
  const wrap = $('rateWrap'), menu = $('rateMenu');
  wrap.addEventListener('mouseenter', () => { menu.hidden = false; });
  wrap.addEventListener('mouseleave', () => { menu.hidden = true; });
  $('rateBtn').addEventListener('click', e => { e.stopPropagation(); menu.hidden = !menu.hidden; });
  document.addEventListener('click', e => {
    if (!menu.hidden && !e.target.closest('#rateWrap')) menu.hidden = true;
  });
  menu.addEventListener('click', e => {
    const btn = e.target.closest('button[data-rate]');
    if (!btn || !player) return;
    player.playbackRate = Number(btn.dataset.rate);
    menu.querySelectorAll('button').forEach(b => b.classList.toggle('cur', b === btn));
    $('rateBtn').textContent = `倍速 ${btn.dataset.rate}x`;
    menu.hidden = true;
  });
})();
// 恢复上次倍速标记（showTab 后会重设播放器，menu 高亮在绑定里同步）
function markRateMenu(rate) {
  $('rateMenu').querySelectorAll('button').forEach(b => b.classList.toggle('cur', Number(b.dataset.rate) === rate));
  $('rateBtn').textContent = `倍速 ${rate}x`;
}
// ── 音量竖条：悬停弹出；点击/拖动竖轨调音量 ──
(() => {
  const wrap = $('volWrap'), pop = $('volPop'), track = $('volTrack');
  wrap.addEventListener('mouseenter', () => { syncVolumeUI(); pop.hidden = false; });
  wrap.addEventListener('mouseleave', () => { pop.hidden = true; });
  function setFromEvent(e) {
    if (!player) return;
    const r = track.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, 1 - (e.clientY - r.top) / r.height));
    player.volume = ratio;
    player.muted = false;
    syncVolumeUI();
  }
  track.addEventListener('pointerdown', e => {
    setFromEvent(e);
    const move = ev => setFromEvent(ev);
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  });
})();

// ── 进度条：贴顶细条，点击/拖动跳转（B 站式）──
(() => {
  const top = $('ctrlTop'), played = $('ctrlPlayed'), buffer = $('ctrlBuffer');
  function setFromEvent(e) {
    if (!player || !isFinite(player.duration) || player.duration <= 0) return;
    const r = top.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    player.currentTime = ratio * player.duration;
    played.style.width = (ratio * 100) + '%';
  }
  top.addEventListener('pointerdown', e => {
    if (!player) return;
    top.classList.add('dragging');
    setFromEvent(e);
    const move = ev => setFromEvent(ev);
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); top.classList.remove('dragging'); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  });
  // 缓冲进度（能取到就显示，取不到不碍事）
  top._updateBuffer = () => {
    try {
      const b = player && player.buffered;
      if (b && b.length && isFinite(player.duration)) {
        const end = b.end(b.length - 1);
        buffer.style.width = (end / player.duration * 100) + '%';
      }
    } catch (_) {}
  };
})();

async function selectEntry(i, fileIdx = 0, auto = false) {
  stopPlayer();
  curIndex = i;
  const e = entries[i];
  // 「复制链接」短链：指向当前集，局域网内打开即可直达
  const copyBtn = $('copyLinkBtn');
  if (copyBtn) {
    copyBtn.hidden = !key;
    copyBtn.classList.remove('copied');
    copyBtn.textContent = '复制链接';
    copyBtn.onclick = async () => {
      try {
        const r = await api('/api/share', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ key, ep: curIndex }),
        });
        const url = `${location.origin}/s/${r.code}`;
        try {
          await navigator.clipboard.writeText(url);
        } catch (_) {
          const ta = document.createElement('textarea');
          ta.value = url; ta.style.position = 'fixed'; ta.style.opacity = '0';
          document.body.appendChild(ta); ta.select();
          try { document.execCommand('copy'); } catch (__) {}
          ta.remove();
        }
        copyBtn.textContent = '已复制'; copyBtn.classList.add('copied');
        toast('分享码已复制：' + url);
        clearTimeout(copyBtn._t);
        copyBtn._t = setTimeout(() => { copyBtn.textContent = '复制链接'; copyBtn.classList.remove('copied'); }, 1800);
      } catch (e) {
        toast('生成分享码失败：' + e.message);
      }
    };
  }
  renderEpList($('epSearch').value.trim());
  const stage = $('stage');
  if (e.empty) {
    stage.innerHTML = '<div class="placeholder"><div class="big">—</div><div>本文件夹无文件</div></div>';
    $('controls').hidden = true; $('tabBar').innerHTML = ''; $('tabBar').hidden = true;
    await loadNotes();
    return;
  }
  if (e.kind === 'folder') {
    // 优先用扫描好的深层树（顺序与列表展示一致）；旧数据没有 children 时回退接口
    const flat = flattenFiles(e.children || []);
    if (flat.length) {
      tabs = flat;
    } else {
      const r = await api(`/api/entry/files?path=${encodeURIComponent(e.path)}`);
      tabs = [...r.files, ...r.dirs.flatMap(d => d.files.map(f => ({ ...f, group: d.name })))];
    }
    curTab = Math.min(Math.max(0, fileIdx), Math.max(0, tabs.length - 1));
    renderTabs();
    if (tabs.length) await showTab(curTab, { auto });
    else {
      stage.innerHTML = '<div class="placeholder"><div class="big">—</div><div>本文件夹无文件</div></div>';
      $('controls').hidden = true;
    }
  } else {
    tabs = [{ name: e.name, path: e.path, type: e.type, title: e.title, issue: e.issue }];
    curTab = 0;
    renderTabs();
    await showTab(0, { auto });
  }
  await loadNotes();
}

function renderTabs() {
  // 分集切换条不再显示：右侧已有完整分集列表，这里重复了（2026-12-05 用户要求去掉）
  // 保留函数与 curTab 状态：键盘上/下集切换等逻辑仍依赖 renderTabs() 调用点
  const bar = $('tabBar');
  bar.innerHTML = '';
  bar.hidden = true;
}

function stopPlayer() {
  clearTimeout(playProbeTimer); playProbeTimer = null; playProbeToken++;
  if (mts) { try { mts.pause(); mts.unload(); mts.detachMediaElement(); mts.destroy(); } catch (_) {} mts = null; }
  if (player) { try { player.pause(); player.src = ''; } catch (_) {} player = null; }
  $('controls').hidden = true;
  hidePlayError();
}

// 不支持的容器先照常放进 <video>：装了支持该格式插件的浏览器会就地接管并直接播放。
// 只有 2.5 秒后确实没画面（readyState < 2 且元素还在）才弹提示，避免「装了插件还报不支持」。
function schedulePlayProbe(ext, kind) {
  const token = ++playProbeToken;
  clearTimeout(playProbeTimer);
  playProbeTimer = setTimeout(() => {
    if (token !== playProbeToken) return;
    const stage = $('stage');
    if (stage && stage.querySelector('movi-player')) return; // 已被插件接管（元素换成 <movi-player>）
    const v = $('mediaPlayer');
    if (!v) return;
    if (v.readyState >= 2 || v.currentTime > 0) return; // 有数据了，正常播
    showPlayError(ext, kind);
  }, 2500);
}

// ── 播放失败提示：让「格式不支持」一眼可见，不再对着 00:00 猜是程序坏了还是格式问题 ──
// 实测浏览器 canPlayType：MP4(H.264/H.265)、WebM、MP3/M4A/FLAC 都支持；TS/FLV/MKV/RMVB/AVI
// 等容器原生不认。这里不再直接拦掉：先照常加载给浏览器插件机会就地接管，
// 超时无画面才提示；提示里写明插件名与开关路径，用户按图索骥即可，不用猜。
// MP4 无论 H.264 还是 H.265 编码都不拦，避免误伤。
const BLOCKED_VIDEO = new Set(['ts', 'm2ts', 'mts', 'flv', 'mkv', 'rm', 'rmvb', 'avi', 'wmv', 'vob', 'mpg', 'mpeg', '3gp', 'asf', 'f4v']);
const BLOCKED_AUDIO = new Set(['ape', 'wma', 'ra', 'ram', 'mid', 'midi']);
function extOf(t) { return ((t && (t.name || t.path || '')).split('.').pop() || '').toLowerCase(); }

// ── 本地播放器联动（照 OpenList 做法）────────────────────────────────────────
// 网页不解码，只把当前集的地址交给本机播放器（自带解码器，H.265/TS/MKV 都能播）。
// Chrome 130+ 会把 `potplayer://http://...` 的第二个冒号吃掉 → 用 encodeURIComponent
// 把整个地址编码成一个参数，避免协议被浏览器改写（OpenList issue #283 的解决方向）。
// 完整照搬 OpenList 的 14 个播放器：名称、顺序、图标、协议模板全部与
// OpenList-Frontend/src/pages/home/previews/video_box.tsx 一致；图标用其官方原图。
// $durl = 原始直链，$edurl = 编码直链，$bdurl = base64 直链，$name = 编码标题。
// 平台判定：OpenList 用 getPlatform() 决定默认显示哪几个播放器（不是写死 5 个）
function getPlatform() {
  const ua = navigator.userAgent || '';
  if (/Android/i.test(ua)) return 'Android';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'iOS';
  if (/Macintosh|Mac OS X/i.test(ua)) return 'MacOS';
  if (/Windows/i.test(ua)) return 'Windows';
  if (/Linux/i.test(ua)) return 'Linux';
  return 'Unknown';
}
const titleOf = () => { const e = curEntry(); return encodeURIComponent(e ? (e.name || '') : '夜映'); };
// 与 OpenList-Frontend/src/pages/home/previews/video_box.tsx 的 players 数组逐项对齐：
// 顺序、名称、图标文件名、协议模板、platforms 全部一致。
// Windows 上默认就是 PotPlayer / VLC / Fig Player / Vivid Player / mpv 这 5 个。
const LOCAL_PLAYERS = [
  { id: 'iina',       name: 'IINA',         icon: 'iina.png',        platforms: ['MacOS'],                              build: u => `iina://weblink?url=${encodeURIComponent(u)}` },
  { id: 'potplayer',  name: 'PotPlayer',    icon: 'potplayer.png',   platforms: ['Windows'],                            build: u => `potplayer://${u}` },
  { id: 'vlc',        name: 'VLC',          icon: 'vlc.png',         platforms: ['Windows','MacOS','Linux','Android','iOS'], build: u => `vlc://${u}` },
  { id: 'android',    name: 'Android',      icon: 'android.png',     platforms: ['Android'],                            build: u => `intent:${u}#Intent;type=video/*;S.title=${titleOf()};end` },
  { id: 'nplayer',    name: 'nPlayer',      icon: 'nplayer.png',     platforms: ['Android','iOS'],                      build: u => `nplayer-${u}` },
  { id: 'omniplayer', name: 'OmniPlayer',   icon: 'omniplayer.png',  platforms: ['MacOS'],                              build: u => `omniplayer://weblink?url=${u}` },
  { id: 'figplayer',  name: 'Fig Player',   icon: 'figplayer.png',   platforms: ['Windows','MacOS'],                    build: u => `figplayer://weblink?url=${u}` },
  { id: 'vivid',      name: 'Vivid Player', icon: 'vivid.webp',      platforms: ['Windows'],                            build: u => `vividplayer://play?src=direct&u=${encodeURIComponent(u)}&title=${titleOf()}` },
  { id: 'infuse',     name: 'Infuse',       icon: 'infuse.png',      platforms: ['MacOS','iOS'],                        build: u => `infuse://x-callback-url/play?url=${u}` },
  { id: 'fileball',   name: 'Fileball',     icon: 'fileball.png',     platforms: ['MacOS','iOS'],                        build: u => `filebox://play?url=${u}` },
  { id: 'mx',         name: 'MX Player',    icon: 'mxplayer.png',    platforms: ['Android'],                            build: u => `intent:${u}#Intent;package=com.mxtech.videoplayer.ad;S.title=${titleOf()};end` },
  { id: 'mxpro',      name: 'MX Player Pro',icon:'mxplayer-pro.png', platforms: ['Android'],                            build: u => `intent:${u}#Intent;package=com.mxtech.videoplayer.pro;S.title=${titleOf()};end` },
  { id: 'iplay',      name: 'iPlay',        icon: 'iPlay.png',       platforms: ['iOS'],                                build: u => `iplay://play/any?type=url&url=${btoa(u)}` },
  { id: 'mpv',        name: 'mpv',          icon: 'mpv.png',         platforms: ['Windows','MacOS','Linux','Android'],  build: u => `mpv://${encodeURIComponent(u)}` },
];
let localMediaUrl = '';   // 当前集的完整局域网地址，切集时更新
let localProbeTimer = null, localProbeToken = 0;
// 照 OpenList：按当前平台过滤（Windows=5 个），点箭头展开全部 14 个；状态存 localStorage
let lpShowAll = localStorage.getItem('nr_show_all_players') === 'true';

// 点了没反应时的兜底：只提示「已安装就设为默认播放器」。
// 网页无从得知本机装没装，不做任何判断，也不下结论。
// 低调提示条：本地播放栏下方一行小字，不遮挡播放器。两种场景共用——
// ① 格式无法直接播放（提示装插件）② 点本地播放器没反应（提示设为默认播放器）。
function showSoftTip(title, text) {
  const box = $('lpFallback');
  if (!box) return;
  $('lpFbTitle').textContent = title;
  $('lpFbDesc').textContent = text;
  box.hidden = false;
}
function hideSoftTip() {
  const box = $('lpFallback');
  if (box) box.hidden = true;
}
function showLpFallback(p, url) {
  showSoftTip('没反应？', '如果你已安装 ' + p.name + '，请把它设为默认的视频播放器，然后刷新本页。');
}

function renderLocalPlayers(t) {
  const bar = $('localPlayers');
  if (!bar) return;
  clearTimeout(localProbeTimer);
  localProbeToken++;
  hideSoftTip();
  const usable = t && (t.type === 'video' || t.type === 'audio');
  bar.hidden = !usable;
  if (!usable) { localMediaUrl = ''; return; }
  // 用当前页面地址拼出媒体直链；本地播放器从这台电脑直接访问 NAS
  localMediaUrl = location.origin + mediaFileUrl(t.path);
  // 上排左侧：下拉框可切同目录其它视频（OpenList 的 SelectWrapper），选中即换集
  const sel = $('lpSelect');
  if (sel) {
    const pool = tabs.length > 1
      ? tabs.map((x, i) => ({ name: x.name, title: x.title, type: x.type, idx: i, from: 'tab' }))
      : entries.map((x, i) => ({ name: x.name, title: x.title, type: x.type, empty: x.empty, idx: i, from: 'entry' }));
    const list = pool.filter(o => o.type === t.type && !o.empty);
    const cur = tabs.length > 1 ? curTab : curIndex;
    sel.innerHTML = list.length
      ? list.map(o => `<option value="${o.from}:${o.idx}">${esc(o.name || o.title || '')}</option>`).join('')
      : `<option value="">${esc(t.name || t.title || '')}</option>`;
    const want = list.length ? `${tabs.length > 1 ? 'tab' : 'entry'}:${cur}` : '';
    if (want && sel.querySelector(`option[value="${want}"]`)) sel.value = want;
    sel.onchange = () => {
      const v = sel.value; if (!v) return;
      const [from, idx] = v.split(':');
      if (from === 'tab') showTab(Number(idx));
      else selectEntry(Number(idx), 0, false);
    };
  }
  $('lpAutoNext').classList.toggle('on', autoPlayOn);
  // 下排：居中图标 + 末尾箭头。默认按平台过滤（Windows 5 个），点箭头展开全部 14 个
  // 图标用 <a href="协议://..."> 真链接：悬停时浏览器左下状态栏显示完整地址、
  // 右键可「复制链接地址」拿到对应软件能识别的链接（与 OpenList 的 Anchor 一致）
  const platform = getPlatform();
  const draw = list => list.map(p => {
    let href = '';
    try { href = p.build(localMediaUrl); } catch (_) { href = ''; }
    return `<a class="lp-dot" data-player="${p.id}" data-name="${esc(p.name)}" aria-label="${esc(p.name)}" href="${esc(href)}"><img src="/img/players/${p.icon}" alt="${esc(p.name)}"></a>`;
  }).join('');
  const renderIcons = () => {
    const list = (lpShowAll || platform === 'Unknown')
      ? LOCAL_PLAYERS
      : LOCAL_PLAYERS.filter(p => p.platforms.includes(platform));
    $('lpIcons').innerHTML = draw(list) +
      `<button class="lp-arrow${lpShowAll ? ' open' : ''}" id="lpArrow" aria-label="Show all players">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h13M13 6l6 6-6 6"/></svg>
      </button>`;
    $('lpArrow').onclick = () => {
      lpShowAll = !lpShowAll;
      localStorage.setItem('nr_show_all_players', String(lpShowAll));
      renderIcons();
    };
  };
  // 图标点击：整条栏委托一次，重绘后依然有效
  if (!bar.dataset.bound) {
    bar.dataset.bound = '1';
    bar.addEventListener('click', e => {
      const btn = e.target.closest('[data-player]');
      if (!btn || !localMediaUrl) return;
      const p = LOCAL_PLAYERS.find(x => x.id === btn.dataset.player);
      if (!p) return;
      const token = ++localProbeToken;
      hideSoftTip();
      toast('正在尝试用 ' + p.name + ' 打开…');
      // 唤起本身由 <a href> 原生完成，这里只负责探测：切到外部程序会失焦/隐藏，视为成功不再弹兜底
      let switched = false;
      const onSwitch = () => { if (document.hidden || !document.hasFocus()) switched = true; };
      document.addEventListener('visibilitychange', onSwitch);
      window.addEventListener('blur', onSwitch);
      clearTimeout(localProbeTimer);
      localProbeTimer = setTimeout(() => {
        document.removeEventListener('visibilitychange', onSwitch);
        window.removeEventListener('blur', onSwitch);
        if (token !== localProbeToken || switched) return;
        showLpFallback(p, localMediaUrl);
      }, 2500);
    });
  }
  renderIcons();
}

// 格式播不了：学 OpenList，不再弹占满播放器的面板，只在本地播放栏下留一行小字。
// 不写插件名、不给商店链接——用户自己找支持该格式的谷歌浏览器插件即可。
function showPlayError(ext, kind) {
  showSoftTip('小提示', '当前浏览器无法直接播放这个' + (kind || '视频') + '格式（.' + (ext || 'unknown') + '）。如果你装了支持该格式的谷歌浏览器插件，启用后刷新本页即可在网页直接播放；也可点上面的图标用本机播放器打开。');
}
function hidePlayError() {
  hideSoftTip();
}

function bindMediaControls(isAudio, auto = false) {
  // 音频用不上画中画/全屏，直接隐藏；音频无画面可遮，控制条回到画面下方常态显示
  $('pipBtn').hidden = isAudio;
  $('fullBtn').hidden = isAudio;
  $('wideBtn').hidden = isAudio;      // 宽屏铺满对纯音频没有画面意义，隐藏
  $('popAspectWrap').hidden = isAudio; // 视频比例只对有画面的视频有意义
  $('playerBox').classList.toggle('audio-mode', isAudio);
  $('rowMirror').hidden = isAudio; // 镜像只对有画面的视频有意义
  // 左上角标题条：作品名 · 当前分集（所有类型共用；真正的赋值在 showTab 开头统一做）
  player.loop = loopOne;
  applyMirror();
  applyAspect();
  showControls();
  player.onloadedmetadata = async () => {
    const p = await api(`/api/progress?work=${encodeURIComponent(key)}&ep=${encodeURIComponent(epKey(curEntry()))}`);
    lastPosition = p.position || 0;
    if (lastPosition > 5 && lastPosition < player.duration - 5 && isFinite(player.duration)) {
      player.currentTime = lastPosition;
      toast(`上次看到 ${fmtTime(lastPosition)}`);
    }
    if (auto && (autoPlayOn || chainPlay)) player.play().catch(() => {});
  };
  // 播放状态与图标同步（自动播放也要跟着变）；切换时中央反馈动画
  player.onplay = () => { $('icPlay').hidden = true; $('icPause').hidden = false; showFeedback('play'); showControls(); };
  player.onpause = () => { $('icPlay').hidden = false; $('icPause').hidden = true; showFeedback('pause'); showControls(); };
  // 播完自动连播：文件夹分集先走完内部文件，再跳下一个分集（连播链不受「自动开播」限制）
  player.onended = async () => {
    $('icPlay').hidden = false; $('icPause').hidden = true;
    if (loopOne) return; // 单集循环时 onended 基本不触发，兜底
    chainPlay = true;
    const e = curEntry();
    if (e && e.kind === 'folder' && curTab < tabs.length - 1) {
      curTab++;
      renderTabs();
      await showTab(curTab, { auto: true });
    } else {
      for (let n = curIndex + 1; n < entries.length; n++) {
        if (!entries[n].empty) { await selectEntry(n, 0, true); break; }
      }
    }
    chainPlay = false;
  };
  player.ontimeupdate = () => {
    const dur = player.duration || 0;
    $('timeLabel').textContent = `${fmtTime(player.currentTime)} / ${fmtTime(dur)}`;
    $('ctrlPlayed').style.width = dur ? (player.currentTime / dur * 100) + '%' : '0%';
    const top = $('ctrlTop');
    if (top._updateBuffer) top._updateBuffer();
    if (player.currentTime) {
      api(`/api/progress`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ work: key, ep: epKey(curEntry()), position: player.currentTime }),
      }).catch(() => {});
    }
    updateNoteTime();
  };
  // 播放/暂停：图标切换 + 中央反馈
  $('playBtn').onclick = () => {
    if (!player) return;
    if (player.paused) { player.play(); $('icPlay').hidden = true; $('icPause').hidden = false; }
    else { player.pause(); $('icPlay').hidden = false; $('icPause').hidden = true; }
  };
  // 音量：点喇叭=静音切换；悬停弹竖条调音量
  $('muteBtn').onclick = () => {
    if (!player) return;
    player.muted = !player.muted;
    syncVolumeUI();
  };
  markRateMenu(player.playbackRate || 1);
  syncVolumeUI();
  $('pipBtn').onclick = async () => { if (isAudio) return; try { await player.requestPictureInPicture(); } catch (_) { toast('浏览器不支持画中画'); } };
  $('fullBtn').onclick = () => { if (player.requestFullscreen) player.requestFullscreen(); };
  // 下一集：文件夹分集先在内部文件间切换，到头再跳分集（上一集走键盘 ← / 分集列表）
  $('nextBtn').onclick = async () => {
    const e = curEntry();
    if (e && e.kind === 'folder' && curTab < tabs.length - 1) { curTab++; renderTabs(); await showTab(curTab, { auto: player && !player.paused }); }
    else await selectEntry(Math.min(entries.length - 1, curIndex + 1), 0, true);
  };
}

async function showTab(i, opts = {}) {
  const t = tabs[i];
  // 左上角标题条：作品名 · 当前分集（视频/音频/图片/图书统一在这里刷新）
  $('topTitle').textContent = `${$('workTitle').textContent}${t ? ' · ' + (t.title || t.name) : ''}`;
  if (!t) return;
  renderLocalPlayers(t);
  const stage = $('stage');
  stopPlayer();
  // 重置舞台样式：默认黑框 16:9
  stage.className = 'stage';
  stage.style.cssText = '';

  if (t.type === 'video') {
    if (t.issue === 'ts') {
      // TS 冒充 MP4：浏览器不认这个「盒子」，但 mpegts.js（B 站开源）能在网页里直接解
      // TS 流（渐进式解析 → MSE 喂给 <video>），零转码秒开；坏流再回退到体检修复面板
      stage.innerHTML = `<video id="mediaPlayer" playsinline></video>`;
      player = $('mediaPlayer');
      $('controls').hidden = false;
      bindMediaControls(false, !!opts.auto);
      playTsStream(t, !!opts.auto);
      return;
    }
    if (t.issue) {
      // 其他容器错配（自称 MP4 却没有标准文件头等）：给体检修复面板
      showIssuePanel(t, false);
      $('controls').hidden = true;
      return;
    }
    // 不支持的容器（TS/FLV/MKV/RMVB 等）不再直接拦掉：先照常放进 <video>，
    // 让装了支持该格式插件的浏览器就地接管播放；2.5 秒后仍无画面才显示小字提示。
    const ext = extOf(t);
    const blocked = ext && BLOCKED_VIDEO.has(ext);
    stage.innerHTML = `<video id="mediaPlayer" playsinline></video>`;
    player = $('mediaPlayer');
    player.src = mediaFileUrl(t.path);
    player.onerror = () => { if (player) { showPlayError(ext + '（解码失败）', '视频'); } };
    $('controls').hidden = false;
    bindMediaControls(false, !!opts.auto);
    if (blocked) schedulePlayProbe(ext, '视频');
  } else if (t.type === 'audio') {
    // 音频同理：APE/WMA 等照常加载，给浏览器插件接管机会，超时再提示
    const ext = extOf(t);
    const blocked = ext && BLOCKED_AUDIO.has(ext);
    stage.classList.add('stage-audio');
    stage.innerHTML = `<div class="audio-title" id="audioTitle"><span class="marquee-inner">${esc(t.title || t.name)}</span></div>
      <audio id="mediaPlayer" style="width:100%"></audio>`;
    player = $('mediaPlayer');
    player.src = mediaFileUrl(t.path);
    player.onerror = () => { if (player) { showPlayError(ext + '（解码失败）', '音频'); } };
    $('controls').hidden = false;
    bindMediaControls(true, !!opts.auto);
    if (blocked) schedulePlayProbe(ext, '音频');
    // 标题超宽 → 开启跑马灯：开头停一拍 → 滚到露出结尾 → 停一拍 → 回开头，速度按文字长度定
    requestAnimationFrame(() => {
      const el = $('audioTitle'), inner = el && el.querySelector('.marquee-inner');
      if (!el || !inner) return;
      // 用内层文字的实际宽度和可视区比较（比 scrollWidth 可靠：flex 子项可能被撑开）
      const over = inner.offsetWidth - el.clientWidth;
      if (over > 0) {
        el.classList.add('scrolling');
        el.style.setProperty('--dist', -over + 'px');           // 左移量 = 超出部分，滚完刚好露出结尾
        const rollTime = Math.max(6, Math.round(over / 40));    // 滚动段时长：速度约 40px/s
        inner.style.animationDuration = (rollTime + 4) + 's';   // 前后各停约 2 秒（占动画 15%）
      }
    });
  } else if (t.type === 'image') {
    // 图片：撑满窗口的看图器（滚轮缩放 / 拖动平移 / 双击复位），不再缩成一小条
    stage.classList.add('stage-view');
    const src = mediaFileUrl(t.path);
    stage.innerHTML = `
      <div class="view-toolbar">
        <span class="zoom-label" id="imgZoomLabel">适应</span>
        <button class="btn btn-sm" id="imgZoomReset" title="回到撑满窗口">适应窗口</button>
      </div>
      <div class="img-viewport" id="imgViewport">
        <img id="viewImage" src="${src}" alt="${esc(t.title)}">
      </div>`;
    $('controls').hidden = true;
    initImgViewer();
  } else if (t.type === 'book') {
    // 图书：白色阅读区，PDF iframe / 文本，可放大
    stage.classList.add('stage-view');
    const ext = (t.name.split('.').pop() || '').toLowerCase();
    const src = mediaFileUrl(t.path);
    if (ext === 'pdf') {
      // PDF：自建阅读器（页码输入 + 滚轮翻页 + 缩放），不用浏览器自带查看器
      stage.classList.add('stage-pdf');
      stage.innerHTML = `
        <div class="pdf-viewer">
          <div class="pdf-toolbar">
            <button id="pdfPrevPage" title="上一页">上一页</button>
            <input id="pdfPageInput" type="number" min="1" value="1" aria-label="页码">
            <span class="pdf-page-total">/ <span id="pdfPageTotal">-</span> 页</span>
            <button id="pdfNextPage" title="下一页">下一页</button>
            <span class="pdf-gap"></span>
            <button id="pdfZoomOut" title="缩小">−</button>
            <span id="pdfZoomLabel">适应</span>
            <button id="pdfZoomIn" title="放大">＋</button>
            <span class="pdf-gap"></span>
            <label class="pdf-auto-label">自动翻页
              <select id="pdfAutoRate">
                <option value="0">关</option>
                <option value="1">1x · 4秒/页</option>
                <option value="2">2x · 2秒/页</option>
                <option value="4">4x · 1秒/页</option>
              </select>
            </label>
          </div>
          <div class="pdf-scroll" id="pdfScroll"><canvas id="pdfCanvas"></canvas></div>
        </div>`;
      $('controls').hidden = true;
      initPdfViewer(src);
    } else if (ext === 'txt' || ext === 'md') {
      const r = await fetch(src);
      const text = await r.text();
      stage.innerHTML = `
        <div class="view-toolbar"><button class="btn btn-sm" id="zoomText">放大查看</button></div>
        <div class="view-text">${esc(text)}</div>`;
      $('controls').hidden = true;
      $('zoomText').onclick = () => openLightbox(mediaFileUrl(t.path), 'text');
    } else {
      stage.innerHTML = `<div class="doc-view"><div class="notice"><h4>在线看不了这个格式</h4>
        当前格式 .${esc(ext)} 网页端无法解析，点击下方按钮下载文件，用本机默认程序打开。</div>
        <a class="btn btn-sm" href="${src}" download>用本地程序打开</a></div>`;
      $('controls').hidden = true;
    }
  } else if (t.type === 'doc') {
    // 文档笔记类：docx / 表格 / 幻灯片打开即用内置组件在线阅读；老格式与 Access 等专用软件格式走本地打开
    stage.classList.add('stage-view');
    $('controls').hidden = true;
    const src = mediaFileUrl(t.path);
    const ext = (t.name.split('.').pop() || '').toLowerCase();
    if (DOCX_EXTS.includes(ext)) renderDocx(stage, src);
    else if (SHEET_EXTS.includes(ext)) renderSheet(stage, src);
    else if (SLIDES_EXTS.includes(ext)) renderSlides(stage, src);
    else {
      stage.innerHTML = `<div class="doc-view"><div class="notice"><h4>在线看不了这个格式</h4>
        .${esc(ext)} 需要专用软件处理，网页端无法解析。点击下方按钮下载文件，用本机默认程序打开。</div>
        <a class="btn" href="${src}" download>用本地程序打开</a></div>`;
    }
  } else if (t.type === 'web') {
    stage.classList.add('stage-view');
    stage.innerHTML = `<iframe class="view-doc" src="${mediaFileUrl(t.path)}" title="${esc(t.title)}"></iframe>`;
    $('controls').hidden = true;
  } else {
    const ext = (t.name.split('.').pop() || '').toLowerCase();
    stage.classList.add('stage-view');
    stage.innerHTML = `<div class="doc-view"><div class="notice"><h4>无法直接播放</h4>
      当前格式 .${esc(ext)} 浏览器不支持，可用外部播放器打开（若已安装）：</div>
      <div class="player-list">
        ${[['VLC','#ff8c00','V'],['PotPlayer','#2563eb','P'],['MX Player','#16a34a','M'],['IINA','#7c3aed','I']].map(([n,c,l]) => `
          <div class="player-chip"><div class="dot" style="background:${c}">${l}</div>${n}</div>`).join('')}
      </div></div>`;
    $('controls').hidden = true;
  }
}

// ===== TS 流网页直播 + 容器体检修复 =====
// TS 冒充 MP4：懒加载 mpegts.js（public/vendor 内置，不连外网），渐进式解析 TS →
// fMP4 → MSE。坏流（编码不支持/文件损坏）报 ERROR 后回退到体检修复面板。
async function playTsStream(t, auto) {
  const v = $('mediaPlayer');
  if (!v) return;
  // 兜底：有些掐流文件 mpegts.js 既不报错也不出画面（编码不被 MSE 支持等），
  // 会永远停在黑屏，用户就找不到修复按钮。4 秒内 video 还没就绪 / 播放时间没走动，
  // 直接回退到带「无损修复此文件」按钮的面板。
  let settled = false;
  let fuse = null;
  const fallback = () => {
    if (settled || player !== v || $('mediaPlayer') !== v) return;
    settled = true;
    clearTimeout(fuse);
    if (mts) { try { mts.destroy(); } catch (_) {} mts = null; }
    showIssuePanel(t, true);
  };
  fuse = setTimeout(() => {
    if (v.readyState < 2 || !(v.currentTime > 0)) fallback();
  }, 4000);
  try { await ensureScript('/vendor/mpegts.min.js'); }
  catch (_) { fallback(); return; }
  // 组件加载期间用户可能已切到别的集：变了就不再往下走
  if (!window.mpegts || player !== v || $('mediaPlayer') !== v) { clearTimeout(fuse); return; }
  try {
    mts = window.mpegts.createPlayer(
      { type: 'mpegts', isLive: false, url: mediaFileUrl(t.path) },
      { enableStashBuffer: false, lazyLoad: false }
    );
    mts.attachMediaElement(v);
    mts.load();
    mts.on(window.mpegts.Events.ERROR, fallback);
    if (auto) v.play().catch(() => {});
  } catch (_) { fallback(); }
}

// 体检未通过的面板：说明问题 + 一键无损修复（服务器 ffmpeg -c copy 原样换「盒子」，
// 不重编码、零画质损失，修好直接替换原文件，重新扫描后徽章消失）
function showIssuePanel(t, tsFailed) {
  const stage = $('stage');
  const isTs = t.issue === 'ts';
  const head = isTs ? 'TS 视频流，网页直播没成功' : '不支持在线播放';
  const why = isTs
    ? (tsFailed ? 'TS 流里的编码可能不被浏览器支持（如 AC-3 音轨），或文件损坏。' : '')
    : '此文件自称 MP4 却没有标准文件头，浏览器无法解码。';
  stage.innerHTML = `<div class="placeholder"><div class="big">!</div><div>${esc(head)}</div>
    <div style="font-size:12px;color:var(--muted);margin-top:8px;max-width:420px;line-height:1.6">${esc(why)}可以点下面按钮让服务器用 ffmpeg 无损修复：只把数据搬进正确的 MP4 盒子（原画质原音质，一般几秒到几分钟），修好替换原文件后即可正常播放。</div>
    <button class="btn btn-sm" id="repairBtn" style="margin-top:12px">无损修复此文件</button>
    <div id="repairMsg" style="font-size:12px;color:#c0392b;margin-top:8px"></div></div>`;
  $('repairBtn').onclick = () => repairFile(t);
}

async function repairFile(t) {
  const btn = $('repairBtn'), msg = $('repairMsg');
  if (!btn || btn.disabled) return;
  btn.disabled = true;
  btn.textContent = '修复中…（大文件要等一会儿，别关页面）';
  msg.textContent = '';
  try {
    await api('/api/repair', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: t.path }),
    });
    toast('修复完成，正在刷新…');
    await refreshEntries();
  } catch (e) {
    btn.disabled = false;
    btn.textContent = '无损修复此文件';
    msg.textContent = '修复失败：' + e.message;
  }
}

// 修复后重拉分集列表：体检标记自动消失，接着播当前集
async function refreshEntries() {
  const r = await api(`/api/work/${encodeURIComponent(key)}/entries?_t=${Date.now()}`);
  entries = r.entries;
  await selectEntry(Math.min(curIndex, entries.length - 1), curTab, false);
}

// ===== 文档（Office 全家桶）在线阅读：渲染组件内置在服务里（public/vendor/），打开即自动加载（本地脚本、无需外网） =====
// Word 系（docx/docm/dotx/dotm）→ docx-preview；Excel 系（xlsx/xlsm/xlsb/xls/csv/tsv 等）→ SheetJS；
// PowerPoint 系（pptx/pptm/ppsx 等）→ PPTXjs。doc/ppt/xls 老二进制格式与 Access/Visio 等
// 没有可用的网页渲染器，走「下载后用本地程序打开」兜底。
const DOCX_EXTS = ['docx', 'docm', 'dotx', 'dotm'];
const SHEET_EXTS = ['xlsx', 'xlsm', 'xlsb', 'xltx', 'xltm', 'xls', 'xlt', 'csv', 'tsv'];
const SLIDES_EXTS = ['pptx', 'pptm', 'ppsx', 'ppsm', 'potx', 'potm', 'ppam'];
function ensureScript(src) {
  if (document.querySelector(`script[data-vendor="${src}"]`)) return Promise.resolve();
  return new Promise((res, rej) => {
    const el = document.createElement('script');
    el.src = src; el.dataset.vendor = src;
    el.onload = res; el.onerror = () => rej(new Error('load ' + src));
    document.head.appendChild(el);
  });
}
function ensureCss(href) {
  if (document.querySelector(`link[data-vendor="${href}"]`)) return;
  const el = document.createElement('link');
  el.rel = 'stylesheet'; el.href = href; el.dataset.vendor = href;
  document.head.appendChild(el);
}
function ensureDocxLib() {
  if (window.docx) return Promise.resolve();
  // docx-preview 在脚本加载那一刻捕获 JSZip（必须是 3.x）；
  // 若用户先开过幻灯片，window.JSZip 已被 PPTXjs 的 2.x 覆盖——这里重挂 v3 再装 docx-preview
  return ensureScript('/vendor/jszip.min.js').then(() => {
    if (window.JSZip && /^3\./.test(String(window.JSZip.version))) { window.__JSZip3 = window.JSZip; return; }
    if (window.__JSZip3) window.JSZip = window.__JSZip3;
    else throw new Error('jszip 3.x 不可用');
  }).then(() => ensureScript('/vendor/docx-preview.min.js'));
}
function fallbackPanel(stage, src, title, text) {
  stage.innerHTML = `<div class="doc-view"><div class="notice"><h4>${esc(title)}</h4>
    ${text}</div>
    <a class="btn btn-sm" href="${src}" download>用本地程序打开</a></div>`;
}
async function renderDocx(stage, src) {
  stage.innerHTML = `<div class="docx-loading">正在打开文档…</div>`;
  try { await ensureDocxLib(); }
  catch (_) { fallbackPanel(stage, src, '组件加载失败', '阅读组件没能加载出来，请刷新重试。'); return; }
  stage.innerHTML = `<div class="docx-scroll"><div class="docx-page" id="docxPage"></div></div>`;
  try {
    const buf = await (await fetch(src)).arrayBuffer();
    await window.docx.renderAsync(buf, $('docxPage'));
  } catch (_) {
    fallbackPanel(stage, src, '解析失败', '这个文件可能不是标准 .docx（比如老版 .doc 改了扩展名）。');
  }
}
async function renderSheet(stage, src) {
  stage.innerHTML = `<div class="docx-loading">正在打开表格…</div>`;
  try { await ensureScript('/vendor/xlsx.full.min.js'); }
  catch (_) { fallbackPanel(stage, src, '组件加载失败', '表格组件没能加载出来，请刷新重试。'); return; }
  try {
    const buf = await (await fetch(src)).arrayBuffer();
    const wb = window.XLSX.read(buf, { type: 'array' });
    const toHtml = name => window.XLSX.utils.sheet_to_html(wb.Sheets[name]);
    stage.innerHTML = `<div class="sheet-view">
      <div class="sheet-tabs" id="sheetTabs" ${wb.SheetNames.length < 2 ? 'hidden' : ''}>
        ${wb.SheetNames.map((n, i) => `<button data-i="${i}" class="${i === 0 ? 'on' : ''}">${esc(n)}</button>`).join('')}
      </div>
      <div class="sheet-scroll" id="sheetBody">${toHtml(wb.SheetNames[0])}</div></div>`;
    if (wb.SheetNames.length > 1) {
      $('sheetTabs').onclick = e => {
        const btn = e.target.closest('[data-i]');
        if (!btn) return;
        [...$('sheetTabs').children].forEach(b => b.classList.toggle('on', b === btn));
        $('sheetBody').innerHTML = toHtml(wb.SheetNames[Number(btn.dataset.i)]);
      };
    }
  } catch (_) {
    fallbackPanel(stage, src, '解析失败', '表格内容没能读出来，可能格式特殊或文件有密码保护。');
  }
}
async function renderSlides(stage, src) {
  stage.innerHTML = `<div class="docx-loading">正在打开幻灯片…</div>`;
  try {
    // PPTXjs 基于 jQuery + JSZip 2.x；docx-preview 在加载时已捕获 JSZip 3.x，
    // 所以这里最后挂 2.x 覆盖 window.JSZip，两边互不影响
    ensureCss('/vendor/pptxjs.css');
    await ensureScript('/vendor/jquery-1.11.3.min.js');
    await ensureScript('/vendor/divs2slides.min.js');
    await ensureScript('/vendor/dingbat.js');
    await ensureScript('/vendor/filereader.min.js');
    await ensureScript('/vendor/d3.min.js');
    await ensureScript('/vendor/nv.d3.min.js');
    await ensureScript('/vendor/pptxjs.min.js');
    await ensureScript('/vendor/jszip-legacy.min.js');
  } catch (_) { fallbackPanel(stage, src, '组件加载失败', '幻灯片组件没能加载出来，请刷新重试。'); return; }
  stage.innerHTML = `<div class="slides-scroll"><div id="slidesInner"></div></div>`;
  try {
    const box = $('slidesInner');
    if (!box) throw new Error('容器不存在');
    // PPTXjs 没有 success/error 回调，渲染是异步往容器里塞页片的：轮询等第一页出现（或超时判失败）
    window.jQuery(box).pptxToHtml({ pptxFileUrl: src, slideMode: false, key: 'nr-slides-' + Date.now() });
    await new Promise((res, rej) => {
      const t0 = Date.now();
      const tick = () => {
        if (box.querySelector('.slide')) { res(); return; }
        if (Date.now() - t0 > 25000) { rej(new Error('渲染超时')); return; }
        setTimeout(tick, 400);
      };
      tick();
    });
  } catch (err) {
    fallbackPanel(stage, src, '解析失败', '幻灯片内容没能读出来（' + esc(String(err && err.message || err)) + '）。');
  }
}

// 图片查看器：打开即撑满窗口（完整可见的前提下放到最大），
// 滚轮无级缩放（以光标为锚点，范围 0.1x~15x）、按住拖动平移、双击复位
function initImgViewer() {
  const vp = $('imgViewport'), img = $('viewImage'), label = $('imgZoomLabel'), btn = $('imgZoomReset');
  if (!vp || !img) return;
  let z = 1, ox = 0, oy = 0, baseW = 0, mode = 'width';   // mode: width=按宽度撑满（默认）/ all=整图缩进窗口
  const apply = () => {
    img.style.width = (baseW * z) + 'px';
    img.style.transform = `translate(calc(-50% + ${ox}px), calc(-50% + ${oy}px))`;
    label.textContent = Math.round(z * 100) + '%';
  };
  // 按当前模式重算基准宽度并复位
  const refit = () => {
    if (!img.naturalWidth) return;
    const fit = mode === 'width'
      ? vp.clientWidth / img.naturalWidth                                            // 宽度撑满（竖图左右不留黑边）
      : Math.min(vp.clientWidth / img.naturalWidth, vp.clientHeight / img.naturalHeight); // 整图可见
    baseW = img.naturalWidth * fit;
    z = 1; ox = oy = 0;
    btn.textContent = mode === 'width' ? '适应窗口' : '按宽度';
    btn.title = mode === 'width' ? '整图缩进窗口查看' : '回到按宽度撑满';
    apply();
  };
  const fitWidth = () => { mode = 'width'; refit(); };
  img.onload = fitWidth;
  img.onerror = () => { label.textContent = '加载失败'; };
  // 滚轮缩放：保持光标下的画面内容不动（以光标为锚点缩放）
  vp.addEventListener('wheel', e => {
    e.preventDefault();
    const r = vp.getBoundingClientRect();
    const cx = e.clientX - r.left - r.width / 2;   // 光标相对窗口中心的偏移
    const cy = e.clientY - r.top - r.height / 2;
    const nz = Math.min(15, Math.max(0.1, z * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
    const k = nz / z;
    ox = (ox - cx) * k + cx;
    oy = (oy - cy) * k + cy;
    z = nz;
    apply();
  }, { passive: false });
  // 按住拖动平移
  let drag = null;
  vp.addEventListener('mousedown', e => {
    e.preventDefault();
    drag = { x: e.clientX - ox, y: e.clientY - oy };
    vp.classList.add('grabbing');
  });
  window.addEventListener('mousemove', e => {
    if (!drag) return;
    ox = e.clientX - drag.x; oy = e.clientY - drag.y; apply();
  });
  window.addEventListener('mouseup', () => { drag = null; vp.classList.remove('grabbing'); });
  // 双击回到按宽度撑满
  vp.addEventListener('dblclick', e => { e.preventDefault(); fitWidth(); });
  // 按钮在两种模式间切换
  btn.onclick = () => { mode = mode === 'width' ? 'all' : 'width'; refit(); };
  // 窗口尺寸变化时若还在基准档，按当前模式重新撑满
  window.addEventListener('resize', () => { if (Math.abs(z - 1) < 0.001) refit(); });
}

// 放大查看：图片 / PDF / 文本 全屏浮层
function openLightbox(src, kind) {
  let content;
  if (kind === 'image') content = `<img src="${esc(src)}" style="max-width:94vw;max-height:88vh;object-fit:contain">`;
  else if (kind === 'pdf') content = `<iframe src="${esc(src)}" style="width:92vw;height:88vh;border:0"></iframe>`;
  else content = `<iframe src="${esc(src)}" style="width:92vw;height:88vh;border:0;background:#fff"></iframe>`;
  const box = document.createElement('div');
  box.className = 'lightbox';
  box.innerHTML = `<button class="lightbox-close">关闭 ×</button><div class="lightbox-inner">${content}</div>`;
  document.body.appendChild(box);
  const close = () => box.remove();
  box.querySelector('.lightbox-close').onclick = close;
  box.onclick = e => { if (e.target === box) close(); };
  document.addEventListener('keydown', function escHandler(e) {
    if (e.key === 'Escape') { close(); document.removeEventListener('keydown', escHandler); }
  });
}

function updateNoteTime() {
  if (player && !isNaN(player.currentTime) && player.currentTime > 0) {
    $('noteTime').textContent = fmtTime(player.currentTime);
    $('noteTime').dataset.t = String(Math.floor(player.currentTime));
  }
}
$('noteTime').onclick = () => {
  if (player && $('noteTime').dataset.t) {
    player.currentTime = Number($('noteTime').dataset.t);
    toast('已跳到 ' + $('noteTime').textContent);
  }
};

async function loadNotes() {
  const e = curEntry();
  if (!e) return;
  try {
    notes = await api(`/api/notes?work=${encodeURIComponent(key)}&ep=${encodeURIComponent(epKey(e))}`);
  } catch (_) { notes = []; }
  renderNotes();
}
function renderNotes() {
  const list = notes.slice().sort((a, b) => noteSort === 'time'
    ? (a.t === null ? 1e9 : a.t) - (b.t === null ? 1e9 : b.t)
    : (b.created || 0) - (a.created || 0));
  $('noteList').innerHTML = list.length ? list.map((n, i) => `
    <div class="note-item">
      ${n.t !== null && n.t !== undefined ? `<span class="note-time" data-t="${n.t}">${fmtTime(n.t)}</span>` : '<span class="note-time" style="background:#f3f4f6;color:#6b7280">文字</span>'}
      <div class="note-content">${esc(n.text)}${(n.images || []).map(img => `<img src="${esc(img)}" alt="笔记图片">`).join('')}</div>
      <button class="note-del" data-i="${i}">删除</button>
    </div>`).join('') : '<div class="empty-hint">还没有笔记，记下第一条吧</div>';
  $('noteList').querySelectorAll('.note-time[data-t]').forEach(el => {
    el.onclick = () => {
      if (player) { player.currentTime = Number(el.dataset.t); toast('已跳到 ' + fmtTime(Number(el.dataset.t))); }
    };
  });
  $('noteList').querySelectorAll('.note-del').forEach(el => {
    el.onclick = async () => {
      notes.splice(Number(el.dataset.i), 1);
      await saveNotes();
      renderNotes();
    };
  });
}
async function saveNotes() {
  const e = curEntry();
  if (!e) return;
  await api('/api/notes', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ work: key, ep: epKey(e), notes }),
  });
}
$('noteAdd').onclick = async () => {
  const text = $('noteInput').value.trim();
  if (!text) return toast('先写点内容');
  const hasT = $('noteTime').dataset.t && player && player.currentTime > 0;
  notes.push({ text, t: hasT ? Number($('noteTime').dataset.t) : null, created: Date.now(), images: [] });
  $('noteInput').value = '';
  delete $('noteTime').dataset.t;
  await saveNotes();
  renderNotes();
  toast('笔记已保存');
};
$('sortNotes').onclick = () => {
  noteSort = noteSort === 'time' ? 'created' : 'time';
  $('sortNotes').textContent = noteSort === 'time' ? '排序：时间点' : '排序：创建时间';
  renderNotes();
};

load();

// ---------- 自建 PDF 阅读器 ----------
let pdfState = null; // { doc, page, zoom, rendering, pending }
let pdfAutoTimer = 0; // 自动翻页定时器（0=关）

async function initPdfViewer(src) {
  if (pdfAutoTimer) { clearInterval(pdfAutoTimer); pdfAutoTimer = 0; }
  const lib = window.pdfjsLib;
  if (!lib) {
    $('pdfScroll').innerHTML = '<div class="notice"><h4>PDF 组件加载失败</h4>请刷新页面重试。</div>';
    return;
  }
  lib.GlobalWorkerOptions.workerSrc = '/vendor/pdf.worker.min.js';
  try {
    const doc = await lib.getDocument({ url: src }).promise;
    pdfState = { doc, page: 1, zoom: 0, rendering: false, pending: false };
    $('pdfPageTotal').textContent = doc.numPages;
    $('pdfPageInput').max = doc.numPages;
    bindPdfEvents();
    await renderPdfPage();
    // 等布局稳定后再渲染一次，保证"适应"缩放算准
    setTimeout(() => { pdfState && renderPdfPage(); }, 150);
  } catch (e) {
    $('pdfScroll').innerHTML = `<div class="notice"><h4>打开失败</h4>${esc(e.message || String(e))}</div>`;
  }
}

async function renderPdfPage() {
  if (!pdfState) return;
  if (pdfState.rendering) { pdfState.pending = true; return; }
  pdfState.rendering = true;
  try {
    const { doc, page: num } = pdfState;
    const p = await doc.getPage(num);
    const canvas = $('pdfCanvas');
    const scroll = $('pdfScroll');
    if (!canvas || !scroll) { pdfState.rendering = false; return; }
    const vp1 = p.getViewport({ scale: 1 });
    // 「适应」= 按宽度撑满查看器（书页上下滚动看），竖版页不再缩成一小块
    const scale = pdfState.zoom > 0
      ? pdfState.zoom
      : Math.max(0.1, (scroll.clientWidth - 20) / vp1.width);
    const vp = p.getViewport({ scale });
    canvas.width = vp.width;
    canvas.height = vp.height;
    await p.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
    $('pdfPageInput').value = num;
  } catch (e) { /* 渲染被新页面打断属正常 */ }
  pdfState.rendering = false;
  if (pdfState.pending) { pdfState.pending = false; renderPdfPage(); }
}

function gotoPdfPage(n) {
  if (!pdfState) return;
  const total = pdfState.doc.numPages;
  pdfState.page = Math.min(Math.max(1, n), total);
  $('pdfScroll').scrollTop = 0;
  renderPdfPage();
}

function bindPdfEvents() {
  // 页码直接输入，回车或失焦生效
  $('pdfPageInput').onchange = e => gotoPdfPage(Number(e.target.value) || 1);
  $('pdfPageInput').onkeydown = e => { if (e.key === 'Enter') $('pdfPageInput').onchange(e); };
  $('pdfPrevPage').onclick = () => gotoPdfPage(pdfState.page - 1);
  $('pdfNextPage').onclick = () => gotoPdfPage(pdfState.page + 1);
  // 自动翻页：图书不看「上一集/下一集」连播，改为可选速度的自动翻页，到最后一页自动停
  $('pdfAutoRate').onchange = e => {
    if (pdfAutoTimer) { clearInterval(pdfAutoTimer); pdfAutoTimer = 0; }
    const speed = Number(e.target.value); // 1x=4秒/页，2x=2秒/页，4x=1秒/页
    if (!speed || !pdfState) return;
    pdfAutoTimer = setInterval(() => {
      if (!pdfState) { clearInterval(pdfAutoTimer); pdfAutoTimer = 0; return; }
      if (pdfState.page >= pdfState.doc.numPages) {
        clearInterval(pdfAutoTimer); pdfAutoTimer = 0;
        $('pdfAutoRate').value = '0';
        return;
      }
      gotoPdfPage(pdfState.page + 1);
    }, 4000 / speed);
  };
  // 缩放：＋/− 步进 25%
  $('pdfZoomIn').onclick = () => {
    pdfState.zoom = Math.min(4, (pdfState.zoom || 1) + 0.25);
    $('pdfZoomLabel').textContent = Math.round(pdfState.zoom * 100) + '%';
    renderPdfPage();
  };
  $('pdfZoomOut').onclick = () => {
    pdfState.zoom = Math.max(0.25, (pdfState.zoom || 1) - 0.25);
    $('pdfZoomLabel').textContent = Math.round(pdfState.zoom * 100) + '%';
    renderPdfPage();
  };
  // 滚轮翻页：页面内容滚到顶/底后，继续滚就翻上/下一页
  let wheelTime = 0;
  $('pdfScroll').addEventListener('wheel', e => {
    const scroll = $('pdfScroll');
    const atTop = scroll.scrollTop <= 0;
    const atBottom = scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight - 2;
    if (e.deltaY > 0 && atBottom) {
      e.preventDefault();
      if (Date.now() - wheelTime > 350) { wheelTime = Date.now(); gotoPdfPage(pdfState.page + 1); }
    } else if (e.deltaY < 0 && atTop) {
      e.preventDefault();
      if (Date.now() - wheelTime > 350) { wheelTime = Date.now(); gotoPdfPage(pdfState.page - 1); }
    }
  }, { passive: false });
}
