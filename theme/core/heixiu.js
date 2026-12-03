// 嘿咻监工（交接包 heixiu_assets/ + pet_modules/xiaohei_pet_audio_heixiu.js 的行为，移植到本项目的架构里）：
//   agent 开始运行 → 小黑甩尾（cat.js 播 toss_tail）→ 嘿咻沿抛物线翻滚飞出，落在输入框上沿、小黑左边一段距离 →
//   落地 Q 弹一下，换成严肃半眯眼的监工动画，一直盯到 agent 跑完；
//   等你确认时嘿咻跳一下、头上标“等你确认？”；跑完换开心摇晃，再翻滚飞回小黑身上消失；出错直接飞回。
//   点监工嘿咻：吓一跳蹦一下，标“喵！别戳监工”，配一声升调小奶音。
// 位置都记成“相对输入框左上角”的坐标，输入框移动、窗口缩放时跟着走。素材只做了去白边和裁边，不重画。

LXH.heixiu = (() => {
  const SP = LXH.sprites || {};
  const H_AIR = 24; // 空中翻滚时的显示高度（px）
  const H_WATCH = 36; // 落地监工
  const H_HAPPY = 32; // 收工开心
  const SINK = 3;

  let el = null;
  let img = null;
  let tag = null;
  let state = null; // null | 'fly' | 'watch' | 'happy'
  let pos = { dx: 0, dy: 0 }; // 嘿咻底边中点，相对输入框左上角
  let height = H_WATCH;
  let raf = 0;
  let tagTimer = 0;
  let follow = 0;
  let pendingRecall = 0;

  const has = (k) => !!SP[k];
  const anchor = () => (LXH.cat && LXH.cat.anchor ? LXH.cat.anchor() : null);

  const ensure = () => {
    if (el) return;
    el = LXH.el('div', { id: 'lxh-heixiu', class: 'lxh-heixiu', title: '监工嘿咻（点我吓一跳）' });
    el.innerHTML = '<span class="lxh-heixiu-tag">监工中</span><img alt="" draggable="false">';
    img = el.querySelector('img');
    tag = el.querySelector('.lxh-heixiu-tag');
    el.addEventListener('click', (e) => { e.stopPropagation(); onClick(); });
    document.body.appendChild(el);
  };

  const setSprite = (key, h) => {
    if (!img || !has(key)) return;
    const sp = SP[key];
    const url = LXH.motion.allowed() ? sp.anim : sp.still;
    if (img.getAttribute('src') !== url) img.src = url;
    height = h;
    img.style.height = `${h}px`;
    img.style.width = `${Math.round((sp.w / sp.h) * h)}px`;
  };

  const render = () => {
    if (!el || !state) return;
    const a = anchor();
    el.classList.toggle('lxh-hidden', !a);
    if (!a) return;
    const w = img.offsetWidth || height;
    const left = a.box.left + pos.dx - w / 2;
    const top = a.box.top + pos.dy - height;
    el.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
  };

  // 小黑身上的出发 / 回收点：小黑图片中间偏上
  const catPoint = (a) => ({ dx: a.cat.left + a.cat.width * 0.55 - a.box.left, dy: a.cat.top + a.cat.height * 0.45 - a.box.top });

  // 落点：小黑左边 20% 输入框宽（96~165px），夹在输入框范围内；小黑太靠左时落在右边
  const landing = (a) => {
    const off = Math.min(165, Math.max(96, Math.round(a.box.width * 0.2)));
    const catCx = a.cat.left + a.cat.width / 2 - a.box.left;
    let dx = catCx - off - a.cat.width / 2;
    if (dx < 30) dx = catCx + a.cat.width / 2 + off;
    return { dx: Math.min(a.box.width - 30, Math.max(30, dx)), dy: SINK };
  };

  const arc = (from, to, lift, ms, done) => {
    cancelAnimationFrame(raf);
    if (!LXH.motion.allowed()) { pos = { ...to }; render(); done(); return; }
    const t0 = performance.now();
    const step = (now) => {
      const r = Math.min(1, (now - t0) / ms);
      const t = 1 - (1 - r) * (1 - r); // 水平方向先快后慢
      pos = { dx: from.dx + (to.dx - from.dx) * t, dy: from.dy + (to.dy - from.dy) * r - 4 * lift * r * (1 - r) };
      render();
      if (r < 1) raf = requestAnimationFrame(step); else { raf = 0; done(); }
    };
    raf = requestAnimationFrame(step);
  };

  const pulse = (cls) => {
    if (!el) return;
    el.classList.remove('lxh-heixiu-land', 'lxh-heixiu-hop');
    void el.offsetWidth;
    el.classList.add(cls);
  };

  const showTag = (text, ms) => {
    if (!tag) return;
    clearTimeout(tagTimer);
    tag.textContent = text;
    el.classList.add('lxh-show-tag');
    if (ms) tagTimer = setTimeout(() => { if (el) { el.classList.remove('lxh-show-tag'); tag.textContent = '监工中'; } }, ms);
  };

  const hideTag = () => {
    clearTimeout(tagTimer);
    if (el) el.classList.remove('lxh-show-tag');
    if (tag) tag.textContent = '监工中';
  };

  const startFollow = () => {
    clearInterval(follow);
    follow = setInterval(() => { if (!raf) render(); }, 250);
  };

  const finish = () => {
    clearInterval(follow);
    state = null;
    if (el) { el.classList.add('lxh-gone'); hideTag(); }
  };

  // 小黑甩尾大约 105ms 后离手
  const launch = () => {
    if (!has('heixiu_spin') || !has('heixiu_watch')) return;
    clearTimeout(pendingRecall);
    const a = anchor();
    if (!a) return;
    ensure();
    el.classList.remove('lxh-gone', 'lxh-heixiu-land', 'lxh-heixiu-hop');
    hideTag();
    state = 'fly';
    setSprite('heixiu_spin', H_AIR);
    const from = catPoint(a);
    pos = { ...from };
    render();
    startFollow();
    arc(from, landing(a), 68, 460, () => {
      if (state !== 'fly') return;
      state = 'watch';
      setSprite('heixiu_watch', H_WATCH);
      render();
      pulse('lxh-heixiu-land');
    });
  };

  const recall = () => {
    if (!state) return;
    const a = anchor();
    if (!a) { finish(); return; }
    state = 'fly';
    hideTag();
    setSprite('heixiu_spin', H_AIR);
    arc({ ...pos }, catPoint(a), 46, 360, finish);
  };

  // 等你确认：蹦一下 + 头顶标签常驻，确认后收起
  const alert = (text) => {
    if (state !== 'watch') return;
    showTag(text);
    pulse('lxh-heixiu-hop');
  };

  // 收工：开心摇晃两下，再飞回小黑
  const celebrate = () => {
    if (!state) return;
    if (state === 'fly') { recall(); return; }
    state = 'happy';
    setSprite('heixiu_happy', H_HAPPY);
    render();
    showTag('收工！', 900);
    clearTimeout(pendingRecall);
    pendingRecall = setTimeout(recall, 650);
  };

  function onClick() {
    if (state !== 'watch' && state !== 'happy') return;
    LXH.sound.event('click_heixiu');
    pulse('lxh-heixiu-hop');
    showTag('喵！别戳监工', 1200);
  }

  window.addEventListener('resize', () => render(), { passive: true });
  LXH.motion.onChange(() => {
    if (state === 'watch') setSprite('heixiu_watch', H_WATCH);
    else if (state === 'happy') setSprite('heixiu_happy', H_HAPPY);
  });

  return { launch, recall, alert, hideTag, celebrate, get state() { return state; } };
})();
