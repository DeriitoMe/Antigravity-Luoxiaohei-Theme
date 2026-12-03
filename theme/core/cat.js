// 猫形态小黑：直接播放交接包里的原素材动画（tools/prepare_assets.py 只做了去白边和裁边），不做任何重画。
// 所有动作统一以图片底边为“脚底线”，贴在输入框上沿；切换动作时以底边中点为锚，不会上下跳。
//
// 状态：
//   常驻姿势（base）：rest 趴着甩尾 / watch 你打字时趴着盯看 / nap 久不操作坐着打盹（呼噜声）/
//                     busy agent 运行时：甩尾丢出嘿咻去监工（heixiu.js），本体趴着发呆摸鱼；跑超过 5 分钟就打盹
//   临时动作（act）：打招呼、被点击、被拖动、散步、奔跑、理毛、彩蛋……播完回到常驻姿势
//   agent 事件（来自 agent.js 的 LXH.bus）：等你确认时摇头 + 疑问喵、出错时摇头 + 委屈喵、跑完开心眯眼笑 + 收工喵。
//   猫叫走 LXH.sound（tips.js），台词由 tips.js 负责，这里只提供 say()。
//   互动：单击戳一下（戳猫喵）、2.4 秒内连点 5 下弹吉他（话痨连喵）、长按轻抚（撒娇喵）、拖动（拎起喵）。

LXH.cat = (() => {
  const SP = LXH.sprites || {};
  const SINK = 4; // 往输入框边框里压一点，看起来是“趴在上面”
  const NAP_AFTER = 3 * 60 * 1000; // 多久没打字就坐着打盹
  const SIZES = [0.8, 1, 1.25];

  const BASE_SPRITE = { rest: 'lie_tail', watch: 'lie_daze', nap: 'nap_sit' };
  const BUSY_SPRITE = 'lie_daze'; // agent 运行时：嘿咻去监工，本体趴着发呆
  const CLICK = ['wand', 'bat', 'happy'];
  const CLICK_LINES = ['喵~', '喵！', '喵呜', '咕噜咕噜…'];
  // 空闲小动作：[动作, 权重]。walk / run 会沿输入框上沿移动到别处。
  const IDLE = [
    ['walk', 4], ['run', 1], ['groom', 2], ['poke', 1], ['wand', 1], ['bat', 1], ['wave', 0.5],
    ['surf', 1], ['melon', 0.4], ['burger', 0.4], ['guitar', 0.4], ['coins', 0.4], ['shake', 0.4],
  ];

  let root = null;
  let img = null;
  let composer = null;
  let ro = null;
  let base = 'rest';
  let act = null; // { name, sprite, timer }
  let shown = null; // 当前显示的 sprite 键名
  let showToken = 0;
  let flip = false;
  let running = false;
  let longRun = false;
  let sticky = false;
  let typingUntil = 0;
  let lastInput = Date.now();
  let clicks = [];
  let idleTimer = 0;
  let move = 0; // requestAnimationFrame id
  let drag = null;
  let x = Number(LXH.settings.get('catX')) || 0.82;
  let dispW = 64;
  let dispH = 64;

  const has = (k) => !!SP[k];
  const sizeMul = () => SIZES[Number(LXH.settings.get('catSize'))] || 1;
  const loopMs = (k) => (SP[k] && SP[k].loopMs) || 1000;
  // 临时动作的时长：至少放完 n 遍，并限制在 lo~hi 之间
  const spanFor = (k, n = 2, lo = 1800, hi = 6500) => Math.min(hi, Math.max(lo, loopMs(k) * n));

  // 输入框可能是“外框（含 本机 / 文件夹 / 分支 工具条）+ 内层输入卡片”两层：
  // 在所有候选里取最靠上的那个，小黑趴在最外沿，不挡工具条按钮。
  const findComposer = () => {
    let best = null;
    let bestTop = Infinity;
    for (const el of document.querySelectorAll(LXH.SEL.composer)) {
      const r = el.getBoundingClientRect();
      if (r.width > 200 && r.height > 30 && r.top < bestTop) { best = el; bestTop = r.top; }
    }
    return best;
  };

  // ---------------------------------------------------------------- 显示

  const place = () => {
    if (!root) return;
    if (!composer || !composer.isConnected) {
      composer = findComposer();
      if (ro) { ro.disconnect(); if (composer) ro.observe(composer); }
    }
    const r = composer ? composer.getBoundingClientRect() : null;
    const visible = !!r && r.width > 200 && r.bottom > 0 && r.top < window.innerHeight;
    root.classList.toggle('lxh-hidden', !visible);
    if (!visible) return;
    const cx = r.left + x * r.width;
    const left = Math.min(Math.max(cx - dispW / 2, r.left - 6), r.right - dispW + 6);
    root.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(r.top - dispH + SINK)}px, 0)`;
  };

  // 先在后台解码好再换图，避免切换动作时闪一下空白。
  const decoded = new Set();
  const show = (key) => {
    if (!img || !has(key)) return;
    const still = !LXH.motion.allowed();
    const sp = SP[key];
    const url = still ? sp.still : sp.anim;
    const token = ++showToken;
    const apply = () => {
      if (token !== showToken || !img) return;
      shown = key;
      dispW = Math.round(sp.w * sp.scale * sizeMul());
      dispH = Math.round(sp.h * sp.scale * sizeMul());
      root.style.width = `${dispW}px`;
      root.style.height = `${dispH}px`;
      if (img.getAttribute('src') !== url) img.src = url;
      root.dataset.sprite = key;
      place();
    };
    if (decoded.has(url)) return apply();
    const pre = new Image();
    pre.src = url;
    const done = () => { decoded.add(url); apply(); };
    if (pre.decode) pre.decode().then(done, done); else pre.onload = done;
    // 窗口最小化 / 在后台时 Chromium 可能迟迟不解码：最多等 400ms，之后直接换图
    setTimeout(apply, 400);
  };

  const setFlip = (v) => {
    flip = v;
    if (root) root.classList.toggle('lxh-flip', v);
  };

  // 原图朝左/朝右的动作，按移动方向决定是否镜像
  const faceToward = (key, goingRight) => {
    const faces = SP[key] && SP[key].faces;
    if (faces === 'left') setFlip(goingRight);
    else if (faces === 'right') setFlip(!goingRight);
    else setFlip(false);
  };

  const computeBase = () => {
    if (running) return 'busy';
    if (Date.now() < typingUntil) return 'watch';
    if (Date.now() - lastInput > NAP_AFTER) return 'nap';
    return 'rest';
  };

  const baseSprite = () => {
    if (base !== 'busy') return BASE_SPRITE[base];
    return longRun ? 'nap_sit' : BUSY_SPRITE;
  };

  const render = () => {
    if (act) return show(act.sprite);
    setFlip(false);
    show(baseSprite());
  };

  const updateBase = () => {
    const next = computeBase();
    if (next === base) return;
    base = next;
    if (base === 'nap') LXH.sound.action('nap_sit', { force: true, ignoreCooldown: true }); // 刚打盹时轻轻一声哈欠呼噜
    if (!act) render();
  };

  // ---------------------------------------------------------------- 动作

  const stopMove = () => { cancelAnimationFrame(move); move = 0; };

  const endAct = () => {
    if (!act) return;
    clearTimeout(act.timer);
    act = null;
    stopMove();
    render();
  };

  // opts.sound === false：这个动作的声音由调用方用事件音效播放，不再按动作映射表出声
  const play = (sprite, ms, after, opts = {}) => {
    if (!has(sprite)) { if (after) after(); return; }
    if (act) clearTimeout(act.timer);
    stopMove();
    act = { name: sprite, sprite };
    setFlip(false);
    show(sprite);
    if (opts.sound !== false) LXH.sound.action(sprite);
    act.timer = setTimeout(() => { act = null; render(); if (after) after(); }, ms);
  };

  // 沿输入框上沿移动到 target（0~1），速度 px/s
  const travel = (sprite, target, speed, done) => {
    target = Math.min(0.92, Math.max(0.08, target));
    const r = composer && composer.getBoundingClientRect();
    const fallback = sprite === 'run' ? 'walk' : 'run';
    if (!has(sprite)) sprite = fallback;
    if (!r || !has(sprite) || !LXH.motion.allowed()) { if (done) done(); return; }
    const distPx = Math.abs(target - x) * r.width;
    if (distPx < 16) { if (done) done(); return; }
    if (act) clearTimeout(act.timer);
    stopMove();
    act = { name: 'travel', sprite };
    faceToward(sprite, target > x);
    show(sprite);
    LXH.sound.action(sprite);
    const from = x;
    const dur = (distPx / speed) * 1000;
    const t0 = performance.now();
    const step = (now) => {
      if (!act || act.name !== 'travel') return;
      const t = Math.min(1, (now - t0) / dur);
      x = from + (target - from) * t;
      place();
      if (t < 1) { move = requestAnimationFrame(step); return; }
      move = 0;
      act = null;
      LXH.settings.set('catX', Number(x.toFixed(3)));
      render();
      if (done) done();
    };
    move = requestAnimationFrame(step);
  };

  // say(text, 毫秒) 或 say(text, { ms, sticky, force })。
  // sticky 的气泡一直留着，直到 unsay()；有 sticky 气泡时普通台词不会把它顶掉（除非 force）。
  const say = (text, opts = {}) => {
    if (!root) return false;
    const o = typeof opts === 'number' ? { ms: opts } : opts;
    if (sticky && !o.force && !o.sticky) return false;
    const bubble = root.querySelector('.lxh-bubble');
    bubble.textContent = text;
    bubble.classList.remove('lxh-show');
    void bubble.offsetWidth; // 重新触发动画
    bubble.classList.add('lxh-show');
    bubble.classList.toggle('lxh-sticky', !!o.sticky);
    sticky = !!o.sticky;
    clearTimeout(say._t);
    if (!sticky) say._t = setTimeout(() => bubble.classList.remove('lxh-show'), o.ms || 1600);
    return true;
  };

  const unsay = () => {
    if (!root || !sticky) return;
    sticky = false;
    const bubble = root.querySelector('.lxh-bubble');
    bubble.classList.remove('lxh-show', 'lxh-sticky');
  };

  const pickIdle = () => {
    const pool = IDLE.filter(([k]) => has(k) && (k !== 'surf' || LXH.settings.get('bg') === 'bg02'));
    const total = pool.reduce((s, [, w]) => s + w, 0);
    let n = Math.random() * total;
    for (const [k, w] of pool) { n -= w; if (n <= 0) return k; }
    return 'groom';
  };

  const doIdle = () => {
    scheduleIdle();
    if (!root || act || drag || running || base === 'watch' || !LXH.motion.allowed() || document.hidden) return;
    const k = pickIdle();
    if (k === 'walk') travel('walk', x > 0.5 ? LXH.rand(0.12, 0.45) : LXH.rand(0.55, 0.88), 42);
    else if (k === 'run') travel('run', x > 0.5 ? LXH.rand(0.08, 0.3) : LXH.rand(0.7, 0.92), 150, () => play('roll', 1200));
    else play(k, spanFor(k, k === 'poke' || k === 'burger' || k === 'surf' ? 1 : 3));
  };

  const scheduleIdle = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(doIdle, LXH.rand(20000, 55000));
  };

  // ---------------------------------------------------------------- 巡检：输入框位置、agent 是否在运行

  const poll = () => {
    if (!root) return;
    if (!move && !drag) place();
  };

  // agent 状态 → 动作 + 音效 + 嘿咻监工
  const wireAgent = () => {
    LXH.bus.on('agent:start', () => {
      running = true;
      longRun = false;
      if (act && act.name !== 'drag') endAct();
      updateBase();
      if (drag) return;
      // 甩尾发力（400ms）→ 约 105ms 时嘿咻离手飞出
      play('toss_tail', 420, null, { sound: false });
      LXH.sound.event('work_start_toss', { ignoreCooldown: true });
      setTimeout(() => LXH.heixiu && LXH.heixiu.launch(), 105);
    });
    LXH.bus.on('agent:long', () => { longRun = true; if (!act) render(); });
    // 切到别的会话：安静对齐（不甩尾、不出声）——那边在跑就让嘿咻出来监工，没在跑就收回
    LXH.bus.on('agent:switch', ({ running: r }) => {
      running = r;
      longRun = false;
      if (act && (act.name === 'shake' || act.name === 'toss_tail' || act.name === 'happy')) endAct();
      updateBase();
      if (!LXH.heixiu) return;
      if (r && !LXH.heixiu.state) LXH.heixiu.launch();
      else if (!r && LXH.heixiu.state) LXH.heixiu.recall();
    });
    LXH.bus.on('agent:done', ({ ms } = {}) => {
      running = false;
      longRun = false;
      updateBase();
      const ev = ms >= 3 * 60 * 1000 ? 'work_complete_major' : ms < 30 * 1000 ? 'work_complete_short' : 'work_complete';
      LXH.sound.event(ev, { ignoreCooldown: true });
      if (LXH.heixiu) LXH.heixiu.celebrate();
      if (!drag) play('happy', spanFor('happy', 6, 2200, 2600), null, { sound: false });
    });
    LXH.bus.on('agent:approval', () => {
      LXH.sound.event('question_prompt', { ignoreCooldown: true });
      if (LXH.heixiu) LXH.heixiu.alert('等你确认？');
      if (!drag) play('shake', 20000, null, { sound: false });
    });
    LXH.bus.on('agent:approved', () => {
      if (LXH.heixiu) LXH.heixiu.hideTag();
      if (act && act.name === 'shake') endAct();
    });
    LXH.bus.on('agent:error', () => {
      LXH.sound.event('work_error', { ignoreCooldown: true });
      if (LXH.heixiu) LXH.heixiu.recall();
      if (!drag) play('shake', spanFor('shake', 3, 2000, 2600), null, { sound: false });
    });
  };

  // ---------------------------------------------------------------- 交互：点击、拖动

  const onPointerDown = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    drag = { startX: e.clientX, lastX: e.clientX, moved: false, id: e.pointerId, stroked: false };
    root.setPointerCapture(e.pointerId);
    // 长按 0.46 秒不动 = 轻抚：眯眼笑 + 撒娇喵
    drag.pressTimer = setTimeout(() => {
      if (!drag || drag.moved) return;
      drag.stroked = true;
      play('happy', 2200, null, { sound: false });
      LXH.sound.event('pet_stroke', { ignoreCooldown: true });
      say('咕噜咕噜…');
    }, 460);
  };

  const onPointerMove = (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    if (!drag.moved && Math.abs(e.clientX - drag.startX) < 5) return;
    if (!drag.moved) {
      drag.moved = true;
      clearTimeout(drag.pressTimer);
      LXH.sound.event('drag_lift');
      if (act) clearTimeout(act.timer);
      stopMove();
      act = { name: 'drag', sprite: has('leap') ? 'leap' : 'run' };
      show(act.sprite);
      root.classList.add('lxh-dragging');
    }
    const r = composer && composer.getBoundingClientRect();
    if (!r) return;
    const dx = e.clientX - drag.lastX;
    if (Math.abs(dx) > 1) faceToward(act.sprite, dx > 0);
    drag.lastX = e.clientX;
    x = Math.min(0.92, Math.max(0.08, (e.clientX - r.left) / r.width));
    place();
  };

  const onPointerUp = (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    const moved = drag.moved;
    const stroked = drag.stroked;
    clearTimeout(drag.pressTimer);
    drag = null;
    try { root.releasePointerCapture(e.pointerId); } catch (_) {}
    root.classList.remove('lxh-dragging');
    if (moved) {
      LXH.settings.set('catX', Number(x.toFixed(3)));
      act = null;
      play('roll', 1100);
      return;
    }
    if (stroked) return;
    if (sticky) unsay(); // 点一下小黑也算“看到了”
    // 2.4 秒内连点 5 下：弹吉他 + 话痨连喵彩蛋
    const now = Date.now();
    clicks = clicks.filter((t) => now - t < 2400);
    clicks.push(now);
    if (clicks.length >= 5) {
      clicks = [];
      play('guitar', 3400, null, { sound: false });
      LXH.sound.event('pet_combo_5', { ignoreCooldown: true });
      say('喵喵喵喵！');
      return;
    }
    const k = CLICK[Math.floor(Math.random() * CLICK.length)];
    play(k, spanFor(k, 3, 1800, 3200), null, { sound: false });
    LXH.sound.event('click_pet');
    if (!sticky) say(CLICK_LINES[Math.floor(Math.random() * CLICK_LINES.length)]);
  };

  const onTyping = (e) => {
    if (!composer || !e.target || !composer.contains(e.target)) return;
    lastInput = Date.now();
    typingUntil = lastInput + 2600;
    if (act && act.name === 'travel') endAct();
    updateBase();
    clearTimeout(onTyping._t);
    onTyping._t = setTimeout(updateBase, 2700);
  };

  const mount = () => {
    if (root || !Object.keys(SP).length) return;
    root = LXH.el('div', { id: 'lxh-cat', class: 'lxh-cat' });
    root.innerHTML = '<img class="lxh-cat-img" alt="" draggable="false"><div class="lxh-bubble" aria-live="polite"></div>';
    img = root.querySelector('img');
    document.body.appendChild(root);

    root.querySelector('.lxh-bubble').addEventListener('click', unsay);
    img.addEventListener('pointerdown', onPointerDown);
    root.addEventListener('pointermove', onPointerMove);
    root.addEventListener('pointerup', onPointerUp);
    root.addEventListener('pointercancel', onPointerUp);
    document.addEventListener('input', onTyping, true);
    document.addEventListener('keydown', onTyping, true);
    window.addEventListener('resize', place, { passive: true });
    setInterval(() => { if (!act && !drag) updateBase(); }, 15000); // 让“久不操作 → 打盹”能自己发生

    if (window.ResizeObserver) ro = new ResizeObserver(() => { if (!move && !drag) place(); });
    composer = findComposer();
    if (ro && composer) ro.observe(composer);

    base = computeBase();
    render();
    wireAgent();
    setInterval(poll, 300);
    scheduleIdle();
    // 动效开关：切到静态首帧，并停止移动
    LXH.motion.onChange(() => {
      if (!LXH.motion.allowed() && act && act.name === 'travel') endAct();
      decoded.clear();
      if (shown) show(act ? act.sprite : baseSprite());
    });
    LXH.settings.onChange((k) => { if (k === 'catSize' && shown) show(shown); });
    // 刚启动时挥爪打招呼 + 欢迎喵（问候语由 tips.js 说；浏览器在第一次操作前可能不让出声）
    if (LXH.motion.allowed()) play('wave', spanFor('wave', 2, 2200, 2800), null, { sound: false });
    LXH.sound.event('theme_enable', { ignoreCooldown: true });
  };

  // 调试用：在预览页里手动触发动作
  const debug = {
    play: (k, ms) => play(k, ms || spanFor(k, 3)),
    travel: (k, target) => travel(k, target, k === 'run' ? 150 : 42),
    say,
    get state() { return { base, act: act && act.name, sprite: shown, x }; },
  };

  // 给嘿咻用：输入框和小黑当前的位置；小黑不可见时返回 null
  const anchor = () => {
    if (!root || !composer || root.classList.contains('lxh-hidden') || !document.documentElement.classList.contains('lxh-on') ||
        document.documentElement.classList.contains('lxh-cat-off')) return null;
    return { box: composer.getBoundingClientRect(), cat: root.getBoundingClientRect() };
  };

  return { mount, debug, say, unsay, anchor, sprites: () => Object.keys(SP) };
})();
