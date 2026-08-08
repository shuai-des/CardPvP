// ============ 卡牌对战 PvP — 前端逻辑 ============
// 房主(host)运行权威逻辑；客户端(client)仅显示与输入。
// 协议字符串：
//   房主->客户端: STATE:round|you|opp   LOG:<文本>   ROUND:回合号   REWARD:
//               FX:hostAct:clientAct:oppBuff:meBuff   END:W/L/DRAW
//   客户端->房主: ACT:行动[:附加]   PICK:补牌编号
'use strict';

// ==================== DOM ====================
function $(id) { return document.getElementById(id); }
var elLobby = $('lobby');
var elLobbyStatus = $('lobbyStatus');
var elRoomInfo = $('roomInfo');
var elGame = $('game');
var elMePanel = $('mePanel');
var elOppPanel = $('oppPanel');
var elStatus = $('statusLine');
var elLog = $('logBox');
var elActions = $('actions');
var elOverlay = $('overlay');
var elOverlayBox = $('overlayBox');
var elSettlement = $('settlement');
var elSettleText = $('settleText');
var elSettleActs = $('settleActs');
var elLegend = $('legendBox');
var elTimerBar = $('timerBar');
var elTimerText = $('timerText');

// 右侧图例：图标含义说明列表
function buildLegend() {
  var items = [
    { icon: 'atk', label: '攻击力', desc: '决定造成的伤害' },
    { icon: 'def', label: '防御力', desc: '减免受到的伤害' },
    { icon: 'atk', label: '攻击卡', desc: '发动攻击时消耗1张' },
    { icon: 'def', label: '防御卡', desc: '架盾防御时消耗1张' },
    { icon: 'enh', label: '强化卡', desc: '施加一个buff时消耗1张' },
    { icon: 'steal', label: '偷取卡', desc: '偷取对手buff时消耗1张' },
    { icon: 'def', label: '防御次数', desc: '拥有时完全反弹一次攻击' },
    { icon: 'enh', label: '神秘buff', desc: '对手的buff类型保密，仅显示数量' }
  ];
  var html = '<div class="legend-title">图标说明</div>' + items.map(function (it) {
    return '<div class="legend-item">' + miniIcon(it.icon) +
      '<div class="legend-txt"><b>' + esc(it.label) + '</b><span>' + esc(it.desc) + '</span></div></div>';
  }).join('');
  elLegend.innerHTML = html;
}

// ==================== 工具 ====================
function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function logLine(text) {
  var d = document.createElement('div');
  d.className = 'log-line';
  d.textContent = text;
  elLog.appendChild(d);
  elLog.scrollTop = elLog.scrollHeight;
}

function setStatus(text) {
  elStatus.textContent = text;
  elStatus.classList.remove('status-flash');
  if (String(text).indexOf('回合') >= 0) {
    void elStatus.offsetWidth;
    elStatus.classList.add('status-flash');
  }
}

// 受击动效：面板抖动 + 伤害飘字
function hitFx(panel, dmg) {
  panel.classList.remove('hit');
  void panel.offsetWidth;
  panel.classList.add('hit');
  setTimeout(function () { panel.classList.remove('hit'); }, 450);
  if (dmg > 0) {
    sfx.hit();
    var s = document.createElement('span');
    s.className = 'dmg-num';
    s.textContent = '-' + dmg;
    panel.appendChild(s);
    setTimeout(function () {
      if (s.parentNode && s.parentNode.removeChild) s.parentNode.removeChild(s);
    }, 2200);
  }
}

function setLobbyStatus(text) {
  elLobbyStatus.textContent = text;
}

function clearActions() {
  clearNextAuto();
  elActions.innerHTML = '';
}

// 兼容假 DOM：style 对象可能没有 setProperty
function setCssVar(el, name, value) {
  if (!el || !el.style) return;
  if (typeof el.style.setProperty === 'function') el.style.setProperty(name, value);
  else el.style[name] = value;
}

// ==================== 回合倒计时 ====================
var ROUND_SECONDS = 15;
var roundTimerId = null;
var roundTimerLeft = ROUND_SECONDS;

function updateTimerUI() {
  if (elTimerText) elTimerText.textContent = roundTimerLeft;
  if (elTimerBar) {
    if (roundTimerLeft <= 5) elTimerBar.classList.add('urgent');
    else elTimerBar.classList.remove('urgent');
  }
} 

// 使用递归 setTimeout 而非 setInterval，兼容测试假 DOM
function startRoundTimer(onExpire) {
  stopRoundTimer();
  roundTimerLeft = ROUND_SECONDS;
  if (elTimerBar) elTimerBar.classList.remove('hidden');
  updateTimerUI();
  (function tick() {
    roundTimerLeft--;
    if (elTimerBar) elTimerBar.classList.remove('hidden');
    if (roundTimerLeft <= 0) {
      updateTimerUI();
      stopRoundTimer();
      if (onExpire) onExpire();
      return;
    }
    updateTimerUI();
    roundTimerId = setTimeout(tick, 1000);
  })();
}

function stopRoundTimer() {
  if (roundTimerId) { clearTimeout(roundTimerId); roundTimerId = null; }
  if (elTimerBar) elTimerBar.classList.add('hidden');
}

// 超时自动出牌：优先攻击→防御→强化→偷取；完全没牌就跳过并选攻击卡
function autoPlay(f) {
  if (f.getCardAtk() > 0) return { act: 1, extra: 0 };
  if (f.getCardDef() > 0) return { act: 2, extra: 0 };
  if (f.getCardEnhance() > 0) return { act: 3, extra: 1 };
  if (f.getCardSteal() > 0) return { act: 4, extra: 0 };
  return { act: 5, extra: 1 };
}

// 行动图标的说明文案（用于结算条右侧）
function actionMeta(act) {
  switch (act) {
    case 1: return { icon: 'atk', name: '攻击', desc: '挥剑猛击' };
    case 2: return { icon: 'def', name: '防御', desc: '架盾格挡' };
    case 3: return { icon: 'enh', name: '强化', desc: '强化战意' };
    case 4: return { icon: 'steal', name: '偷取', desc: '伺机夺取' };
    default: return { icon: 'give', name: '跳过', desc: '跳过本回合行动' };
  }
}

// 结算条：下方居中战报 + 右侧双方行动图标与说明
function showSettlement(text, meAct, oppAct) {
  var me = actionMeta(meAct);
  var opp = actionMeta(oppAct);
  elSettlement.classList.add('hidden');
  void elSettlement.offsetWidth;
  elSettlement.classList.remove('hidden');
  elSettleText.textContent = text;
  elSettleActs.innerHTML =
    '<span class="settle-act me">' + miniIcon(me.icon) + '<b class="act-name">你·' + me.name + '</b><span class="act-desc">' + me.desc + '</span></span>' +
    '<span class="settle-act opp">' + miniIcon(opp.icon) + '<b class="act-name">对方·' + opp.name + '</b><span class="act-desc">' + opp.desc + '</span></span>';
}

// 结算时让攻击方火柴人朝对手方向冲锋
function setCharge(panel, myAct, oppAct, meFlag) {
  if (myAct !== 1) return;
  var zone = panel.querySelector('.stickman-zone');
  if (!zone) return;
  var dist = oppAct === 1 ? 40 : 80;
  setCssVar(zone, '--cd', (meFlag ? dist : -dist) + 'px');
}

// ==================== 音效（Web Audio 合成，无外部音频文件） ====================
var sfx = (function () {
  var AC = (typeof window !== 'undefined') && (window.AudioContext || window.webkitAudioContext);
  var ctx = null;
  function ensure() {
    if (!AC) return null;
    if (!ctx) {
      try { ctx = new AC(); } catch (e) { return null; }
    }
    if (ctx.state === 'suspended') { try { ctx.resume(); } catch (e) {} }
    return ctx;
  }
  function tone(freq, dur, type, vol, slideTo, delay) {
    var c = ensure();
    if (!c) return;
    var t0 = c.currentTime + (delay || 0);
    var o = c.createOscillator();
    var g = c.createGain();
    o.type = type || 'square';
    o.frequency.setValueAtTime(freq, t0);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(vol || 0.18, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g);
    g.connect(c.destination);
    o.start(t0);
    o.stop(t0 + dur + 0.05);
  }
  function noise(dur, vol, delay, filterFreq) {
    var c = ensure();
    if (!c) return;
    var t0 = c.currentTime + (delay || 0);
    var len = Math.max(1, Math.floor(c.sampleRate * dur));
    var buf = c.createBuffer(1, len, c.sampleRate);
    var data = buf.getChannelData(0);
    for (var i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    var src = c.createBufferSource();
    src.buffer = buf;
    var f = c.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = filterFreq || 2000;
    f.Q.value = 0.8;
    var g = c.createGain();
    g.gain.setValueAtTime(vol || 0.2, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f);
    f.connect(g);
    g.connect(c.destination);
    src.start(t0);
    src.stop(t0 + dur + 0.05);
  }
  return {
    click: function () { tone(880, 0.06, 'triangle', 0.1); },
    attack: function () { noise(0.16, 0.28, 0, 2600); tone(230, 0.15, 'square', 0.16, 90); },
    rage: function () { noise(0.24, 0.34, 0, 1800); tone(150, 0.26, 'sawtooth', 0.2, 60); tone(90, 0.3, 'square', 0.16, 45, 0.02); },
    shatter: function () { noise(0.12, 0.28, 0, 3400); tone(330, 0.11, 'square', 0.15, 520); tone(250, 0.1, 'triangle', 0.13, 720, 0.05); },
    clash: function () { noise(0.2, 0.34, 0, 2100); tone(180, 0.13, 'square', 0.18, 140); tone(260, 0.11, 'square', 0.16, 210, 0.04); },
    defend: function () { tone(330, 0.12, 'triangle', 0.17, 210); noise(0.09, 0.13, 0, 900); },
    hit: function () { noise(0.11, 0.28, 0, 1600); tone(200, 0.09, 'square', 0.15, 85); },
    reflect: function () { tone(880, 0.2, 'sine', 0.2, 1320); noise(0.13, 0.24, 0.02, 3200); },
    enhance: function () { tone(523, 0.12, 'sine', 0.14); tone(784, 0.16, 'sine', 0.14, undefined, 0.08); },
    steal: function () { tone(600, 0.1, 'sine', 0.14, 300); tone(400, 0.12, 'sine', 0.14, 200, 0.08); },
    giveup: function () { tone(400, 0.16, 'sine', 0.11, 180); },
    draw: function () { tone(440, 0.08, 'triangle', 0.13); tone(554, 0.08, 'triangle', 0.13, undefined, 0.07); },
    win: function () { tone(523, 0.15, 'triangle', 0.18); tone(659, 0.15, 'triangle', 0.18, undefined, 0.12); tone(784, 0.3, 'triangle', 0.2, undefined, 0.24); },
    lose: function () { tone(392, 0.25, 'sine', 0.16, 196); tone(262, 0.4, 'sine', 0.16, 131, 0.2); }
  };
})();

// ==================== 背景音乐（本地 MP3 循环播放） ====================
// 把 MP3 文件放到与 app.js 同一目录下，并修改 BGM_SRC 为你的文件名
var BGM_SRC = '陶喆 - 孙子兵法 (伴奏).mp3';
var bgm = (function () {
  var audio = null;
  function getAudio() {
    if (audio) return audio;
    if (typeof Audio !== 'function') return null;
    try {
      audio = new Audio(BGM_SRC);
      audio.loop = true;
      audio.volume = 0.5;
    } catch (e) {
      return null;
    }
    return audio;
  }
  return {
    start: function () {
      var a = getAudio();
      if (!a) return;
      var p = a.play();
      if (p && typeof p.catch === 'function') p.catch(function () {});
    },
    stop: function () {
      if (audio) audio.pause();
    },
    isPlaying: function () {
      return !!(audio && !audio.paused && !audio.ended);
    },
    setMuted: function (m) {
      if (audio) audio.muted = !!m;
    }
  };
})();

// 结算时的动作音效（双方动作 + 弹反）
function playBattleSounds(meAct, oppAct, meBuff, oppBuff, logText) {
  function playAct(act, buff) {
    if (act === 1) {
      if (buff === 'rage') sfx.rage();
      else if (buff === 'shatter') sfx.shatter();
      else if (buff === 'clash') sfx.clash();
      else sfx.attack();
    } else if (act === 2) sfx.defend();
    else if (act === 3) sfx.enhance();
    else if (act === 4) sfx.steal();
    else if (act === 5) sfx.giveup();
  }
  playAct(meAct, meBuff);
  if (oppAct !== meAct) playAct(oppAct, oppBuff);
  if (logText && (logText.indexOf('反弹') >= 0 || logText.indexOf('反伤') >= 0)) sfx.reflect();
}

// ==================== 弹窗 ====================
function showModal(title, desc, options, onPick, onBack) {
  elOverlayBox.innerHTML =
    '<h2>' + esc(title) + '</h2>' +
    (desc ? '<div class="desc">' + esc(desc) + '</div>' : '') +
    '<div class="opt-row"></div>';
  var row = elOverlayBox.querySelector('.opt-row');
  options.forEach(function (opt) {
    var b = document.createElement('button');
    b.className = 'btn' + (opt.primary ? ' primary' : '');
    b.textContent = opt.label;
    b.title = opt.tip || opt.label;
    if (opt.disabled) b.disabled = true;
    b.onclick = function () { sfx.click(); closeModal(); onPick(opt.value); };
    row.appendChild(b);
  });
  // 返回：撤销当前选择，回到上一个界面重新决定
  var back = document.createElement('button');
  back.className = 'btn';
  back.textContent = '返回';
  back.title = '返回重新选择';
  back.onclick = function () { sfx.click(); closeModal(); if (onBack) onBack(); };
  row.appendChild(back);
  elOverlay.classList.remove('hidden');
}

function closeModal() {
  elOverlay.classList.add('hidden');
  elOverlayBox.innerHTML = '';
}

// 卡牌风格弹窗：选项以小卡牌形式展示（强化/跳过等）
function showCardModal(title, desc, options, onPick, onBack) {
  elOverlayBox.innerHTML =
    '<h2>' + esc(title) + '</h2>' +
    (desc ? '<div class="desc">' + esc(desc) + '</div>' : '') +
    '<div class="opt-row card-opt-row"></div>';
  var row = elOverlayBox.querySelector('.opt-row');
  options.forEach(function (opt) {
    var b = document.createElement('button');
    b.className = 'card-opt ' + (opt.icon || 'enh');
    b.title = opt.desc || opt.label;
    b.textContent = opt.label; // 先设文本，保证假DOM测试可识别
    b.innerHTML = '<span class="card-opt-ico">' + miniIcon(opt.icon || 'enh') + '</span>' +
      '<span class="card-opt-label">' + esc(opt.label) + '</span>' +
      '<span class="card-opt-desc">' + esc(opt.desc || '') + '</span>';
    if (opt.disabled) b.disabled = true;
    b.onclick = function () { sfx.click(); closeModal(); onPick(opt.value); };
    row.appendChild(b);
  });
  var back = document.createElement('button');
  back.className = 'btn';
  back.textContent = '返回';
  back.title = '返回重新选择';
  back.onclick = function () { sfx.click(); closeModal(); if (onBack) onBack(); };
  row.appendChild(back);
  elOverlay.classList.remove('hidden');
}

function showGameOver(title, desc) {
  elOverlayBox.innerHTML =
    '<div class="result-big">' + esc(title) + '</div>' +
    (desc ? '<div class="desc">' + esc(desc) + '</div>' : '') +
    '<div class="opt-row"><button class="btn primary" title="重新开始游戏" onclick="location.reload()">重新开始</button></div>';
  elOverlay.classList.remove('hidden');
}

// ==================== 游戏说明 ====================
function showHelp() {
  sfx.click();
  elOverlayBox.innerHTML =
    '<h2>游戏说明</h2>' +
    '<div class="help">' +
      '<p><b>目标</b>：消耗对手血量，先将其 HP 打到 0 的一方获胜。</p>' +

      '<h3>一、五大行动</h3>' +
      '<p>1. <b>攻击</b>：消耗 1 张攻击卡攻击对手，并自动触发已生效的攻击性 buff。</p>' +
      '<p>2. <b>防御</b>：消耗 1 张防御卡格挡、减免伤害；成功格挡一次普通攻击后，下次防御升级为<b>完美弹反</b>（全额反弹伤害）。</p>' +
      '<p>3. <b>强化</b>：消耗 1 张强化卡，自选获得一种 buff（持续 2 回合，次回合起生效）。</p>' +
      '<p>4. <b>偷取</b>：消耗 1 张偷取卡，回合结束后夺取对手所有可转移 buff。</p>' +
      '<p>5. <b>跳过</b>：本回合不行动，立即获得 1 张攻击卡或防御卡。</p>' +

      '<h3>二、四种 buff</h3>' +
      '<p>1. <b>暴怒一击</b>：攻击伤害 +7，攻击后消失。</p>' +
      '<p>2. <b>破甲突袭</b>：攻击无视防御、造成全额伤害，攻击后消失。</p>' +
      '<p>3. <b>迎头痛击</b>：攻击额外 +3；双方同时攻击时触发<b>角力</b>，攻击力低的一方额外受损。</p>' +
      '<p>4. <b>完美防御</b>：完全反弹受到的攻击（顶级防守 buff）。</p>' +

      '<h3>三、偷取规则</h3>' +
      '<p>· 本回合已被消耗 / 清空的 buff 无法被偷取；</p>' +
      '<p>· 暴怒、破甲、迎头痛击在未被消耗时均可正常偷取；</p>' +
      '<p>· 完美防御仅刷新当回合可被偷取，过后永久锁定；</p>' +
      '<p>· 双方同时偷取时，互相交换所有可转移 buff。</p>' +

      '<h3>四、回合奖励</h3>' +
      '<p>第 5 回合起每奇数回合结束可自选奖励：攻击卡 / 防御卡直接获得；强化卡、偷取卡需选 2 次合成 1 张。</p>' +

      '<p><b>提示</b>：攻击 / 防御会随 buff 变化；对手的进攻性 buff 类型保密（仅显示数量）；右侧图例可查看各图标含义。</p>' +
    '</div>' +
    '<div class="opt-row"><button class="btn" title="关闭游戏说明" onclick="closeModal()">关闭</button></div>';
  elOverlay.classList.remove('hidden');
}

// ==================== 连接 ====================
var ws = null;
var role = null;       // 'host' | 'client'
var roomId = null;
var connected = false;

function wsUrl() {
  // 支持 ?ws=wss://xxx 指定中继地址（用于静态托管 + 独立中继的部署方式）
  var params = new URLSearchParams(location.search);
  var custom = params.get('ws');
  if (custom) return custom;
  var proto = location.protocol === 'https:' ? 'wss://' : 'ws://';
  return proto + location.host;
}

function connect() {
  ws = new WebSocket(wsUrl());
  ws.onopen = function () {
    connected = true;
    setLobbyStatus('已连接服务器');
  };
  ws.onmessage = function (ev) {
    var msg;
    try { msg = JSON.parse(ev.data); } catch (e) { return; }
    handleWsMsg(msg);
  };
  ws.onclose = function () {
    var wasConnected = connected;
    connected = false;
    if (!wasConnected) {
      // 从未连上：当前是纯静态托管（无中继服务器），引导用 P2P 直连
      setLobbyStatus('未检测到对战服务器（当前为纯静态页面），请使用下方「P2P 直连对战」按钮对战');
    } else {
      setLobbyStatus('连接已断开，请刷新页面重连');
      if (role === 'host' || role === 'client') {
        clearActions();
        setStatus('连接已断开');
      }
    }
  };
  ws.onerror = function () {
    setLobbyStatus('连接出错，请确认服务器已启动；若为静态页面请使用 P2P 直连');
  };
}

function sendRaw(s) {
  if (p2p.dc && p2p.dc.readyState === 'open') {
    p2p.dc.send(JSON.stringify({ type: 'msg', data: s }));
    return;
  }
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: 'msg', data: s }));
  }
}

function handleWsMsg(msg) {
  if (msg.type === 'joined') {
    role = msg.role;
    roomId = msg.roomId;
    if (role === 'host') {
      elRoomInfo.innerHTML = '房间已创建<br>房间号：<b>' + esc(roomId) + '</b><br>将房间号发给对手加入，等待对方连接...';
      elRoomInfo.classList.remove('hidden');
      setLobbyStatus('等待对手加入...');
    } else {
      elLobby.classList.add('hidden');
      elGame.classList.remove('hidden');
      clientEnterReady();
    }
  } else if (msg.type === 'peer-joined') {
    // 房主：对手已加入，进入准备阶段（等待双方点击“准备”再开战）
    elLobby.classList.add('hidden');
    elGame.classList.remove('hidden');
    hostEnterReady();
  } else if (msg.type === 'peer-left') {
    clearActions();
    closeModal();
    setStatus('对方已离开，游戏结束');
  } else if (msg.type === 'error') {
    setLobbyStatus(msg.message || '错误');
  } else if (msg.type === 'msg') {
    if (role === 'host') onHostMsg(String(msg.data));
    else if (role === 'client') onClientMsg(String(msg.data));
  }
}

$('btnCreate').onclick = function () {
  sfx.click();
  if (!connected) { setLobbyStatus('尚未连接到服务器'); return; }
  bgm.start();
  ws.send(JSON.stringify({ type: 'create' }));
  $('btnCreate').disabled = true;
};

$('btnHelp').onclick = function () {
  showHelp();
};

$('btnMusic').onclick = function () {
  if (bgm.isPlaying()) {
    bgm.stop();
    $('btnMusic').textContent = '♪ 音乐';
    $('btnMusic').title = '开启背景音乐';
  } else {
    bgm.start();
    $('btnMusic').textContent = '♪ 静音';
    $('btnMusic').title = '关闭背景音乐';
  }
  sfx.click();
};

$('btnJoin').onclick = function () {
  sfx.click();
  if (!connected) { setLobbyStatus('尚未连接到服务器'); return; }
  bgm.start();
  var code = $('roomInput').value.trim();
  if (!code) { setLobbyStatus('请输入房间号'); return; }
  ws.send(JSON.stringify({ type: 'join', room: code }));
  setLobbyStatus('正在加入房间 ' + code + ' ...');
};

// ==================== P2P 直连对战（WebRTC，免服务器） ====================
// 流程：房主生成连接码(offer) → 复制发给对方 → 对方粘贴后生成回复码(answer) → 房主粘贴回复码 → 双方直连。
// 全程点对点，无需任何服务器；连接码建议用微信/QQ等发送给好友。
var p2p = {
  pc: null,
  dc: null,
  role: null,
  started: false
};

var p2pIce = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:openrelay.metered.ca:80' },
    { urls: 'turn:openrelay.metered.ca:80', username: 'openrelayproject', credential: 'openrelayproject' },
    { urls: 'turn:openrelay.metered.ca:443', username: 'openrelayproject', credential: 'openrelayproject' },
    { urls: 'turn:openrelay.metered.ca:443?transport=tcp', username: 'openrelayproject', credential: 'openrelayproject' }
  ]
};

function p2pSupported() {
  return typeof window !== 'undefined' &&
    (window.RTCPeerConnection || window.webkitRTCPeerConnection || window.mozRTCPeerConnection);
}

function p2pRTCPeer() {
  var C = window.RTCPeerConnection || window.webkitRTCPeerConnection || window.mozRTCPeerConnection;
  return new C(p2pIce);
}

// 等待 ICE 候选收集完毕，保证复制出去的连接码包含完整候选
function p2pWaitIce(pc) {
  return new Promise(function (resolve) {
    if (pc.iceGatheringState === 'complete') { resolve(); return; }
    var timer = setTimeout(resolve, 8000);
    pc.onicegatheringstatechange = function () {
      if (pc.iceGatheringState === 'complete') { clearTimeout(timer); resolve(); }
    };
  });
}

function copyTextToClipboard(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).catch(function () {});
    return;
  }
  var ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.left = '-9999px';
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand('copy'); } catch (e) {}
  document.body.removeChild(ta);
}

// 绑定数据通道：收到消息交给 handleWsMsg 走原有游戏协议
function p2pAttach(pc, dc) {
  p2p.pc = pc;
  p2p.dc = dc;
  dc.onopen = function () { p2pConnected(); };
  dc.onclose = function () { p2pPeerLeft(); };
  dc.onmessage = function (ev) {
    var msg;
    try { msg = JSON.parse(ev.data); } catch (e) { return; }
    handleWsMsg(msg);
  };
  pc.onconnectionstatechange = function () {
    var s = pc.connectionState;
    if (s === 'failed' || s === 'disconnected' || s === 'closed') p2pPeerLeft();
  };
}

function p2pConnected() {
  if (p2p.started) return;
  p2p.started = true;
  closeModal();
  bgm.start();
  if (p2p.role === 'host') {
    elLobby.classList.add('hidden');
    elGame.classList.remove('hidden');
    hostEnterReady();
  } else {
    elLobby.classList.add('hidden');
    elGame.classList.remove('hidden');
    clientEnterReady();
  }
}

function p2pPeerLeft() {
  if (!p2p.started) {
    setLobbyStatus('连接失败：请确认双方已把连接码/回复码完整复制粘贴');
    return;
  }
  clearActions();
  closeModal();
  setStatus('对方已离开，游戏结束');
}

// 弹窗：通用壳 + 两段式文本框
function p2pBuildModal(inner) {
  elOverlayBox.innerHTML =
    '<h2>P2P 直连对战</h2>' +
    '<div class="p2p-box">' + inner + '</div>' +
    '<div class="opt-row"><button class="btn" onclick="closeModal()">取消</button></div>';
  elOverlay.classList.remove('hidden');
}

// 房主开始：生成 offer 连接码
function p2pHostStart() {
  if (!p2pSupported()) { setLobbyStatus('当前浏览器不支持 WebRTC 直连，请更换 Chrome / Edge'); return; }
  sfx.click();
  role = 'host';
  p2p.role = 'host';
  p2p.started = false;
  var pc = p2pRTCPeer();
  p2p.pc = pc;
  var dc = pc.createDataChannel('game');
  p2pAttach(pc, dc);
  setLobbyStatus('正在生成连接码...');
  pc.createOffer().then(function (offer) {
    return pc.setLocalDescription(offer);
  }).then(function () {
    return p2pWaitIce(pc);
  }).then(function () {
    p2pShowHostModal(pc.localDescription.sdp);
  }).catch(function () {
    setLobbyStatus('连接码生成失败，请重试');
  });
}

function p2pShowHostModal(offerSdp) {
  p2pBuildModal(
    '<p class="p2p-step">第 1 步：把下面的<strong>连接码</strong>完整复制，通过微信/QQ发给对方。</p>' +
    '<textarea id="p2pOfferCode" class="p2p-code" readonly></textarea>' +
    '<div class="p2p-row"><button class="btn" onclick="p2pCopyOffer()">复制连接码</button></div>' +
    '<p class="p2p-step">第 2 步：对方粘贴后会回复一段<strong>回复码</strong>，粘贴到下面并点击建立连接。</p>' +
    '<textarea id="p2pAnswerCode" class="p2p-code" placeholder="粘贴对方发来的回复码..."></textarea>' +
    '<div class="p2p-row"><button class="btn primary" onclick="p2pHostConnect()">建立连接</button></div>'
  );
  $('p2pOfferCode').value = p2pEncodeSdp(offerSdp);
}

function p2pHostConnect() {
  var raw = ($('p2pAnswerCode') && $('p2pAnswerCode').value) || '';
  var sdp = p2pDecodeSdp(raw);
  if (sdp === null) { setLobbyStatus('回复码已损坏，请让对方重新复制完整发回'); return; }
  setLobbyStatus('正在建立直连，请稍候...');
  p2p.pc.setRemoteDescription({ type: 'answer', sdp: sdp }).catch(function () {
    setLobbyStatus('回复码内容无效，请确认是否复制了正确的一段');
  });
}

// 对方加入：粘贴 offer，生成 answer 回复码
function p2pJoinStart() {
  if (!p2pSupported()) { setLobbyStatus('当前浏览器不支持 WebRTC 直连，请更换 Chrome / Edge'); return; }
  sfx.click();
  role = 'client';
  p2p.role = 'client';
  p2p.started = false;
  p2pShowJoinModal();
}

function p2pShowJoinModal() {
  p2pBuildModal(
    '<p class="p2p-step">第 1 步：粘贴房主发给你的<strong>连接码</strong>。</p>' +
    '<textarea id="p2pOfferInput" class="p2p-code" placeholder="粘贴房主发来的连接码..."></textarea>' +
    '<div class="p2p-row"><button class="btn primary" onclick="p2pJoinGenerate()">生成回复码</button></div>' +
    '<p class="p2p-step">第 2 步：把生成的<strong>回复码</strong>复制发回给房主，等待对方粘贴后自动开战。</p>' +
    '<textarea id="p2pAnswerOutput" class="p2p-code" readonly></textarea>' +
    '<div class="p2p-row"><button class="btn" onclick="p2pCopyAnswer()">复制回复码</button></div>'
  );
}

function p2pJoinGenerate() {
  var raw = ($('p2pOfferInput') && $('p2pOfferInput').value) || '';
  var sdp = p2pDecodeSdp(raw);
  if (sdp === null) { setLobbyStatus('连接码已损坏，请让房主重新复制一份发来'); return; }
  setLobbyStatus('正在生成回复码，请稍候...');
  var pc = p2pRTCPeer();
  p2p.pc = pc;
  pc.ondatachannel = function (ev) { p2pAttach(pc, ev.channel); };
  pc.setRemoteDescription({ type: 'offer', sdp: sdp }).then(function () {
    return pc.createAnswer();
  }).then(function (answer) {
    return pc.setLocalDescription(answer);
  }).then(function () {
    return p2pWaitIce(pc);
  }).then(function () {
    $('p2pAnswerOutput').value = p2pEncodeSdp(pc.localDescription.sdp);
    setLobbyStatus('回复码已生成，请复制发给房主');
  }).catch(function () {
    setLobbyStatus('连接码内容无效，请确认是否完整复制');
  });
}

function p2pCopyOffer() {
  var ta = $('p2pOfferCode');
  copyTextToClipboard(ta.value);
  setLobbyStatus('连接码已复制，请通过微信/QQ发给对方');
}

function p2pCopyAnswer() {
  var ta = $('p2pAnswerOutput');
  copyTextToClipboard(ta.value);
  setLobbyStatus('回复码已复制，请发给房主');
}

$('btnP2PHost').onclick = function () { p2pHostStart(); };
$('btnP2PJoin').onclick = function () { p2pJoinStart(); };

// ==================== 双方阵营渲染（火柴人 + 面板） ====================
var poseMe = 'idle';   // 自己形象的动作：attack/defend/enhance/steal/giveup/idle
var poseOpp = 'idle';
var buffMe = '';       // 本回合攻击动画的buff风格：rage/shatter/clash/''
var buffOpp = '';

function poseFor(act) {
  return act === 1 ? 'attack' : act === 2 ? 'defend' : act === 3 ? 'enhance' : act === 4 ? 'steal' : 'giveup';
}

// 攻击性buff对应的动画风格；同时拥有多个时取buff列表里靠前（先获得）的那个
function firstAttackBuff(f) {
  if (!f) return '';
  var bufs = f.getAllBuff();
  for (var i = 0; i < bufs.length; i++) {
    if (bufs[i].isNewBuff) continue;
    if (bufs[i].type === 1) return 'rage';
    if (bufs[i].type === 2) return 'shatter';
    if (bufs[i].type === 3) return 'clash';
  }
  return '';
}

// 生成火柴人 SVG（右手持武器、左手持盾），pose 决定当前动作，buffClass 决定攻击buff风格
// 设计要点：圆润关节（肘/膝/圆角盾）、小脸、轻摆，整体更生动
function stickmanSVG(pose, meFlag, buffClass) {
  var p = ['attack', 'defend', 'enhance', 'steal', 'giveup'].indexOf(pose) >= 0 ? pose : 'idle';
  var b = (p === 'attack' && ['rage', 'shatter', 'clash'].indexOf(buffClass) >= 0) ? ' ' + buffClass : '';
  var color = meFlag ? '#7cc7ff' : '#ff8b7c';
  var blade = meFlag ? '#aeb9cc' : '#c9b3ad';
  var eye = meFlag ? '#14324a' : '#4a1d17';
  return '<svg class="stickman ' + p + b + (meFlag ? '' : ' flip') + '" viewBox="0 0 120 160">' +
    '<ellipse class="shadow" cx="60" cy="152" rx="24" ry="4.5" fill="rgba(0,0,0,0.28)"/>' +
    '<g class="fig" stroke="' + color + '" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" fill="none">' +
    '<circle class="head" cx="60" cy="23" r="13" fill="' + color + '" stroke="none"/>' +
    '<circle class="eye eye-l" cx="55.5" cy="21.5" r="1.7" fill="' + eye + '" stroke="none"/>' +
    '<circle class="eye eye-r" cx="64.5" cy="21.5" r="1.7" fill="' + eye + '" stroke="none"/>' +
    '<path class="body" d="M60 36 C60 54, 58 72, 60 91"/>' +
    '<g class="arm-r">' +
    '<path class="bone" d="M60 46 L75 58 L88 73"/>' +
    '<g class="weapon">' +
    '<path class="blade" d="M88 73 C96 64, 104 52, 112 38" stroke="' + blade + '" stroke-width="4"/>' +
    '<line class="hilt" x1="83" y1="78" x2="93" y2="68" stroke="#d9a528" stroke-width="4"/>' +
    '</g>' +
    '<circle class="hand" cx="88" cy="73" r="4.5" fill="' + color + '" stroke="none"/>' +
    '</g>' +
    '<g class="arm-l">' +
    '<path class="bone" d="M60 46 L45 58 L32 73"/>' +
    '<rect class="shield" x="18" y="55" width="20" height="26" rx="5" fill="#3a4256" stroke="#8b93a7" stroke-width="3"/>' +
    '<circle class="hand" cx="32" cy="73" r="4.5" fill="' + color + '" stroke="none"/>' +
    '</g>' +
    '<path class="leg-l" d="M60 91 L50 116 L42 141"/>' +
    '<path class="leg-r" d="M60 91 L70 116 L78 141"/>' +
    '<circle class="foot foot-l" cx="42" cy="142" r="3.5" fill="' + color + '" stroke="none"/>' +
    '<circle class="foot foot-r" cx="78" cy="142" r="3.5" fill="' + color + '" stroke="none"/>' +
    '</g>' +
    '</svg>';
}

// 小图标（攻击/防御/强化/偷取），用于属性与卡牌展示
function miniIcon(type) {
  switch (type) {
    case 'atk':
      return '<svg class="ico" viewBox="0 0 20 20"><path d="M3.5 16.5 L16.5 3.5 M16.5 3.5 h-5 M16.5 3.5 v5" stroke="#ff8b7c" stroke-width="2.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    case 'def':
      return '<svg class="ico" viewBox="0 0 20 20"><path d="M10 1.8 l6.2 2.2 v5.4 c0 3.8-2.6 7-6.2 8.8 -3.6-1.8-6.2-5-6.2-8.8 V4 z" fill="none" stroke="#7cc7ff" stroke-width="2" stroke-linejoin="round"/></svg>';
    case 'enh':
      return '<svg class="ico" viewBox="0 0 20 20"><path d="M10 2 l2.2 5.8 L18 10 l-5.8 2.2 L10 18 l-2.2-5.8 L2 10 l5.8-2.2 Z" fill="#ffd76a"/></svg>';
    case 'steal':
      return '<svg class="ico" viewBox="0 0 20 20"><path d="M4 11 L13 2 M13 2 H8 M13 2 v5" stroke="#b48cf0" stroke-width="2.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    case 'give':
      return '<svg class="ico" viewBox="0 0 20 20"><path d="M5 17 V3 M5 4 h9 l-2.2 2.8 L14 9.6 H5" stroke="#9aa2b5" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  }
  return '';
}

function renderFighter(panel, f, name, meFlag, pose, buff) {
  var hp = f.getHealth();
  var maxHp = 150;
  var pct = Math.max(0, Math.min(100, hp / maxHp * 100));
  var cls = pct <= 30 ? 'hpfill low' : 'hpfill';
  var atkBar = Math.max(3, Math.min(100, f.getAtk() / 30 * 100));
  var defBar = Math.max(3, Math.min(100, f.getDef() / 30 * 100));

  // 新增的buff高亮（对比回合开始时的快照，整个回合内保持一致）
  var prevTypes = panel._prevBuffTypes || {};
  // 对手的进攻性buff类型保密（仅显示数量），完美防御仍可见
  var hiddenCount = 0;
  var hiddenFresh = false;
  var buffs = f.getAllBuff().map(function (b) {
    if (!meFlag && b.type !== 4) {
      hiddenCount++;
      if (!prevTypes[b.type]) hiddenFresh = true;
      return '';
    }
    return '<span class="buff-chip' + (prevTypes[b.type] ? '' : ' fresh') + '">' +
      esc(PvPGame.buffName(b.type)) + '(' + b.remainRound + ')</span>';
  }).join('');
  if (hiddenCount > 0) {
    buffs = '<span class="buff-chip secret' + (hiddenFresh ? ' fresh' : '') + '">神秘buff×' + hiddenCount + '</span>' + buffs;
  }

  var defChip = f.getDefCount() > 0
    ? '<span class="card-chip perfect">' + miniIcon('def') + '×' + f.getDefCount() + '</span>'
    : '';

  panel.innerHTML =
    '<div class="fname ' + (meFlag ? 'me' : 'opp') + '">' + esc(name) + '</div>' +
    '<div class="fighter-body">' +
      '<div class="stat-zone">' +
        '<div class="hpbar"><div class="' + cls + '" style="width:' + pct.toFixed(1) + '%"></div>' +
        '<span class="hptext">HP ' + hp + '/' + maxHp + '</span></div>' +
        '<div class="stat-row">' +
          '<div class="statbar atk">' + miniIcon('atk') + '<div class="sbar"><i style="width:' + atkBar.toFixed(1) + '%"></i></div><b>' + f.getAtk() + '</b></div>' +
          '<div class="statbar def">' + miniIcon('def') + '<div class="sbar"><i style="width:' + defBar.toFixed(1) + '%"></i></div><b>' + f.getDef() + '</b></div>' +
        '</div>' +
        '<div class="card-row">' +
          '<span class="card-chip atk">' + miniIcon('atk') + '×' + f.getCardAtk() + '</span>' +
          '<span class="card-chip def">' + miniIcon('def') + '×' + f.getCardDef() + '</span>' +
          '<span class="card-chip enh">' + miniIcon('enh') + '×' + f.getCardEnhance() + '</span>' +
          '<span class="card-chip steal">' + miniIcon('steal') + '×' + f.getCardSteal() + '</span>' +
          defChip +
        '</div>' +
        '<div class="buffs">' + (buffs ? buffs : '') + '</div>' +
      '</div>' +
      '<div class="stickman-zone' + (pose === 'attack' ? ' lunge' : '') + '">' + stickmanSVG(pose, meFlag, buff) + '</div>' +
    '</div>';
}

function renderBattle(roundLabel) {
  if (role === 'host') {
    renderFighter(elMePanel, hostMe, '你（房主）', true, poseMe, buffMe);
    renderFighter(elOppPanel, hostOpp, '对手', false, poseOpp, buffOpp);
  } else {
    renderFighter(elMePanel, cYou, '你', true, poseMe, buffMe);
    renderFighter(elOppPanel, cOpp, '对手', false, poseOpp, buffOpp);
  }
  if (roundLabel) setStatus(roundLabel);
}

// 记录双方当前buff作为“旧buff”基准，本回合新出现的buff会高亮
function snapshotBuffTypes() {
  var me = role === 'host' ? hostMe : cYou;
  var opp = role === 'host' ? hostOpp : cOpp;
  if (!me || !opp) return;
  function snap(panel, f) {
    var t = {};
    f.getAllBuff().forEach(function (b) { t[b.type] = (t[b.type] || 0) + 1; });
    panel._prevBuffTypes = t;
  }
  snap(elMePanel, me);
  snap(elOppPanel, opp);
}

// ==================== 行动按钮（卡牌风格） ====================
function makeActionButtons(onAct) {
  clearActions();
  var you = (role === 'host') ? hostMe : cYou;
  var stock = [you.getCardAtk(), you.getCardDef(), you.getCardEnhance(), you.getCardSteal()];
  var defs = [
    { v: 1, icon: 'atk', label: '攻击', tip: '消耗1张攻击卡，攻击对手' },
    { v: 2, icon: 'def', label: '防御', tip: '消耗1张防御卡，架起护盾' },
    { v: 3, icon: 'enh', label: '强化', tip: '消耗1张强化卡，选择一个buff加持' },
    { v: 4, icon: 'steal', label: '偷取', tip: '消耗1张偷取卡，偷取对手的buff' }
  ];
  defs.forEach(function (d) {
    var b = document.createElement('button');
    b.className = 'card-btn ' + d.icon;
    b.title = d.tip;
    if (stock[d.v - 1] <= 0) b.disabled = true;
    if (typeof b.setAttribute === 'function') b.setAttribute('data-count', stock[d.v - 1]);
    b.textContent = d.label; // 先设置文本：真DOM与假DOM的 textContent 都正确
    b.innerHTML = '<span class="card-ico">' + miniIcon(d.icon) + '</span>' +
      '<span class="card-label">' + d.label + '</span>';
    b.onclick = function () {
      sfx.click();
      if (d.v === 3) {
        showCardModal('使用强化卡', '选择一个buff加持（消耗1张强化卡）', [
          { label: '暴怒一击', desc: '攻击伤害 +7', value: 1, icon: 'atk' },
          { label: '破甲突袭', desc: '攻击无视对手防御', value: 2, icon: 'atk' },
          { label: '迎头痛击', desc: '攻击额外 +3 伤害，双方攻击时触发角力', value: 3, icon: 'atk' },
          { label: '完美防御', desc: '完全反弹受到的攻击', value: 4, icon: 'def' }
        ], function (extra) { onAct(3, extra); }, function () { makeActionButtons(onAct); });
      } else {
        onAct(d.v, 0);
      }
    };
    elActions.appendChild(b);
  });
  // 跳过：独立按钮（非卡牌）
  var skip = document.createElement('button');
  skip.className = 'btn skip-btn';
  skip.title = '跳过本回合行动，立刻获得1张卡牌';
  skip.textContent = '跳过';
  skip.onclick = function () {
    sfx.click();
    showModal('跳过本回合', '跳过本回合行动，可立刻获得一张卡牌（1.攻击卡 2.防御卡）', [
      { label: '攻击卡', value: 1, tip: '立刻获得1张攻击卡' },
      { label: '防御卡', value: 2, tip: '立刻获得1张防御卡' }
    ], function (extra) { onAct(5, extra); }, function () { makeActionButtons(onAct); });
  };
  elActions.appendChild(skip);
}

// 下一回合自动进入的倒计时（>0 时开启；点击按钮或自动到时都会触发）
var nextAutoTimerId = null;

function clearNextAuto() {
  if (nextAutoTimerId) { clearTimeout(nextAutoTimerId); nextAutoTimerId = null; }
}

// label: 按钮文字；fn: 动作；autoSeconds: 若>0，等待该秒数后自动执行（期间点击立即执行）
function showNextButton(label, fn, autoSeconds) {
  clearNextAuto();
  clearActions();
  var b = document.createElement('button');
  b.className = 'btn primary';
  b.textContent = label || '下一回合';
  b.title = autoSeconds ? '进入下一回合（' + autoSeconds + ' 秒后自动进入，点击可立即进入）' : '进入下一回合';
  var done = false;
  function go() {
    if (done) return;
    done = true;
    clearNextAuto();
    fn();
  }
  b.onclick = function () { sfx.click(); go(); };
  elActions.appendChild(b);
  if (autoSeconds) {
    var left = autoSeconds;
    setStatus(left + ' 秒后自动进入下一回合，点击可立即开始');
    (function tick() {
      nextAutoTimerId = setTimeout(function () {
        if (done) return;
        left--;
        if (left <= 0) { go(); return; }
        setStatus(left + ' 秒后自动进入下一回合，点击可立即开始');
        tick();
      }, 1000);
    })();
  }
}

// ==================== 开局准备阶段 ====================
// 双方都点击“准备”后，房主才开始第一回合；方便不熟悉的玩家先熟悉界面。
function showReadyButton(label, fn, disabled) {
  clearActions();
  var b = document.createElement('button');
  b.className = 'btn primary';
  b.textContent = label;
  b.title = '先熟悉一下界面，准备好了再点击';
  if (disabled) b.disabled = true;
  b.onclick = function () { sfx.click(); if (fn) fn(); };
  elActions.appendChild(b);
}

var hostReady = false;
var clientReady = false;

function hostEnterReady() {
  hostReady = false;
  clientReady = false;
  hostMe = new PvPGame.Fighter(150, 15, 12, 0, 4, 4, 3, 2);
  hostOpp = new PvPGame.Fighter(150, 15, 12, 0, 4, 4, 3, 2);
  poseMe = 'idle';
  poseOpp = 'idle';
  buffMe = '';
  buffOpp = '';
  elLog.innerHTML = '';
  elSettlement.classList.add('hidden');
  stopRoundTimer();
  snapshotBuffTypes();
  renderBattle('对手已加入，请先熟悉界面，点击下方“准备”开始对战');
  showReadyButton('准备', hostMarkReady);
}

function hostMarkReady() {
  if (hostReady) return;
  hostReady = true;
  sendRaw('READY');
  setStatus('你已准备，等待对方准备...');
  showReadyButton('已准备，等待对方', null, true);
  hostCheckReady();
}

function hostCheckReady() {
  if (hostReady && clientReady) {
    setStatus('双方已准备，对战开始！');
    hostStartGame();
  }
}

function clientEnterReady() {
  cYou = new PvPGame.Fighter(150, 15, 12, 0, 4, 4, 3, 2);
  cOpp = new PvPGame.Fighter(150, 15, 12, 0, 4, 4, 3, 2);
  poseMe = 'idle';
  poseOpp = 'idle';
  buffMe = '';
  buffOpp = '';
  elSettlement.classList.add('hidden');
  stopRoundTimer();
  snapshotBuffTypes();
  renderBattle('已加入房间，请先熟悉界面，点击下方“准备”开始对战');
  showReadyButton('准备', clientMarkReady);
}

function clientMarkReady() {
  sendRaw('READY');
  setStatus('你已准备，等待房主开始对战...');
  showReadyButton('已准备，等待开始', null, true);
}

// ==================== 房主：权威逻辑 ====================
function onHostMsg(s) {
  if (s.indexOf('ACT:') === 0) hostOnClientAct(s.slice(4));
  else if (s.indexOf('PICK:') === 0) hostOnClientPick(s.slice(5));
  else if (s === 'READY') {
    clientReady = true;
    logLine('对方已准备');
    hostCheckReady();
  }
}

var hostMe, hostOpp;
var hostRound = 0;
var hostHalf = { halfEnhance: 0, halfSteal: 0 };
var hostOppHalf = { halfEnhance: 0, halfSteal: 0 };
var hostAct = 0, hostExtra = 0;
var clientAct = null, clientExtra = 0;
var hostRoundActive = false;
var hostGameOver = false;
var hostOwnPicked = false;
var hostRewardPhase = false;

function hostStartGame() {
  hostMe = new PvPGame.Fighter(150, 15, 12, 0, 4, 4, 3, 2);
  hostOpp = new PvPGame.Fighter(150, 15, 12, 0, 4, 4, 3, 2);
  hostRound = 0;
  hostHalf = { halfEnhance: 0, halfSteal: 0 };
  hostOppHalf = { halfEnhance: 0, halfSteal: 0 };
  hostGameOver = false;
  hostRewardPhase = false;
  elLog.innerHTML = '';
  sendRaw('STATE:0|' + PvPGame.serializeFighter(hostOpp) + '|' + PvPGame.serializeFighter(hostMe));
  hostStartRound();
}

function hostStartRound() {
  hostAct = 0; hostExtra = 0;
  clientAct = null; clientExtra = 0;
  hostRoundActive = true;
  hostRewardPhase = false;
  hostOwnPicked = false;
  poseMe = 'idle';
  poseOpp = 'idle';
  buffMe = '';
  buffOpp = '';
  elSettlement.classList.add('hidden');
  snapshotBuffTypes();
  renderBattle('回合 ' + (hostRound + 1) + '：请选择行动');
  sendRaw('ROUND:' + hostRound);
  makeActionButtons(hostChooseAction);
  startRoundTimer(hostOnTimeout);
}

function hostOnTimeout() {
  if (!hostRoundActive || hostGameOver) return;
  logLine('⏱ 时间到，自动出牌！');
  if (hostAct === 0) {
    var a = autoPlay(hostMe);
    hostAct = a.act; hostExtra = a.extra;
  }
  if (clientAct === null) {
    var b = autoPlay(hostOpp);
    clientAct = b.act; clientExtra = b.extra;
  }
  hostResolve();
}

function hostChooseAction(act, extra) {
  if (!hostRoundActive || hostGameOver) return;
  var me = hostMe;
  var hasCard = act === 1 ? me.getCardAtk() > 0
    : act === 2 ? me.getCardDef() > 0
    : act === 3 ? me.getCardEnhance() > 0
    : act === 4 ? me.getCardSteal() > 0
    : true;
  if (!hasCard) { setStatus('对应卡牌不足，请重新选择'); return; }
  hostAct = act;
  hostExtra = extra;
  setStatus('已选择行动，等待对方行动...');
  if (clientAct !== null) hostResolve();
}

function hostOnClientAct(payload) {
  if (!hostRoundActive || hostGameOver) return;
  var parts = String(payload).split(':');
  var act = parseInt(parts[0], 10);
  var extra = parts.length > 1 ? parseInt(parts[1], 10) : 0;
  if (isNaN(act) || act < 1 || act > 5) act = 5;
  if (act === 3 && (isNaN(extra) || extra < 1 || extra > 4)) extra = 1;
  if (act === 5 && (isNaN(extra) || extra < 1 || extra > 2)) extra = 1;
  var opp = hostOpp;
  var hasCard = act === 1 ? opp.getCardAtk() > 0
    : act === 2 ? opp.getCardDef() > 0
    : act === 3 ? opp.getCardEnhance() > 0
    : act === 4 ? opp.getCardSteal() > 0
    : true;
  if (!hasCard) { act = 5; extra = 1; }
  clientAct = act;
  clientExtra = extra;
  if (hostAct !== 0) hostResolve();
}

function hostResolve() {
  hostRoundActive = false;
  stopRoundTimer();
  var out = { text: '', write: function (s) { this.text += s; } };

  // 行动预处理：强化加buff / 放弃得卡
  if (hostAct === 3) hostMe.addBuff(hostExtra);
  else if (hostAct === 5) {
    if (hostExtra === 1) hostMe.setCardAtk(hostMe.getCardAtk() + 1);
    else hostMe.setCardDef(hostMe.getCardDef() + 1);
  }
  if (clientAct === 3) hostOpp.addBuff(clientExtra);
  else if (clientAct === 5) {
    if (clientExtra === 1) hostOpp.setCardAtk(hostOpp.getCardAtk() + 1);
    else hostOpp.setCardDef(hostOpp.getCardDef() + 1);
  }

  var hpMeBefore = hostMe.getHealth();
  var hpOppBefore = hostOpp.getHealth();
  // 在 buff 被本回合消耗之前，记录双方攻击buff风格用于动画
  var meBuff = firstAttackBuff(hostMe);
  var oppBuff = firstAttackBuff(hostOpp);
  PvPGame.roundAction(hostMe, hostOpp, hostAct, clientAct, out);
  hostMe.updateBuffTurn(out, '%Y');
  hostOpp.updateBuffTurn(out, '%O');
  hostRound++;

  var logText = out.text;

  // 广播给客户端（客户端视角）
  sendRaw('LOG:' + PvPGame.renderNarrative(logText, false));
  sendRaw('STATE:' + hostRound + '|' + PvPGame.serializeFighter(hostOpp) + '|' + PvPGame.serializeFighter(hostMe));
  // FX:hostAct:clientAct:oppBuff(客户端看到的是房主buff):meBuff(客户端自己buff)
  sendRaw('FX:' + hostAct + ':' + clientAct + ':' + meBuff + ':' + oppBuff);

  // 房主本地显示
  logLine('———— 回合 ' + hostRound + ' ————');
  logLine(PvPGame.renderNarrative(logText, true));
  poseMe = poseFor(hostAct);
  poseOpp = poseFor(clientAct);
  buffMe = meBuff;
  buffOpp = oppBuff;
  renderBattle();
  setCharge(elMePanel, hostAct, clientAct, true);
  setCharge(elOppPanel, clientAct, hostAct, false);
  showSettlement(PvPGame.renderNarrative(logText, true), hostAct, clientAct);
  playBattleSounds(hostAct, clientAct, buffMe, buffOpp, logText);

  var dmgMe = hpMeBefore - hostMe.getHealth();
  var dmgOpp = hpOppBefore - hostOpp.getHealth();
  if (dmgOpp > 0) hitFx(elOppPanel, dmgOpp);
  if (dmgMe > 0) hitFx(elMePanel, dmgMe);

  var result = '';
  if (hostOpp.getHealth() <= 0 && hostMe.getHealth() <= 0) result = 'DRAW';
  else if (hostOpp.getHealth() <= 0) result = 'W';
  else if (hostMe.getHealth() <= 0) result = 'L';

  if (result) {
    hostGameOver = true;
    var clientResult = result === 'W' ? 'L' : result === 'L' ? 'W' : 'DRAW';
    sendRaw('END:' + clientResult);
    clearActions();
    if (result === 'W') sfx.win(); else if (result === 'L') sfx.lose();
    showGameOver(
      result === 'W' ? '恭喜你，你赢了！' : result === 'L' ? '你输了...' : '平局！',
      '对战结束'
    );
  } else {
    showNextButton('下一回合', hostNextRound, 6);
  }
}

function hostNextRound() {
  if (hostGameOver) return;
  if (PvPGame.isRewardRound(hostRound)) {
    hostStartReward();
  } else {
    hostStartRound();
  }
}

function hostStartReward() {
  // 防抖：已在补牌阶段或已选过牌时，忽略重复点击“下一回合”，杜绝反复领卡
  if (hostRewardPhase || hostOwnPicked) return;
  hostRewardPhase = true;
  hostOwnPicked = false;
  clearActions();
  sendRaw('REWARD:');
  showModal('回合结束补牌',
    '请选择一张卡片（强化/偷取需选择2次合成1张）\n强化卡合成进度：' + Math.floor(hostHalf.halfEnhance * 2) + '/2\n偷取卡合成进度：' + Math.floor(hostHalf.halfSteal * 2) + '/2',
    [
      { label: '攻击卡', value: 1, tip: '获得1张攻击卡' },
      { label: '防御卡', value: 2, tip: '获得1张防御卡' },
      { label: '强化卡', value: 3, tip: '积累强化卡（选2次合成1张）' },
      { label: '偷取卡', value: 4, tip: '积累偷取卡（选2次合成1张）' }
    ],
    function (pick) {
      var o = { text: '', write: function (s) { this.text += s; } };
      PvPGame.applyRewardCard(hostMe, pick, hostHalf, o);
      logLine('补牌：' + o.text);
      sfx.draw();
      poseMe = 'idle';
      poseOpp = 'idle';
      renderBattle();
      hostOwnPicked = true;
      if (clientPickDone) hostAfterReward();
    },
    function () {
      hostRewardPhase = false;
      showNextButton('下一回合', hostNextRound);
    });
}

var clientPickDone = false;

function hostOnClientPick(payload) {
  if (hostGameOver) return;
  var pick = parseInt(String(payload), 10);
  if (isNaN(pick) || pick < 1 || pick > 4) pick = 1;
  // 对方补牌选择对房主保密，仅同步状态不显示
  var discard = { text: '', write: function (s) { this.text += s; } };
  PvPGame.applyRewardCard(hostOpp, pick, hostOppHalf, discard);
  clientPickDone = true;
  if (hostOwnPicked) hostAfterReward();
}

function hostAfterReward() {
  clientPickDone = false;
  hostStartRound();
}

// ==================== 客户端：仅显示与输入 ====================
var cYou, cOpp;
var cRound = 0;
var cHalf = { halfEnhance: 0, halfSteal: 0 };
var pendingDmgYou = 0;
var pendingDmgOpp = 0;
var lastRoundText = '';
var clientPhase = 'awaitingStart'; // awaitingStart | roundStart | acted | nextButton | rewardWait | over
var clientRewardPending = false;
var clientGameOver = false;

function onClientMsg(s) {
  if (clientGameOver) {
    // 结束后仍允许显示最终 END
    if (s.indexOf('END:') === 0) clientOnEnd(s.slice(4));
    return;
  }
  if (s.indexOf('LOG:') === 0) {
    lastRoundText = PvPGame.renderNarrative(s.slice(4), false);
    logLine(lastRoundText);
  } else if (s === 'READY') {
    logLine('房主已准备，等待房主开始对战...');
  } else if (s.indexOf('STATE:') === 0) {
    clientOnState(s.slice(6));
  } else if (s.indexOf('ROUND:') === 0) {
    clientOnRound(parseInt(s.slice(6), 10));
  } else if (s.indexOf('REWARD:') === 0) {
    clientRewardPending = true;
    if (clientPhase === 'rewardWait') openClientReward();
  } else if (s.indexOf('FX:') === 0) {
    clientOnFx(s.slice(3));
  } else if (s.indexOf('END:') === 0) {
    clientOnEnd(s.slice(4));
  }
}

// 结算动作回放：hostAct 是对手动作、clientAct 是己方动作
function clientOnFx(payload) {
  stopRoundTimer();
  var fx = String(payload).split(':');
  var oppAct = parseInt(fx[0], 10);
  var meAct = parseInt(fx[1], 10);
  var oppBuff = (fx[2] || '').trim();
  var meBuff = (fx[3] || '').trim();
  poseOpp = isNaN(oppAct) ? 'giveup' : poseFor(oppAct);
  poseMe = isNaN(meAct) ? 'giveup' : poseFor(meAct);
  buffOpp = oppBuff;
  buffMe = meBuff;
  renderBattle();
  setCharge(elMePanel, meAct, oppAct, true);
  setCharge(elOppPanel, oppAct, meAct, false);
  showSettlement(lastRoundText, meAct, oppAct);
  playBattleSounds(meAct, oppAct, buffMe, buffOpp, lastRoundText);
  if (pendingDmgOpp > 0) { hitFx(elOppPanel, pendingDmgOpp); pendingDmgOpp = 0; }
  if (pendingDmgYou > 0) { hitFx(elMePanel, pendingDmgYou); pendingDmgYou = 0; }
}

function clientOnState(payload) {
  var parts = String(payload).split('|');
  if (parts.length !== 3) return;
  cRound = parseInt(parts[0], 10);
  if (isNaN(cRound)) cRound = 0;
  cYou = cYou || new PvPGame.Fighter();
  cOpp = cOpp || new PvPGame.Fighter();
  var hpYouBefore = cYou.getHealth();
  var hpOppBefore = cOpp.getHealth();
  if (!PvPGame.parseFighter(parts[1], cYou)) return;
  if (!PvPGame.parseFighter(parts[2], cOpp)) return;

  // 伤害飘字延后到 FX 回放后触发，避免被随后的渲染覆盖
  pendingDmgOpp = hpOppBefore - cOpp.getHealth();
  pendingDmgYou = hpYouBefore - cYou.getHealth();

  if (clientPhase === 'acted') {
    // 结算完成：展示下一回合按钮（若有人血量归零则等待 END 消息）
    if (cYou.getHealth() <= 0 || cOpp.getHealth() <= 0) {
      setStatus('对战结束，等待结果...');
    } else {
      clientPhase = 'nextButton';
      showNextButton('下一回合', clientNext, 6);
    }
  }
}

function clientOnRound(n) {
  if (clientPhase === 'over') return;
  clientPhase = 'roundStart';
  clientRewardPending = false;
  poseMe = 'idle';
  poseOpp = 'idle';
  buffMe = '';
  buffOpp = '';
  elSettlement.classList.add('hidden');
  snapshotBuffTypes();
  renderBattle('回合 ' + (n + 1) + '：请选择行动');
  makeActionButtons(clientChooseAction);
  startRoundTimer(clientOnTimeout);
}

function clientOnTimeout() {
  if (clientPhase !== 'roundStart') return;
  logLine('⏱ 时间到，自动出牌！');
  var a = autoPlay(cYou);
  clientChooseAction(a.act, a.extra);
}

function clientChooseAction(act, extra) {
  if (clientPhase !== 'roundStart') return;
  stopRoundTimer();
  var msg = 'ACT:' + act;
  if (act === 3 || act === 5) msg += ':' + extra;
  sendRaw(msg);
  clientPhase = 'acted';
  setStatus('已行动，等待主机结算...');
  clearActions();
}

function clientNext() {
  if (clientPhase === 'rewardWait' || clientPhase === 'reward' || clientPhase === 'rewardDone') return;
  clearActions();
  clientPhase = 'rewardWait';
  if (clientRewardPending) openClientReward();
}

function openClientReward() {
  if (clientPhase === 'reward' || clientPhase === 'rewardDone') return;
  clientPhase = 'reward';
  clientRewardPending = false;
  showModal('回合结束补牌',
    '请选择一张卡片（强化/偷取需选择2次合成1张）\n强化卡合成进度：' + Math.floor(cHalf.halfEnhance * 2) + '/2\n偷取卡合成进度：' + Math.floor(cHalf.halfSteal * 2) + '/2',
    [
      { label: '攻击卡', value: 1, tip: '获得1张攻击卡' },
      { label: '防御卡', value: 2, tip: '获得1张防御卡' },
      { label: '强化卡', value: 3, tip: '积累强化卡（选2次合成1张）' },
      { label: '偷取卡', value: 4, tip: '积累偷取卡（选2次合成1张）' }
    ],
    function (pick) {
      var o = { text: '', write: function (s) { this.text += s; } };
      PvPGame.applyRewardCard(cYou, pick, cHalf, o);
      logLine('补牌：' + o.text);
      sfx.draw();
      poseMe = 'idle';
      poseOpp = 'idle';
      renderBattle();
      sendRaw('PICK:' + pick);
      clientPhase = 'rewardDone';
    },
    function () {
      clientPhase = 'nextButton';
      showNextButton('下一回合', clientNext);
    });
}

function clientOnEnd(res) {
  if (clientGameOver) return;
  clientGameOver = true;
  clientPhase = 'over';
  stopRoundTimer();
  clearActions();
  closeModal();
  if (res === 'W') { sfx.win(); showGameOver('恭喜你，你赢了！', '对战结束'); }
  else if (res === 'L') { sfx.lose(); showGameOver('你输了...', '对战结束'); }
  else showGameOver('平局！', '对战结束');
}

// ==================== 启动 ====================
buildLegend();
connect();
