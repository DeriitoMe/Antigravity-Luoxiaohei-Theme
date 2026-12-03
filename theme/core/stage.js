// 背景舞台：可切换的背景图 + 阅读纱 + 落叶 + 萤火。
//   背景列表由 build.py 生成（LXH.backgrounds）：内置 bg01 森林乐队、bg02 竹林溪流，加上 assets/backgrounds/custom/ 里的图。
//   flat=true 的背景（TV 平涂风）不加任何光效、柔光或渐变遮罩，html 上挂 lxh-flat，面板改用更实的纯色（见 tokens.css）。
//   切换方式（bgMode）：fixed 固定 / rotate 每 30 分钟轮换 / random 每次启动随机。
//   晚上 20:00 ~ 次日 6:00 挂 lxh-night：浅色界面下也会有萤火。

LXH.stage = (() => {
  const ROTATE_MS = 30 * 60 * 1000;
  const MODES = [
    { key: 'fixed', name: '固定' },
    { key: 'rotate', name: '每 30 分钟轮换' },
    { key: 'random', name: '每次启动随机' },
  ];
  const LEAF_COLORS = ['#7fae5a', '#9cc46b', '#6b9a4c', '#b8cf74', '#8db86a'];
  const leafSvg = (color) => `<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 1.5 C15.5 5 16.5 12 10 18.5 C3.5 12 4.5 5 10 1.5 Z" fill="${color}"/><path d="M10 3.5 L10 17" stroke="rgba(40,70,30,0.35)" stroke-width="0.9"/></svg>`;

  let root = null;
  let rotateTimer = 0;
  const list = () => (Array.isArray(LXH.backgrounds) ? LXH.backgrounds : []);

  const current = () => {
    const all = list();
    return all.find((b) => b.key === LXH.settings.get('bg')) || all[0] || null;
  };

  const applyImage = () => {
    if (!root) return;
    const bg = root.querySelector('.lxh-bg');
    const info = current();
    const cl = document.documentElement.classList;
    for (const b of list()) if (/^[\w-]+$/.test(b.key)) cl.toggle(`lxh-bg-${b.key}`, !!info && info.key === b.key);
    cl.toggle('lxh-flat', !!info && !!info.flat);
    bg.classList.toggle('lxh-placeholder', !info);
    bg.style.backgroundImage = info ? `url("${info.url}")` : '';
  };

  const step = (dir = 1) => {
    const all = list();
    if (all.length < 2) return current();
    const i = all.findIndex((b) => b.key === (current() || {}).key);
    const n = all[(i + dir + all.length) % all.length];
    LXH.settings.set('bg', n.key);
    return n;
  };

  const randomOther = () => {
    const all = list();
    if (all.length < 2) return;
    const cur = (current() || {}).key;
    const others = all.filter((b) => b.key !== cur);
    LXH.settings.set('bg', others[Math.floor(Math.random() * others.length)].key);
  };

  const applyMode = () => {
    clearInterval(rotateTimer);
    if (LXH.settings.get('bgMode') === 'rotate') rotateTimer = setInterval(() => step(1), ROTATE_MS);
  };

  const updateNight = () => {
    const h = new Date().getHours();
    document.documentElement.classList.toggle('lxh-night', h >= 20 || h < 6);
  };

  const buildLeaves = (n) => {
    let html = '';
    for (let i = 0; i < n; i += 1) {
      const dur = LXH.rand(16, 28).toFixed(1);
      html += `<div class="lxh-leaf" style="left:${LXH.rand(2, 98).toFixed(1)}vw;--dur:${dur}s;--delay:-${LXH.rand(0, dur).toFixed(1)}s;--drift:${LXH.rand(-120, 60).toFixed(0)}px;--spin:${LXH.rand(240, 620).toFixed(0)}deg;width:${LXH.rand(11, 21).toFixed(0)}px;height:auto;aspect-ratio:1">${leafSvg(LEAF_COLORS[i % LEAF_COLORS.length])}</div>`;
    }
    return `<div class="lxh-leaves">${html}</div>`;
  };

  const buildFlies = (n) => {
    let html = '';
    for (let i = 0; i < n; i += 1) {
      html += `<div class="lxh-fly" style="left:${LXH.rand(3, 97).toFixed(1)}%;top:${LXH.rand(35, 95).toFixed(1)}%;--dur:${LXH.rand(9, 18).toFixed(1)}s;--delay:-${LXH.rand(0, 9).toFixed(1)}s;--dx:${LXH.rand(-70, 70).toFixed(0)}px;--dy:${LXH.rand(-60, 30).toFixed(0)}px"></div>`;
    }
    return `<div class="lxh-flies">${html}</div>`;
  };

  const mount = () => {
    if (root) return;
    if (LXH.settings.get('bgMode') === 'random') randomOther();
    root = LXH.el('div', { id: 'lxh-stage', 'aria-hidden': 'true' });
    root.innerHTML = `<div class="lxh-bg"></div><div class="lxh-veil"></div>${buildLeaves(8)}${buildFlies(16)}`;
    document.body.insertBefore(root, document.body.firstChild);
    applyImage();
    applyMode();
    updateNight();
    setInterval(updateNight, 5 * 60 * 1000);
    LXH.settings.onChange((k) => {
      if (k === 'bg') applyImage();
      if (k === 'bgMode') applyMode();
    });
  };

  const nextMode = () => {
    const i = MODES.findIndex((m) => m.key === LXH.settings.get('bgMode'));
    const n = MODES[(i + 1) % MODES.length];
    LXH.settings.set('bgMode', n.key);
    return n;
  };
  const mode = () => MODES.find((m) => m.key === LXH.settings.get('bgMode')) || MODES[0];

  return { mount, next: () => step(1), current, nextMode, mode, list };
})();
