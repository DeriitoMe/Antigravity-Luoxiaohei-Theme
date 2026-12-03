// agent 状态观察：只看界面上的标记，不读对话内容。状态变化通过 LXH.bus 广播：
//   “当前会话是否在跑”的判断（按可靠程度）：
//     1. 主信号：侧栏里当前会话那一行（conversation-row-sidebar[data-selected=true]）里有没有
//        data-testid="status-loading-spinner"（四个小点的加载动画）。这是会话自己的状态，和输入框无关，
//        你在运行中打字（Antigravity 会把“停止”换回“发送”用来排队）也不受影响。2.37 真机诊断确认。
//     2. 备用（侧栏收起、找不到当前会话行时）：输入框里的“停止”按钮或对话区的闪烁文字。
//        这时按钮会因为你打字而消失，所以还要求输入框是空的、最近 4 秒没打字。
//     状态消失要持续 1.5 秒才算跑完，防止重渲染闪一下。
//   agent:start            当前会话开始运行
//   agent:switch {running} 切换到了别的会话（不算开工 / 收工，只是安静地对齐状态）
//   agent:long             同一轮运行超过 LONG_MS
//   agent:done  {ms, away} 运行结束；away=true 表示当时窗口不在前台
//   agent:approval         出现等你确认的按钮（接受 / 拒绝 / 运行……）
//   agent:approved         确认按钮消失
//   agent:error            出现应用自己的错误提示（role=alert）
//   app:return  {ms}       离开窗口一段时间后回来

LXH.agent = (() => {
  const LONG_MS = 5 * 60 * 1000;
  const END_GRACE_MS = 1500; // 停止按钮消失多久才算真的跑完（防重渲染闪烁）
  const TYPING_HOLD_MS = 4000; // 刚在输入框里打过字：先别下结论
  let running = false;
  let lastRow; // 上一次看到的当前会话的“身份”（undefined = 还没看过）
  let startedAt = 0;
  let lastSeenRunning = 0;
  let lastComposerInput = 0;
  let longSent = false;
  let approval = false;
  let alertSeen = new WeakSet();
  let blurAt = 0;

  const away = () => document.hidden || !document.hasFocus();

  const visible = (el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight;
  };

  const ours = (el) => !!el.closest('#lxh-menu, #lxh-cat, #lxh-toast');

  const hasApproval = () => {
    for (const b of document.querySelectorAll('button, [role="button"]')) {
      const t = (b.textContent || '').trim();
      if (t.length > 14 || !LXH.SEL.approvalText.test(t) || ours(b)) continue;
      if (visible(b)) return true;
    }
    return false;
  };

  const newAlert = () => {
    let fresh = false;
    for (const a of document.querySelectorAll(LXH.SEL.alert)) {
      if (alertSeen.has(a) || ours(a)) continue;
      alertSeen.add(a);
      if (visible(a) && (a.textContent || '').trim()) fresh = true;
    }
    return fresh;
  };

  // 输入框里有没有字（lexical 编辑器用 textContent，textarea 用 value）
  const composerHasText = () => {
    for (const ed of document.querySelectorAll(LXH.SEL.editor)) {
      const text = 'value' in ed && typeof ed.value === 'string' ? ed.value : ed.textContent;
      if ((text || '').trim()) return true;
    }
    return false;
  };

  // 返回 { running, primary }：primary=true 表示用的是会话行上的加载标记
  const sense = () => {
    const row = document.querySelector(LXH.SEL.activeRow);
    if (row) {
      // 会话身份：优先用行里链接的地址；没有就用它在侧栏里的位置（同一行重新渲染时位置不变）
      const link = row.querySelector('a[href]');
      const id = link ? link.getAttribute('href') : `y${Math.round(row.getBoundingClientRect().top)}`;
      return { row: id, running: !!row.querySelector(LXH.SEL.rowRunning), primary: true };
    }
    const view = document.querySelector(LXH.SEL.conversationView);
    const shimmer = !!(view && view.querySelector(LXH.SEL.shimmer));
    return { row: null, running: !!document.querySelector(LXH.SEL.stopButton) || shimmer, primary: false };
  };

  const tick = () => {
    const now = Date.now();
    const st = sense();
    const isRunning = st.running;
    if (isRunning) lastSeenRunning = now;
    // 换了一个会话：不播开工 / 收工，只把状态对齐（例如切到一个正在跑的会话，嘿咻安静地出来）。
    // 同一行被重新渲染成新元素时前后状态一样，不会触发任何事件。
    const switched = lastRow !== undefined && !!st.row && !!lastRow && st.row !== lastRow;
    lastRow = st.row;
    if (switched && isRunning !== running) {
      running = isRunning;
      startedAt = now;
      longSent = false;
      LXH.bus.emit('agent:switch', { running });
      return;
    }
    const typingHold = !st.primary && (composerHasText() || now - lastComposerInput < TYPING_HOLD_MS);
    if (isRunning && !running) {
      running = true;
      startedAt = now;
      longSent = false;
      LXH.bus.emit('agent:start');
    } else if (!isRunning && running && !typingHold && now - lastSeenRunning > END_GRACE_MS) {
      running = false;
      LXH.bus.emit('agent:done', { ms: lastSeenRunning - startedAt, away: away() });
    } else if (running && !longSent && now - startedAt > LONG_MS) {
      longSent = true;
      LXH.bus.emit('agent:long');
    }

    const ap = hasApproval();
    if (ap && !approval) LXH.bus.emit('agent:approval', { away: away() });
    if (!ap && approval) LXH.bus.emit('agent:approved');
    approval = ap;

    if (newAlert()) LXH.bus.emit('agent:error');
  };

  const start = () => {
    // 启动时已有的提示浮层不算“新出错”
    document.querySelectorAll(LXH.SEL.alert).forEach((a) => alertSeen.add(a));
    setInterval(tick, 600);
    // 记录“最近在输入框里打字”的时间（只记时间，不读内容）
    const markInput = (e) => {
      const t = e.target;
      if (t && t.closest && t.closest(`${LXH.SEL.editor}, ${LXH.SEL.composer}`)) lastComposerInput = Date.now();
    };
    document.addEventListener('input', markInput, true);
    document.addEventListener('keydown', markInput, true);
    window.addEventListener('blur', () => { blurAt = Date.now(); });
    window.addEventListener('focus', () => {
      if (blurAt) LXH.bus.emit('app:return', { ms: Date.now() - blurAt });
      blurAt = 0;
    });
  };

  return {
    start,
    get running() { return running; },
    get approval() { return approval; },
    runningFor: () => (running ? Date.now() - startedAt : 0),
    probe: () => {
      const st = sense();
      return {
        running, sensed: st.running, signal: st.primary ? 'row-spinner' : 'fallback', approval,
        approvalButtons: hasApproval(), alerts: document.querySelectorAll(LXH.SEL.alert).length,
        stopButton: !!document.querySelector(LXH.SEL.stopButton), composerHasText: composerHasText(),
      };
    },
  };
})();
