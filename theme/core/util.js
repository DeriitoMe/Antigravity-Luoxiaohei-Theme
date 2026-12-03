// 公共小工具。所有脚本在同一个立即执行函数里，共享 LXH 这个对象。

LXH.SEL = {
  // 来自船板主题和哈基米主题对 Antigravity 2.36 的适配；真机诊断后再校准。
  appRoot: '#antigravity',
  composer: '.surface-composer-card, .agentSidePanelInputBox, .surface-composer',
  editor: '[data-lexical-editor="true"], .surface-composer-card textarea, .agentSidePanelInputBox textarea',
  userBubble: '[data-testid="user-message-content"], .agy-user-bubble',
  markdown: '[data-markdown-root]',
  sidebar: '.bg-sidebar',
  sendButton: '[data-testid="send-button"]',
  stopButton: '[data-testid="input-cancel-button"]',
  // 当前会话是否在跑：侧栏当前会话行里的加载动画（2.37 真机诊断确认）
  activeRow: '[data-testid="conversation-row-sidebar"][data-selected="true"]',
  rowRunning: '[data-testid="status-loading-spinner"]',
  conversationView: '[data-testid="conversation-view"]',
  shimmer: '.animate-shimmer-text',
  // agent 等你确认（权限 / 运行命令）时出现的按钮文字；按钮文字完全等于其中之一才算。真机诊断后再校准。
  approvalText: /^(接受|允许|始终允许|批准|拒绝|运行|Accept|Allow|Always allow|Approve|Reject|Deny|Run)$/i,
  // 出错提示：应用自己的 role=alert 浮层（我们自己的提示用的是 role=status，不会误判）
  alert: '[role="alert"]',
};

// 简单的事件总线：agent 状态变化、小黑动作、台词之间用它解耦。
LXH.bus = (() => {
  const map = new Map();
  return {
    on(name, fn) { if (!map.has(name)) map.set(name, new Set()); map.get(name).add(fn); return () => map.get(name).delete(fn); },
    emit(name, data) { (map.get(name) || []).forEach((fn) => { try { fn(data); } catch (e) { console.warn('[luoxiaohei-theme]', name, e); } }); },
  };
})();

// 设置的保存：Antigravity 主窗口地址是 https://127.0.0.1:<端口>，端口每次启动由系统随机分配（constants.js 里
// WINDOW_ORIGIN + DYNAMIC_PORT=0）。localStorage 按“协议+主机+端口”隔离，所以每次启动都是空的，设置全丢。
// cookie 只按主机隔离、不分端口，所以设置同时写一份 cookie（lxh_settings，10 年有效），启动时取较新的那份。
// 只存主题自己的开关和数值，不含任何对话内容。
LXH.settings = (() => {
  const KEY = 'lxh:settings';
  const COOKIE = 'lxh_settings';
  const defaults = {
    theme: true, skin: 'forest', tone: '', cat: true, motion: true, catX: 0.82, catSize: 1,
    bg: 'bg01', bgMode: 'fixed', clarity: 70, claritySide: 55,
    tips: true, soundVolume: 50,
  };

  const readCookie = () => {
    try {
      const hit = document.cookie.split('; ').find((c) => c.startsWith(`${COOKIE}=`));
      return hit ? JSON.parse(decodeURIComponent(hit.slice(COOKIE.length + 1))) : null;
    } catch (_) { return null; }
  };
  const writeCookie = (obj) => {
    try {
      const secure = location.protocol === 'https:' ? '; Secure' : '';
      document.cookie = `${COOKIE}=${encodeURIComponent(JSON.stringify(obj))}; Max-Age=315360000; Path=/; SameSite=Strict${secure}`;
    } catch (_) {}
  };
  const readLocal = () => {
    try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (_) { return null; }
  };

  // 两份都有时取保存时间（_t）较新的；旧版本没有 _t，当作 0
  const pick = () => {
    const c = readCookie();
    const l = readLocal();
    const ok = (o) => o && typeof o === 'object';
    if (ok(c) && ok(l)) return (c._t || 0) >= (l._t || 0) ? c : l;
    return ok(c) ? c : ok(l) ? l : {};
  };

  let value = { ...defaults, ...pick() };
  const listeners = new Set();
  const persist = () => {
    value = { ...value, _t: Date.now() };
    try { localStorage.setItem(KEY, JSON.stringify(value)); } catch (_) {}
    writeCookie(value);
  };
  persist(); // 把旧版本只存在 localStorage 里的设置也补写进 cookie

  return {
    get: (k) => value[k],
    set(k, v) {
      if (value[k] === v) return;
      value = { ...value, [k]: v };
      persist();
      listeners.forEach((fn) => { try { fn(k, v); } catch (_) {} });
    },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
})();

LXH.onReady = (fn) => {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn, { once: true });
  else fn();
};

LXH.el = (tag, attrs = {}, html = '') => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (html) node.innerHTML = html;
  return node;
};

// 动效总开关：用户关掉、系统要求减少动效、或窗口不可见时都静止。
LXH.motion = (() => {
  const mq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  const listeners = new Set();
  const allowed = () => LXH.settings.get('motion') && !(mq && mq.matches) && !document.hidden;
  const emit = () => {
    document.documentElement.classList.toggle('lxh-still', !allowed());
    listeners.forEach((fn) => { try { fn(allowed()); } catch (_) {} });
  };
  if (mq && mq.addEventListener) mq.addEventListener('change', emit);
  document.addEventListener('visibilitychange', emit);
  LXH.settings.onChange((k) => { if (k === 'motion') emit(); });
  return { allowed, onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }, refresh: emit };
})();

LXH.toast = (text, ms = 2200) => {
  let box = document.getElementById('lxh-toast');
  if (!box) {
    box = LXH.el('div', { id: 'lxh-toast', role: 'status' });
    document.body.appendChild(box);
  }
  box.textContent = text;
  box.classList.add('lxh-show');
  clearTimeout(LXH.toast._t);
  LXH.toast._t = setTimeout(() => box.classList.remove('lxh-show'), ms);
};

LXH.rand = (min, max) => min + Math.random() * (max - min);

// Antigravity 用 .dark / .theme-dark 标记深色模式，位置可能在 html 或 body 上；统一折算成 html.lxh-dark。
LXH.darkMode = (() => {
  const listeners = new Set();
  const detect = () => {
    const h = document.documentElement;
    const b = document.body;
    const has = (el) => !!el && (el.classList.contains('dark') || el.classList.contains('theme-dark'));
    if (has(h) || has(b)) return true;
    if (h.getAttribute('data-theme') === 'dark' || h.style.colorScheme === 'dark') return true;
    return false;
  };
  let current = null;
  const update = () => {
    const next = detect();
    if (next === current) return;
    current = next;
    document.documentElement.classList.toggle('lxh-dark', next);
    listeners.forEach((fn) => { try { fn(next); } catch (_) {} });
  };
  const watch = () => {
    const mo = new MutationObserver(update);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'style'] });
    if (document.body) mo.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    update();
  };
  return { watch, isDark: () => !!current, onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); } };
})();
