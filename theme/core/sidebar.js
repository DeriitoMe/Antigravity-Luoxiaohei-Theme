// 侧栏识别：不依赖 Antigravity 的类名（各版本会变），而是按“背景色等于 --sidebar 变量”找到侧栏容器，
// 再在里面找出一行一行的会话 / 文件夹项，打上我们自己的类名，风格 CSS 就能稳定命中：
//   .lxh-sidebar      侧栏容器
//   .lxh-side-row     侧栏里的一行（会话、项目文件夹、导航项）
//   .lxh-side-active  当前选中的那一行（aria-current / aria-selected / data-selected / data-active / data-state=active）
// 只加类名，不改结构、不读文字内容。

LXH.sidebar = (() => {
  const ROW_SEL = 'a, button, li, [role="button"], [role="treeitem"], [role="option"], [role="link"], [tabindex], [data-testid]';
  const ACTIVE_SEL = '[aria-current]:not([aria-current="false"]), [aria-selected="true"], [data-selected="true"], [data-active="true"], [data-state="active"]';
  let sideRgb = '';
  let current = null;
  let mo = null;
  let timer = 0;

  // 把 var(--sidebar) 解析成 rgb() 字符串，方便和元素的实际背景色比较
  const resolveSideColor = () => {
    const probe = document.createElement('span');
    probe.style.cssText = 'position:absolute;width:0;height:0;visibility:hidden;background-color:var(--sidebar)';
    document.documentElement.appendChild(probe);
    const c = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return c && c !== 'rgba(0, 0, 0, 0)' ? c : '';
  };

  // 广度优先找：贴左边、够高、不太宽、背景色等于侧栏色的最外层元素
  const findSidebar = () => {
    if (!sideRgb) return null;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const queue = [...document.body.children];
    let seen = 0;
    while (queue.length && seen < 4000) {
      const el = queue.shift();
      seen += 1;
      if (el.id && el.id.startsWith('lxh-')) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.left < 80 && r.height > vh * 0.5 && r.width > 120 && r.width < vw * 0.45 &&
          getComputedStyle(el).backgroundColor === sideRgb) return el;
      if (r.width > 120 && r.height > 200) queue.push(...el.children);
    }
    return null;
  };

  // 只在状态真的变化时才改 class，避免自己触发 MutationObserver 形成循环
  const setCls = (el, cls, on) => { if (el.classList.contains(cls) !== on) el.classList.toggle(cls, on); };

  const tagRows = () => {
    if (!current) return;
    const sw = current.getBoundingClientRect().width;
    const rows = new Set();
    const insideRow = (el) => {
      for (let p = el.parentElement; p && p !== current; p = p.parentElement) if (rows.has(p)) return true;
      return false;
    };
    for (const el of current.querySelectorAll(ROW_SEL)) {
      const r = el.getBoundingClientRect();
      if (r.height < 22 || r.height > 64 || r.width < sw * 0.55) continue;
      if (insideRow(el)) continue; // 只要最外层的那一行
      rows.add(el);
    }
    for (const el of current.querySelectorAll('.lxh-side-row')) if (!rows.has(el)) { setCls(el, 'lxh-side-row', false); setCls(el, 'lxh-side-active', false); }
    for (const el of rows) {
      setCls(el, 'lxh-side-row', true);
      setCls(el, 'lxh-side-active', el.matches(ACTIVE_SEL) || !!el.querySelector(ACTIVE_SEL));
    }
  };

  const scan = () => {
    sideRgb = resolveSideColor();
    const found = findSidebar();
    if (found !== current) {
      if (current) {
        setCls(current, 'lxh-sidebar', false);
        current.querySelectorAll('.lxh-side-row, .lxh-side-active').forEach((e) => e.classList.remove('lxh-side-row', 'lxh-side-active'));
      }
      current = found;
      if (mo) mo.disconnect();
      if (current) {
        mo = new MutationObserver(schedule);
        mo.observe(current, {
          childList: true, subtree: true, attributes: true,
          attributeFilter: ['class', 'aria-current', 'aria-selected', 'data-selected', 'data-active', 'data-state'],
        });
      }
    }
    // Antigravity 重新渲染时可能整体替换 className，每次都确认一下标记还在
    if (current) setCls(current, 'lxh-sidebar', true);
    tagRows();
  };

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(scan, 250);
  }

  const start = () => {
    scan();
    setInterval(scan, 3000); // 侧栏被重新渲染、折叠展开、换主题后重新找一次
    window.addEventListener('resize', schedule, { passive: true });
    LXH.settings.onChange(schedule);
    if (LXH.darkMode) LXH.darkMode.onChange(schedule);
  };

  return { start, scan, get element() { return current; } };
})();
