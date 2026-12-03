// 启动入口：只在 Antigravity 主界面里启用；挂上样式、背景舞台、小黑和右下角的爪印菜单。

// 运行状态探测：找出界面上可能表示“当前会话正在跑”的元素（只记结构：标签、class、角色、data-* 状态值、位置；不记文字）。
// 用法：agent 跑任务时复制一次诊断信息、空闲时再复制一次，对比 run: 开头的行，就能找到真机上可靠的“运行中”标记。
LXH.diagnoseRunning = () => {
  const out = [];
  const ours = (el) => !!(el && el.closest && el.closest('#lxh-menu, #lxh-cat, #lxh-heixiu, #lxh-toast, #lxh-stage'));
  const keepData = /^data-(state|status|running|loading|busy|active|selected|testid|phase|streaming|pending)$/;
  const desc = (el) => {
    if (!el || el.nodeType !== 1) return '?';
    const r = el.getBoundingClientRect();
    const cls = [...el.classList].filter((c) => !c.startsWith('lxh-')).slice(0, 8).map((c) => c.slice(0, 32)).join('.');
    const attrs = [...el.attributes]
      .filter((a) => ['role', 'aria-busy', 'aria-live', 'aria-current', 'aria-selected', 'aria-expanded'].includes(a.name) || keepData.test(a.name))
      .map((a) => `${a.name}=${(a.value || '').slice(0, 24)}`);
    const where = el.closest('.lxh-sidebar, .bg-sidebar') ? 'sidebar' : el.closest(LXH.SEL.composer) ? 'composer' : 'main';
    return `${el.tagName.toLowerCase()}${cls ? '.' + cls : ''}${attrs.length ? ' [' + attrs.join(' ') + ']' : ''} @${where} ${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)}`;
  };
  // 1) 无限循环的动画（转圈、闪烁、呼吸点）
  const seen = new Set();
  try {
    for (const a of document.getAnimations()) {
      const t = a.effect && a.effect.target;
      if (!t || ours(t) || seen.has(t)) continue;
      const timing = a.effect.getComputedTiming ? a.effect.getComputedTiming() : {};
      if (timing.iterations !== Infinity) continue;
      const r = t.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      seen.add(t);
      out.push(`run: anim ${a.animationName || a.constructor.name} on ${desc(t)} parent ${desc(t.parentElement)}`);
      if (seen.size >= 25) break;
    }
  } catch (_) {}
  // 2) 语义上的忙碌 / 进度标记
  for (const el of document.querySelectorAll('[aria-busy="true"], [role="progressbar"], [role="status"], [data-state="running"], [data-status], [data-streaming], [data-loading="true"]')) {
    if (!ours(el)) out.push(`run: mark ${desc(el)}`);
  }
  // 3) 类名里带 spin / loading / shimmer / pulse / animate 的元素
  let n = 0;
  for (const el of document.querySelectorAll('[class*="spin"], [class*="loading"], [class*="shimmer"], [class*="pulse"], [class*="animate-"], [class*="running"], [class*="thinking"]')) {
    if (ours(el) || !el.getBoundingClientRect().width) continue;
    out.push(`run: class ${desc(el)}`);
    if (++n >= 25) break;
  }
  // 4) 侧栏当前会话这一行的内部结构（运行中的绿点 / 转圈通常在这里）
  const active = document.querySelector('.lxh-side-active, [data-testid="conversation-row-sidebar"][data-selected="true"]');
  if (active) {
    out.push(`run: active-row ${desc(active)}`);
    const walk = (el, depth) => {
      for (const c of el.children) {
        out.push(`run: ${'  '.repeat(depth)}${desc(c)}`);
        if (depth < 4) walk(c, depth + 1);
      }
    };
    walk(active, 1);
  } else out.push('run: active-row not-found');
  // 5) 输入框里的按钮
  const comp = document.querySelector(LXH.SEL.composer);
  if (comp) for (const b of comp.querySelectorAll('button, [role="button"]')) out.push(`run: composer-btn ${desc(b)}`);
  return out;
};

LXH.diagnose = () => {
  // 只收集结构信息（标签、class、data-testid 等属性名、尺寸、背景色），不收集任何文字内容。
  const lines = [];
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const html = document.documentElement;
  lines.push(`luoxiaohei-theme ${LXH.version} (built ${LXH.builtAt})`);
  lines.push(`viewport ${vw}x${vh} dpr=${window.devicePixelRatio} ua=${navigator.userAgent.replace(/\s+/g, ' ').slice(0, 160)}`);
  lines.push(`html.class="${html.className}" body.class="${document.body.className}"`);
  try { lines.push(...LXH.diagnoseRunning()); } catch (e) { lines.push(`run: probe-failed ${e && e.message}`); }
  lines.push(`skin ${LXH.currentSkin().id} · skins ${(LXH.skins || []).map((k) => k.id).join(',')}`);
  for (const [name, sel] of Object.entries(LXH.SEL)) {
    if (typeof sel !== 'string') continue; // approvalText 是正则，不是选择器
    const hits = document.querySelectorAll(sel);
    const first = hits[0] ? hits[0].getBoundingClientRect() : null;
    lines.push(`probe ${name}: ${hits.length}${first ? ` first=${Math.round(first.x)},${Math.round(first.y)} ${Math.round(first.width)}x${Math.round(first.height)}` : ''}`);
  }
  if (LXH.agent) lines.push('agent ' + JSON.stringify(LXH.agent.probe()));
  if (LXH.sidebar) {
    const sb = LXH.sidebar.element;
    const rows = sb ? sb.querySelectorAll('.lxh-side-row').length : 0;
    const act = sb ? sb.querySelectorAll('.lxh-side-active').length : 0;
    lines.push(`sidebar ${sb ? `${sb.tagName.toLowerCase()}.${[...sb.classList].slice(0, 6).join('.')}` : 'not-found'} rows=${rows} active=${act}`);
  }
  const dialogs = [...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')].map((d) => `${d.getAttribute('aria-modal') || '-'}/${d.getAttribute('data-state') || '-'}`);
  lines.push(`dialogs ${dialogs.length} ${dialogs.join(' ')}`);
  const rootStyle = getComputedStyle(html);
  const tokens = ['--background', '--content', '--shell', '--sidebar', '--card', '--glass', '--primary', '--foreground', '--border'];
  lines.push('tokens ' + tokens.map((t) => `${t}=${rootStyle.getPropertyValue(t).trim()}`).join(' '));

  const keepAttr = (a) => a.name === 'id' || a.name === 'role' || a.name === 'data-testid' || a.name === 'data-slot' ||
    a.name === 'data-state' || a.name === 'data-panel' || a.name === 'data-panel-id' || a.name === 'data-lexical-editor';
  const walk = (node, depth) => {
    if (lines.length > 1600 || depth > 26) return;
    for (const child of node.children) {
      if (child.id && child.id.startsWith('lxh-')) continue;
      const r = child.getBoundingClientRect();
      const big = r.width >= 32 && r.height >= 16;
      if (big) {
        const st = getComputedStyle(child);
        const cls = [...child.classList].slice(0, 8).map((c) => c.slice(0, 40)).join('.');
        const attrs = [...child.attributes].filter(keepAttr).map((a) => `${a.name}=${(a.value || '').slice(0, 48)}`);
        const otherData = [...child.attributes].filter((a) => a.name.startsWith('data-') && !keepAttr(a)).map((a) => a.name);
        const bg = st.backgroundColor && st.backgroundColor !== 'rgba(0, 0, 0, 0)' ? ` bg=${st.backgroundColor}` : '';
        const pos = st.position === 'fixed' || st.position === 'absolute' ? ` ${st.position}` : '';
        const filt = st.backdropFilter && st.backdropFilter !== 'none' ? ' blur' : '';
        lines.push(`${'  '.repeat(depth)}${child.tagName.toLowerCase()}${cls ? '.' + cls : ''}${attrs.length ? ' [' + attrs.join(' ') + ']' : ''}${otherData.length ? ' {' + otherData.slice(0, 6).join(' ') + '}' : ''} ${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)}${bg}${pos}${filt}`);
      }
      // 只往下钻足够大的容器；小元素（按钮、文字）不展开。
      if (big && r.width * r.height > 2000) walk(child, depth + 1);
    }
  };
  walk(document.body, 0);
  return lines.join('\n');
};

LXH.copyText = async (text) => {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (_) {
    const ta = LXH.el('textarea', { style: 'position:fixed;left:-9999px;top:0' });
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (_) {}
    ta.remove();
    return ok;
  }
};

LXH.mountMenu = () => {
  if (document.getElementById('lxh-menu')) return;
  const PAW = '<svg viewBox="0 0 32 32" aria-hidden="true"><g fill="currentColor"><ellipse cx="16" cy="21" rx="7" ry="6"/><ellipse cx="7.5" cy="13" rx="3" ry="3.8"/><ellipse cx="13" cy="8.5" rx="3" ry="3.8"/><ellipse cx="19" cy="8.5" rx="3" ry="3.8"/><ellipse cx="24.5" cy="13" rx="3" ry="3.8"/></g></svg>';
  const root = LXH.el('div', { id: 'lxh-menu' });
  root.innerHTML = `
    <button type="button" class="lxh-paw" aria-haspopup="true" aria-expanded="false" title="罗小黑主题">${PAW}</button>
    <div class="lxh-panel" role="menu" hidden>
      <div class="lxh-panel-title">罗小黑主题</div>
      <label class="lxh-row"><input type="checkbox" data-k="theme"> 主题皮肤</label>
      <button type="button" class="lxh-row lxh-skinnext">风格：<span class="lxh-v-skin"></span></button>
      <button type="button" class="lxh-row lxh-tonenext lxh-needs-tones">色调：<span class="lxh-v-tone"></span></button>
      <label class="lxh-row"><input type="checkbox" data-k="cat"> 小黑</label>
      <label class="lxh-row"><input type="checkbox" data-k="motion"> 动效</label>
      <div class="lxh-sep lxh-needs-stage">背景</div>
      <label class="lxh-row lxh-range lxh-needs-stage">对话区清晰度 <input type="range" min="0" max="100" step="5" data-r="clarity"></label>
      <label class="lxh-row lxh-range lxh-needs-stage">侧栏清晰度 <input type="range" min="0" max="100" step="5" data-r="claritySide"></label>
      <div class="lxh-sep">小黑</div>
      <button type="button" class="lxh-row lxh-size">大小：<span class="lxh-v-size"></span></button>
      <label class="lxh-row"><input type="checkbox" data-k="tips"> 情境台词</label>
      <label class="lxh-row lxh-range">猫叫音量 <input type="range" min="0" max="100" step="5" data-r="soundVolume"><span class="lxh-v-vol"></span></label>
      <div class="lxh-panel-foot">v${LXH.version} · Ctrl+Alt+L 开关主题</div>
    </div>`;
  document.body.appendChild(root);
  const paw = root.querySelector('.lxh-paw');
  const panel = root.querySelector('.lxh-panel');
  const SIZE_NAMES = ['小', '中', '大'];
  const sync = () => {
    root.querySelectorAll('input[data-k]').forEach((i) => { i.checked = !!LXH.settings.get(i.dataset.k); });
    root.querySelectorAll('input[data-r]').forEach((i) => { i.value = String(LXH.settings.get(i.dataset.r)); });
    root.querySelector('.lxh-v-skin').textContent = LXH.currentSkin().name;
    root.querySelector('.lxh-v-vol').textContent = `${LXH.sound.volume()}%`;
    const tone = LXH.currentTone();
    root.querySelector('.lxh-v-tone').textContent = tone ? tone.name : '';
    root.querySelector('.lxh-v-size').textContent = SIZE_NAMES[Number(LXH.settings.get('catSize'))] || '中';
  };
  const close = () => { panel.hidden = true; paw.setAttribute('aria-expanded', 'false'); };
  paw.addEventListener('click', (e) => {
    e.stopPropagation();
    panel.hidden = !panel.hidden;
    paw.setAttribute('aria-expanded', String(!panel.hidden));
    sync();
  });
  root.querySelectorAll('input[data-k]').forEach((i) => i.addEventListener('change', () => {
    LXH.settings.set(i.dataset.k, i.checked);
  }));
  root.querySelectorAll('input[data-r]').forEach((i) => i.addEventListener('input', () => {
    LXH.settings.set(i.dataset.r, Number(i.value));
    if (i.dataset.r === 'soundVolume') root.querySelector('.lxh-v-vol').textContent = `${LXH.sound.volume()}%`;
  }));
  // 松手时按新音量试听一声
  root.querySelector('input[data-r="soundVolume"]').addEventListener('change', () => LXH.sound.event('click_pet', { ignoreCooldown: true }));
  root.querySelector('.lxh-skinnext').addEventListener('click', () => {
    const list = LXH.skins || [];
    const i = list.findIndex((k) => k.id === LXH.currentSkin().id);
    if (list.length) LXH.settings.set('skin', list[(i + 1) % list.length].id);
    sync();
  });
  root.querySelector('.lxh-tonenext').addEventListener('click', () => {
    const tones = LXH.currentSkin().tones || [];
    const cur = LXH.currentTone();
    const i = tones.findIndex((t) => cur && t.id === cur.id);
    if (tones.length) LXH.settings.set('tone', tones[(i + 1) % tones.length].id);
    sync();
  });
  root.querySelector('.lxh-size').addEventListener('click', () => {
    LXH.settings.set('catSize', (Number(LXH.settings.get('catSize')) + 1) % SIZE_NAMES.length || 0);
    sync();
  });
  document.addEventListener('click', (e) => { if (!root.contains(e.target)) close(); });
  sync();
};

// 当前风格：设置里存的 id 不存在（比如删掉了某个风格）时退回第一个
LXH.currentSkin = () => {
  const list = LXH.skins || [];
  return list.find((k) => k.id === LXH.settings.get('skin')) || list[0] || { id: 'forest', name: '绿荫小溪', stage: true };
};

// 当前色调：只对带 tones 的风格有意义；设置里的色调不属于当前风格时用它的第一个
LXH.currentTone = () => {
  const tones = LXH.currentSkin().tones || [];
  return tones.find((t) => t.id === LXH.settings.get('tone')) || tones[0] || null;
};

LXH.applySettings = () => {
  const cl = document.documentElement.classList;
  cl.toggle('lxh-on', !!LXH.settings.get('theme'));
  const skin = LXH.currentSkin();
  for (const k of LXH.skins || []) cl.toggle(`lxh-skin-${k.id}`, k.id === skin.id);
  cl.toggle('lxh-has-stage', !!skin.stage); // 没有背景舞台的风格：隐藏背景层和菜单里的背景设置
  const tone = LXH.currentTone();
  for (const k of LXH.skins || []) for (const t of k.tones || []) cl.toggle(`lxh-tone-${t.id}`, !!tone && tone.id === t.id);
  cl.toggle('lxh-has-tones', !!tone);
  cl.toggle('lxh-cat-off', !LXH.settings.get('cat'));
  // 清晰度 0~100 → 面板不透明度系数 1~0.1（越清晰，界面遮罩越薄）；对话区和侧栏分开调
  const factor = (k) => (1 - Math.min(100, Math.max(0, Number(LXH.settings.get(k)) || 0)) * 0.009).toFixed(3);
  document.documentElement.style.setProperty('--lxh-k', factor('clarity'));
  document.documentElement.style.setProperty('--lxh-ks', factor('claritySide'));
  LXH.motion.refresh();
};

LXH.boot = () => {
  if (LXH.booted) return;
  LXH.booted = true;
  const style = LXH.el('style', { id: 'lxh-style' });
  style.textContent = LXH.css;
  (document.head || document.documentElement).appendChild(style);
  LXH.darkMode.watch();
  LXH.applySettings();
  LXH.settings.onChange(LXH.applySettings);
  document.addEventListener('keydown', async (e) => {
    // 开发者用的隐藏快捷键：Ctrl+Alt+Shift+D 复制诊断信息（菜单里不显示，普通用户看不到）
    if (e.ctrlKey && e.altKey && e.shiftKey && (e.key === 'd' || e.key === 'D')) {
      e.preventDefault();
      const ok = await LXH.copyText(LXH.diagnose());
      LXH.toast(ok ? '诊断信息已复制（不含对话内容）' : '复制失败，请重试');
      return;
    }
    if (e.ctrlKey && e.altKey && (e.key === 'l' || e.key === 'L')) {
      LXH.settings.set('theme', !LXH.settings.get('theme'));
      LXH.sound.event(LXH.settings.get('theme') ? 'theme_enable' : 'theme_disable', { ignoreCooldown: true });
      LXH.toast(LXH.settings.get('theme') ? `罗小黑主题：开（${LXH.currentSkin().name}）` : '罗小黑主题：关（原版）');
    }
  });
  LXH.mountMenu();
  if (LXH.stage) LXH.stage.mount();
  if (LXH.sidebar) LXH.sidebar.start();
  if (LXH.cat) LXH.cat.mount();
  if (LXH.agent) LXH.agent.start();
  if (LXH.tips) LXH.tips.start();
};

// 只在顶层窗口、且确认是 Antigravity 主界面时启动（登录页、弹窗等其他页面不动）。
// preview/cat-lab.html 只借素材不启动：设置 __LXH_NO_BOOT__ 后把素材挂到 window 上。
if (window.__LXH_NO_BOOT__) window.__LXH_SPRITES__ = LXH.sprites;
LXH.onReady(() => {
  if (window.top !== window || window.__LXH_NO_BOOT__) return;
  const isApp = () => document.querySelector(`${LXH.SEL.appRoot}, ${LXH.SEL.composer}, ${LXH.SEL.editor}`);
  if (isApp()) return LXH.boot();
  let tries = 0;
  const timer = setInterval(() => {
    tries += 1;
    if (isApp()) { clearInterval(timer); LXH.boot(); }
    else if (tries > 240) clearInterval(timer); // 最多等 2 分钟
  }, 500);
});
