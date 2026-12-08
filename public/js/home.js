'use strict';
const $ = id => document.getElementById(id);
let works = [];
let curCat = 'all';
let keyword = '';
let sortBy = 'added';

const TYPE_LABEL = { video: '视频', audio: '音频', image: '图片', book: '图书', doc: '文档', web: '网页', mixed: '混合' };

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

// ---------- 版本徽章 + 浮层（照夜读那套） ----------
(function initVersion() {
  const badge = $('version-badge');
  const pop = $('version-pop');
  if (!badge || !pop) return;
  const CHECK_KEY = 'nightreel-version-check';
  const CHECK_TTL = 30 * 60 * 1000;

  function render(v) {
    badge.textContent = '当前版本：' + (v.version || '0.0');
    $('version-current').textContent = '当前版本：' + (v.version || '0.0');
    $('version-date').textContent = v.date ? '更新于 ' + v.date : '';
    const list = $('version-notes');
    list.innerHTML = '';
    (v.notes || []).forEach(n => {
      const li = document.createElement('li');
      li.textContent = n;
      list.appendChild(li);
    });
    const r = $('version-result');
    r.textContent = '';
    r.className = 'version-result';
  }

  function markBadge(data) {
    const hasUpdate = Boolean(data && data.ok && data.state === 'remote-newer');
    badge.classList.toggle('has-update', hasUpdate);
    badge.setAttribute('title', hasUpdate
      ? 'GitHub 上是当前版本：' + data.remote.version + '，点此查看'
      : '版本与更新');
  }

  function setOpen(open) {
    pop.hidden = !open;
    badge.setAttribute('aria-expanded', String(open));
  }

  function showResult(text, cls) {
    const out = $('version-result');
    out.textContent = text;
    out.className = 'version-result' + (cls ? ' ' + cls : '');
  }

  function describe(data) {
    if (!data.ok || !data.remote) return [data.error || '检查失败，请稍后再试', 'is-error'];
    if (data.state === 'same') return ['已是最新版 · 当前版本：' + data.local.version, 'is-amber'];
    if (data.state === 'remote-newer') return ['GitHub 上是当前版本：' + data.remote.version + '，拉取新镜像即可升级', 'is-amber'];
    return ['本机 ' + data.local.version + ' 比 GitHub 上的 ' + data.remote.version + ' 新，改动可能还没推送', 'is-amber'];
  }

  function cachedCheck() {
    try {
      const raw = sessionStorage.getItem(CHECK_KEY);
      const saved = raw && JSON.parse(raw);
      return saved && Date.now() - saved.at <= CHECK_TTL ? saved.data : null;
    } catch (e) { return null; }
  }

  async function check() {
    const btn = $('version-check-btn');
    btn.disabled = true;
    showResult('正在检查…');
    try {
      const data = await api('/api/version/check');
      try { sessionStorage.setItem(CHECK_KEY, JSON.stringify({ at: Date.now(), data })); } catch (e) {}
      markBadge(data);
      const m = describe(data);
      showResult(m[0], m[1]);
    } catch (e) {
      showResult('检查失败：' + e.message, 'is-error');
    } finally {
      btn.disabled = false;
    }
  }

  badge.onclick = () => setOpen(pop.hidden);
  $('version-close').onclick = () => setOpen(false);
  $('version-check-btn').onclick = check;
  document.addEventListener('click', e => {
    if (!pop.hidden && !pop.contains(e.target) && e.target !== badge) setOpen(false);
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !pop.hidden) setOpen(false);
  });

  api('/api/version').then(v => {
    render(v);
    const c = cachedCheck();
    if (c) markBadge(c);
    else api('/api/version/check').then(d => {
      try { sessionStorage.setItem(CHECK_KEY, JSON.stringify({ at: Date.now(), data: d })); } catch (e) {}
      markBadge(d);
    }).catch(() => {});
  }).catch(() => render({ version: '0.0', date: '', notes: [], highlights: [] }));
})();

loadWorks();
