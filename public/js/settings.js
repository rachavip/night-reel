'use strict';
const $ = id => document.getElementById(id);
const TOKEN_KEY = 'nightreel-auth-token';

function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 2200);
}
function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// 带 token 的请求封装；401 就退回登录卡片
async function api(url, options = {}) {
  const token = localStorage.getItem(TOKEN_KEY);
  const headers = { ...(options.headers || {}) };
  if (token) headers['x-auth-token'] = token;
  const r = await fetch(url, { ...options, headers });
  if (r.status === 401) { showLogin('登录已过期，请重新输入密码'); throw new Error('未登录'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || '请求失败');
  return j;
}

function showLogin(msg) {
  localStorage.removeItem(TOKEN_KEY);
  $('loginCard').hidden = false;
  $('panel').hidden = true;
  $('loginMsg').textContent = msg || '';
}

function showPanel(isDefault) {
  $('loginCard').hidden = true;
  $('panel').hidden = false;
  $('authBanner').hidden = !isDefault;
  renderLibs();
}

// ---------- 登录 ----------
$('btnLogin').onclick = async () => {
  const password = $('pwdInput').value;
  if (!password) { $('loginMsg').textContent = '请输入密码'; return; }
  try {
    const r = await fetch('/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || '登录失败');
    localStorage.setItem(TOKEN_KEY, j.token);
    $('pwdInput').value = '';
    showPanel(j.isDefault);
  } catch (e) { $('loginMsg').textContent = e.message; }
};
$('pwdInput').addEventListener('keydown', e => { if (e.key === 'Enter') $('btnLogin').click(); });

// ---------- 修改密码 ----------
$('btnShowChange').onclick = () => { $('changeCard').hidden = !$('changeCard').hidden; };
$('btnCancelChange').onclick = () => {
  $('changeCard').hidden = true;
  ['oldPwd', 'newPwd', 'newPwd2'].forEach(id => { $(id).value = ''; });
  $('changeMsg').textContent = '';
};
$('btnChange').onclick = async () => {
  const oldPassword = $('oldPwd').value, newPassword = $('newPwd').value;
  if (newPassword !== $('newPwd2').value) { $('changeMsg').textContent = '两次输入的新密码不一致'; return; }
  try {
    await api('/api/auth/change', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ oldPassword, newPassword }),
    });
    $('btnCancelChange').click();
    $('authBanner').hidden = true;
    toast('密码已改好，下次进设置用新密码');
  } catch (e) { $('changeMsg').textContent = e.message; }
};

// ---------- 媒体库列表 ----------
async function renderLibs() {
  const box = $('libList');
  try {
    const libs = await api('/api/libraries');
    if (!libs.length) { box.innerHTML = '<p class="lib-empty">还没有媒体库，在下方输入路径开始添加。</p>'; return; }
    box.innerHTML = libs.map(l => `
      <div class="lib-row">
        <span class="lib-path" title="${esc(l.path)}">${esc(l.path)}${l.name && l.name !== l.path ? ` <em class="lib-alias">（${esc(l.name)}）</em>` : ''}</span>
        <button class="lib-del" data-id="${esc(l.id)}">移除</button>
      </div>`).join('');
  } catch (e) {
    if (e.message !== '未登录') box.innerHTML = '<p class="lib-empty">读取失败：' + esc(e.message) + '</p>';
  }
}
$('libList').addEventListener('click', async e => {
  const btn = e.target.closest('.lib-del');
  if (!btn) return;
  if (!confirm('移除这个媒体库路径？首页对应作品会在刷新库后消失（磁盘文件不受影响）。')) return;
  try {
    await api('/api/libraries/' + encodeURIComponent(btn.dataset.id), { method: 'DELETE' });
    toast('已移除，正在刷新库…');
    await renderLibs();
    await api('/api/refresh', { method: 'POST' });
    toast('刷新完成');
  } catch (err) { if (err.message !== '未登录') toast('移除失败：' + err.message); }
});

// ---------- 试扫 + 添加 ----------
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
        ${r.folders.map(f => `
          <div class="folder-row ${f.systemLike ? 'system' : ''}">
            <input type="checkbox" class="pick" data-path="${esc(f.path)}" data-name="${esc(f.name)}" ${f.suggestion === 'add' && !f.systemLike ? 'checked' : ''}>
            <label>${esc(f.name)}</label>
            <span class="meta">${f.mediaCount} 个媒体文件 · ${f.childDirs} 个子文件夹</span>
            <span class="meta ${f.suggestion === 'add' ? 'suggest-add' : 'suggest-skip'}">${f.suggestion === 'add' ? '建议添加' : '建议跳过'}</span>
          </div>`).join('')}
      </div>` : '<p class="hint">该路径下没有子文件夹。可直接添加此路径本身。</p>';
  } catch (e) {
    if (e.message !== '未登录') $('probeResult').innerHTML = `<p class="hint" style="color:#dc2626">试扫失败：${esc(e.message)}</p>`;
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
    $('probeResult').innerHTML = '';
    $('btnConfirmAdd').hidden = true;
    $('pathInput').value = '';
    toast(`已添加 ${picked.length} 个媒体库，正在扫描…`);
    await renderLibs();
    await api('/api/refresh', { method: 'POST' });
    toast('扫描完成，回首页就能看到新内容');
  } catch (e) { if (e.message !== '未登录') toast('添加失败：' + e.message); }
};

// ---------- 刷新 / 退出 ----------
$('btnRefresh').onclick = async () => {
  toast('正在重新扫描媒体库…');
  try {
    await api('/api/refresh', { method: 'POST' });
    toast('刷新完成');
  } catch (e) { if (e.message !== '未登录') toast('刷新失败：' + e.message); }
};
$('btnLogout').onclick = () => showLogin('');

// ---------- 启动：有 token 直接进面板，没有就停在登录卡 ----------
(async function boot() {
  try {
    await api('/api/auth/check');
    // 默认密码提示：登录接口才知道，这里借 check 通过后单独拉一次
    try {
      const v = await fetch('/api/version').then(r => r.json());
      const hint = $('pathHint');
      if (hint && v.env === 'windows') {
        hint.textContent = '支持本地盘（G:\\BaiduNetdiskDownload）、UNC 网络路径（\\flyos）和映射盘（Z:\\）。输入后先试扫一层，再勾选要收录的文件夹。';
      } else if (hint && v.env === 'linux') {
        hint.textContent = '输入 NAS 上的原生路径，例如 /vol1/1000/Media。输入后先试扫一层，再勾选要收录的文件夹。';
      }
    } catch (e) {}
    showPanel(false); // isDefault 未知时先不弹横幅，重新登录后会准确显示
  } catch (e) { /* 停在登录卡 */ }
})();
