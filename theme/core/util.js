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

LXH.settings = (() => {
  const KEY = 'lxh:settings';
  const defaults = {
    theme: true, skin: 'forest', tone: '', cat: true, motion: true, catX: 0.82, catSize: 1,
    bg: 'bg01', bgMode: 'fixed', clarity: 70, claritySide: 55,
    tips: true, soundMode: 'soft',
  };
  let value = { ...defaults };
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
    if (saved && typeof saved === 'object') value = { ...defaults, ...saved };
  } catch (_) {}
  const listeners = new Set();
  return {
    get: (k) => value[k],
    set(k, v) {
      if (value[k] === v) return;
      value = { ...value, [k]: v };
      try { localStorage.setItem(KEY, JSON.stringify(value)); } catch (_) {}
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
