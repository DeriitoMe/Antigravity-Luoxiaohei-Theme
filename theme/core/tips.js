// 情境台词：小黑按时间、你的操作和 agent 状态冒气泡说话。菜单里可以关掉（tips）。
// 普通台词之间至少隔 COOLDOWN；agent 事件、复制、回来这类“回应”不受冷却限制。
// 猫叫音效见下面的 LXH.sound（真实猫叫采样，按交接包 cat_sounds/action_sound_map.json 的护耳策略播放）。

// 护耳猫叫控制器：真实猫叫采样（assets/sounds/，打包时内嵌），按映射表播放。
//   三档音量 soundMode：soft 轻声（默认，实际约 0.06~0.11）/ normal 正常（约 0.10~0.19）/ mute 静音；最大音量 0.28 封顶；
//   不叠音（新的一声会停掉上一声）；分级冷却：自主动作 9s、事件 2.2s、点击 0.55s；短淡入防爆音；
//   同一个池子不连续重复同一条。浏览器要求先有一次用户操作才能出声，之前的播放会被静默忽略。
LXH.sound = (() => {
  const MAP = LXH.soundMap || {};
  const POLICY = MAP.audioPolicy || {
    modeVolumeMultiplier: { mute: 0, soft: 0.42, normal: 0.72 }, maxVolumeCap: 0.28, noOverlap: true,
    globalAutonomousCooldownMs: 9000, eventCooldownMs: 2200, clickThrottleMs: 550, defaultFadeInMs: 90,
  };
  const MODES = [
    { key: 'soft', name: '轻声喵' },
    { key: 'normal', name: '正常喵' },
    { key: 'mute', name: '静音' },
  ];
  const SRC = LXH.sounds || {};
  let current = null;
  let fadeTimer = 0;
  const lastPick = new Map();
  const last = { autonomous: 0, event: 0, user: 0 };

  const mode = () => {
    const m = LXH.settings.get('soundMode');
    return MODES.some((x) => x.key === m) ? m : 'soft';
  };

  const stop = () => {
    clearInterval(fadeTimer);
    if (current) { try { current.pause(); } catch (_) {} current = null; }
  };

  const pick = (key, entry) => {
    let pool = entry.sounds || [];
    if (entry.easterEggSounds && entry.easterEggSounds.length && Math.random() < (entry.easterEggProbability || 0.15)) pool = entry.easterEggSounds;
    pool = pool.filter((id) => SRC[id]);
    if (!pool.length) return null;
    if (pool.length === 1) return pool[0];
    const others = pool.filter((id) => id !== lastPick.get(key));
    const chosen = others[Math.floor(Math.random() * others.length)] || pool[0];
    lastPick.set(key, chosen);
    return chosen;
  };

  const fadeIn = (audio, target, ms) => {
    clearInterval(fadeTimer);
    const t0 = performance.now();
    fadeTimer = setInterval(() => {
      if (current !== audio || audio.paused) { clearInterval(fadeTimer); return; }
      const t = Math.min(1, (performance.now() - t0) / Math.max(16, ms));
      audio.volume = Math.max(0.001, target * t);
      if (t >= 1) clearInterval(fadeTimer);
    }, 16);
  };

  // opts: force（忽略概率）、ignoreCooldown、priority（覆盖映射表里的优先级）
  const playEntry = (key, entry, opts = {}) => {
    if (!entry || mode() === 'mute') return false;
    const priority = opts.priority || entry.priority || 'autonomous';
    const now = Date.now();
    const prob = typeof entry.probability === 'number' ? entry.probability : 1;
    if (!opts.force && Math.random() > prob) return false;
    if (!opts.ignoreCooldown) {
      if (priority === 'autonomous' && (now - last.autonomous < POLICY.globalAutonomousCooldownMs || (current && !current.paused))) return false;
      if (priority === 'event' && now - last.event < POLICY.eventCooldownMs) return false;
      if (priority === 'user' && now - last.user < POLICY.clickThrottleMs) return false;
    }
    const id = pick(key, entry);
    if (!id) return false;
    const mult = (POLICY.modeVolumeMultiplier || {})[mode()] ?? 0.42;
    const target = Math.min(POLICY.maxVolumeCap || 0.28, Math.max(0.01, (entry.volume || 0.22) * mult));
    if (POLICY.noOverlap !== false) stop();
    const audio = new Audio(SRC[id]);
    audio.volume = 0.001;
    if (entry.playbackRate) audio.playbackRate = entry.playbackRate;
    current = audio;
    last[priority] = now;
    audio.addEventListener('ended', () => { if (current === audio) current = null; });
    const p = audio.play();
    const go = () => fadeIn(audio, target, entry.fadeInMs || POLICY.defaultFadeInMs || 90);
    if (p && p.then) p.then(go, () => { if (current === audio) current = null; }); else go();
    return true;
  };

  return {
    MODES,
    mode,
    modeName: () => (MODES.find((m) => m.key === mode()) || MODES[0]).name,
    cycle() {
      const i = MODES.findIndex((m) => m.key === mode());
      const next = MODES[(i + 1) % MODES.length].key;
      LXH.settings.set('soundMode', next);
      if (next === 'mute') stop();
      return next;
    },
    // 工作流事件：question_prompt / work_start_toss / work_complete(_short/_major) / work_error / click_pet /
    // click_heixiu / pet_stroke / pet_combo_5 / drag_lift / theme_enable / theme_disable
    event: (name, opts) => playEntry(`event:${name}`, (MAP.events || {})[name], opts),
    // 动作音效：参数是 GIF 编号（'03'）或者小黑的动作键名（'nap_sit'）
    action(idOrKey, opts) {
      const sp = (LXH.sprites || {})[idOrKey];
      const id = sp ? sp.id : idOrKey;
      if (!id) return false;
      return playEntry(`action:${id}`, (MAP.actions || {})[String(id).padStart(2, '0')], opts);
    },
    stop,
  };
})();

LXH.tips = (() => {
  const COOLDOWN = 2 * 60 * 1000;
  const REST_AFTER = 60 * 60 * 1000; // 连续忙一小时提醒休息
  const ACTIVE_GAP = 10 * 60 * 1000; // 超过这么久没动静，连续工作计时清零
  const RETURN_AFTER = 15 * 60 * 1000;

  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  let lastTip = 0;
  let workStart = Date.now();
  let lastActive = Date.now();
  let lastNightTip = 0;
  let lastCopy = 0;

  const enabled = () => LXH.settings.get('tips') && LXH.cat && LXH.settings.get('cat');
  // kind: 'idle'（受冷却限制）/ 'reply'（直接说）/ 'sticky'（常驻，点一下收起）
  const speak = (text, kind = 'reply', ms = 2400) => {
    if (!enabled()) return false;
    const now = Date.now();
    if (kind === 'idle' && now - lastTip < COOLDOWN) return false;
    const ok = LXH.cat.say(text, kind === 'sticky' ? { sticky: true, force: true } : { ms });
    if (ok) lastTip = now;
    return ok;
  };

  const greeting = () => {
    const h = new Date().getHours();
    if (h >= 5 && h < 11) return pick(['早上好喵~', '早呀，今天也加油喵']);
    if (h >= 11 && h < 14) return pick(['中午啦，吃饭了吗？', '喵~ 午饭时间']);
    if (h >= 14 && h < 18) return pick(['下午好喵~', '喵，下午也一起努力']);
    if (h >= 18 && h < 23) return pick(['晚上好喵~', '晚上好，今天辛苦啦']);
    return pick(['这么晚还在忙呀…', '夜深了喵，别熬太晚']);
  };

  const markActive = () => {
    const now = Date.now();
    if (now - lastActive > ACTIVE_GAP) workStart = now;
    lastActive = now;
  };

  const check = () => {
    const now = Date.now();
    const h = new Date().getHours();
    if (h >= 0 && h < 5 && now - lastActive < ACTIVE_GAP && now - lastNightTip > 60 * 60 * 1000) {
      if (speak(pick(['该睡觉了喵，明天再弄吧', '已经很晚了…小黑都困了']), 'idle', 3200)) lastNightTip = now;
    }
    if (now - lastActive < ACTIVE_GAP && now - workStart > REST_AFTER) {
      if (speak(pick(['已经连续忙了一小时，起来走走吧喵', '喝口水、看看远处，休息一下喵']), 'idle', 3600)) workStart = now;
    }
  };

  const wire = () => {
    LXH.bus.on('agent:start', () => speak(pick(['喵？', '要开工了吗', '我看着喵']), 'reply', 1200));
    LXH.bus.on('agent:long', () => speak('好久啊…我先眯一会儿', 'reply', 2600));
    LXH.bus.on('agent:done', ({ ms, away }) => {
      if (away) {
        speak('跑完啦，快回来看看喵~', 'sticky');
        return;
      }
      speak(ms > 3 * 60 * 1000 ? pick(['终于跑完了喵！', '呼，总算好了']) : pick(['喵~', '搞定啦！', '跑完了喵']), 'reply', 1800);
    });
    LXH.bus.on('agent:approval', () => {
      speak('要你点一下确认喵！', 'sticky');
    });
    LXH.bus.on('agent:approved', () => { if (LXH.cat) LXH.cat.unsay(); });
    LXH.bus.on('agent:error', () => speak(pick(['好像出错了喵…', '喵呜，出问题了']), 'reply', 2600));
    LXH.bus.on('app:return', ({ ms }) => {
      // 回到窗口：收起“跑完啦”气泡；离开很久的话打个招呼
      if (LXH.cat && !(LXH.agent && LXH.agent.approval)) LXH.cat.unsay();
      if (ms > RETURN_AFTER) speak(pick(['你回来啦！', '喵！等你好久了']), 'reply', 2200);
    });

    document.addEventListener('copy', (e) => {
      if (e.target && e.target.closest && e.target.closest('#lxh-menu')) return;
      const now = Date.now();
      if (now - lastCopy < 30 * 1000) return;
      lastCopy = now;
      speak(pick(['复制好了喵', '收到，复制好了']), 'reply', 1400);
    }, true);
    for (const ev of ['keydown', 'pointerdown', 'wheel']) document.addEventListener(ev, markActive, { capture: true, passive: true });
  };

  const start = () => {
    wire();
    setTimeout(() => speak(greeting(), 'reply', 2600), 600);
    setInterval(check, 60 * 1000);
  };

  // 调试用：在预览页里手动触发台词检查
  return { start, speak, greeting, _check: check };
})();
