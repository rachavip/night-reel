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
    box.innerHTML = libs.map(l => {
      const shown = l.displayPath || l.path;
      const alias = l.displayPath ? ` <em class="lib-alias">（容器内 ${esc(l.path)}）</em>` : (l.name && l.name !== l.path ? ` <em class="lib-alias">（${esc(l.name)}）</em>` : '');
      return `
      <div class="lib-row">
        <span class="lib-path" title="${esc(shown)}">${esc(shown)}${alias}${l.alive === false ? ' <em class="lib-dead">路径无效</em>' : ''}</span>
        <button class="lib-del" data-id="${esc(l.id)}">移除</button>
      </div>`;}).join('');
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
    // 「此路径本身」用用户填的原始路径提交：后端换算存储并记住原始路径（列表显示用）
    $('btnConfirmAdd').hidden = false;
    $('btnConfirmAdd').dataset.dir = dir;
    // Docker 环境填了宿主机路径时，后端已按挂载表自动换算，说明一句
    const transNote = r.translatedFrom
      ? `<p class="hint" style="color:#e9a23b">已自动换算为容器内路径（内部用，列表里显示的还是你填的 ${esc(r.translatedFrom)}）。</p>`
      : '';
    $('probeResult').innerHTML = transNote + `
      <div class="folder-list">
        <div class="folder-row self">
          <input type="checkbox" class="pick-self" id="pickSelf" checked>
          <label for="pickSelf"><b>把此路径本身添加为媒体库（推荐）</b></label>
          <span class="meta suggest-add">子文件夹自动收编，不用逐个勾</span>
        </div>
      </div>` + (r.folders.length ? `
      <p class="hint">也可以单独勾选里面的子文件夹：</p>
      <div class="folder-list">
        ${r.folders.map(f => `
          <div class="folder-row ${f.systemLike ? 'system' : ''}">
            <input type="checkbox" class="pick" data-path="${esc(f.path)}" data-name="${esc(f.name)}" ${f.suggestion === 'add' && !f.systemLike ? 'checked' : ''}>
            <label>${esc(f.name)}</label>
            <span class="meta">${f.mediaCount} 个媒体文件 · ${f.childDirs} 个子文件夹</span>
            <span class="meta ${f.suggestion === 'add' ? 'suggest-add' : 'suggest-skip'}">${f.suggestion === 'add' ? '建议添加' : '建议跳过'}</span>
          </div>`).join('')}
      </div>` : '<p class="hint">该路径下没有子文件夹。</p>');
  } catch (e) {
    if (e.message !== '未登录') $('probeResult').innerHTML = `<p class="hint" style="color:#dc2626">试扫失败：${esc(e.message)}</p>`;
  }
};

$('btnConfirmAdd').onclick = async () => {
  const dir = $('btnConfirmAdd').dataset.dir;
  const picked = [];
  // 「此路径本身」勾选时排最前，子路径重复勾选会被服务端自动收编
  if (document.querySelector('.pick-self') && $('pickSelf').checked) {
    picked.push({ path: dir, name: dir });
  }
  picked.push(...[...document.querySelectorAll('.pick:checked')].map(el => ({ path: el.dataset.path, name: el.dataset.name })));
  if (!picked.length) picked.push({ path: dir, name: dir });
  try {
    const j = await api('/api/libraries', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: picked }),
    });
    $('probeResult').innerHTML = '';
    $('btnConfirmAdd').hidden = true;
    $('pathInput').value = '';
    // 按实际情况播报：新增 / 子路径被收编 / 已有相同路径
    const parts = [];
    if (j.added && j.added.length) parts.push(`已添加 ${j.added.length} 个媒体库`);
    if (j.absorbed && j.absorbed.length) parts.push(`已收编到父路径：${j.absorbed.map(d => d.path).join('、')}`);
    if (j.duplicates && j.duplicates.length) parts.push(`已有相同路径，未重复添加：${j.duplicates.join('、')}`);
    toast(parts.join('；') || '没有新增媒体库');
    await renderLibs();
    if ((j.added && j.added.length) || (j.absorbed && j.absorbed.length)) {
      await api('/api/refresh', { method: 'POST' });
      toast('扫描完成，回首页就能看到新内容');
    }
  } catch (e) { if (e.message !== '未登录') toast('添加失败：' + e.message); }
};

// ---------- 外观：站名 / 主题 / 壁纸 ----------
let curTheme = 'night';
async function loadAppearance() {
  try {
    const a = await fetch('/api/appearance').then(r => r.json());
    $('siteNameInput').value = a.siteName || '';
    $('wpUrl').value = /^http/.test(a.wallpaper || '') ? a.wallpaper : '';
    curTheme = a.theme || 'night';
    markTheme(curTheme);
  } catch (e) { /* 读取失败保持默认 */ }
}
function markTheme(t) {
  curTheme = t;
  document.querySelectorAll('.theme-opt').forEach(b => b.classList.toggle('active', b.dataset.theme === t));
}
async function postAppearance(patch, okMsg) {
  try {
    const a = await api('/api/appearance', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    NRAppearance.save({ theme: a.theme, wallpaper: a.wallpaper, siteName: a.siteName });
    NRAppearance.paint(a);
    if (okMsg) toast(okMsg);
    return a;
  } catch (e) { if (e.message !== '未登录') toast('保存失败：' + e.message); }
}
$('btnSaveName').onclick = async () => {
  const name = $('siteNameInput').value.trim();
  if (!name) return toast('站名不能为空');
  await postAppearance({ siteName: name }, '站名已改好，全站生效');
};
$('themeOpts').addEventListener('click', e => {
  const btn = e.target.closest('.theme-opt');
  if (!btn) return;
  markTheme(btn.dataset.theme);
  // 点了立刻预览，同时直接保存（主题是即点即用，不用额外按保存）
  postAppearance({ theme: btn.dataset.theme }, '主题已切换：' + btn.textContent.trim());
});
$('btnWpUrl').onclick = () => {
  const url = $('wpUrl').value.trim();
  if (!url) return toast('先粘贴图片链接');
  if (!/^https?:\/\//.test(url)) return toast('链接要以 http(s):// 开头');
  postAppearance({ wallpaper: url }, '壁纸已更换');
};
$('btnWpClear').onclick = () => {
  $('wpUrl').value = '';
  postAppearance({ wallpaper: '' }, '壁纸已清除');
};
$('btnWpFile').onclick = () => $('wpFile').click();
$('wpFile').onchange = async () => {
  const file = $('wpFile').files[0];
  if (!file) return;
  if (!/^image\//.test(file.type)) return toast('请选图片文件');
  try {
    const dataUrl = await compressImage(file);
    const a = await postAppearance({ wallpaper: dataUrl }, '壁纸已更换（本地图片已压缩保存）');
    if (a) $('wpHint').textContent = `已保存：原图 ${(file.size / 1024).toFixed(0)}KB → 压缩后 ${(dataUrl.length / 1024).toFixed(0)}KB`;
  } catch (e) { toast('处理图片失败：' + e.message); }
  $('wpFile').value = '';
};
// 本地图片压到最长边 1920、JPEG 质量 0.82，一般能压进 1MB 内，settings.json 存得下
function compressImage(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const scale = Math.min(1, 1920 / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      const out = canvas.toDataURL('image/jpeg', 0.82);
      if (out.length > 3 * 1024 * 1024) reject(new Error('图片压缩后仍超过 3MB，换小一点的图'));
      else resolve(out);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('图片读不出来')); };
    img.src = url;
  });
}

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
    loadAppearance();
  } catch (e) { /* 停在登录卡 */ }
})();
