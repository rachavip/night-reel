'use strict';
const $ = id => document.getElementById(id);
const key = new URLSearchParams(location.search).get('key') || '';
let entries = [];
let curIndex = -1;
let tabs = [];
let curTab = 0;
let notes = [];
let noteSort = 'time';
let player = null;
let lastPosition = 0;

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
    if (n.kind === 'file') out.push({ name: n.name, path: n.path, type: n.type, title: n.title, group });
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

async function load() {
  try {
    const r = await api(`/api/work/${encodeURIComponent(key)}/entries`);
    $('workTitle').textContent = r.work.name;
    $('workPath').textContent = r.work.path;
    entries = r.entries;
    renderIntro(r.work.intro || '');
    renderEpList();
    $('epCount').textContent = `${entries.length} 条`;
    // 默认选第一个非空条目
    const idx = entries.findIndex(e => !e.empty);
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
    return `<div class="ep-item ep-child ${active ? 'active' : ''}" style="${indent}" data-i="${entryIdx}" data-file="${fi}" title="${esc(node.name)}">
      ${ic ? `<img class="ep-file-ic" src="${ic}" alt="">` : `<span class="ep-type">${TYPE_LABEL[node.type] || '文件'}</span>`}
      <span style="flex:1">${esc(node.title || node.name)}</span>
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
      html += `<div class="ep-item ${i === curIndex ? 'active' : ''} ${e.empty ? 'empty' : ''}" data-i="${i}" data-file="-1" title="${esc(e.name)}">
        ${ic ? `<img class="ep-file-ic" src="${ic}" alt="">` : `<span class="ep-type">${TYPE_LABEL[e.type] || '分集'}</span>`}
        <span style="flex:1">${esc(e.title || e.name)}</span>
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
}
$('epSearch').addEventListener('input', e => renderEpList(e.target.value.trim()));

async function selectEntry(i, fileIdx = 0, auto = false) {
  stopPlayer();
  curIndex = i;
  const e = entries[i];
  renderEpList($('epSearch').value.trim());
  const stage = $('stage');
  if (e.empty) {
    stage.innerHTML = '<div class="placeholder"><div class="big">—</div><div>本文件夹无文件</div></div>';
    $('controls').hidden = true; $('tabBar').innerHTML = '';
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
    tabs = [{ name: e.name, path: e.path, type: e.type, title: e.title }];
    curTab = 0;
    renderTabs();
    await showTab(0, { auto });
  }
  await loadNotes();
}

function renderTabs() {
  $('tabBar').innerHTML = tabs.map((t, i) => `
    <button class="tab ${i === curTab ? 'active' : ''}" data-i="${i}">${t.group ? esc(t.group) + ' / ' : ''}${esc(t.title || t.name)}</button>
  `).join('');
  $('tabBar').querySelectorAll('.tab').forEach(el => {
    el.onclick = () => { curTab = Number(el.dataset.i); renderTabs(); showTab(curTab, { auto: true }); };
  });
}

function stopPlayer() {
  if (player) { try { player.pause(); player.src = ''; } catch (_) {} player = null; }
  $('controls').hidden = true;
}

function bindMediaControls(isAudio, auto = false) {
  // 音频用不上画中画/全屏，直接隐藏
  $('pipBtn').hidden = isAudio;
  $('fullBtn').hidden = isAudio;
  player.onloadedmetadata = async () => {
    const p = await api(`/api/progress?work=${encodeURIComponent(key)}&ep=${encodeURIComponent(epKey(curEntry()))}`);
    lastPosition = p.position || 0;
    if (lastPosition > 5 && lastPosition < player.duration - 5 && isFinite(player.duration)) {
      player.currentTime = lastPosition;
      toast(`上次看到 ${fmtTime(lastPosition)}`);
    }
    if (auto) player.play().catch(() => {});
  };
  // 播放状态与按钮文字同步（自动播放时按钮文字也要跟着变）
  player.onplay = () => { $('playBtn').textContent = '暂停'; };
  player.onpause = () => { $('playBtn').textContent = '播放'; };
  // 播完自动连播：文件夹分集先走完内部文件，再跳下一个分集
  player.onended = async () => {
    $('playBtn').textContent = '播放';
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
  };
  player.ontimeupdate = () => {
    const dur = player.duration || 0;
    $('timeLabel').textContent = `${fmtTime(player.currentTime)} / ${fmtTime(dur)}`;
    $('seek').value = dur ? Math.round(player.currentTime / dur * 1000) : 0;
    if (player.currentTime) {
      api(`/api/progress`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ work: key, ep: epKey(curEntry()), position: player.currentTime }),
      }).catch(() => {});
    }
    updateNoteTime();
  };
  $('playBtn').onclick = () => {
    if (player.paused) { player.play(); $('playBtn').textContent = '暂停'; }
    else { player.pause(); $('playBtn').textContent = '播放'; }
  };
  $('seek').oninput = e => { if (player && player.duration) player.currentTime = e.target.value / 1000 * player.duration; };
  // 音量：静音切换 + 滑杆（补上原生控制条去掉后的音量功能）
  $('muteBtn').onclick = () => {
    if (!player) return;
    player.muted = !player.muted;
    $('muteBtn').textContent = player.muted ? '静音' : '声音';
  };
  $('volume').oninput = e => {
    if (!player) return;
    player.volume = e.target.value / 100;
    player.muted = false;
    $('muteBtn').textContent = '声音';
  };
  $('rateSel').onchange = e => { if (player) player.playbackRate = Number(e.target.value); };
  $('pipBtn').onclick = async () => { if (isAudio) return; try { await player.requestPictureInPicture(); } catch (_) { toast('浏览器不支持画中画'); } };
  $('fullBtn').onclick = () => { if (player.requestFullscreen) player.requestFullscreen(); };
  // 上一集/下一集：文件夹分集先在内部文件间切换，到头再跳分集
  $('prevBtn').onclick = async () => {
    const e = curEntry();
    if (e && e.kind === 'folder' && curTab > 0) { curTab--; renderTabs(); await showTab(curTab, { auto: player && !player.paused }); }
    else await selectEntry(Math.max(0, curIndex - 1), 0, true);
  };
  $('nextBtn').onclick = async () => {
    const e = curEntry();
    if (e && e.kind === 'folder' && curTab < tabs.length - 1) { curTab++; renderTabs(); await showTab(curTab, { auto: player && !player.paused }); }
    else await selectEntry(Math.min(entries.length - 1, curIndex + 1), 0, true);
  };
}

async function showTab(i, opts = {}) {
  const t = tabs[i];
  if (!t) return;
  const stage = $('stage');
  stopPlayer();
  // 重置舞台样式：默认黑框 16:9
  stage.className = 'stage';
  stage.style.cssText = '';

  if (t.type === 'video') {
    // 视频：黑色 16:9 大框
    stage.innerHTML = `<video id="mediaPlayer" playsinline></video>`;
    player = $('mediaPlayer');
    player.src = `/api/media?path=${encodeURIComponent(t.path)}`;
    $('controls').hidden = false;
    bindMediaControls(false, !!opts.auto);
  } else if (t.type === 'audio') {
    // 音频：浅色卡片，封面 + 标题，不用黑框；文件名与画中画/全屏都不显示
    stage.classList.add('stage-audio');
    stage.innerHTML = `
      <div class="audio-card">
        <div class="audio-cover"><div class="cover-art">♪</div></div>
        <div class="audio-info">
          <div class="audio-name">${esc(t.title || t.name)}</div>
        </div>
        <audio id="mediaPlayer" style="width:100%"></audio>
      </div>`;
    player = $('mediaPlayer');
    player.src = `/api/media?path=${encodeURIComponent(t.path)}`;
    $('controls').hidden = false;
    bindMediaControls(true, !!opts.auto);
  } else if (t.type === 'image') {
    // 图片：白色查看区，自适应 + 放大
    stage.classList.add('stage-view');
    const src = `/api/media?path=${encodeURIComponent(t.path)}`;
    stage.innerHTML = `
      <div class="view-toolbar"><button class="btn btn-sm" id="zoomImg">放大查看</button></div>
      <img class="view-image" src="${src}" alt="${esc(t.title)}" data-src="${src}">`;
    $('controls').hidden = true;
    $('zoomImg').onclick = () => openLightbox(src, 'image');
  } else if (t.type === 'book') {
    // 图书：白色阅读区，PDF iframe / 文本，可放大
    stage.classList.add('stage-view');
    const ext = (t.name.split('.').pop() || '').toLowerCase();
    const src = `/api/media?path=${encodeURIComponent(t.path)}`;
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
      $('zoomText').onclick = () => openLightbox('/api/media?path=' + encodeURIComponent(t.path), 'text');
    } else {
      stage.innerHTML = `<div class="doc-view"><div class="notice"><h4>需要组件支持</h4>
        当前格式 .${esc(ext)} 暂不支持在线阅读，请到插件页启用对应组件。<br>
        <button class="btn btn-sm" onclick="toast('插件页即将上线')">安装插件</button></div></div>`;
      $('controls').hidden = true;
    }
  } else if (t.type === 'web') {
    stage.classList.add('stage-view');
    stage.innerHTML = `<iframe class="view-doc" src="/api/media?path=${encodeURIComponent(t.path)}" title="${esc(t.title)}"></iframe>`;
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

async function initPdfViewer(src) {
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
    const scale = pdfState.zoom > 0
      ? pdfState.zoom
      : Math.max(0.1, Math.min((scroll.clientHeight - 20) / vp1.height, (scroll.clientWidth - 20) / vp1.width));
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
