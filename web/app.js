/* z-term: casca própria (sem iframe) para o ttyd 1.7.x.
 * Protocolo: GET <base>token -> WebSocket <base>ws (subprotocolo "tty"), com <base> relativo
 * à página (config.js: ZTERM_CONFIG.ttydBase; padrão "../"; "./" quando o próprio ttyd serve a página).
 * O token devolvido pelo ttyd equivale à credencial: fica só em memória, nunca em log ou storage. */
(() => {
  'use strict';

  const CONFIG = Object.assign({ ttydBase: '../', title: '', macros: null }, window.ZTERM_CONFIG || {});
  const BASE_URL = new URL(CONFIG.ttydBase || './', location.href);
  if (!BASE_URL.pathname.endsWith('/')) BASE_URL.pathname += '/';
  BASE_URL.search = ''; BASE_URL.hash = '';
  const TOKEN_URL = new URL('token', BASE_URL).href;
  const WS_URL = (() => { const u = new URL('ws', BASE_URL); u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:'; u.search = location.search; return u.href; })();
  // Página clássica do ttyd: só existe como endereço separado quando a casca não é servida pelo próprio ttyd.
  const CLASSIC_URL = BASE_URL.pathname === new URL('./', location.href).pathname ? '' : BASE_URL.href;
  const HOST_LABEL = String(CONFIG.title || location.hostname || 'terminal');
  const $ = (sel, root = document) => root.querySelector(sel);
  const root = document.documentElement;
  const el = (tag, attrs = {}, ...kids) => {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === false || v == null) continue;
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k in node && k !== 'list') node[k] = v;
      else node.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids) if (kid != null) node.append(kid);
    return node;
  };

  /* ---------- armazenamento (funciona sem localStorage) ---------- */
  const mem = {};
  let storageOk = true;
  const store = {
    get(key, fallback) {
      try {
        const raw = localStorage.getItem(key);
        return raw == null ? (key in mem ? mem[key] : fallback) : JSON.parse(raw);
      } catch (_) { storageOk = false; return key in mem ? mem[key] : fallback; }
    },
    set(key, value) {
      mem[key] = value;
      try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch (_) { storageOk = false; return false; }
    },
  };
  const K_SET = 'zterm.settings.v1';
  const K_MAC = 'zterm.macros.v1';

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const isTouch = window.matchMedia('(pointer: coarse)').matches;
  const wideQuery = window.matchMedia('(min-width: 1000px)');
  root.classList.toggle('touch', isTouch);

  const FONTS = {
    vt323: { label: 'VT323', name: 'VT323', family: '"VT323", "IBM Plex Mono", ui-monospace, Menlo, Consolas, monospace', size: 20, bold: '400' },
    plex: { label: 'PLEX', name: 'IBM Plex Mono', family: '"IBM Plex Mono", ui-monospace, Menlo, Consolas, monospace', size: 14, bold: '700' },
  };
  const THEMES = { p1: 'VERDE P1', p3: 'ÂMBAR P3', p4: 'BRANCO P4' };
  const settings = Object.assign(
    { theme: 'p1', font: 'vt323', sizes: {}, glow: true, scan: true, curve: true, mono: false, open: { left: false, right: false } },
    store.get(K_SET, {}) || {});
  if (!THEMES[settings.theme]) settings.theme = 'p1';
  if (!FONTS[settings.font]) settings.font = 'vt323';
  settings.sizes = Object.assign({}, settings.sizes);
  settings.open = Object.assign({ left: false, right: false }, settings.open);
  const saveSettings = () => store.set(K_SET, settings);
  const fontSize = () => Math.min(40, Math.max(8, Number(settings.sizes[settings.font]) || FONTS[settings.font].size));

  // Carrega as fontes das regras @font-face pela API FontFace antes de o xterm medir as células.
  // (Não depende do carregamento preguiçoso do CSS; funciona igual com URL relativa ou data: inline.)
  const fontJobs = {};
  function ensureFont(id) {
    const family = FONTS[id].name;
    if (fontJobs[family]) return fontJobs[family];
    const jobs = [];
    try {
      for (const sheet of document.styleSheets) {
        let rules;
        try { rules = sheet.cssRules; } catch (_) { continue; }
        for (const rule of rules) {
          if (!(window.CSSFontFaceRule && rule instanceof CSSFontFaceRule)) continue;
          const st = rule.style;
          if (st.getPropertyValue('font-family').replace(/["']/g, '').trim() !== family) continue;
          const face = new FontFace(family, st.getPropertyValue('src'), { weight: st.getPropertyValue('font-weight') || '400', unicodeRange: st.getPropertyValue('unicode-range') || 'U+0-10FFFF' });
          jobs.push(face.load().then(loaded => { document.fonts.add(loaded); }, () => {}));
        }
      }
    } catch (_) {}
    fontJobs[family] = Promise.race([Promise.all(jobs), new Promise(r => setTimeout(r, 2500))]);
    return fontJobs[family];
  }

  /* ---------- tema ---------- */
  const hex = c => { const m = /^#?([0-9a-f]{6})$/i.exec(c.trim()); const n = parseInt(m ? m[1] : '33ff66', 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
  const mix = (a, b, t) => '#' + hex(a).map((v, i) => Math.round(v + (hex(b)[i] - v) * t).toString(16).padStart(2, '0')).join('');
  function xtermTheme() {
    const css = getComputedStyle(root);
    const fg = css.getPropertyValue('--fg').trim() || '#33ff66';
    const bg = css.getPropertyValue('--bg').trim() || '#030b05';
    const base = { foreground: fg, background: bg, cursor: fg, cursorAccent: bg, selectionBackground: mix(bg, fg, .45), selectionForeground: bg };
    if (settings.mono) {
      const s = t => mix(bg, fg, t);
      return Object.assign(base, {
        black: s(.18), red: s(.7), green: s(.85), yellow: s(.95), blue: s(.55), magenta: s(.65), cyan: s(.8), white: s(.9),
        brightBlack: s(.42), brightRed: s(.82), brightGreen: s(1), brightYellow: s(1), brightBlue: s(.7), brightMagenta: s(.78), brightCyan: s(.92), brightWhite: s(1),
      });
    }
    return Object.assign(base, {
      black: '#1c1c1c', red: '#ff5c57', green: '#5af78e', yellow: '#f3f99d', blue: '#57c7ff', magenta: '#ff6ac1', cyan: '#9aedfe', white: '#e8e8e6',
      brightBlack: '#7a7a7a', brightRed: '#ff8a86', brightGreen: '#8dffb0', brightYellow: '#ffffc0', brightBlue: '#8fd9ff', brightMagenta: '#ff9ad6', brightCyan: '#c4f6ff', brightWhite: '#ffffff',
    });
  }
  function applyLook() {
    root.dataset.theme = settings.theme;
    root.classList.toggle('fx-glow', !!settings.glow);
    root.classList.toggle('fx-scanlines', !!settings.scan);
    root.classList.toggle('fx-curve', !!settings.curve);
    const theme = xtermTheme();
    const meta = $('meta[name="theme-color"]');
    if (meta) meta.content = theme.background;
    if (term) {
      term.options.theme = theme;
      const font = FONTS[settings.font];
      term.options.fontFamily = font.family;
      term.options.fontWeightBold = font.bold;
      term.options.fontSize = fontSize();
      scheduleFit();
    }
  }

  /* ---------- sequências de teclas (herdado do app.js anterior) ---------- */
  function keyData(key, ctrl, shift, alt) {
    const modifier = 1 + (shift ? 1 : 0) + (alt ? 2 : 0) + (ctrl ? 4 : 0);
    if (key.startsWith('Arrow')) {
      const letter = { ArrowUp: 'A', ArrowDown: 'B', ArrowRight: 'C', ArrowLeft: 'D' }[key];
      if (!letter) return null;
      if (ctrl || shift || alt) return `\x1b[1;${modifier}${letter}`;
      return `\x1b[${letter}`;
    }
    const fixed = { Enter: '\r', Tab: shift ? '\x1b[Z' : '\t', Backspace: ctrl ? '\x08' : '\x7f', Escape: '\x1b', Home: '\x1b[H', End: '\x1b[F', Insert: '\x1b[2~', Delete: '\x1b[3~', PageUp: '\x1b[5~', PageDown: '\x1b[6~' };
    if (Object.hasOwn(fixed, key)) return (alt && key !== 'Escape' ? '\x1b' : '') + fixed[key];
    const fn = { F1: ['\x1bOP', 'P'], F2: ['\x1bOQ', 'Q'], F3: ['\x1bOR', 'R'], F4: ['\x1bOS', 'S'], F5: ['\x1b[15~', 15], F6: ['\x1b[17~', 17], F7: ['\x1b[18~', 18], F8: ['\x1b[19~', 19], F9: ['\x1b[20~', 20], F10: ['\x1b[21~', 21], F11: ['\x1b[23~', 23], F12: ['\x1b[24~', 24] };
    if (fn[key]) {
      if (!(ctrl || shift || alt)) return fn[key][0];
      return typeof fn[key][1] === 'number' ? `\x1b[${fn[key][1]};${modifier}~` : `\x1b[1;${modifier}${fn[key][1]}`;
    }
    let value = key;
    if (shift && key.length === 1) {
      const shifted = { '1': '!', '2': '@', '3': '#', '4': '$', '5': '%', '6': '^', '7': '&', '8': '*', '9': '(', '0': ')', '-': '_', '=': '+', '[': '{', ']': '}', '\\': '|', ';': ':', "'": '"', ',': '<', '.': '>', '/': '?', '`': '~' };
      value = shifted[key] || key.toUpperCase();
    }
    if (ctrl) {
      if (/^[a-z]$/i.test(value)) value = String.fromCharCode(value.toUpperCase().charCodeAt(0) - 64);
      else if (value === ' ' || /^[\x40-\x5f]$/.test(value)) value = String.fromCharCode(value.charCodeAt(0) & 31);
      else if (value === '?') value = '\x7f';
    }
    if (alt) value = `\x1b${value}`;
    if ([...value].length !== 1 && !(alt && value.startsWith('\x1b'))) return null;
    return value;
  }
  // O que o xterm emite para teclas especiais -> nome da tecla, para aplicar CTRL/ALT armados.
  const REVERSE = { '\r': 'Enter', '\t': 'Tab', '\x7f': 'Backspace', '\x1b': 'Escape', '\x1b[3~': 'Delete', '\x1b[2~': 'Insert', '\x1b[5~': 'PageUp', '\x1b[6~': 'PageDown' };
  for (const [l, k] of [['A', 'ArrowUp'], ['B', 'ArrowDown'], ['C', 'ArrowRight'], ['D', 'ArrowLeft'], ['H', 'Home'], ['F', 'End']]) { REVERSE['\x1b[' + l] = k; REVERSE['\x1bO' + l] = k; }
  for (let i = 1; i <= 12; i++) REVERSE[keyData('F' + i, false, false, false)] = 'F' + i;

  /* ---------- modificadores (CTRL/ALT): armar, capturar, confirmar ----------
   * Toque arma; tocar de novo cancela. Armado, o próximo caractere digitado (teclado físico,
   * virtual ou botão da barra) é CAPTURADO: não vai ao shell. Enter (ou toque no chip) envia a
   * combinação; ESC ou o próprio modificador cancelam; Backspace solta o caractere capturado.
   * Um 2º caractere significa "mudei de ideia": desarma e envia tudo como texto normal.
   * Teclas sem ambiguidade (setas, TAB, HOME, F1...) enviam a combinação na hora.
   * Tudo passa por handleData (term.onData), que é o único caminho de entrada do xterm, seja
   * keydown normal, keydown 229 + input do teclado virtual ou fim de composição IME. */
  const mods = { ctrl: false, alt: false };
  let pendingKey = '';       // caractere capturado, aguardando Enter
  let composingKey = '';     // caractere ainda em composição no teclado virtual (só prévia no chip)
  let swallow = null;        // texto de composição já enviado como combinação pelo toque no chip
  const armed = () => mods.ctrl || mods.alt;
  const modNames = () => [mods.ctrl && 'CTRL', mods.alt && 'ALT'].filter(Boolean).join('+');
  function comboLabel(ch) {
    const shown = ch === ' ' ? 'SPC' : ch;
    if (mods.ctrl && !mods.alt) return '^' + shown.toUpperCase();
    return `${modNames()}+${shown}`;
  }
  function refreshMods() {
    for (const name of ['ctrl', 'alt']) {
      const b = $(`.k[data-mod="${name}"]`);
      if (!b) continue;
      b.classList.toggle('arm', mods[name]);
      b.setAttribute('aria-pressed', String(mods[name]));
      b.title = mods[name] ? 'armado: toque para cancelar' : 'toque para armar';
    }
    const chip = $('#chip');
    const ch = pendingKey || composingKey;
    chip.hidden = !armed();
    chip.classList.toggle('ready', !!ch);
    chip.textContent = !armed() ? '' : ch
      ? `${comboLabel(ch)}  ENTER envia · ${modNames()} cancela`
      : `${modNames()} armado: digite a tecla · ESC cancela`;
    // enquanto captura, o texto em composição do teclado virtual não aparece na tela
    root.classList.toggle('mod-capture', armed());
  }
  function disarm() {
    if (!armed() && !pendingKey && !composingKey) return;
    mods.ctrl = mods.alt = false;
    pendingKey = '';
    composingKey = '';
    refreshMods();
  }
  function confirmCombo() {
    const ch = pendingKey || composingKey;
    if (!ch || !armed()) return;
    // caractere ainda em composição: o teclado vai entregá-lo depois; esse texto é descartado
    if (!pendingKey) swallow = { text: ch, until: Date.now() + 3000 };
    const out = keyData(ch, mods.ctrl, false, mods.alt);
    disarm();
    sendInput(out === null ? ch : out);
  }
  function handleData(data) {
    if (swallow) {
      const s = swallow;
      swallow = null;
      if (Date.now() < s.until && data === s.text) return;
    }
    if (!armed()) { sendInput(data); return; }
    composingKey = '';
    if (!pendingKey) {
      if (data === '\x1b') { disarm(); return; }                          // ESC cancela
      if (data === '\r') { disarm(); sendInput(data); return; }           // nada capturado: Enter normal
      if (REVERSE[data]) {                                                // seta, Tab, Home, F5...: sem ambiguidade
        const out = keyData(REVERSE[data], mods.ctrl, false, mods.alt);
        disarm();
        sendInput(out === null ? data : out);
        return;
      }
      if ([...data].length === 1 && data >= ' ') { pendingKey = data; refreshMods(); return; } // captura
      disarm(); sendInput(data); return;                                  // colagem ou palavra inteira: texto normal
    }
    if (data === '\r') { confirmCombo(); return; }                        // Enter confirma e é consumido
    if (data === '\x1b') { disarm(); return; }
    if (data === '\x7f') { pendingKey = ''; refreshMods(); return; }      // Backspace solta a captura
    const text = pendingKey + data;                                       // mudou de ideia: segue como texto
    disarm();
    sendInput(text);
  }
  // Prévia durante a composição IME (Gboard): o caractere só chega ao onData quando a palavra fecha.
  function onComposition(ev) {
    if (!armed()) return;
    const text = String(ev.data || '');
    if (pendingKey) { if (text) { const first = pendingKey; disarm(); sendInput(first); } return; }
    if ([...text].length <= 1) { composingKey = text; refreshMods(); return; }
    disarm(); // 2+ caracteres em composição: digitação normal, a palavra inteira segue ao fechar
  }

  /* ---------- terminal ---------- */
  let term = null;
  let fit = null;
  let fitTimer = 0;
  function scheduleFit() {
    clearTimeout(fitTimer);
    fitTimer = setTimeout(() => { try { fit.fit(); } catch (_) {} }, 40);
  }
  function setFontSize(px, quiet) {
    const size = Math.min(40, Math.max(8, Math.round(px)));
    if (size === fontSize()) return;
    settings.sizes[settings.font] = size;
    saveSettings();
    term.options.fontSize = size;
    scheduleFit();
    if (!quiet) toast(`fonte ${size}px`);
  }

  /* ---------- ttyd ---------- */
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const FLOW = { limit: 100000, high: 10, low: 4 };
  let ws = null;
  let state = 'connecting';
  let attempt = 0;
  let retryTimer = 0;
  let countdownTimer = 0;
  let everOpened = false;
  let connecting = false;
  let written = 0;
  let pending = 0;

  const STATE_TEXT = { connecting: 'CONECTANDO', online: 'ONLINE', retry: 'RECONECTANDO', offline: 'OFFLINE', auth: 'LOGIN', ended: 'ENCERRADA' };
  function setState(next) {
    state = next;
    $('#conn').dataset.state = next;
    $('#conn-text').textContent = STATE_TEXT[next] || next.toUpperCase();
  }
  function banner(title, text, button, onClick, showLink) {
    const node = $('#banner');
    if (!title) { node.hidden = true; return; }
    $('#banner-title').textContent = title;
    $('#banner-text').textContent = text || '';
    const btn = $('#banner-btn');
    btn.hidden = !button;
    btn.textContent = button || '';
    btn.onclick = onClick || null;
    const link = $('#banner-link');
    link.hidden = !(showLink && CLASSIC_URL);
    if (CLASSIC_URL) link.href = CLASSIC_URL;
    node.hidden = false;
  }

  function wsSend(bytes) {
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    ws.send(bytes);
    return true;
  }
  function sendInput(data) {
    if (!data) return true;
    const body = typeof data === 'string' ? enc.encode(data) : data;
    const out = new Uint8Array(body.length + 1);
    out[0] = 0x30; // '0' = INPUT
    out.set(body, 1);
    return wsSend(out);
  }
  function sendResize() {
    if (term) wsSend(enc.encode('1' + JSON.stringify({ columns: term.cols, rows: term.rows })));
  }
  function writeOutput(bytes) {
    written += bytes.length;
    if (written > FLOW.limit) {
      term.write(bytes, () => {
        pending = Math.max(pending - 1, 0);
        if (pending < FLOW.low) wsSend(enc.encode('3')); // RESUME
      });
      pending++;
      written = 0;
      if (pending > FLOW.high) wsSend(enc.encode('2')); // PAUSE
    } else {
      term.write(bytes);
    }
  }

  async function connect() {
    if (connecting || (ws && ws.readyState <= WebSocket.OPEN)) return;
    connecting = true;
    clearTimeout(retryTimer);
    clearInterval(countdownTimer);
    setState(attempt ? 'retry' : 'connecting');
    // Token é opcional: ttyd sem -c devolve "", e atrás de um proxy que autentica sozinho o
    // endpoint pode nem existir. Só 401/403 significa "falta login"; no resto segue com token vazio.
    let token = '';
    try {
      const res = await fetch(TOKEN_URL, { credentials: 'include', cache: 'no-store' });
      if (res.status === 401 || res.status === 403) { connecting = false; needLogin(); return; }
      if (res.ok) { const data = await res.json(); token = String((data && data.token) || ''); }
    } catch (_) { token = ''; }
    let sock;
    try { sock = new WebSocket(WS_URL, ['tty']); } catch (_) { connecting = false; scheduleRetry(); return; }
    sock.binaryType = 'arraybuffer';
    ws = sock;
    connecting = false;
    let opened = false;
    sock.onopen = () => {
      opened = true;
      sock.send(enc.encode(JSON.stringify({ AuthToken: token, columns: term.cols, rows: term.rows })));
      token = '';
      written = 0; pending = 0;
      if (everOpened) { term.reset(); toast('reconectado · nova sessão de shell'); }
      everOpened = true;
      attempt = 0;
      setState('online');
      banner(null);
      if (!isTouch) term.focus();
    };
    sock.onmessage = ev => {
      if (typeof ev.data === 'string') return;
      const bytes = new Uint8Array(ev.data);
      if (!bytes.length) return;
      const payload = bytes.subarray(1);
      switch (bytes[0]) {
        case 0x30: writeOutput(payload); break;                     // '0' saída
        case 0x31: setTitle(dec.decode(payload)); break;             // '1' título
        case 0x32: break;                                            // '2' preferências do ttyd: a casca usa as próprias
        default: break;
      }
    };
    sock.onclose = ev => {
      if (ws !== sock) return;
      ws = null;
      token = '';
      if (opened && ev.code === 1000) {
        setState('ended');
        banner('Sessão encerrada', 'O shell terminou (exit). Abra uma nova sessão quando quiser.', 'NOVA SESSÃO', () => { attempt = 0; connect(); });
        return;
      }
      if (ev.code === 1008) { needLogin(); return; }
      scheduleRetry();
    };
    sock.onerror = () => {};
  }

  function scheduleRetry() {
    attempt++;
    const delay = Math.min(15, [1, 2, 3, 5, 8, 12][attempt - 1] || 15);
    let left = delay;
    const offline = navigator.onLine === false;
    setState(offline ? 'offline' : 'retry');
    const paint = () => banner(
      everOpened ? 'Conexão perdida' : 'Sem conexão com o terminal',
      `${offline ? 'Sem rede. ' : ''}Nova tentativa em ${left}s (tentativa ${attempt}). Ao reconectar, o ttyd abre um shell novo.`,
      'RECONECTAR AGORA', () => connect());
    paint();
    clearInterval(countdownTimer);
    countdownTimer = setInterval(() => { left = Math.max(0, left - 1); paint(); }, 1000);
    clearTimeout(retryTimer);
    retryTimer = setTimeout(connect, delay * 1000);
  }

  // Sem credencial Basic: o fetch do token normalmente já faz o navegador pedir login.
  // Se ele não pedir (ou o usuário cancelar), o botão carrega o token num iframe oculto da mesma
  // origem, o que dispara o prompt nativo; ao terminar, tenta conectar de novo.
  function needLogin() {
    clearTimeout(retryTimer);
    clearInterval(countdownTimer);
    setState('auth');
    banner('Login necessário', 'O terminal pede usuário e senha (Basic Auth). Toque em ENTRAR e informe a credencial.' + (CLASSIC_URL ? ' Se o navegador não perguntar, abra o terminal clássico em outra aba, faça login e volte.' : ''), 'ENTRAR', () => {
      const frame = $('#auth-frame');
      frame.onload = () => { frame.onload = null; frame.removeAttribute('src'); attempt = 0; connect(); };
      frame.src = `${TOKEN_URL}?login=${Date.now()}`;
    }, !!CLASSIC_URL);
  }
  function wake() {
    if (document.visibilityState !== 'visible') return;
    if (state === 'retry' || state === 'offline' || state === 'auth') { if (state === 'auth') attempt = 0; connect(); }
  }

  let titleText = '';
  function setTitle(text) {
    titleText = text;
    $('#title').textContent = text || HOST_LABEL;
    document.title = `${text || HOST_LABEL} · z-term`;
  }

  /* ---------- avisos e confirmação ---------- */
  let toastTimer = 0;
  function toast(text) {
    const node = $('#toast');
    node.textContent = text;
    node.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { node.hidden = true; }, 1800);
  }
  let modalDone = null;
  function confirmBox(title, text, okLabel, danger) {
    return new Promise(resolve => {
      if (modalDone) modalDone(false);
      const node = $('#modal');
      $('#modal-title').textContent = title;
      $('#modal-text').textContent = text;
      $('#modal-ok').textContent = okLabel || 'OK';
      $('#modal-ok').classList.toggle('danger', !!danger);
      node.classList.toggle('danger', !!danger);
      node.hidden = false;
      modalDone = ok => { modalDone = null; node.hidden = true; resolve(ok); };
      $('#modal-cancel').focus();
    });
  }
  $('#modal-ok').addEventListener('click', () => modalDone && modalDone(true));
  $('#modal-cancel').addEventListener('click', () => modalDone && modalDone(false));
  $('#modal').addEventListener('click', ev => { if (ev.target.id === 'modal' && modalDone) modalDone(false); });

  /* ---------- área de transferência ---------- */
  function screenText() {
    const buf = term.buffer.active;
    const lines = [];
    for (let i = 0; i < term.rows; i++) {
      const line = buf.getLine(buf.viewportY + i);
      lines.push(line ? line.translateToString(true) : '');
    }
    return lines.join('\n').replace(/\s+$/, '');
  }
  async function doCopy() {
    let text = term.getSelection();
    let what = 'seleção copiada';
    if (!text) { text = screenText(); what = 'tela visível copiada'; }
    if (!text) { toast('nada para copiar'); return; }
    try {
      await navigator.clipboard.writeText(text);
      toast(what);
    } catch (_) {
      const area = el('textarea', { value: text, readOnly: true, style: 'position:fixed;left:-999px;top:0' });
      document.body.append(area);
      area.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (__) {}
      area.remove();
      toast(ok ? what : 'cópia bloqueada pelo navegador');
    }
  }
  async function doPaste() {
    try {
      const text = await navigator.clipboard.readText();
      if (!text) { toast('área de transferência vazia'); return; }
      term.paste(text);
    } catch (_) {
      toast('colar bloqueado: use o colar do teclado');
    }
  }

  /* ---------- barra de teclas ---------- */
  const K = (label, key, extra) => Object.assign({ label, key }, extra);
  const KEY_PAGES = [
    [K('ESC', 'Escape'), K('TAB', 'Tab'), K('CTRL', null, { mod: 'ctrl' }), K('ALT', null, { mod: 'alt' }),
      K('<', 'ArrowLeft', { rep: 1, aria: 'seta esquerda' }), K('v', 'ArrowDown', { rep: 1, aria: 'seta baixo' }), K('^', 'ArrowUp', { rep: 1, aria: 'seta cima' }), K('>', 'ArrowRight', { rep: 1, aria: 'seta direita' }),
      K('|', '|'), K('~', '~'), K('/', '/'), K('-', '-')],
    [K('HOME', 'Home'), K('END', 'End'), K('PGUP', 'PageUp', { rep: 1 }), K('PGDN', 'PageDown', { rep: 1 }),
      K('^C', null, { raw: '\x03' }), K('^D', null, { raw: '\x04' }), K('^Z', null, { raw: '\x1a' }), K('^L', null, { raw: '\x0c' }), K('^R', null, { raw: '\x12' }),
      K('^A', null, { raw: '\x01' }), K('DEL', 'Delete', { rep: 1 }), K('INS', 'Insert')],
    Array.from({ length: 12 }, (_, i) => K('F' + (i + 1), 'F' + (i + 1))),
  ];
  const keyIndex = [];
  function buildKeys() {
    const pages = $('#pages');
    KEY_PAGES.forEach(defs => {
      const page = el('div', { class: 'page' });
      defs.forEach(def => {
        const b = el('button', { class: 'k nf', type: 'button', text: def.label, tabIndex: -1 });
        b.dataset.i = String(keyIndex.push(def) - 1);
        if (def.mod) { b.dataset.mod = def.mod; b.setAttribute('aria-pressed', 'false'); }
        if (def.aria) b.setAttribute('aria-label', def.aria);
        page.append(b);
      });
      pages.append(page);
    });
    pages.addEventListener('scroll', () => {
      const idx = Math.round(pages.scrollLeft / Math.max(1, pages.clientWidth));
      $('#pager').textContent = `${Math.min(KEY_PAGES.length, idx + 1)}/${KEY_PAGES.length}`;
    }, { passive: true });
    $('#pager').addEventListener('click', () => {
      const idx = Math.round(pages.scrollLeft / Math.max(1, pages.clientWidth));
      const next = (idx + 1) % KEY_PAGES.length;
      pages.scrollTo({ left: next * pages.clientWidth, behavior: reduceMotion ? 'auto' : 'smooth' });
    });
    refreshMods();
  }
  function fireKey(def) {
    if (def.mod) {
      if (mods[def.mod]) disarm();               // tocar de novo cancela tudo, sem enviar nada
      else { mods[def.mod] = true; refreshMods(); }
      return;
    }
    if (def.raw) { disarm(); sendInput(def.raw); return; }
    if ([...def.key].length === 1) { handleData(def.key); return; }       // | ~ / -: igual a digitar
    if (def.key === 'Escape' && armed()) { disarm(); return; }
    if (armed() && pendingKey) { const text = pendingKey; disarm(); sendInput(text); } // mudou de ideia
    const combo = armed();
    let data = keyData(def.key, mods.ctrl, false, mods.alt);
    // setas/Home/End sem modificador respeitam o modo "application cursor keys" (vim, htop, less)
    if (!combo && term.modes.applicationCursorKeysMode && /^\x1b\[[ABCDHF]$/.test(data)) data = '\x1bO' + data[2];
    disarm();
    if (data) sendInput(data);
  }
  let press = null;
  function endPress() {
    if (!press) return;
    clearTimeout(press.hold);
    clearInterval(press.repeat);
    press.button.classList.remove('down');
    press = null;
  }
  function bindKeys() {
    const bar = $('#pages');
    bar.addEventListener('pointerdown', ev => {
      const button = ev.target.closest('.k');
      if (!button || (ev.pointerType === 'mouse' && ev.button !== 0)) return;
      ev.preventDefault(); // não rouba o foco do terminal (teclado virtual continua aberto)
      endPress();
      const def = keyIndex[Number(button.dataset.i)];
      press = { button, def, x: ev.clientX, y: ev.clientY, id: ev.pointerId, fired: false };
      button.classList.add('down');
      if (def.rep) {
        const current = press;
        current.hold = setTimeout(() => {
          current.fired = true;
          fireKey(def);
          current.repeat = setInterval(() => fireKey(def), 70);
        }, 420);
      }
    });
    bar.addEventListener('pointermove', ev => {
      if (press && ev.pointerId === press.id && Math.hypot(ev.clientX - press.x, ev.clientY - press.y) > 12) endPress(); // virou gesto de rolagem
    });
    bar.addEventListener('pointerup', ev => {
      if (!press || ev.pointerId !== press.id) return;
      const { def, fired } = press;
      endPress();
      if (!fired) {
        fireKey(def);
        if (navigator.vibrate) { try { navigator.vibrate(8); } catch (_) {} }
      }
    });
    bar.addEventListener('pointercancel', endPress);
    bar.addEventListener('pointerleave', endPress);
    bar.addEventListener('contextmenu', ev => ev.preventDefault());
  }
  // Controles marcados com .nf nunca tiram o foco do terminal.
  document.addEventListener('mousedown', ev => { if (ev.target.closest && ev.target.closest('.nf')) ev.preventDefault(); }, true);

  /* ---------- macros ---------- */
  const DANGER = /\b(reboot|shutdown|poweroff|halt)\b|docker\s+(restart|stop|kill|rm)\b|compose\s+(down|restart|stop|kill|rm)\b|compose\s+up\s.*--force-recreate|systemctl\s+(restart|stop)\b|\brm\s+-(rf|fr)\b/i;
  const TOKEN_KEYS = { enter: 'Enter', cr: 'Enter', return: 'Enter', esc: 'Escape', escape: 'Escape', tab: 'Tab', space: ' ', bs: 'Backspace', backspace: 'Backspace', del: 'Delete', delete: 'Delete', ins: 'Insert', up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', home: 'Home', end: 'End', pgup: 'PageUp', pageup: 'PageUp', pgdn: 'PageDown', pagedown: 'PageDown', lt: '<' };
  function tokenData(token) {
    let rest = token;
    let ctrl = false, alt = false, shift = false;
    for (let m; (m = /^([CAMS])-(?=.)/i.exec(rest));) {
      const c = m[1].toUpperCase();
      if (c === 'C') ctrl = true; else if (c === 'S') shift = true; else alt = true;
      rest = rest.slice(2);
    }
    let key = TOKEN_KEYS[rest.toLowerCase()];
    if (!key && /^f([1-9]|1[0-2])$/i.test(rest)) key = rest.toUpperCase();
    if (!key && [...rest].length === 1) key = rest;
    if (!key) return null;
    return keyData(key, ctrl, shift, alt);
  }
  // Uma linha por passo: "wait 500" espera; texto é digitado e recebe Enter; linha só com
  // teclas (<C-c>, <Esc>, <Up>...) não recebe Enter. "\<" escreve um "<" literal.
  function parseMacro(body, noEnter) {
    const steps = [];
    for (const raw of String(body || '').split(/\r?\n/)) {
      if (!raw.trim()) continue;
      const wait = /^\s*wait\s+(\d{1,6})\s*$/i.exec(raw);
      if (wait) { steps.push({ wait: Math.min(60000, Number(wait[1])) }); continue; }
      let data = '';
      let hasText = false;
      let last = 0;
      const re = /\\<|<([^<>\s]{1,14})>/g;
      for (let m; (m = re.exec(raw));) {
        if (m.index > last) { data += raw.slice(last, m.index); hasText = true; }
        if (m[0] === '\\<') { data += '<'; hasText = true; }
        else {
          const seq = tokenData(m[1]);
          if (seq === null) { data += m[0]; hasText = true; } else data += seq;
        }
        last = re.lastIndex;
      }
      if (last < raw.length) { data += raw.slice(last); hasText = true; }
      steps.push({ data, enter: hasText });
    }
    const tail = steps[steps.length - 1];
    if (noEnter && tail && tail.enter) tail.enter = false;
    return steps;
  }
  const uid = () => Math.random().toString(36).slice(2, 10);
  const M = (name, body, noEnter) => ({ id: uid(), name, body, noEnter: !!noEnter });
  // Exemplos genéricos; config.js (ZTERM_CONFIG.macros) pode trocar os exemplos de cada gaveta.
  const BUILTIN_MACROS = {
    left: [
      { name: 'ls -la', body: 'ls -la' }, { name: 'git status', body: 'git status' },
      { name: 'docker ps', body: 'docker ps --format "table {{.Names}}\\t{{.Status}}"' }, { name: 'htop', body: 'htop' },
      { name: 'df -h', body: 'df -h -x tmpfs -x overlay' }, { name: 'limpar tela', body: '<C-l>' },
    ],
    right: [
      { name: 'docker logs …', body: 'docker logs --tail 50 ', noEnter: true },
      { name: 'free + uptime', body: 'free -h\nwait 300\nuptime' }, { name: 'interromper (^C)', body: '<C-c>' },
      { name: 'sair do vim sem salvar', body: '<Esc>\n:q!' }, { name: 'git log curto', body: 'git log --oneline -15' },
    ],
  };
  const defaultMacros = () => {
    const out = { v: 1 };
    for (const side of ['left', 'right']) {
      const custom = CONFIG.macros && Array.isArray(CONFIG.macros[side]) ? CONFIG.macros[side] : null;
      out[side] = (custom || BUILTIN_MACROS[side]).filter(m => m && typeof m === 'object').map(m => M(String(m.name || 'sem nome'), String(m.body || ''), m.noEnter));
    }
    return out;
  };
  function cleanMacros(data) {
    if (!data || typeof data !== 'object') return null;
    const out = { v: 1 };
    for (const side of ['left', 'right']) {
      if (!Array.isArray(data[side])) return null;
      out[side] = data[side].filter(m => m && typeof m === 'object').slice(0, 200).map(m => ({
        id: typeof m.id === 'string' && m.id ? m.id.slice(0, 24) : uid(),
        name: String(m.name == null ? '' : m.name).slice(0, 60) || 'sem nome',
        body: String(m.body == null ? '' : m.body).slice(0, 8000),
        noEnter: !!m.noEnter,
      }));
    }
    return out;
  }
  let macros = cleanMacros(store.get(K_MAC, null)) || defaultMacros();
  const saveMacros = () => { store.set(K_MAC, macros); };
  const editing = { left: null, right: null };
  let macroBusy = false;
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  async function runMacro(macro) {
    if (macroBusy) { toast('macro em execução'); return; }
    if (state !== 'online') { toast('sem conexão: macro não enviada'); return; }
    const hit = DANGER.exec(macro.body);
    if (hit) {
      const ok = await confirmBox(`Atenção: "${hit[0]}"`, `A macro "${macro.name}" pode reiniciar, parar ou apagar algo:\n\n${macro.body}\n\nEnviar mesmo assim?`, 'EXECUTAR', true);
      if (!ok) { toast('macro cancelada'); return; }
    }
    const steps = parseMacro(macro.body, macro.noEnter);
    if (!steps.length) { toast('macro vazia'); return; }
    disarm();
    macroBusy = true;
    if (!wideQuery.matches) closeDrawers();
    try {
      for (const step of steps) {
        if (step.wait != null) { await sleep(step.wait); continue; }
        if (!sendInput(step.data + (step.enter ? '\r' : ''))) { toast('conexão caiu: macro interrompida'); return; }
        await sleep(40);
      }
      toast(macro.noEnter ? `${macro.name}: revise e tecle Enter` : `macro: ${macro.name}`);
    } finally {
      macroBusy = false;
      term.focus();
    }
  }

  function summary(macro) {
    return macro.body.replace(/\s*\n\s*/g, ' ; ') + (macro.noEnter ? ' (sem Enter)' : '');
  }
  function renderDrawer(side) {
    const host = $(`#drawer-${side}`);
    const list = macros[side];
    host.textContent = '';
    host.append(el('div', { class: 'dh' },
      el('span', { text: side === 'left' ? 'Macros A' : 'Macros B' }),
      el('button', { class: 'btn nf', type: 'button', text: 'X', title: 'Fechar gaveta', onclick: () => toggleDrawer(side, false) })));
    const ul = el('ul', { class: 'slots' });
    list.forEach((macro, index) => {
      if (editing[side] === macro.id) { ul.append(el('li', {}, editorFor(side, macro, index))); return; }
      const run = el('button', { class: 'slot nf' + (DANGER.test(macro.body) ? ' risky' : ''), type: 'button', title: macro.body, onclick: () => runMacro(macro) },
        el('b', { text: macro.name }), el('small', { text: summary(macro) }));
      const edit = el('button', { class: 'btn nf', type: 'button', text: 'ED', title: 'Editar macro', onclick: () => { editing[side] = macro.id; renderDrawer(side); } });
      ul.append(el('li', {}, run, edit));
    });
    host.append(ul);
    host.append(el('div', { class: 'rowb' }, el('button', {
      class: 'btn nf', type: 'button', text: '+ NOVA MACRO', onclick: () => {
        const macro = M('nova macro', '');
        list.push(macro);
        editing[side] = macro.id;
        saveMacros();
        renderDrawer(side);
        const input = $(`#drawer-${side} .editor input[type="text"]`);
        if (input) { input.focus(); input.select(); }
      },
    })));
    if (!list.length) host.append(el('p', { class: 'note', text: 'Nenhuma macro nesta gaveta.' }));
    if (side === 'right') host.append(configPanel());
    if (!storageOk) host.append(el('p', { class: 'note', text: 'Sem localStorage: mudanças valem só até fechar a aba. Use EXPORTAR.' }));
  }
  function editorFor(side, macro, index) {
    const list = macros[side];
    const other = side === 'left' ? 'right' : 'left';
    const name = el('input', { type: 'text', value: macro.name, maxLength: 60, autocomplete: 'off', spellcheck: false });
    name.setAttribute('autocapitalize', 'off');
    const body = el('textarea', { value: macro.body, rows: 5, spellcheck: false, autocomplete: 'off', placeholder: 'cd /tmp\nwait 300\nls -la' });
    body.setAttribute('autocapitalize', 'off');
    body.setAttribute('autocorrect', 'off');
    const noEnter = el('input', { type: 'checkbox', checked: macro.noEnter });
    const commit = () => { macro.name = name.value.trim() || 'sem nome'; macro.body = body.value.replace(/\s+$/, ''); macro.noEnter = noEnter.checked; };
    const done = () => { editing[side] = null; saveMacros(); renderDrawer(side); };
    const move = delta => {
      const to = index + delta;
      if (to < 0 || to >= list.length) return;
      commit();
      list.splice(index, 1);
      list.splice(to, 0, macro);
      saveMacros();
      renderDrawer(side);
    };
    const B = (text, title, onclick, cls) => el('button', { class: 'btn' + (cls ? ' ' + cls : ''), type: 'button', text, title, onclick });
    return el('div', { class: 'editor' },
      el('label', { text: 'nome' }, name),
      el('label', { text: 'passos (um por linha)' }, body),
      el('p', { class: 'help', text: 'Texto é digitado e recebe Enter. Teclas: <C-c> <Enter> <Esc> <Tab> <Up> <Down> <Left> <Right> <F5> <A-x>. Espera: wait 500 (ms). "\\<" = "<" literal.' }),
      el('label', { class: 'chk' }, noEnter, document.createTextNode('enviar sem Enter final (revisar)')),
      el('div', { class: 'rowb' },
        B('SALVAR', 'Salvar', () => { commit(); done(); }),
        B('CANCELAR', 'Descartar alterações', () => { if (!macro.body && macro.name === 'nova macro') list.splice(index, 1); done(); })),
      el('div', { class: 'rowb' },
        B('/\\', 'Subir', () => move(-1)), B('\\/', 'Descer', () => move(1)),
        B('DUP', 'Duplicar', () => { commit(); const copy = M(macro.name + ' (cópia)', macro.body, macro.noEnter); list.splice(index + 1, 0, copy); editing[side] = copy.id; saveMacros(); renderDrawer(side); }),
        B(side === 'left' ? '>B' : '<A', 'Mover para a outra gaveta', () => { commit(); list.splice(index, 1); macros[other].push(macro); editing[side] = null; saveMacros(); renderDrawer('left'); renderDrawer('right'); toast('macro movida'); }),
        B('APAGAR', 'Apagar macro', async () => {
          if (!(await confirmBox('Apagar macro?', `"${macro.name}"\n\n${macro.body}`, 'APAGAR', true))) return;
          const at = list.indexOf(macro);
          if (at >= 0) list.splice(at, 1);
          done();
        }, 'danger')));
  }

function showChangePassword() {
    const msg = 'Para trocar a senha do terminal, execute no servidor:\n\nsudo ZTERM_HTPASSWD=/etc/nginx/auth/terminal.htpasswd ZTERM_USER=admin python3 /caminho/zterm-passwd.py --apply\n\nSubstitua /caminho/ pelo caminho real do script zterm-passwd.py.';
    confirmBox('Trocar senha', msg, 'ENTENDI', false).then(() => {});
  }  function showRecoverPassword() {
    const subject = encodeURIComponent('z-term: recuperação de senha do terminal');
    const body = encodeURIComponent(
      'Olá Hil,\n\nPreciso recuperar a senha de acesso ao terminal web (z-term).\n\nUsuário: admin\nURL: https://z-server-01.mandrill-court.ts.net/terminal/web/\n\nPor favor, gere uma nova senha usando o script zterm-passwd.py no servidor e me envie.\n\n---\nSolicitação automática do painel de configuração do z-term.'
    );
    const mailto = 'mailto:hilderney@gmail.com?subject=' + subject + '&body=' + body;
    window.open(mailto, '_blank');
    toast('Abrindo cliente de e-mail...');
  }
  function configPanel() {
    const wrap = el('div', { class: 'config' });
    const choice = (items, current, onPick) => el('div', { class: 'rowb' }, ...Object.entries(items).map(([id, label]) =>
      el('button', { class: 'btn nf' + (id === current ? ' on' : ''), type: 'button', text: label, onclick: () => onPick(id) })));
    const check = (label, key) => {
      const box = el('input', { type: 'checkbox', checked: !!settings[key] });
      box.addEventListener('change', () => { settings[key] = box.checked; saveSettings(); applyLook(); });
      return el('label', { class: 'chk' }, box, document.createTextNode(label));
    };
    wrap.append(
      el('h3', { text: 'Fósforo' }),
      choice(THEMES, settings.theme, id => { settings.theme = id; saveSettings(); applyLook(); renderDrawer('right'); }),
      el('h3', { text: 'Fonte' }),
      choice({ vt323: FONTS.vt323.label, plex: FONTS.plex.label }, settings.font, async id => {
        settings.font = id; saveSettings();
        await ensureFont(id);
        applyLook(); renderDrawer('right');
      }),
      el('div', { class: 'rowb' },
        el('button', { class: 'btn nf', type: 'button', text: 'A-', onclick: () => setFontSize(fontSize() - 1) }),
        el('button', { class: 'btn nf', type: 'button', text: 'A+', onclick: () => setFontSize(fontSize() + 1) }),
        el('button', { class: 'btn nf', type: 'button', text: 'PADRÃO', onclick: () => setFontSize(FONTS[settings.font].size) })),
      el('h3', { text: 'Efeitos' }),
      check('brilho do fósforo', 'glow'), check('scanlines', 'scan'), check('curvatura e vinheta', 'curve'), check('monocromático (sem cores ANSI)', 'mono'),
      el('h3', { text: 'Macros (JSON)' }),
      el('div', { class: 'rowb' },
        el('button', { class: 'btn', type: 'button', text: 'EXPORTAR', onclick: exportMacros }),
        el('button', { class: 'btn', type: 'button', text: 'IMPORTAR', onclick: () => $('#import-file').click() }),
        el('button', { class: 'btn danger', type: 'button', text: 'EXEMPLOS', title: 'Restaurar as macros de exemplo', onclick: async () => {
          if (!(await confirmBox('Restaurar exemplos?', 'Substitui todas as macros das duas gavetas pelos exemplos originais.', 'RESTAURAR', true))) return;
          macros = defaultMacros(); saveMacros(); editing.left = editing.right = null; renderDrawer('left'); renderDrawer('right');
        } })),
      el('h3', { text: 'Senha' }),
      el('div', { class: 'rowb' },
        el('button', { class: 'btn', type: 'button', text: 'TROCAR SENHA', onclick: showChangePassword }),
        el('button', { class: 'btn', type: 'button', text: 'RECUPERAR SENHA', onclick: showRecoverPassword })),
      el('p', { class: 'note' }, document.createTextNode('A senha é gerenciada pelo nginx (Basic Auth).')),
      el('p', { class: 'note' }, document.createTextNode('Trocar: rode no servidor o script zterm-passwd.py.')),
      el('p', { class: 'note', style: 'font-family:monospace;font-size:.85em' }, document.createTextNode('sudo ZTERM_HTPASSWD=/etc/nginx/auth/terminal.htpasswd ZTERM_USER=admin python3 /caminho/zterm-passwd.py --apply')),
      el('p', { class: 'note' }, document.createTextNode('Recuperar: abre seu cliente de e-mail para pedir nova senha ao Hil.')),
      el('p', { class: 'note' }, document.createTextNode('Macros com reboot, shutdown, docker stop/restart/kill/rm, compose down, systemctl restart/stop ou rm -rf pedem confirmação.'),
        CLASSIC_URL ? document.createTextNode(' Terminal clássico: ') : null,
        CLASSIC_URL ? el('a', { href: CLASSIC_URL, target: '_blank', rel: 'noopener', text: BASE_URL.pathname }) : null));
    return wrap;
  }
  function exportMacros() {
    const blob = new Blob([JSON.stringify({ app: 'z-term', v: 1, left: macros.left, right: macros.right }, null, 2) + '\n'], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url, download: 'z-term-macros.json' });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast('macros exportadas');
  }
  $('#import-file').addEventListener('change', async ev => {
    const file = ev.target.files && ev.target.files[0];
    ev.target.value = '';
    if (!file) return;
    let next = null;
    try { next = cleanMacros(JSON.parse(await file.text())); } catch (_) {}
    if (!next) { toast('arquivo inválido: esperado JSON do z-term'); return; }
    const risky = [...next.left, ...next.right].filter(m => DANGER.test(m.body)).length;
    const ok = await confirmBox('Importar macros?', `Substitui as macros atuais por ${next.left.length} (A) + ${next.right.length} (B) do arquivo.${risky ? `\n${risky} delas pedem confirmação ao executar.` : ''}`, 'IMPORTAR', risky > 0);
    if (!ok) return;
    macros = next; saveMacros(); editing.left = editing.right = null; renderDrawer('left'); renderDrawer('right');
    toast('macros importadas');
  });

  /* ---------- gavetas ---------- */
  const isOpen = side => $(`#drawer-${side}`).classList.contains('open');
  function toggleDrawer(side, want) {
    const open = want == null ? !isOpen(side) : want;
    if (open && !wideQuery.matches) for (const other of ['left', 'right']) if (other !== side) setDrawer(other, false);
    setDrawer(side, open);
    if (wideQuery.matches) { settings.open[side] = open; saveSettings(); }
    syncBackdrop();
  }
  function setDrawer(side, open) {
    $(`#drawer-${side}`).classList.toggle('open', open);
    const btn = $(`#btn-${side}`);
    btn.classList.toggle('on', open);
    btn.setAttribute('aria-expanded', String(open));
  }
  function closeDrawers() { setDrawer('left', false); setDrawer('right', false); syncBackdrop(); }
  function syncBackdrop() { $('#backdrop').hidden = wideQuery.matches || !(isOpen('left') || isOpen('right')); }
  function restoreDrawers() {
    for (const side of ['left', 'right']) setDrawer(side, wideQuery.matches ? !!settings.open[side] : false);
    syncBackdrop();
  }
  $('#backdrop').addEventListener('click', closeDrawers);
  $('#body').addEventListener('scroll', ev => { const b = ev.currentTarget; if (b.scrollLeft || b.scrollTop) b.scrollTo(0, 0); });
  wideQuery.addEventListener('change', restoreDrawers);

  /* ---------- gestos: borda abre gaveta, pinça muda a fonte ---------- */
  function bindGestures() {
    const body = $('#body');
    let swipe = null;
    let pinch = null;
    const dist = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    body.addEventListener('touchstart', ev => {
      if (ev.touches.length === 2 && ev.target.closest('#screen')) {
        pinch = { d: dist(ev.touches), size: fontSize() };
        swipe = null;
        ev.preventDefault(); ev.stopPropagation();
        return;
      }
      if (ev.touches.length !== 1) { swipe = null; return; }
      const t = ev.touches[0];
      const w = window.innerWidth;
      const inDrawer = ev.target.closest('.drawer');
      let mode = null;
      if (inDrawer) mode = inDrawer.classList.contains('left') ? 'close-left' : 'close-right';
      else if (t.clientX <= 24) mode = 'open-left';
      else if (t.clientX >= w - 24) mode = 'open-right';
      swipe = mode && !wideQuery.matches ? { mode, x: t.clientX, y: t.clientY } : null;
    }, { capture: true, passive: false });
    body.addEventListener('touchmove', ev => {
      if (pinch && ev.touches.length === 2) {
        ev.preventDefault(); ev.stopPropagation();
        setFontSize(pinch.size * dist(ev.touches) / Math.max(1, pinch.d), true);
        return;
      }
      if (!swipe || ev.touches.length !== 1) return;
      const dx = ev.touches[0].clientX - swipe.x;
      const dy = ev.touches[0].clientY - swipe.y;
      if (Math.abs(dy) > 45) { swipe = null; return; }
      if (swipe.mode === 'open-left' && dx > 45) { toggleDrawer('left', true); swipe = null; }
      else if (swipe.mode === 'open-right' && dx < -45) { toggleDrawer('right', true); swipe = null; }
      else if (swipe.mode === 'close-left' && dx < -60) { toggleDrawer('left', false); swipe = null; }
      else if (swipe.mode === 'close-right' && dx > 60) { toggleDrawer('right', false); swipe = null; }
    }, { capture: true, passive: false });
    const stop = () => { if (pinch) toast(`fonte ${fontSize()}px`); pinch = null; swipe = null; };
    body.addEventListener('touchend', ev => { if (ev.touches.length === 0) stop(); else if (ev.touches.length < 2 && pinch) { pinch = null; } }, { capture: true, passive: true });
    body.addEventListener('touchcancel', stop, { capture: true, passive: true });
  }

  /* ---------- viewport: barra colada no teclado virtual ---------- */
  function bindViewport() {
    const app = $('#app');
    const vv = window.visualViewport;
    let maxH = 0;
    let lastW = 0;
    const layout = () => {
      const h = vv ? vv.height : window.innerHeight;
      const w = vv ? vv.width : window.innerWidth;
      const top = vv ? vv.offsetTop : 0;
      if (Math.abs(w - lastW) > 40) { maxH = 0; lastW = w; } // girou a tela
      maxH = Math.max(maxH, h);
      app.style.height = `${Math.round(h)}px`;
      app.style.transform = top > 0.5 ? `translateY(${Math.round(top)}px)` : '';
      const kb = isTouch && h < maxH - 120;
      if (root.classList.contains('kb-open') !== kb) {
        root.classList.toggle('kb-open', kb);
        $('#pages').scrollLeft = 0;
        $('#pager').textContent = `1/${KEY_PAGES.length}`;
      }
      if (window.scrollY || window.scrollX) window.scrollTo(0, 0);
      scheduleFit();
    };
    if (vv) { vv.addEventListener('resize', layout); vv.addEventListener('scroll', layout); }
    window.addEventListener('resize', layout);
    window.addEventListener('orientationchange', layout);
    layout();
  }

  /* ---------- barra de status ---------- */
  $('#status').addEventListener('click', ev => {
    const btn = ev.target.closest('[data-act]');
    if (!btn) return;
    switch (btn.dataset.act) {
      case 'drawer-left': toggleDrawer('left'); break;
      case 'drawer-right': toggleDrawer('right'); break;
      case 'font-dec': setFontSize(fontSize() - 1); break;
      case 'font-inc': setFontSize(fontSize() + 1); break;
      case 'copy': doCopy(); break;
      case 'paste': doPaste(); break;
      default: break;
    }
  });
  document.addEventListener('keydown', ev => {
    if (ev.key !== 'Escape') return;
    if (modalDone) { modalDone(false); ev.preventDefault(); return; }
    if (!wideQuery.matches && (isOpen('left') || isOpen('right')) && !ev.target.closest('.xterm')) closeDrawers();
  });

  /* ---------- início ---------- */
  async function start() {
    root.dataset.theme = settings.theme;
    buildKeys();
    bindKeys();
    renderDrawer('left');
    renderDrawer('right');
    restoreDrawers();
    if (typeof window.Terminal !== 'function') {
      banner('Falha ao carregar', 'vendor/xterm.js não carregou. Recarregue a página.', 'RECARREGAR', () => location.reload(), true);
      setState('offline');
      return;
    }
    await ensureFont('vt323'); // a interface usa sempre VT323
    await ensureFont(settings.font);
    const font = FONTS[settings.font];
    root.classList.toggle('fx-glow', !!settings.glow);
    root.classList.toggle('fx-scanlines', !!settings.scan);
    root.classList.toggle('fx-curve', !!settings.curve);
    term = new window.Terminal({
      fontFamily: font.family, fontSize: fontSize(), fontWeight: '400', fontWeightBold: font.bold, lineHeight: 1, letterSpacing: 0,
      cursorStyle: 'block', cursorBlink: !reduceMotion, cursorInactiveStyle: 'outline',
      scrollback: 5000, allowProposedApi: true, macOptionIsMeta: true, convertEol: false, theme: xtermTheme(),
    });
    fit = new window.FitAddon.FitAddon();
    term.loadAddon(fit);
    if (window.WebLinksAddon) {
      try { term.loadAddon(new window.WebLinksAddon.WebLinksAddon((ev, uri) => { const w = window.open(); if (w) { w.opener = null; w.location.href = uri; } })); } catch (_) {}
    }
    term.open($('#term'));
    applyLook();
    try { fit.fit(); } catch (_) {}
    term.onData(handleData);
    if (term.textarea) {
      // o teclado do celular não deve corrigir, capitalizar nem sugerir comandos
      for (const [name, value] of [['autocorrect', 'off'], ['autocapitalize', 'off'], ['autocomplete', 'off'], ['spellcheck', 'false']]) term.textarea.setAttribute(name, value);
      term.textarea.addEventListener('compositionupdate', onComposition);
    }
    const chip = $('#chip');
    chip.addEventListener('pointerdown', ev => ev.preventDefault());
    chip.addEventListener('click', confirmCombo);
    term.onBinary(data => sendInput(Uint8Array.from(data, c => c.charCodeAt(0))));
    term.onResize(sendResize);
    term.onTitleChange(text => { if (text) setTitle(text); });
    term.attachCustomKeyEventHandler(ev => {
      if (ev.type === 'keydown' && ev.ctrlKey && ev.shiftKey && !ev.altKey) {
        if (ev.code === 'KeyC') { ev.preventDefault(); doCopy(); return false; }
        if (ev.code === 'KeyV') { ev.preventDefault(); doPaste(); return false; }
      }
      return true;
    });
    if (window.ResizeObserver) new ResizeObserver(scheduleFit).observe($('#term'));
    bindViewport();
    bindGestures();
    setTitle('');
    if (!reduceMotion && settings.glow) {
      const crt = $('.crt');
      crt.classList.add('warm');
      setTimeout(() => crt.classList.remove('warm'), 1100);
    }
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('focus', wake);
    window.addEventListener('online', wake);
    window.addEventListener('pageshow', ev => { if (ev.persisted) wake(); });
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(scheduleFit);
    connect();
  }

  window.zterm = { parseMacro, keyData, DANGER, get mods() { return { ctrl: mods.ctrl, alt: mods.alt, pending: pendingKey || composingKey }; }, get state() { return state; }, get term() { return term; } };
  start();
})();
