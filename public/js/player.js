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

const TYPE_LABEL = { video: '视频', audio: '音频', image: '图片', book: '图书', web: '网页', mixed: '混合', empty: '空' };
const TYPE_COLOR = { video: '#2563eb', audio: '#16a34a', image: '#db2777', book: '#d97706', web: '#7c3aed', mixed: '#6b7280', empty: '#9ca3af' };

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
  const list = entries.map((e, i) => ({ e, i })).filter(({ e }) => !filter || (e.title + e.name).toLowerCase().includes(filter.toLowerCase()));
  $('epList').innerHTML = list.map(({ e, i }) => {
    const numLabel = e.num !== null ? String(e.num).padStart(3, '0') : '—';
    const t = e.empty ? 'empty' : (e.type || (e.kind === 'folder' ? 'folder' : 'mixed'));
    return `<div class="ep-item ${i === curIndex ? 'active' : ''} ${e.empty ? 'empty' : ''}" data-i="${i}" title="${esc(e.name)}">
      <span class="ep-num">${numLabel}</span>
      <span style="flex:1">${esc(e.title || e.name)}</span>
      <span class="ep-type" style="background:${TYPE_COLOR[t] || '#6b7280'}22;color:${TYPE_COLOR[t] || '#6b7280'}">${TYPE_LABEL[t] || '分集'}</span>
    </div>${e.kind === 'folder' && e.count ? `<div class="ep-sub">${e.count} 个文件</div>` : ''}`;
  }).join('') || '<div class="empty-hint">没有匹配的分集</div>';
  $('epList').querySelectorAll('.ep-item').forEach(el => {
    el.onclick = () => selectEntry(Number(el.dataset.i));
  });
}
$('epSearch').addEventListener('input', e => renderEpList(e.target.value.trim()));

async function selectEntry(i) {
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
    const r = await api(`/api/entry/files?path=${encodeURIComponent(e.path)}`);
    tabs = [...r.files, ...r.dirs.flatMap(d => d.files.map(f => ({ ...f, group: d.name })))];
    curTab = 0;
    renderTabs();
    if (tabs.length) await showTab(0);
  } else {
    tabs = [{ name: e.name, path: e.path, type: e.type, title: e.title }];
    curTab = 0;
    renderTabs();
    await showTab(0);
  }
  await loadNotes();
}

function renderTabs() {
  $('tabBar').innerHTML = tabs.map((t, i) => `
    <button class="tab ${i === curTab ? 'active' : ''}" data-i="${i}">${t.group ? esc(t.group) + ' / ' : ''}${esc(t.title || t.name)}</button>
  `).join('');
  $('tabBar').querySelectorAll('.tab').forEach(el => {
    el.onclick = () => { curTab = Number(el.dataset.i); renderTabs(); showTab(curTab); };
  });
}

function stopPlayer() {
  if (player) { try { player.pause(); player.src = ''; } catch (_) {} player = null; }
  $('controls').hidden = true;
}

function bindMediaControls(isAudio) {
  player.onloadedmetadata = async () => {
    const p = await api(`/api/progress?work=${encodeURIComponent(key)}&ep=${encodeURIComponent(epKey(curEntry()))}`);
    lastPosition = p.position || 0;
    if (lastPosition > 5 && lastPosition < player.duration - 5 && isFinite(player.duration)) {
      player.currentTime = lastPosition;
      toast(`上次看到 ${fmtTime(lastPosition)}`);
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
  $('rateSel').onchange = e => { if (player) player.playbackRate = Number(e.target.value); };
  $('pipBtn').onclick = async () => { if (isAudio) return; try { await player.requestPictureInPicture(); } catch (_) { toast('浏览器不支持画中画'); } };
  $('fullBtn').onclick = () => { if (player.requestFullscreen) player.requestFullscreen(); };
  $('prevBtn').onclick = () => selectEntry(Math.max(0, curIndex - 1));
  $('nextBtn').onclick = () => selectEntry(Math.min(entries.length - 1, curIndex + 1));
}

async function showTab(i) {
  const t = tabs[i];
  if (!t) return;
  const stage = $('stage');
  stopPlayer();
  // 重置舞台样式：默认黑框 16:9
  stage.className = 'stage';
  stage.style.cssText = '';

  if (t.type === 'video') {
    // 视频：黑色 16:9 大框
    stage.innerHTML = `<video id="mediaPlayer" controls playsinline></video>`;
    player = $('mediaPlayer');
    player.src = `/api/media?path=${encodeURIComponent(t.path)}`;
    $('controls').hidden = false;
    bindMediaControls(false);
  } else if (t.type === 'audio') {
    // 音频：浅色卡片，封面 + 标题 + 音频播放器，不用黑框
    stage.classList.add('stage-audio');
    stage.innerHTML = `
      <div class="audio-card">
        <div class="audio-cover"><div class="cover-art">♪</div></div>
        <div class="audio-info">
          <div class="audio-name">${esc(t.title || t.name)}</div>
          <div class="audio-file">${esc(t.name)}</div>
        </div>
        <audio id="mediaPlayer" style="width:100%"></audio>
      </div>`;
    player = $('mediaPlayer');
    player.src = `/api/media?path=${encodeURIComponent(t.path)}`;
    $('controls').hidden = false;
    bindMediaControls(true);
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
      stage.innerHTML = `
        <div class="view-toolbar"><button class="btn btn-sm" id="zoomDoc">放大查看</button></div>
        <iframe class="view-doc" src="${src}" title="${esc(t.title)}"></iframe>`;
      $('controls').hidden = true;
      $('zoomDoc').onclick = () => openLightbox(src, 'pdf');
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
