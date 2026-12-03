// 外观统一应用：主题（防闪烁，head 同步加载）+ 壁纸 + 站名
// 数据源：localStorage 缓存秒开 → /api/appearance 校准（改过设置的其他浏览器也能同步）
(function () {
  const KEY = 'nr-appearance';

  function read() {
    try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) { return {}; }
  }
  function save(a) {
    try { localStorage.setItem(KEY, JSON.stringify(a)); } catch (e) { /* 隐私模式等存不进就算了 */ }
  }

  // 站名重绘：首字白、末字橙块、中间白（照夜读 paintBrand 的口径）；单字只显示白字
  function paintName(name) {
    if (!name) return;
    document.title = name;
    const brand = document.querySelector('.brand');
    if (!brand) return;
    const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    if (name.length === 1) {
      brand.innerHTML = `<span class="b-first">${esc(name)}</span>`;
    } else {
      const first = esc(name[0]), mid = esc(name.slice(1, -1)), last = esc(name[name.length - 1]);
      brand.innerHTML = `<span class="b-first">${first}</span>${mid ? `<span class="b-mid">${mid}</span>` : ''}<span class="b-last">${last}</span>`;
    }
  }

  function paint(a) {
    if (a.theme) document.documentElement.dataset.theme = a.theme;
    else delete document.documentElement.dataset.theme;
    if (a.wallpaper) {
      document.body.classList.add('has-wallpaper');
      document.body.style.setProperty('--wp', `url("${a.wallpaper.replace(/"/g, '%22')}")`);
    } else {
      document.body.classList.remove('has-wallpaper');
      document.body.style.removeProperty('--wp');
    }
    paintName(a.siteName);
  }

  // 从服务端校准：设置后台改过的内容，其他页面/浏览器下次打开自动跟上
  async function refresh() {
    try {
      const r = await fetch('/api/appearance');
      if (!r.ok) return;
      const a = await r.json();
      const old = read();
      if (old.theme !== a.theme || old.wallpaper !== a.wallpaper || old.siteName !== a.siteName) {
        save(a);
        paint(a);
      }
    } catch (e) { /* 离线等情况静默 */ }
  }

  function init() {
    paint(read());
    refresh();
  }

  // 主题变量挂在 <html> 上要在首帧前生效：本脚本放 head 同步加载
  const a0 = read();
  if (a0.theme) document.documentElement.dataset.theme = a0.theme;
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  window.NRAppearance = { paint, refresh, save, read };
})();
