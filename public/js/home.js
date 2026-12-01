'use strict';
const $ = id => document.getElementById(id);
let works = [];
let curCat = 'all';
let keyword = '';
let sortBy = 'added';

const TYPE_LABEL = { video: '视频', audio: '音频', image: '图片', book: '图书', web: '网页', mixed: '混合' };

function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 2200);
}
function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

async function api(url, options) {
  const r = await fetch(url, options);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || '请求失败');
  return j;
}

async function loadWorks(refresh = false) {
  if (refresh) toast('正在重新扫描媒体库…');
  try {
    if (refresh) await api('/api/refresh', { method: 'POST' });
    works = await api('/api/works');
    render();
    if (refresh) toast('刷新完成');
  } catch (e) {
    toast('加载失败：' + e.message);
  }
}

function render() {
  let list = works.filter(w => {
    const catOk = curCat === 'all' || w.type === curCat || (curCat === 'image' && w.type === 'image');
    return catOk && (!keyword || w.name.toLowerCase().includes(keyword.toLowerCase()));
  });
  if (sortBy === 'title') list = list.slice().sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  else list = list.slice().sort((a, b) => b.addedAt - a.addedAt);
  $('countHint').textContent = `共 ${list.length} 个作品`;
  $('empty').hidden = works.length > 0;
  $('grid').innerHTML = list.map(w => `
    <a class="card" href="/player.html?key=${encodeURIComponent(w.key)}">
      <div class="card-cover">
        ${w.cover ? `<img src="${esc(w.cover)}" alt="">` : '<span>暂无封面</span>'}
        <span class="type-badge">${TYPE_LABEL[w.type] || '混合'}</span>
        <span class="ep-badge">${w.count} 集</span>
      </div>
      <div class="card-body">
        <div class="card-title" title="${esc(w.name)}">${esc(w.name)}</div>
        <div class="card-meta">${w.count ? `${w.count} 个分集` : '空作品'}</div>
      </div>
    </a>`).join('');
}

// 分类
$('cats').addEventListener('click', e => {
  const btn = e.target.closest('.chip');
  if (!btn) return;
  document.querySelectorAll('.chip').forEach(c => c.classList.remove('active'));
  btn.classList.add('active');
  curCat = btn.dataset.cat;
  render();
});
$('search').addEventListener('input', e => { keyword = e.target.value.trim(); render(); });
$('sortBtn').addEventListener('click', () => {
  sortBy = sortBy === 'added' ? 'title' : 'added';
  $('sortBtn').textContent = sortBy === 'added' ? '排序：添加时间' : '排序：标题';
  render();
});

// 弹窗
function openModal(id) { $(id).hidden = false; }
function closeModal(id) { $(id).hidden = true; }
document.addEventListener('click', e => {
  const el = e.target.closest('[data-close]');
  if (el) closeModal(el.dataset.close);
});
$('btnAdd').onclick = () => openModal('addModal');
$('emptyAdd').onclick = () => openModal('addModal');
$('btnRefresh').onclick = () => loadWorks(true);
$('btnVersion').onclick = async () => {
  try {
    const v = await api('/api/version');
    $('versionBody').innerHTML = `
      <div style="font-size:24px;font-weight:700;color:var(--accent)">v${esc(v.version)}</div>
      <p class="hint">${esc(v.date || '')}</p>
      <h4>亮点</h4><ul>${(v.highlights || []).map(x => `<li>${esc(x)}</li>`).join('')}</ul>
      <h4>更新说明</h4><ul>${(v.notes || []).map(x => `<li>${esc(x)}</li>`).join('')}</ul>`;
    openModal('versionModal');
  } catch (e) { toast(e.message); }
};

// 试扫
$('btnProbe').onclick = async () => {
  const dir = $('pathInput').value.trim();
  if (!dir) return toast('请输入路径');
  $('probeResult').innerHTML = '<p class="hint">正在试扫…</p>';
  try {
    const r = await api('/api/probe', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dir }),
    });
    $('btnConfirmAdd').hidden = false;
    $('btnConfirmAdd').dataset.dir = dir;
    $('probeResult').innerHTML = r.folders.length ? `
      <p class="hint">找到 ${r.folders.length} 个子文件夹，勾选要收录的：</p>
      <div class="folder-list">
        ${r.folders.map((f, i) => `
          <div class="folder-row ${f.systemLike ? 'system' : ''}">
            <input type="checkbox" class="pick" data-path="${esc(f.path)}" data-name="${esc(f.name)}" ${f.suggestion === 'add' && !f.systemLike ? 'checked' : ''}>
            <label>${esc(f.name)}</label>
            <span class="meta">${f.mediaCount} 个媒体文件 · ${f.childDirs} 个子文件夹</span>
            <span class="meta ${f.suggestion === 'add' ? 'suggest-add' : 'suggest-skip'}">${f.suggestion === 'add' ? '建议添加' : '建议跳过'}</span>
          </div>`).join('')}
      </div>` : '<p class="hint">该路径下没有子文件夹。可直接添加此路径本身。</p>';
  } catch (e) {
    $('probeResult').innerHTML = `<p class="hint" style="color:#dc2626">试扫失败：${esc(e.message)}</p>`;
  }
};

$('btnConfirmAdd').onclick = async () => {
  const picked = [...document.querySelectorAll('.pick:checked')].map(el => ({ path: el.dataset.path, name: el.dataset.name }));
  const dir = $('btnConfirmAdd').dataset.dir;
  if (!picked.length) picked.push({ path: dir, name: dir });
  try {
    await api('/api/libraries', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: picked }),
    });
    closeModal('addModal');
    $('probeResult').innerHTML = '';
    $('btnConfirmAdd').hidden = true;
    toast(`已添加 ${picked.length} 个媒体库，正在扫描…`);
    await loadWorks(true);
  } catch (e) { toast('添加失败：' + e.message); }
};

loadWorks();
