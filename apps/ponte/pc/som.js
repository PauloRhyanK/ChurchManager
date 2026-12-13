/* Estúdio de som (/som) — Church Audio Studio. Sem framework, sem internet.
   Duas fontes com o MESMO formato de estado:
     - API real: GET /api/som/estado, SSE /api/som/fluxo (medidores), POST /api/som/<rota>
     - protótipo: window.SomPrototipo (som-prototipo.js), com /som?prototipo=1
   Regras da tela: SALÃO (X32 física) e TRANSMISSÃO (mix digital) sempre
   identificados; botão digital nunca escreve OSC; dado simulado nunca parece
   real; medidor é independente da posição do fader. */
(function () {
  'use strict';

  var PROTO = /[?&]prototipo=1/.test(location.search) || !!window.SOM_FORCAR_PROTOTIPO;
  var PAGINA = document.body.getAttribute('data-pagina') || 'som';
  var app = document.getElementById('app');
  var S = null;            // último estado
  var M = null;            // últimos medidores
  var interagindo = false; // não redesenhar enquanto alguém arrasta/digita
  var historicoCache = null;
  var tickVista = 0;

  // -- fonte -------------------------------------------------------------------
  function chave() { return 'k-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8); }
  var Api = {
    estado: function () {
      return fetch('/api/som/estado', { cache: 'no-store' }).then(function (r) {
        return r.json().then(function (j) { if (!r.ok && !j.indisponivel) throw new Error(j.erro || ('HTTP ' + r.status)); return j; });
      });
    },
    acao: function (rota, corpo) {
      corpo = Object.assign({ idempotency_key: chave(), motivo: (corpo && corpo.motivo) || 'painel /som' }, corpo || {});
      return fetch('/api/som/' + rota, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Ponte-Operador': '1' }, body: JSON.stringify(corpo) })
        .then(function (r) { return r.json().catch(function () { return { ok: false, erro: 'HTTP ' + r.status }; }); });
    },
    historico: function (f) {
      var q = new URLSearchParams();
      Object.keys(f || {}).forEach(function (k) { if (f[k] != null && f[k] !== '') q.set(k, f[k]); });
      return fetch('/api/som/historico?' + q.toString(), { cache: 'no-store' }).then(function (r) { return r.json(); });
    },
    diff: function (a) {
      if (!a) return Promise.resolve({ ok: false, erro: 'Ainda não há snapshot da mesa.' });
      return fetch('/api/som/x32/diff?a=' + encodeURIComponent(a), { cache: 'no-store' }).then(function (r) { return r.json(); });
    },
    acoes: function () {
      return fetch('/api/som/acoes', { cache: 'no-store' }).then(function (r) { return r.json(); });
    },
    remoto: function () {
      return fetch('/api/som/remoto', { cache: 'no-store' }).then(function (r) { return r.json(); });
    },
    ouvirMedidores: function (cb) {
      if (!window.EventSource) return;
      var es = new EventSource('/api/som/fluxo');
      es.addEventListener('medidores', function (e) { try { cb(JSON.parse(e.data)); } catch (x) { /* quadro ruim: ignora */ } });
      es.onerror = function () { M = null; };
    }
  };
  var Proto = window.SomPrototipo ? {
    estado: function () { return window.SomPrototipo.estado(); },
    acao: function (r, c) { return window.SomPrototipo.acao(r, c); },
    historico: function (f) { return window.SomPrototipo.historico(f); },
    acoes: function () { return window.SomPrototipo.acoes(); },
    remoto: function () {
      return Promise.resolve({ ativo: !!(window.SomPrototipo.estadoBruto && window.SomPrototipo.estadoBruto().flags.controle_longe),
        aparelhos: [{ id: 'a1', nome: 'Celular do Paulo', perfil: 'operador', criado_em: Date.now() / 1000 - 86400 }],
        codigos: [], intervencao_ate: null, perfis: ['operador', 'supervisor', 'acompanhar'] });
    },
    diff: function () { return Promise.resolve({ ok: true, diferencas: [{ caminho: 'ch/17/mix/fader', antes: -4.0, depois: -0.5 }, { caminho: 'ch/18/mix/on', antes: 1, depois: 0 }] }); },
    ouvirMedidores: function (cb) { setInterval(function () { cb(window.SomPrototipo.medidores()); }, 80); }
  } : null;
  var Fonte = PROTO && Proto ? Proto : Api;

  // -- utilidades ----------------------------------------------------------------
  function h(tag, at) {
    var el = document.createElement(tag);
    if (at) Object.keys(at).forEach(function (k) {
      var v = at[k];
      if (v == null || v === false) return;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'html') el.innerHTML = v;
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
      else if (k === 'style') el.setAttribute('style', v);
      else el.setAttribute(k, v === true ? '' : v);
    });
    for (var i = 2; i < arguments.length; i++) anexar(el, arguments[i]);
    return el;
  }
  function anexar(el, c) {
    if (c == null || c === false) return;
    if (Array.isArray(c)) { c.forEach(function (x) { anexar(el, x); }); return; }
    el.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c)));
  }
  function db(v, casas) { if (v == null || v === -Infinity || v <= -119) return '−∞'; var s = (+v).toFixed(casas == null ? 1 : casas); return (v > 0 ? '+' : '') + s.replace('-', '−'); }
  function hora(isoTxt) { if (!isoTxt) return '—'; var d = new Date(isoTxt); return d.toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo' }); }
  function dataHora(isoTxt) { if (!isoTxt) return '—'; var d = new Date(isoTxt); return d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }); }
  function gb(b) { return b == null ? '—' : (b / 1073741824).toFixed(1).replace('.', ',') + ' GB'; }
  function val(v) { return v == null ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v); }
  function pct(x) { return Math.round((x || 0) * 100) + '%'; }
  function idade(ms) { if (ms == null) return '—'; return ms < 1000 ? ms + ' ms' : (ms / 1000).toFixed(1).replace('.', ',') + ' s'; }
  var ROT_ORIGEM = {
    ponte_confirmada: 'Ponte (confirmado por leitura)', ponte_solicitada: 'Ponte (enviado, sem confirmação)',
    externa_origem_indeterminada: 'Externa — origem indeterminada', origem_desconhecida: 'Origem desconhecida',
    inferida_reconciliacao: 'Achada na reconciliação', operador_ponte: 'Operador no /som', automacao: 'Automação', ia: 'Assistente',
    sistema: 'Sistema', simulacao: 'Simulação', replay: 'Replay'
  };
  var ROT_CAT = { bateria: 'Bateria', instrumento: 'Instrumento', vs: 'VS', voz: 'Voz', pregacao: 'Pregação', click: 'Click', md: 'MD', main_dup: 'Main L/R (duplicata)', livre: 'Livre', midia: 'Mídia', retorno: 'Retorno' };


  // -- icones e dicas (tela enxuta: icone + detalhe ao passar o mouse) -------------
  var ICONES = {
    operacional: '<path d="M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z"/>',
    estudio: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
    presets: '<path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>',
    salao: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    calibracao: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
    distribuicao: '<circle cx="12" cy="12" r="2"/><path d="M16.2 7.8a6 6 0 0 1 0 8.4M7.8 16.2a6 6 0 0 1 0-8.4M19.1 4.9a10 10 0 0 1 0 14.2M4.9 19.1a10 10 0 0 1 0-14.2"/>',
    gravacoes: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4" fill="currentColor"/>',
    automacoes: '<path d="M13 2L3 14h9l-1 8 10-12h-9z"/>',
    luz: '<path d="M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z"/>',
    assistente: '<path d="M12 3l1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2z"/>',
    aprendizado: '<path d="M23 6l-9.5 9.5-5-5L1 18M17 6h6v6"/>',
    historico: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    replay: '<path d="M11 19l-9-7 9-7zM22 19l-9-7 9-7z"/>',
    diagnostico: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
    config: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/>',
    desfazer: '<path d="M9 14L4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3"/>',
    mao: '<path d="M18 11V6a2 2 0 0 0-4 0v5M14 10V4a2 2 0 0 0-4 0v6M10 10.5V6a2 2 0 0 0-4 0v8a8 8 0 0 0 16 0v-3a2 2 0 0 0-4 0"/>',
    casa: '<path d="M3 11l9-8 9 8M5 10v10h14V10"/>',
    copiar: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>',
    tocar: '<path d="M6 4l14 8-14 8z"/>', pausar: '<path d="M6 4h4v16H6zM14 4h4v16h-4z"/>',
    salvar: '<path d="M19 21H5V3h11l3 3zM7 3v5h8M7 21v-7h10v7"/>',
    comparar: '<path d="M16 3h5v5M8 21H3v-5M21 3l-7 7M3 21l7-7"/>',
    recarregar: '<path d="M23 4v6h-6M1 20v-6h6M3.5 9a9 9 0 0 1 14.9-3.4L23 10M1 14l4.6 4.4A9 9 0 0 0 20.5 15"/>',
    baixar: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
    fixar: '<path d="M12 17v5M9 3h6l-1 7 4 4H6l4-4z"/>',
    ligar: '<path d="M18.4 6.6a9 9 0 1 1-12.8 0M12 2v10"/>',
    sol: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    lua: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
    tx: '<path d="M2 12h3l3-8 4 16 3-8h7"/>',
    ok: '<path d="M20 6L9 17l-5-5"/>', x: '<path d="M18 6L6 18M6 6l12 12"/>',
    acoes: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M10 8l6 4-6 4z"/>',
    editar: '<path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
    lixo: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6"/>',
    olho: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8S1 12 1 12z"/><circle cx="12" cy="12" r="3"/>',
    areia: '<path d="M9 3h6M10 3v6L4 20h16L14 9V3"/>',
    mais: '<path d="M12 5v14M5 12h14"/>', subir: '<path d="M12 19V5M5 12l7-7 7 7"/>',
    // ícones das ações de mesa (lista `icones` do GET /api/som/acoes)
    'a-mic': '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 17v5M8 22h8"/>',
    'a-mic-off': '<path d="M2 2l20 20M9 9v1a3 3 0 0 0 5.1 2.1M15 9.3V5a3 3 0 0 0-5.9-.6M17 16.9A7 7 0 0 1 5 10M19 10a7 7 0 0 1-.1 1.2M12 17v5M8 22h8"/>',
    'a-pc': '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>',
    'a-pc-off': '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4M3 4l18 12"/>',
    'a-vozes': '<circle cx="9" cy="7" r="4"/><path d="M2 21v-2a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v2M16 3.1a4 4 0 0 1 0 7.8M22 21v-2a4 4 0 0 0-3-3.9"/>',
    'a-silencio': '<path d="M11 5L6 9H2v6h4l5 4zM23 9l-6 6M17 9l6 6"/>',
    'a-mais': '<path d="M11 5L6 9H2v6h4l5 4zM19 8v8M15 12h8"/>',
    'a-menos': '<path d="M11 5L6 9H2v6h4l5 4zM15 12h8"/>',
    'a-musica': '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
    'a-palavra': '<path d="M2 4h7a3 3 0 0 1 3 3v14a2 2 0 0 0-2-2H2zM22 4h-7a3 3 0 0 0-3 3v14a2 2 0 0 1 2-2h8z"/>',
    'a-transmissao': '<path d="M2 12h3l3-8 4 16 3-8h7"/>',
    'a-estrela': '<path d="M12 2l3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z"/>',
    'a-luz': '<path d="M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z"/>',
    'a-sino': '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0"/>'
  };
  function ic(nome) {
    var sp = document.createElement('span');
    sp.className = 'ic';
    sp.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + (ICONES[nome] || ICONES.info) + '</svg>';
    return sp;
  }
  function info(texto) {
    return h('span', { class: 'info', tabindex: '0', role: 'note', 'aria-label': texto, 'data-dica': texto }, ic('info'));
  }
  function btIc(icone, dica, onclick, cls, extra) {
    return h('button', Object.assign({ class: 'bt-ic ' + (cls || ''), type: 'button', 'aria-label': dica, 'data-dica': dica, onclick: onclick }, extra || {}), ic(icone));
  }

  var toastT = null;
  function toast(txt, erro) {
    var t = document.querySelector('.toast');
    if (!t) { t = h('div', { class: 'toast', role: 'status' }); document.body.appendChild(t); }
    t.className = 'toast' + (erro ? ' erro' : ''); t.textContent = txt; t.hidden = false;
    clearTimeout(toastT); toastT = setTimeout(function () { t.hidden = true; }, 4200);
  }
  function agir(rota, corpo, okTxt) {
    return Fonte.acao(rota, corpo).then(function (r) {
      if (r && r.ok === false) toast(r.erro || 'Não foi possível.', true);
      else toast((r && r.nota) || okTxt || 'Feito.');
      return atualizar().then(function () { return r; });
    }).catch(function (e) { toast('Falhou: ' + e.message, true); });
  }

  function modal(opts) {
    var veu = h('div', { class: 'veu', role: 'dialog', 'aria-modal': 'true', 'aria-label': opts.titulo });
    var caixa = h('div', { class: 'modal' + (opts.fisico ? ' fisico' : '') + (opts.classe ? ' ' + opts.classe : '') });
    function fechar() { veu.remove(); document.removeEventListener('keydown', esc); }
    function esc(e) { if (e.key === 'Escape') fechar(); }
    document.addEventListener('keydown', esc);
    caixa.appendChild(h('h2', { text: opts.titulo }));
    anexar(caixa, opts.corpo);
    var acoes = h('div', { class: 'acoes' }, h('button', { class: 'bt', type: 'button', text: opts.cancelar || 'Cancelar', onclick: fechar }));
    if (opts.confirmar) acoes.appendChild(h('button', { class: 'bt ' + (opts.perigo ? 'perigo cheio' : opts.fisico ? 'fis' : 'prim'), type: 'button', text: opts.confirmar,
      onclick: function () { var r = opts.aoConfirmar && opts.aoConfirmar(caixa); if (r !== false) fechar(); } }));
    caixa.appendChild(acoes);
    veu.appendChild(caixa);
    veu.addEventListener('click', function (e) { if (e.target === veu) fechar(); });
    document.body.appendChild(veu);
    var foco = caixa.querySelector('input,select,textarea,button.prim,button.fis,button.perigo');
    if (foco) foco.focus();
    return fechar;
  }

  function gaveta(titulo, corpo) {
    var g = document.querySelector('.gaveta');
    if (g) g.remove();
    g = h('aside', { class: 'gaveta', 'aria-label': titulo },
      h('div', { class: 'painel-cab' }, h('h2', { text: titulo }), h('div', { class: 'direita' }, h('button', { class: 'bt peq', type: 'button', text: 'Fechar', onclick: function () { g.remove(); } }))),
      corpo);
    document.body.appendChild(g);
    g.querySelector('button').focus();
  }

  // -- medidores ----------------------------------------------------------------
  function corNivel(v) { return v > -3 ? getVar('--med-vermelho') : v > -12 ? getVar('--med-ambar') : getVar('--med-verde'); }
  var _vars = {};
  function getVar(n) { if (!_vars[n]) _vars[n] = getComputedStyle(document.documentElement).getPropertyValue(n).trim() || '#2FD180'; return _vars[n]; }
  function nivelY(v, altura) { var x = Math.max(-60, Math.min(0, v == null ? -120 : v)); return altura * (1 - (x + 60) / 60); }
  function desenharMedidor(cv, rms, pico, horizontal) {
    var r = cv.getBoundingClientRect(); if (!r.width) return;
    var dpr = window.devicePixelRatio || 1;
    if (cv.width !== Math.round(r.width * dpr)) { cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr); }
    var c = cv.getContext('2d'), W = cv.width, H = cv.height;
    c.clearRect(0, 0, W, H);
    if (horizontal) {
      var w = W * (1 - nivelY(rms, 1)); c.fillStyle = corNivel(rms); c.fillRect(0, 0, Math.max(0, w), H);
      var p = W * (1 - nivelY(pico, 1)); c.fillStyle = corNivel(pico); c.fillRect(Math.max(0, p - 2 * dpr), 0, 2 * dpr, H);
      return;
    }
    var y = nivelY(rms, H); c.fillStyle = corNivel(rms); c.fillRect(0, y, W, H - y);
    var yp = nivelY(pico, H); c.fillStyle = corNivel(pico); c.fillRect(0, yp, W, 2 * dpr);
    c.fillStyle = 'rgba(255,255,255,.12)';
    [-6, -12, -18, -24, -36, -48].forEach(function (d) { c.fillRect(0, nivelY(d, H), W, dpr); });
  }
  function loopMedidores() {
    if (M) {
      document.querySelectorAll('canvas[data-med]').forEach(function (cv) {
        var k = cv.getAttribute('data-med'), par;
        if (k === 'master') par = M.master; else if (k.indexOf('pre-') === 0) par = M.pre[+k.slice(4) - 1]; else if (k.indexOf('pos-') === 0) par = M.pos[+k.slice(4) - 1];
        else if (k.indexOf('grupo-') === 0) par = nivelGrupo(k.slice(6));
        if (par) desenharMedidor(cv, par[0], par[1], cv.classList.contains('med-h'));
      });
      document.querySelectorAll('[data-clip]').forEach(function (el) { el.hidden = !(M.clip && M.clip[+el.getAttribute('data-clip') - 1]); });
      var red = document.getElementById('reducao'); if (red) red.textContent = db(M.master[2]) + ' dB';
    }
    requestAnimationFrame(loopMedidores);
  }
  function nivelGrupo(id) {
    if (!S || !M) return null; var mx = [-120, -120];
    S.canais.forEach(function (c, i) { if (c.grupo === id && M.pos[i]) { mx[0] = Math.max(mx[0], M.pos[i][0]); mx[1] = Math.max(mx[1], M.pos[i][1]); } });
    return mx;
  }

  // -- estrutura da página ----------------------------------------------------------
  var VISTAS = [
    { g: 'Mesa digital', id: 'operacional', t: 'Operacional', c: 'C01', tag: 'digital' },
    { g: 'Mesa digital', id: 'estudio', t: 'Estúdio', c: 'C02', tag: 'digital' },
    { g: 'Mesa digital', id: 'presets', t: 'Presets', c: 'C08', tag: 'digital' },
    { g: 'Mesa física', id: 'salao', t: 'X32 do salão', c: 'C04', tag: 'fisico' },
    { g: 'Mesa física', id: 'acoes', t: 'Ações de mesa', c: 'C18', tag: 'fisico' },
    { g: 'Mesa física', id: 'calibracao', t: 'Calibração', c: 'C05' },
    { g: 'Saídas', id: 'distribuicao', t: 'Distribuição', c: 'C06' },
    { g: 'Saídas', id: 'gravacoes', t: 'Gravações', c: 'C09' },
    { g: 'Automação', id: 'automacoes', t: 'Automações', c: 'C10' },
    { g: 'Automação', id: 'luz', t: 'Luz musical', c: 'C12' },
    { g: 'Assistente', id: 'assistente', t: 'Assistente', c: 'C13' },
    { g: 'Assistente', id: 'aprendizado', t: 'Aprendizado', c: 'C14' },
    { g: 'Memória do culto', id: 'historico', t: 'Linha do tempo', c: 'C15' },
    { g: 'Memória do culto', id: 'replay', t: 'Replay', c: 'C16' },
    { g: 'Sistema', id: 'diagnostico', t: 'Diagnóstico', c: 'C07' },
    { g: 'Sistema', id: 'config', t: 'Segurança e flags', c: 'C17' }
  ];
  function vistaAtual() {
    var hsh = (location.hash || '').replace('#', '');
    if (PAGINA === 'luz') return 'luz';
    return hsh || 'operacional';
  }
  function ir(id) { if (location.hash !== '#' + id) location.hash = id; else render(); }

  var ROT_MODO = { simulacao: 'SIMULAÇÃO', ensaio: 'ENSAIO', ao_vivo: 'AO VIVO', replay: 'REPLAY', manutencao: 'MANUTENÇÃO' };

  function chipsStatus() {
    var c = S.captura, x = S.x32, srt = S.distribuicao.srt, g = S.gravacao;
    function chip(nome, est, txt, vista) {
      return h('a', { class: 'chip ' + est, href: '#' + vista, 'aria-label': nome + ': ' + txt, 'data-dica': nome + ': ' + txt }, h('i'), nome);
    }
    var capEst = c.estado === 'capturando' ? 'ok' : (c.estado === 'ocupado' || c.estado === 'iniciando') ? 'alerta' : c.estado === 'parado' || c.estado === 'indisponivel' ? 'off' : 'critico';
    var xEst = x.estado === 'conectado' && !x.stale ? 'ok' : x.estado === 'desligado' ? 'off' : x.stale ? 'alerta' : 'critico';
    var sEst = srt.estado === 'enviando' ? 'ok' : srt.estado === 'parado' ? 'off' : srt.estado === 'conectando' ? 'alerta' : 'critico';
    var gEst = g.estado === 'gravando' ? 'critico' : g.estado === 'pausada' ? 'alerta' : 'off';
    var discoEst = S.disco.livre_gb < (S.gravacao.reserva_gb || 2) ? 'critico' : S.disco.livre_gb < 20 ? 'alerta' : 'ok';
    var ROT_CAP = { capturando: 'ok', ocupado: 'ocupado', sem_dispositivo: 'sem USB', erro: 'erro', parado: 'parada', iniciando: 'iniciando', indisponivel: 'indisponível' };
    return h('div', { class: 's-chips' },
      chip('Captura', capEst, ROT_CAP[c.estado] || c.estado, 'diagnostico'),
      chip('X32', xEst, x.estado === 'conectado' ? (x.stale ? 'desatualizada' : 'lendo · ' + idade(x.idade_ms)) : x.estado === 'desligado' ? 'desligada' : 'sem resposta', 'salao'),
      chip('SRT', sEst, srt.estado === 'enviando' ? 'enviando (receptor não confirmado)' : srt.estado, 'distribuicao'),
      chip('REC', gEst, g.estado === 'gravando' ? 'gravando' : g.estado === 'pausada' ? 'pausada' : 'desligada', 'gravacoes'),
      chip('Disco', discoEst, (S.disco.livre_gb || 0).toFixed(0) + ' GB', 'diagnostico'),
      chip('Relógio', S.relogio.incerteza_ms == null ? 'alerta' : S.relogio.incerteza_ms > 50 ? 'alerta' : 'ok', S.relogio.incerteza_ms == null ? 'não sincronizado' : '±' + S.relogio.incerteza_ms + ' ms', 'diagnostico'));
  }

  function barra() {
    var v = vistaAtual();
    var nivel = v === 'operacional' ? 'operacional' : v === 'diagnostico' ? 'diagnostico' : (v === 'estudio' || /^canal-/.test(v)) ? 'estudio' : null;
    return h('header', { class: 's-barra' },
      h('div', { class: 's-marca', 'data-dica': (S.maquina.nome || '') + (S.maquina.e_dono ? '' : ' · comandos vão ao PC do som') }, h('strong', { text: PAGINA === 'luz' ? 'Luz musical' : 'Estúdio de som' })),
      h('span', { class: 'modo-badge', 'data-modo': S.modo, role: 'status' }, ROT_MODO[S.modo] || S.modo),
      PAGINA === 'luz' ? null : h('div', { class: 'niveis', role: 'group', 'aria-label': 'Nível de operação' },
        [['operacional', 'Operacional'], ['estudio', 'Estúdio'], ['diagnostico', 'Diagnóstico']].map(function (n) {
          return h('button', { type: 'button', 'aria-pressed': String(nivel === n[0]), text: n[1], onclick: function () { ir(n[0]); } });
        })),
      h('div', { class: 'identidades' },
        h('span', { class: 'ident digital', tabindex: '0', 'data-dica': 'TRANSMISSÃO: mix digital próprio, vai para o OBS. Não mexe na mesa.' }, ic('tx'), 'TX'),
        h('span', { class: 'ident fisico', tabindex: '0', 'data-dica': 'SALÃO: mesa X32 física. Só leitura; escrita só com permissão.' }, ic('salao'), 'SALÃO')),
      chipsStatus(),
      h('button', { class: 'bt-ic', type: 'button', 'data-dica': 'Tema claro/escuro', 'aria-label': 'Alternar tema',
        onclick: function () { var cl = document.documentElement.dataset.tema === 'claro'; if (cl) delete document.documentElement.dataset.tema; else document.documentElement.dataset.tema = 'claro'; _vars = {}; try { localStorage.setItem('operador.tema', cl ? 'escuro' : 'claro'); } catch (e) { /* ok */ } render(); } }, ic(document.documentElement.dataset.tema === 'claro' ? 'lua' : 'sol')));
  }

  function nav() {
    var v = vistaAtual(); var atual = /^canal-/.test(v) ? 'estudio' : /^regra-/.test(v) ? 'automacoes' : v;
    var el = h('nav', { class: 's-nav', 'aria-label': 'Telas do estúdio' });
    var grupo = null;
    VISTAS.forEach(function (x) {
      if (x.g !== grupo && grupo !== null) el.appendChild(h('hr'));
      grupo = x.g;
      var href = x.id === 'luz' && !PROTO ? '/luzes/musical' : '#' + x.id;
      var dica = x.t + (x.tag === 'fisico' ? ' · mesa do SALÃO' : x.tag === 'digital' ? ' · mix da TRANSMISSÃO' : '');
      el.appendChild(h('a', { href: href, class: x.tag ? 'tag-' + x.tag : '', 'aria-current': atual === x.id ? 'page' : null, 'aria-label': dica, 'data-dica': dica }, ic(x.id)));
    });
    el.appendChild(h('hr'));
    el.appendChild(h('a', { href: '/operador', 'aria-label': 'Painel do operador', 'data-dica': 'Painel do operador' }, ic('casa')));
    return el;
  }

  function cabecalho(titulo, codigo, direita, extra) {
    var dica = (S.fonte === 'prototipo' ? 'Dados sintéticos do protótipo' : 'Dados da Ponte') + ' · atualizado às ' + hora(S.em) + (S.stale ? ' · DESATUALIZADO' : '') + (codigo ? ' · tela ' + codigo : '');
    return h('div', { class: 'cab' }, h('h1', { text: titulo }),
      h('span', { class: 'atualizado' + (S.stale ? ' velho' : ''), tabindex: '0', 'aria-label': dica, 'data-dica': dica }),
      extra || null, direita ? h('div', { class: 'direita' }, direita) : null);
  }
  function alertas() {
    var lista = (S.alertas || []).slice();
    if (!lista.length) return null;
    return h('div', { class: 'alertas', role: 'alert' }, lista.map(function (a) { return h('div', { class: 'alerta alerta-' + a.nivel }, a.texto); }));
  }

  // -- componentes ------------------------------------------------------------------------
  function faderValor(c) { return c.fader_db == null || c.fader_db === -Infinity ? -60 : Math.max(-60, Math.min(10, c.fader_db)); }
  function eventosInteracao(el) {
    el.addEventListener('pointerdown', function () { interagindo = true; });
    el.addEventListener('pointerup', function () { setTimeout(function () { interagindo = false; }, 300); });
    el.addEventListener('focus', function () { interagindo = true; });
    el.addEventListener('blur', function () { interagindo = false; });
    return el;
  }
  function ajuste(alvo, parametro, valor) { return agir('mix/ajuste', { alvo: alvo, parametro: parametro, valor: valor, expected_revision: S.revisao }, null); }

  function strip(c, selecionado) {
    var fora = !c.no_master;
    var fader = eventosInteracao(h('input', { class: 'fader', type: 'range', min: -60, max: 10, step: 0.5, value: faderValor(c), 'aria-label': 'Fader digital ' + c.nome,
      onchange: function (e) { var v = +e.target.value; ajuste('canal:' + c.n, 'fader_db', v <= -60 ? null : v); } }));
    var pan = eventosInteracao(h('input', { class: 'pan', type: 'range', min: -1, max: 1, step: 0.05, value: c.pan || 0, 'aria-label': 'Pan ' + c.nome,
      onchange: function (e) { ajuste('canal:' + c.n, 'pan', +e.target.value); } }));
    return h('div', { class: 'strip' + (selecionado ? ' sel' : '') + (fora ? ' fora' : ''), 'data-dica': fora ? (c.excluido_motivo || 'Fora do master da transmissão') : null },
      h('span', { class: 'clip', 'data-clip': c.n, hidden: true, text: 'CLIP' }),
      h('div', { class: 'cat cat-' + c.categoria }),
      h('div', { class: 'topo' }, h('span', { class: 'num', text: c.n }), c.estereo_com ? h('span', { text: 'ST', 'data-dica': 'Par estéreo com o canal ' + c.estereo_com }) : null),
      h('button', { class: 'nome', type: 'button', text: c.nome, title: 'Abrir canal ' + c.n, onclick: function () { ir('canal-' + c.n); } }),
      pan,
      h('div', { class: 'corpo' },
        h('canvas', { class: 'med', 'data-med': 'pre-' + c.n, title: 'Entrada (pré-DSP), independente do fader' }),
        fader,
        h('canvas', { class: 'med', 'data-med': 'pos-' + c.n, title: 'Saída para a transmissão (pós-fader)' })),
      h('div', { class: 'db num', text: db(c.fader_db) + ' dB' }),
      h('div', { class: 'linha-bt' },
        h('button', { class: 'mini mute', type: 'button', 'aria-pressed': String(!!c.mute), text: 'M', title: 'Mute digital (não mexe na X32)', onclick: function () { ajuste('canal:' + c.n, 'mute', !c.mute); } }),
        h('button', { class: 'mini solo', type: 'button', 'aria-pressed': String(!!c.solo), text: 'S', title: 'Solo de monitor (não muda o master)', onclick: function () { ajuste('canal:' + c.n, 'solo', !c.solo); } })),
      h('button', { class: 'mini dsp', type: 'button', 'aria-pressed': String(!(c.dsp && c.dsp.bypass)), text: c.dsp && c.dsp.bypass ? 'DSP off' : 'DSP', title: 'Liga/desliga o processamento (A/B)', onclick: function () { ajuste('canal:' + c.n, 'dsp.bypass', !(c.dsp && c.dsp.bypass)); } }));
  }

  function masterStrip() {
    var m = S.master;
    return h('div', { class: 'master', 'aria-label': 'Master da transmissão' },
      h('strong', { text: 'MASTER', 'data-dica': 'Master da TRANSMISSÃO: estéreo digital que vai para o OBS' }),
      h('div', { class: 'corpo' },
        h('canvas', { class: 'med', 'data-med': 'master' }),
        eventosInteracao(h('input', { class: 'fader', type: 'range', min: -60, max: 6, step: 0.5, value: m.fader_db == null ? -60 : m.fader_db, 'aria-label': 'Fader do master digital',
          onchange: function (e) { ajuste('master', 'fader_db', +e.target.value); } }))),
      h('div', { class: 'db num', text: db(m.fader_db) + ' dB' }),
      h('div', { class: 'nota num', 'data-dica': 'Limitador sempre ativo no teto de ' + db(m.teto_db) + ' dBFS. Número = quanto ele está reduzindo agora.' }, 'LIM ', h('b', { id: 'reducao', text: '—' })));
  }

  function guardaFisica(p, valorNovo, rotulo) {
    var bloq = S.x32.escrita ? !!S.x32.escrita.bloqueada : !S.flags.x32_escrita;
    modal({
      titulo: 'Comando na mesa física (SALÃO)', fisico: true, confirmar: 'Enviar à X32',
      corpo: [h('p', {}, h('span', { class: 'ident fisico', text: '🔒 SALÃO · X32' }), ' Isto muda o som do salão, não só a transmissão.'),
        h('dl', { class: 'kv' }, h('dt', { text: 'Parâmetro' }), h('dd', { class: 'num', text: p.caminho }), h('dt', { text: 'Agora' }), h('dd', { text: String(p.valor) + ' ' + (p.unidade || '') }),
          h('dt', { text: 'Pedido' }), h('dd', { text: String(rotulo || valorNovo) }), h('dt', { text: 'Leitura' }), h('dd', { text: 'há ' + p.idade_s + ' s' + (S.x32.stale ? ' (DESATUALIZADA)' : '') })),
        h('div', { class: 'ciclo', 'aria-label': 'Etapas' }, ['pedido', 'autorizado', 'enviado', 'confirmado por leitura'].map(function (x) { return h('span', { text: x }); })),
        bloq ? h('p', { class: 'alerta alerta-alerta', text: 'Escrita física bloqueada: só funciona em ENSAIO autorizado, com a flag "Escrita na X32" ligada e o parâmetro na lista de permissões. O pedido será registrado como negado.' }) : null,
        h('label', { class: 'campo' }, 'Motivo (vai para o histórico)', h('input', { id: 'motivo-fis', value: 'ajuste no ensaio' }))],
      aoConfirmar: function (caixa) {
        var motivo = caixa.querySelector('#motivo-fis').value;
        agir('x32/comando', { caminho: p.caminho, valor: valorNovo, unidade: p.categoria === 'fader' ? 'db' : undefined, motivo: motivo, expected_revision: p.revisao }).then(function (r) {
          if (r && r.status) toast('X32: ' + r.status + (r.erro ? ' — ' + r.erro : ''), r.status !== 'confirmado');
        });
      }
    });
  }

  // -- vistas -----------------------------------------------------------------------------
  var V = {};

  V.operacional = function () {
    var ctx = S.contexto;
    var grupos = h('div', { class: 'grupos' }, S.grupos.map(function (g) {
      return h('div', { class: 'grupo-card' },
        h('div', { class: 'linha' }, h('strong', { text: g.nome }), h('span', { class: 'num', text: db(g.fader_db) + ' dB' })),
        h('canvas', { class: 'med-h', 'data-med': 'grupo-' + g.id }),
        eventosInteracao(h('input', { type: 'range', min: -30, max: 10, step: 0.5, value: g.fader_db == null ? -30 : g.fader_db, 'aria-label': 'Grupo ' + g.nome, onchange: function (e) { ajuste('grupo:' + g.id, 'fader_db', +e.target.value); } })),
        h('button', { class: 'bt peq' + (g.mute ? ' perigo cheio' : ''), type: 'button', 'aria-pressed': String(!!g.mute), text: g.mute ? 'Mutado (digital)' : 'Mutar', onclick: function () { ajuste('grupo:' + g.id, 'mute', !g.mute); } }));
    }));
    var presets = h('div', { class: 'painel digital' }, h('div', { class: 'painel-cab' }, h('h2', { text: 'Presets digitais' }), h('div', { class: 'direita' }, h('a', { class: 'bt-ic', href: '#presets', 'aria-label': 'Gerenciar presets', 'data-dica': 'Gerenciar presets' }, ic('presets')))),
      S.presets.length ? null : h('p', { class: 'fraco', text: 'Nenhum preset salvo.' }),
      h('div', { class: 'ciclo' }, S.presets.slice(0, 4).map(function (p) {
        return h('button', { class: 'bt', type: 'button', text: p.nome + ' v' + p.versao, onclick: function () {
          modal({ titulo: 'Aplicar preset "' + p.nome + '"?', corpo: h('p', { text: 'Troca o mix DIGITAL da transmissão. Nenhuma cena da X32 é carregada ou sobrescrita.' }), confirmar: 'Aplicar',
            aoConfirmar: function () { agir('presets/restaurar', { nome: p.nome, versao: p.versao }); } });
        } });
      })));
    var assumir = h('button', { class: 'bt perigo' + (S.automacoes.kill ? ' cheio' : ''), type: 'button', disabled: S.automacoes.kill,
      'data-dica': 'Pausa automações e assistente na hora. O mix fica como está e tudo segue registrado.',
      onclick: function () { agir('automacoes/suspender', { id: '*' }, 'Automações pausadas. Você está no controle.').then(function () { if (S.ia.modo !== 'observador') agir('ia/modo', { modo: 'observador' }); }); } },
      ic('mao'), S.automacoes.kill ? 'No controle' : 'Assumir');
    return [cabecalho('Operacional', 'C01', [assumir]), alertas(), painelAcoesFavoritas(),
      h('div', { class: 'grade-2' },
        h('div', { class: 'painel digital' }, h('div', { class: 'painel-cab' }, h('h2', { text: 'Grupos da transmissão' }), h('span', { class: 'ident digital', text: 'TRANSMISSÃO' }),
          h('div', { class: 'direita' }, btIc('desfazer', 'Desfazer o último ajuste digital', function () { agir('mix/desfazer', {}); }))), grupos,
          info('Mutar aqui silencia só a transmissão. O salão continua como está na X32.')),
        h('div', { style: 'display:flex;flex-direction:column;gap:12px' },
          h('div', { class: 'mesa' }, masterStrip()),
          h('div', { class: 'painel' }, h('h2', { text: 'Agora no culto' }),
            h('dl', { class: 'kv' }, h('dt', { text: 'Momento' }), h('dd', { text: ctx.momento || '—' }), h('dt', { text: 'Música' }), h('dd', { text: ctx.musica || '—' }),
              h('dt', { text: 'Parte' }), h('dd', { text: ctx.parte || '—' }), h('dt', { text: 'Slide' }), h('dd', { text: ctx.slide || '—' }),
              h('dt', { text: 'Ritmo' }), h('dd', { text: (ctx.bpm ? ctx.bpm + ' BPM' : '—') + (ctx.click ? ' · click' : ' · sem click') + ' · confiança ' + pct(ctx.bpm_confianca) }))))),
      presets];
  };
  V.estudio = function () {
    var banco = S._banco != null ? S._banco : (+sessionStorageGet('som.banco') || 0);
    var lista = S.canais.slice(banco * 8, banco * 8 + 8);
    var seletor = h('div', { class: 'bancos', role: 'group', 'aria-label': 'Banco de canais' }, [0, 1, 2, 3].map(function (b) {
      return h('button', { class: 'bt peq', type: 'button', 'aria-pressed': String(b === banco), text: (b * 8 + 1) + '–' + (b * 8 + 8), onclick: function () { setLocal('_banco', b); sessionStorageSet('som.banco', b); render(); } });
    }));
    var monitor = S.monitor.solo && S.monitor.solo.length ? 'Monitor: solo em ' + S.monitor.solo.join(', ') + ' (o master não muda)' : 'Monitor: segue o master';
    return [cabecalho('Estúdio', 'C02', [seletor]), alertas(),
      h('div', { class: 'painel digital' },
        h('div', { class: 'painel-cab' }, h('span', { class: 'ident digital', text: 'TX' }), info('Esquerda: entrada (pré). Direita: saída para a transmissão (pós). Medidor não depende do fader.'),
          h('div', { class: 'direita' }, h('span', { class: 'pilula ' + (S.monitor.solo && S.monitor.solo.length ? 'alerta' : ''), text: monitor }),
            btIc('desfazer', 'Desfazer o último ajuste digital', function () { agir('mix/desfazer', {}); }))),
        h('div', { class: 'mesa' }, h('div', { class: 'banco' }, lista.map(function (c) { return strip(c, false); })), masterStrip()),
        info('Canais listrados ficam fora do master por padrão (Click, MD, livres e a duplicata da Main L/R). Nenhum botão desta tela envia comando à X32.'))];
  };
  function setLocal(k, v) { S[k] = v; if (PROTO && Proto) window.SomPrototipo._S[k] = v; }
  function sessionStorageGet(k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } }
  function sessionStorageSet(k, v) { try { sessionStorage.setItem(k, v); } catch (e) { /* ok */ } }

  function curvaEQ(cv, c) {
    var r = cv.getBoundingClientRect(); if (!r.width) return; var dpr = window.devicePixelRatio || 1;
    cv.width = r.width * dpr; cv.height = r.height * dpr; var x = cv.getContext('2d'), W = cv.width, H = cv.height;
    x.strokeStyle = 'rgba(255,255,255,.08)'; x.lineWidth = dpr;
    [100, 1000, 10000].forEach(function (f) { var px = W * Math.log10(f / 20) / 3; x.beginPath(); x.moveTo(px, 0); x.lineTo(px, H); x.stroke(); });
    x.beginPath(); x.moveTo(0, H / 2); x.lineTo(W, H / 2); x.stroke();
    x.fillStyle = 'rgba(255,255,255,.35)'; x.font = (10 * dpr) + 'px sans-serif';
    [['100', 100], ['1k', 1000], ['10k', 10000]].forEach(function (t) { x.fillText(t[0], W * Math.log10(t[1] / 20) / 3 + 3 * dpr, H - 4 * dpr); });
    x.strokeStyle = getVar('--azul'); x.lineWidth = 2 * dpr; x.beginPath();
    for (var i = 0; i <= 200; i++) {
      var f = 20 * Math.pow(1000, i / 200), g = 0, d = c.dsp;
      if (!d.bypass) {
        if (d.hpf && d.hpf.on) g += -12 * Math.max(0, Math.log2(d.hpf.freq / f));
        (d.eq || []).forEach(function (b) {
          if (!b.on) return; var oit = Math.log2(f / b.freq);
          if (b.tipo === 'low_shelf') g += b.ganho / (1 + Math.exp(oit * 4));
          else if (b.tipo === 'high_shelf') g += b.ganho / (1 + Math.exp(-oit * 4));
          else g += b.ganho * Math.exp(-Math.pow(oit * b.q * 1.2, 2));
        });
      }
      var y = H / 2 - Math.max(-18, Math.min(18, g)) / 18 * (H / 2 - 6 * dpr), px2 = W * i / 200;
      if (i) x.lineTo(px2, y); else x.moveTo(px2, y);
    }
    x.stroke();
  }

  function campoNum(rot, alvo, param, v, min, max, passo) {
    return h('label', { class: 'campo' }, rot, eventosInteracao(h('input', { type: 'number', value: v, min: min, max: max, step: passo || 1,
      onchange: function (e) { ajuste(alvo, param, +e.target.value); } })));
  }
  function liga(rot, alvo, param, v) {
    return h('button', { class: 'bt peq', type: 'button', 'aria-pressed': String(!!v), text: rot + (v ? ': ligado' : ': desligado'), onclick: function () { ajuste(alvo, param, !v); } });
  }

  V.canal = function (n) {
    var c = S.canais[n - 1]; if (!c) return [h('p', { class: 'vazio', text: 'Canal inexistente.' })];
    var alvo = 'canal:' + n, d = c.dsp;
    var cv = h('canvas', { class: 'eq-curva', 'aria-label': 'Curva do equalizador' });
    setTimeout(function () { curvaEQ(cv, c); }, 0);
    var navCanal = h('div', { class: 'bancos' },
      h('button', { class: 'bt peq', type: 'button', text: '← ' + (n > 1 ? n - 1 : 32), onclick: function () { ir('canal-' + (n > 1 ? n - 1 : 32)); } }),
      h('button', { class: 'bt peq', type: 'button', text: (n < 32 ? n + 1 : 1) + ' →', onclick: function () { ir('canal-' + (n < 32 ? n + 1 : 1)); } }),
      h('a', { class: 'bt peq', href: '#estudio', text: 'Voltar à mesa' }));
    var hist = (S.eventos || []).filter(function (e) { return e.resource && e.resource.indexOf('digital/canal/' + n + '/') === 0; }).slice(-6).reverse();
    return [cabecalho('Canal ' + n + ' · ' + c.nome, 'C03', [navCanal]), alertas(),
      h('div', { class: 'grade-2' },
        h('div', { class: 'painel digital' },
          h('div', { class: 'painel-cab' }, h('h2', { text: 'Equalizador e filtro' }), h('span', { class: 'ident digital', text: 'TRANSMISSÃO' }),
            h('div', { class: 'direita' }, liga('A/B (DSP)', alvo, 'dsp.bypass', d.bypass), liga('Passa-altas', alvo, 'dsp.hpf.on', d.hpf.on))),
          cv,
          h('div', { class: 'campos' }, campoNum('Passa-altas (Hz)', alvo, 'dsp.hpf.freq', d.hpf.freq, 20, 400, 5)),
          h('div', { class: 'bandas' }, d.eq.map(function (b, i) {
            return h('div', { class: 'banda' }, h('strong', { text: 'Banda ' + (i + 1) + ' · ' + ({ low_shelf: 'graves (prateleira)', peaking: 'sino', high_shelf: 'agudos (prateleira)' }[b.tipo] || b.tipo) }),
              campoNum('Frequência (Hz)', alvo, 'dsp.eq.' + i + '.freq', b.freq, 20, 20000, 10),
              campoNum('Ganho (dB, ±15)', alvo, 'dsp.eq.' + i + '.ganho', b.ganho, -15, 15, 0.5),
              campoNum('Q (0,3–10)', alvo, 'dsp.eq.' + i + '.q', b.q, 0.3, 10, 0.1));
          }))),
        h('div', { class: 'painel digital' },
          h('h2', { text: 'Dinâmica' }),
          h('div', { class: 'painel-cab' }, h('h3', { text: 'Gate' }), h('div', { class: 'direita' }, liga('Gate', alvo, 'dsp.gate.on', d.gate.on))),
          h('div', { class: 'campos' }, campoNum('Limiar (dB)', alvo, 'dsp.gate.limiar', d.gate.limiar, -80, 0), campoNum('Faixa (dB)', alvo, 'dsp.gate.range', d.gate.range, 0, 80),
            campoNum('Ataque (ms)', alvo, 'dsp.gate.ataque', d.gate.ataque, 0.1, 100, 0.1), campoNum('Release (ms)', alvo, 'dsp.gate.release', d.gate.release, 5, 2000, 5)),
          h('div', { class: 'painel-cab' }, h('h3', { text: 'Compressor' }), h('div', { class: 'direita' }, liga('Compressor', alvo, 'dsp.comp.on', d.comp.on))),
          h('div', { class: 'campos' }, campoNum('Limiar (dB)', alvo, 'dsp.comp.limiar', d.comp.limiar, -60, 0), campoNum('Razão (1–20)', alvo, 'dsp.comp.razao', d.comp.razao, 1, 20, 0.5),
            campoNum('Ataque (ms)', alvo, 'dsp.comp.ataque', d.comp.ataque, 0.1, 200, 0.1), campoNum('Release (ms)', alvo, 'dsp.comp.release', d.comp.release, 5, 2000, 5),
            campoNum('Joelho (dB)', alvo, 'dsp.comp.joelho', d.comp.joelho, 0, 24), campoNum('Compensação (dB)', alvo, 'dsp.comp.ganho', d.comp.ganho, 0, 24, 0.5)),
          h('div', { class: 'mesa' }, strip(c, true)))),
      h('div', { class: 'grade' },
        h('div', { class: 'painel' }, h('h2', { text: 'Origem e calibração' }),
          h('dl', { class: 'kv' }, h('dt', { text: 'Categoria' }), h('dd', { text: ROT_CAT[c.categoria] || c.categoria }), h('dt', { text: 'Ponto de captura' }), h('dd', { text: c.tap }),
            h('dt', { text: 'Estéreo com' }), h('dd', { text: c.estereo_com ? 'canal ' + c.estereo_com : '—' }), h('dt', { text: 'No master' }), h('dd', { text: c.no_master ? 'sim' : 'não — ' + (c.excluido_motivo || 'fora por padrão') }),
            h('dt', { text: 'Referência' }), h('dd', { text: db(c.calibracao.referencia_db) + ' dBFS · calibração v' + c.calibracao.versao }),
            h('dt', { text: 'Mesa física' }), h('dd', { text: 'controle físico ' + (c.permissao.fisico === 'bloqueado' ? 'bloqueado' : c.permissao.fisico) })),
          info('Captura USB antes do fader ainda depende do ganho analógico da X32. Nunca usamos ganho físico para corrigir a transmissão.')),
        h('div', { class: 'painel' }, h('h2', { text: 'Histórico deste canal' }),
          hist.length ? h('table', { class: 'tab' }, h('tbody', {}, hist.map(function (e) { return h('tr', {}, h('td', { class: 'num', text: hora(e.observed_at) }), h('td', { text: e.resource.split('/').slice(3).join('/') }), h('td', { class: 'num', text: val(e.old) + ' → ' + val(e.new) }), h('td', { text: ROT_ORIGEM[e.origin] || e.origin })); }))) : h('p', { class: 'vazio', text: 'Nenhum ajuste neste canal nesta sessão.' })))];
  };

  V.salao = function () {
    var x = S.x32;
    var linhas = x.parametros.map(function (p) {
      var acoes = null;
      if (p.bloqueado) acoes = h('span', { class: 'cadeado', tabindex: '0', 'aria-label': 'Nunca alterado pela Ponte', 'data-dica': 'Nunca alterado pela Ponte (cena/roteamento/ganho)' }, '🔒');
      else if (p.permitido) acoes = h('button', { class: 'bt peq fis', type: 'button', text: p.categoria === 'mute' ? (p.valor === 'ON' ? 'Mutar…' : 'Ligar…') : 'Ajustar…',
        onclick: function () { guardaFisica(p, p.categoria === 'mute' ? (p.valor === 'ON' ? 'OFF' : 'ON') : -10, p.categoria === 'mute' ? (p.valor === 'ON' ? 'mutar' : 'ligar') : '−10 dB com transição'); } });
      else acoes = h('span', { class: 'fraco', tabindex: '0', 'aria-label': 'Só leitura', 'data-dica': 'Só leitura: fora da lista de permissões' }, ic('info'));
      return h('tr', {}, h('td', { text: p.nome, 'data-dica': 'OSC: ' + p.caminho }), h('td', { class: 'num', text: (typeof p.valor === 'number' ? db(p.valor) : p.valor) + ' ' + (p.unidade || '') }),
        h('td', { class: 'num', text: 'há ' + p.idade_s + ' s' }), h('td', {}, p.origem ? h('span', { class: 'pilula ' + (p.origem === 'ponte_confirmada' ? 'ok' : 'fisico'), text: ROT_ORIGEM[p.origem] }) : h('span', { class: 'fraco', text: '—' })), h('td', {}, acoes));
    });
    function tabelaDiff() {
      var caixa = h('div', {}, h('p', { class: 'fraco', text: 'Comparando…' }));
      var base = (x.snapshots || []).filter(function (sn) { return /baseline|reconex/.test(sn.motivo || ''); }).pop() || (x.snapshots || [])[0];
      (Fonte.diff ? Fonte.diff(base && base.snapshot_id) : Promise.resolve({ diferencas: [] })).then(function (r) {
        caixa.innerHTML = '';
        var lista = (r && r.diferencas) || [];
        if (r && r.ok === false) { caixa.appendChild(h('p', { class: 'fraco', text: r.erro || 'Sem snapshot para comparar.' })); return; }
        if (!lista.length) { caixa.appendChild(h('p', { class: 'fraco', text: 'Nada mudou desde o snapshot' + (base ? ' das ' + hora(base.observed_at) : '') + '.' })); return; }
        caixa.appendChild(h('div', { class: 'rolar' }, h('table', { class: 'tab' },
          h('thead', {}, h('tr', {}, h('th', { text: 'Parâmetro' }), h('th', { text: 'Snapshot ' + (base ? hora(base.observed_at) : '') }), h('th', { text: 'Agora' }))),
          h('tbody', {}, lista.slice(0, 200).map(function (d) { return h('tr', {}, h('td', { class: 'num', text: d.caminho }), h('td', { class: 'num', text: val(d.antes) }), h('td', { class: 'num', text: val(d.depois) })); })))));
      });
      return caixa;
    }
    var snaps = h('div', { class: 'painel' }, h('div', { class: 'painel-cab' }, h('h2', { text: 'Snapshot e diferenças' }), h('div', { class: 'direita' }, h('button', { class: 'bt peq', type: 'button', text: S._diff ? 'Esconder diff' : 'Comparar com o baseline', onclick: function () { setLocal('_diff', !S._diff); render(); } }))),
      S._diff ? tabelaDiff()         : info('O snapshot depois de uma reconexão mostra o estado atual, não os eventos perdidos no intervalo.'));
    return [cabecalho('X32 do salão', 'C04', [h('button', { class: 'bt-ic', type: 'button', 'aria-label': 'Reler a mesa e salvar snapshot', 'data-dica': 'Reler a mesa e salvar snapshot', onclick: function () { agir('x32/conectar', {}); } }, ic('recarregar'))]), alertas(),
      h('div', { class: 'painel fisico' },
        h('div', { class: 'painel-cab' }, h('span', { class: 'ident fisico', text: '🔒 SALÃO · X32 física' }),
          h('span', { class: 'pilula ' + (x.stale ? 'alerta' : 'ok'), text: x.estado === 'conectado' ? (x.stale ? 'leitura desatualizada' : 'lendo · revisão ' + x.revisao) : 'sem resposta' }),
          h('span', { class: 'pilula', text: 'Cena atual: ' + (x.cena_atual || '—') + ' (leitura)' }),
          h('span', { class: 'pilula ' + (!x.escrita.bloqueada ? 'alerta' : ''), text: x.escrita.bloqueada ? 'Escrita bloqueada' : S.modo === 'simulacao' ? 'Escrita só na mesa simulada' : 'Escrita liberada em ' + ROT_MODO[S.modo] })),
        info('A Ponte registra o que observa. Mudança vinda da mesa ou de app aparece como "origem indeterminada": quem mexeu não é inventado. Cenas e roteamento nunca são gravados.'),
        h('div', { class: 'rolar' }, h('table', { class: 'tab' }, h('thead', {}, h('tr', {}, ['Parâmetro', 'Valor', 'Leitura', 'Última mudança', ''].map(function (t) { return h('th', { text: t }); }))), h('tbody', {}, linhas)))),
      h('div', { class: 'grade' }, snaps,
        h('div', { class: 'painel' }, h('h2', { text: 'Permissões de escrita' }),
          h('table', { class: 'tab' }, h('tbody', {}, x.escrita.regras.map(function (r) { return h('tr', {}, h('td', { class: 'num', text: r.caminho }), h('td', { text: (r.modos || []).join(', ') }), h('td', {}, h('span', { class: 'pilula ' + (r.homologado ? 'ok' : 'alerta'), text: r.homologado ? 'homologado' : 'não homologado' }))); }))),
          info('Sempre proibido: cenas, snippets, roteamento, patch, headamp/ganho, nomes e links. Isso está no código, não na configuração.')),
        h('div', { class: 'painel' }, h('h2', { text: 'Cobertura da observação' }),
          h('dl', { class: 'kv' }, Object.keys(x.cobertura).map(function (k) { return [h('dt', { text: { suportado_push: 'Avisado pela mesa', apenas_polling: 'Só por leitura periódica', desconhecido: 'Ainda não confirmado', nao_observavel: 'Não observável' }[k] || k }), h('dd', { class: 'num', text: String(x.cobertura[k]) })]; })),
          info('A cobertura real é confirmada no gate G1, com o técnico mexendo na superfície e no app.')))];
  };

  V.calibracao = function () {
    var passo = S._wizard || 1;
    var PASSOS = ['Conectar à mesa', 'Testar o sinal', 'Mapear canais', 'Pares estéreo e ponto de captura', 'Classificar', 'Medir referência', 'Sensibilidade', 'Latência', 'Permissões', 'Salvar versão'];
    var foco = [1, 17, 26, 31];
    return [cabecalho('Calibração', 'C05'), alertas(),
      h('div', { class: 'painel' },
        h('div', { class: 'passos' }, PASSOS.map(function (t, i) { return h('button', { class: 'passo' + (i + 1 < passo ? ' feito' : ''), type: 'button', 'aria-pressed': String(i + 1 === passo), 'aria-label': (i + 1) + '. ' + t, 'data-dica': (i + 1) + '. ' + t, text: String(i + 1), onclick: function () { setLocal('_wizard', i + 1); render(); } }); }), h('strong', { text: PASSOS[passo - 1] })),
        info('O assistente só LÊ a mesa. Rota USB 31/32 e entradas 25–30 ficam "a confirmar" até o técnico conferir a tela ROUTING; nada é trocado automaticamente.')),
      h('div', { class: 'painel' }, h('h2', { text: 'Mapa de canais (versão ' + S.canais[0].calibracao.versao + ')' }),
        h('div', { class: 'rolar' }, h('table', { class: 'tab' },
          h('thead', {}, h('tr', {}, ['#', 'Nome', 'Categoria', 'Estéreo', 'Ponto de captura', 'Referência', 'Atividade', 'No master', 'Estado'].map(function (t) { return h('th', { text: t }); }))),
          h('tbody', {}, S.canais.map(function (c) {
            return h('tr', { style: foco.indexOf(c.n) >= 0 && passo >= 3 ? 'outline:1px solid var(--azul)' : '' },
              h('td', { class: 'num', text: c.n }),
              h('td', {}, eventosInteracao(h('input', { value: c.nome, 'aria-label': 'Nome do canal ' + c.n, style: 'width:110px', onchange: function (e) { agir('calibracao/canal', { canal: c.n, campos: { nome: e.target.value } }); } }))),
              h('td', {}, h('select', { 'aria-label': 'Categoria do canal ' + c.n, onchange: function (e) { agir('calibracao/canal', { canal: c.n, campos: { categoria: e.target.value } }); } },
                Object.keys(ROT_CAT).map(function (k) { var o = h('option', { value: k, text: ROT_CAT[k] }); if (k === c.categoria) o.selected = true; return o; }))),
              h('td', { class: 'num', text: c.estereo_com || '—' }), h('td', { class: 'num', text: (String(c.tap).match(/USB \d+/) || [c.tap])[0], 'data-dica': c.tap }),
              h('td', { class: 'num', text: db(c.calibracao.referencia_db) }), h('td', { class: 'num', text: db(c.calibracao.limiar_db) }),
              h('td', { text: c.no_master ? 'sim' : 'não' }),
              h('td', {}, h('span', { class: 'pilula ' + (c.calibracao.estado === 'mapeado' ? 'ok' : 'alerta'), text: c.calibracao.estado === 'mapeado' ? 'mapeado' : 'a confirmar' })));
          })))),
        h('div', { class: 'ciclo' }, h('button', { class: 'bt prim', type: 'button', text: 'Salvar nova versão', onclick: function () {
          modal({ titulo: 'Salvar calibração', corpo: h('label', { class: 'campo' }, 'O que mudou', h('input', { id: 'nota-cal', value: 'mapeamento revisado' })), confirmar: 'Salvar',
            aoConfirmar: function (cx) { agir('calibracao/salvar', { nota: cx.querySelector('#nota-cal').value }, 'Calibração salva em nova versão.'); } });
        } })))];
  };

  V.distribuicao = function () {
    var d = S.distribuicao, s = d.srt;
    return [cabecalho('Distribuição', 'C06'), alertas(),
      h('div', { class: 'grade' },
        h('div', { class: 'painel digital' }, h('div', { class: 'painel-cab' }, h('h2', { text: 'Envio ao OBS (SRT)' }), h('span', { class: 'pilula ' + (s.estado === 'enviando' ? 'ok' : s.estado === 'parado' ? '' : 'critico'), text: s.estado })),
          h('dl', { class: 'kv' }, h('dt', { text: 'Fonte' }), h('dd', { text: (d.fontes.filter(function (f) { return f.id === s.fonte; })[0] || {}).nome || s.fonte }),
            h('dt', { text: 'Destino' }), h('dd', { text: s.destino + ' · porta ' + s.porta }), h('dt', { text: 'Áudio' }), h('dd', { text: 'AAC ' + s.kbps + ' kbit/s · latência SRT ' + s.latencia_ms + ' ms' }),
            h('dt', { text: 'Receptor' }), h('dd', { text: s.receptor_confirmado == null ? 'não confirmado (só o OBS do notebook sabe)' : s.receptor_confirmado ? 'confirmado' : 'não recebe' }),
            h('dt', { text: 'Reconexões' }), h('dd', { class: 'num', text: String(s.reconexoes) }), h('dt', { text: 'Blocos descartados' }), h('dd', { class: 'num', text: String(s.descartados) }),
            h('dt', { text: 'FFmpeg' }), h('dd', { text: s.ffmpeg || 'não encontrado' })),
          h('div', { class: 'ciclo' },
            h('button', { class: 'bt', type: 'button', text: s.estado === 'parado' ? 'Ligar envio' : 'Parar envio', onclick: function () { agir('distribuicao', { estado: s.estado === 'parado' ? 'conectando' : 'parado' }); } }))),
        h('div', { class: 'painel' }, h('h2', { text: 'Fonte e saída alternativa' }),
          d.fontes.map(function (f) { return h('label', { class: 'campo', style: 'flex-direction:row;align-items:center;gap:8px' }, h('input', { type: 'radio', name: 'fonte', checked: s.fonte === f.id, onchange: function () {
            if (!f.confirmado) { modal({ titulo: 'Usar fonte não confirmada?', corpo: h('p', { text: f.nome + ' ainda não foi confirmada pelo técnico (gate G1). Use só em ensaio.' }), confirmar: 'Usar assim mesmo', aoConfirmar: function () { agir('distribuicao/fallback', { fonte: f.id }); } }); render(); }
            else agir('distribuicao/fallback', { fonte: f.id });
          } }), f.nome, f.confirmado ? h('span', { class: 'pilula ok', text: 'confirmada' }) : h('span', { class: 'pilula alerta', text: 'a confirmar' })); }),
          d.fallback ? h('p', { class: 'alerta alerta-alerta', text: 'Saída alternativa em uso: ' + d.fallback + '. O roteamento da mesa não foi alterado.' }) : info('Fallback é uma escolha manual entre fontes confirmadas. A Ponte nunca muda o roteamento da X32.')),
        h('div', { class: 'painel' }, h('h2', { text: 'Monitor na rede da igreja' }),
          info('Escuta autorizada do master ou de um canal em outro aparelho da LAN. Máximo ' + d.monitor.max + ' ouvintes. Nada vai para a internet ou para a VPS.'),
          h('dl', { class: 'kv' }, h('dt', { text: 'Ouvintes' }), h('dd', { class: 'num', text: d.monitor.clientes.length + ' de ' + d.monitor.max }), h('dt', { text: 'Banda' }), h('dd', { class: 'num', text: d.monitor.banda_kbps + ' kbit/s' })),
          PROTO ? info('No protótipo não há áudio.') : h('audio', { controls: true, preload: 'none', src: '/api/som/monitor.wav?fonte=master', style: 'width:100%' })))];
  };

  V.diagnostico = function () {
    var c = S.captura, r = S.registro;
    var inc = S._incidentes ? h('div', { class: 'painel' }, h('h2', { text: 'Relatório de incidentes' }),
      h('table', { class: 'tab' }, h('tbody', {}, (S.eventos || []).filter(function (e) { return /gap|error|disconnected|disk/.test(e.type); }).map(function (e) { return h('tr', {}, h('td', { class: 'num', text: hora(e.observed_at) }), h('td', { text: e.type }), h('td', { text: (e.payload && e.payload.motivo) || '' })); })))) : null;
    return [cabecalho('Diagnóstico', 'C07'), alertas(),
      h('div', { class: 'grade' },
        h('div', { class: 'painel' }, h('h2', { text: 'Captura de áudio' }),
          h('dl', { class: 'kv' }, h('dt', { text: 'Estado' }), h('dd', {}, h('span', { class: 'pilula ' + (c.estado === 'capturando' ? 'ok' : 'critico'), text: c.estado })),
            h('dt', { text: 'Dispositivo' }), h('dd', { text: c.dispositivo + ' · ' + c.api }), h('dt', { text: 'Formato' }), h('dd', { class: 'num', text: c.canais + ' canais · ' + c.taxa + ' Hz · bloco ' + c.bloco }),
            h('dt', { text: 'Idade do último bloco' }), h('dd', { class: 'num', text: idade(c.idade_ms) }), h('dt', { text: 'Overflows do driver' }), h('dd', { class: 'num', text: String(c.overflows) }),
            h('dt', { text: 'Blocos perdidos (consumidores)' }), h('dd', { class: 'num', text: String(c.perdidos) }), h('dt', { text: 'Buffers' }), h('dd', { class: 'num', text: c.buffers || '—' }),
            h('dt', { text: 'CPU do estúdio' }), h('dd', { class: 'num', text: c.cpu != null ? c.cpu + '%' : '—' }), h('dt', { text: 'Latência medida' }), h('dd', { class: 'num', text: c.latencia_ms != null ? c.latencia_ms + ' ms (simulada)' : 'não medida' }))),
        h('div', { class: 'painel' }, h('h2', { text: 'Reaper e VS' }),
          h('dl', { class: 'kv' }, h('dt', { text: 'Reaper aberto' }), h('dd', { text: c.reaper && c.reaper.aberto ? 'sim' : 'não' }),
            h('dt', { text: 'Conflito de dispositivo' }), h('dd', { text: c.reaper && c.reaper.conflito ? 'sim — a Ponte esperou e não tomou a X-USB' : 'não' })),
          info('A captura nunca interrompe o VS. Coexistência real com o Reaper é o gate G1, no PC do som.')),
        h('div', { class: 'painel' }, h('h2', { text: 'Mesa X32' }),
          h('dl', { class: 'kv' }, h('dt', { text: 'Conexão' }), h('dd', { text: S.x32.estado }), h('dt', { text: 'Heartbeat' }), h('dd', { class: 'num', text: idade(S.x32.idade_ms) }),
            h('dt', { text: 'Revisão' }), h('dd', { class: 'num', text: String(S.x32.revisao) }), h('dt', { text: 'Modelo / firmware' }), h('dd', { text: (S.x32.modelo || '—') + ' · ' + (S.x32.firmware || '—') }))),
        h('div', { class: 'painel' }, h('h2', { text: 'Registro (RT01)' }),
          h('dl', { class: 'kv' }, h('dt', { text: 'Eventos' }), h('dd', { class: 'num', text: String(r.eventos) }), h('dt', { text: 'Janelas de medição' }), h('dd', { class: 'num', text: String(r.medicoes) }),
            h('dt', { text: 'Fila' }), h('dd', { class: 'num', text: String(r.fila) }), h('dt', { text: 'Perdidos agora' }), h('dd', { class: 'num', text: String(r.perdidos) }),
            h('dt', { text: 'Tamanho' }), h('dd', { class: 'num', text: gb(r.bytes) }), h('dt', { text: 'A consolidar' }), h('dd', { class: 'num', text: String(r.outbox_pendente) }))),
        h('div', { class: 'painel' }, h('h2', { text: 'Relógio' }),
          h('dl', { class: 'kv' }, h('dt', { text: 'Referência' }), h('dd', { text: S.relogio.referencia }), h('dt', { text: 'Diferença' }), h('dd', { class: 'num', text: (S.relogio.offset_ms || 0) + ' ms' }),
            h('dt', { text: 'Incerteza' }), h('dd', { class: 'num', text: S.relogio.incerteza_ms == null ? 'não medida' : '±' + S.relogio.incerteza_ms + ' ms' }), h('dt', { text: 'Saltos' }), h('dd', { class: 'num', text: String((S.relogio.saltos || []).length) }))),
        h('div', { class: 'painel' }, h('h2', { text: 'Disco' }),
          h('dl', { class: 'kv' }, h('dt', { text: 'Livre' }), h('dd', { class: 'num', text: (S.disco.livre_gb || 0).toFixed(1) + ' GB de ' + (S.disco.total_gb || 0).toFixed(0) + ' GB' }),
            h('dt', { text: 'Reserva' }), h('dd', { class: 'num', text: (S.gravacao.reserva_gb || 2) + ' GB (abaixo disso a gravação para)' })))),
      inc];
  };

  V.presets = function () {
    var cmp = S._comparar;
    return [cabecalho('Presets', 'C08', [h('button', { class: 'bt prim', type: 'button', 'data-dica': 'Salva o mix digital atual como preset (nova versão)', onclick: function () {
      modal({ titulo: 'Salvar preset digital', corpo: [h('label', { class: 'campo' }, 'Nome', h('input', { id: 'nome-preset', value: 'Louvor domingo' })), info('Guarda só o mix DIGITAL. Mesmo nome vira versão nova; a anterior fica guardada.')],
        confirmar: 'Salvar', aoConfirmar: function (cx) { agir('presets', { nome: cx.querySelector('#nome-preset').value }, 'Preset salvo.'); } });
    } })]), alertas(),
      h('div', { class: 'painel digital' }, h('table', { class: 'tab' }, h('thead', {}, h('tr', {}, ['Preset', 'Versão', 'Contexto', 'Salvo por', 'Quando', ''].map(function (t) { return h('th', { text: t }); }))),
        h('tbody', {}, S.presets.map(function (p) {
          return h('tr', {}, h('td', { text: p.nome }), h('td', { class: 'num', text: 'v' + p.versao }), h('td', { text: p.contexto }), h('td', { text: p.autor }), h('td', { class: 'num', text: dataHora(p.em) }),
            h('td', {}, h('div', { class: 'ciclo' },
              btIc('comparar', 'Comparar com o mix atual', function () { setLocal('_comparar', p.nome); render(); }),
              btIc('recarregar', 'Aplicar este preset (só digital)', function () { agir('presets/restaurar', { nome: p.nome, versao: p.versao }); }))));
        })))),
      cmp ? h('div', { class: 'painel' }, h('h2', { text: 'Diferenças: "' + cmp + '" × mix atual' }), (function () {
        var caixa = h('div', {}, h('p', { class: 'fraco', text: 'Comparando…' }));
        Fonte.acao('presets/comparar', { a: cmp }).then(function (r) {
          caixa.innerHTML = '';
          var lista = (r && r.diferencas) || [];
          if (r && r.ok === false) { caixa.appendChild(h('p', { class: 'fraco', text: r.erro })); return; }
          if (!lista.length) { caixa.appendChild(h('p', { class: 'fraco', text: 'Igual ao mix atual.' })); return; }
          caixa.appendChild(h('div', { class: 'rolar' }, h('table', { class: 'tab' }, h('thead', {}, h('tr', {}, ['Alvo', 'Parâmetro', 'Preset', 'Atual'].map(function (t) { return h('th', { text: t }); }))),
            h('tbody', {}, lista.slice(0, 200).map(function (d) { return h('tr', {}, h('td', { text: d.alvo }), h('td', { text: d.parametro }), h('td', { class: 'num', text: val(d.a) }), h('td', { class: 'num', text: val(d.b) })); })))));
        });
        return caixa;
      })(),
        info('Restaurar aplica o mix digital. Nenhuma cena da X32 é carregada.')) : null];
  };

  V.gravacoes = function () {
    var g = S.gravacao;
    var horas = g.disco_livre_gb && g.estimativa_gb_h ? ((g.disco_livre_gb - (g.reserva_gb || 2)) / g.estimativa_gb_h) : 0;
    function iniciar() {
      modal({ titulo: 'Autorizar gravação', confirmar: 'Começar a gravar', corpo: [
        h('p', { text: 'Gravar áudio multicanal guarda vozes de pessoas. Só grave com autorização e aviso.' }),
        h('div', { class: 'campos' },
          h('label', { class: 'campo' }, 'Quem autoriza', h('input', { id: 'c-autor', placeholder: 'nome do responsável' })),
          h('label', { class: 'campo' }, 'Para quê', h('select', { id: 'c-prop' }, h('option', { value: 'ensaio', text: 'Ensaio / avaliação técnica' }), h('option', { value: 'replay', text: 'Replay e aprendizado' }))),
          h('label', { class: 'campo' }, 'Escopo', h('select', { id: 'c-esc' }, h('option', { value: 'ensaio', text: 'Ensaio' }), h('option', { value: 'culto', text: 'Culto' })))),
        h('label', { class: 'campo', style: 'flex-direction:row;gap:8px;align-items:center' }, h('input', { type: 'checkbox', id: 'c-aviso' }), 'As pessoas foram avisadas de que o áudio está sendo gravado'),
        info('Estimativa: ' + g.estimativa_gb_h.toFixed(2).replace('.', ',') + ' GB por hora (32 canais, 24 bits). Retenção: ' + g.retencao_dias + ' dias, salvo se fixada.')],
      aoConfirmar: function (cx) {
        var c = { autor: cx.querySelector('#c-autor').value.trim(), proposito: cx.querySelector('#c-prop').value, escopo: cx.querySelector('#c-esc').value, aviso_exibido: cx.querySelector('#c-aviso').checked };
        if (!c.autor || !c.aviso_exibido) { toast('Preencha quem autoriza e confirme o aviso.', true); return false; }
        agir('gravacoes/iniciar', { consentimento: c }, 'Gravando.');
      } });
    }
    return [cabecalho('Gravações', 'C09'), alertas(),
      h('div', { class: 'grade' },
        h('div', { class: 'painel' }, h('div', { class: 'painel-cab' }, h('h2', { text: 'Gravação' }), h('span', { class: 'pilula ' + (g.estado === 'gravando' ? 'critico' : g.estado === 'pausada' ? 'alerta' : ''), text: g.estado })),
          g.consentimento ? info('Autorizada por ' + g.consentimento.autor + ' · ' + g.consentimento.proposito) : info('Desligada. Gravar exige autorização registrada.'),
          h('div', { class: 'ciclo' },
            g.estado === 'parada' ? h('button', { class: 'bt prim', type: 'button', text: 'Autorizar e gravar…', disabled: !S.flags.gravacao && !PROTO && false, onclick: iniciar }) : null,
            g.estado === 'gravando' ? h('button', { class: 'bt', type: 'button', text: 'Pausar', onclick: function () { agir('gravacoes/pausar', {}); } }) : null,
            g.estado === 'pausada' ? h('button', { class: 'bt', type: 'button', text: 'Retomar', onclick: function () { agir('gravacoes/retomar', {}); } }) : null,
            g.estado !== 'parada' ? h('button', { class: 'bt perigo', type: 'button', text: 'Encerrar', onclick: function () { agir('gravacoes/parar', {}, 'Gravação encerrada e manifesto gerado.'); } }) : null)),
        h('div', { class: 'painel' }, h('h2', { text: 'Espaço' }),
          h('dl', { class: 'kv' }, h('dt', { text: 'Livre' }), h('dd', { class: 'num', text: g.disco_livre_gb.toFixed(1).replace('.', ',') + ' GB' }), h('dt', { text: 'Cabe' }), h('dd', { class: 'num', text: horas > 0 ? '≈ ' + horas.toFixed(1).replace('.', ',') + ' h de 32 canais' : 'nada: abaixo da reserva' }),
            h('dt', { text: 'Reserva' }), h('dd', { class: 'num', text: (g.reserva_gb || 2) + ' GB' }), h('dt', { text: 'Retenção' }), h('dd', { text: g.retencao_dias + ' dias (gravações fixadas ficam)' })))),
      h('div', { class: 'painel' }, h('h2', { text: 'Sessões gravadas' }),
        g.sessoes.length ? h('table', { class: 'tab' }, h('thead', {}, h('tr', {}, ['Sessão', 'Início', 'Duração', 'Canais', 'Tamanho', 'Lacunas', 'Integridade', ''].map(function (t) { return h('th', { text: t }); }))),
          h('tbody', {}, g.sessoes.map(function (s) {
            return h('tr', {}, h('td', { text: s.nome }), h('td', { class: 'num', text: dataHora(s.inicio) }), h('td', { class: 'num', text: Math.round(s.duracao_s / 60) + ' min' }), h('td', { class: 'num', text: s.canais }),
              h('td', { class: 'num', text: (s.gb || 0).toFixed(1).replace('.', ',') + ' GB' }), h('td', {}, h('span', { class: 'pilula ' + (s.lacunas ? 'alerta' : 'ok'), text: String(s.lacunas) })),
              h('td', {}, h('span', { class: 'pilula ' + (s.hash_ok ? 'ok' : 'critico'), text: s.hash_ok ? 'hash ok' : 'hash difere' })),
              h('td', {}, h('div', { class: 'ciclo' }, h('button', { class: 'bt-ic', type: 'button', 'aria-label': 'Abrir no replay', 'data-dica': 'Abrir no replay', onclick: function () { agir('replay/abrir', { id: s.id }).then(function () { ir('replay'); }); } }, ic('replay')),
                h('button', { class: 'bt-ic', type: 'button', 'aria-label': s.pin ? 'Fixada: a retenção não apaga' : 'Fixar (a retenção não apaga)', 'data-dica': s.pin ? 'Fixada: a retenção não apaga' : 'Fixar (a retenção não apaga)', 'aria-pressed': String(!!s.pin), onclick: function () { agir('gravacoes/pin', { id: s.id, pin: !s.pin }); } }, ic('fixar')))));
          }))) : h('p', { class: 'vazio', text: 'Nenhuma gravação.' }))];
  };

  V.automacoes = function () {
    var a = S.automacoes;
    return [cabecalho('Automações', 'C10', [h('button', { class: 'bt perigo' + (a.kill ? ' cheio' : ''), type: 'button', text: a.kill ? 'Pausadas' : 'Pausar todas', 'data-dica': 'Para todas as automações agora, restaurando só o que ainda for da Ponte', onclick: function () { agir('automacoes/suspender', { id: '*' }, 'Todas as automações pausadas.'); } })]), alertas(),
      h('div', { class: 'painel' }, h('table', { class: 'tab' }, h('thead', {}, h('tr', {}, ['Regra', 'Gatilho', 'Modo', 'Prioridade', 'Estado', 'Última', ''].map(function (t) { return h('th', { text: t }); }))),
        h('tbody', {}, a.regras.map(function (r) {
          return h('tr', {}, h('td', {}, h('a', { href: '#regra-' + r.id, text: r.nome }), r.template ? h('span', { class: 'pilula', style: 'margin-left:6px', text: 'modelo' }) : null),
            h('td', { class: 'nota', text: r.gatilho }), h('td', { text: ROT_MODO[r.modo] || r.modo }), h('td', { class: 'num', text: r.prioridade }),
            h('td', {}, h('span', { class: 'pilula ' + (r.estado === 'ativa' ? 'ok' : 'alerta'), text: r.estado })), h('td', { class: 'num', text: r.ultima ? hora(r.ultima) + ' · ' + (r.resultado || '') : '—' }),
            h('td', {}, h('div', { class: 'ciclo' }, r.estado === 'ativa' ? btIc('pausar', 'Suspender esta regra', function () { agir('automacoes/suspender', { id: r.id }); })
              : btIc('tocar', 'Ativar esta regra', function () { agir('automacoes/ativar', { id: r.id }); }),
              btIc('copiar', 'Duplicar para editar (o modelo não muda)', function () { agir('automacoes/duplicar', { id: r.id }); }))));
        })))),
      h('div', { class: 'painel' }, h('h2', { text: 'Execuções recentes' }),
        a.execucoes.slice(0, 6).map(function (x) { return h('div', { class: 'painel-cab' }, h('span', { class: 'num', text: hora(x.em) }), h('strong', { text: x.regra }), x.simulacao ? h('span', { class: 'pilula azul', text: 'simulação' }) : null, h('div', { class: 'ciclo' }, x.passos.map(function (p) { return h('span', { class: /pulad|revog|stale|timeout|MANUAL/.test(p) ? 'falhou' : 'feito', text: p }); }))); }))];
  };

  V.regra = function (id) {
    var r = S.automacoes.regras.filter(function (x) { return x.id === id; })[0];
    if (!r) return [h('p', { class: 'vazio', text: 'Regra não encontrada.' })];
    var ultima = S.automacoes.execucoes.filter(function (x) { return x.regra === id; })[0];
    function bloco(t, itens) { return h('div', { class: 'painel' }, h('h4', { text: t }), Array.isArray(itens) ? h('ul', {}, itens.map(function (i) { return h('li', { text: i }); })) : h('p', { text: itens })); }
    return [cabecalho(r.nome, 'C11', [h('a', { class: 'bt peq', href: '#automacoes', text: 'Voltar' })]), alertas(),
      h('div', { class: 'grade' }, bloco('1 · Gatilho', r.gatilho), bloco('2 · Condições', r.condicoes.length ? r.condicoes : ['nenhuma']), bloco('3 · Ações', r.acoes), bloco('4 · Fim e restauração', r.fim)),
      painelParametros(r),
      h('div', { class: 'painel' }, h('div', { class: 'painel-cab' }, h('h2', { text: 'Simular (nenhum comando real)' })),
        h('div', { class: 'ciclo' }, [['normal', 'Vídeo normal'], ['manual', 'Ajuste manual no meio'], ['rede', 'Perda de rede'], ['timeout', 'Sem fim (timeout)']].map(function (c) {
          return h('button', { class: 'bt', type: 'button', text: c[1], onclick: function () { agir('automacoes/simular', { id: id, cenario: c[0] }, 'Simulação concluída.'); } });
        })),
        ultima ? h('div', { class: 'ciclo', 'aria-label': 'Resultado da última execução' }, ultima.passos.map(function (p) { return h('span', { class: /pulad|revog|stale|timeout|MANUAL|sem resposta/.test(p) ? 'falhou' : 'feito', text: p }); })) : null)];
  };

  function painelParametros(r) {
    var b = JSON.parse(JSON.stringify(r.bruta || {}));
    var aux = (b.acoes || []).filter(function (a) { return a.tipo === 'x32_aux_estereo'; })[0];
    var travado = !!r.template;
    function num(rot, obj, campo, min, max, passo) {
      return h('label', { class: 'campo' }, rot, h('input', { type: 'number', value: obj ? obj[campo] : '', min: min, max: max, step: passo || 1, disabled: travado || !obj,
        onchange: function (e) { obj[campo] = +e.target.value; } }));
    }
    return h('div', { class: 'painel' }, h('div', { class: 'painel-cab' }, h('h2', { text: 'Parâmetros' }),
      h('div', { class: 'direita' }, travado ? btIc('copiar', 'Modelo não muda: duplique para editar', function () { agir('automacoes/duplicar', { id: r.id }); })
        : h('button', { class: 'bt prim', type: 'button', text: 'Salvar', onclick: function () { delete b.homologado; agir('automacoes', b, 'Regra salva (versão nova).'); } }))),
      h('div', { class: 'campos' },
        aux ? num('Nível no vídeo (dB)', aux, 'nivel_db', -60, 0, 0.5) : null, aux ? num('Fade (s)', aux, 'fade_s', 0.2, 10, 0.1) : null,
        num('Debounce (ms)', b, 'debounce_ms', 0, 60000, 50), num('Cooldown (s)', b, 'cooldown_s', 0, 3600), num('Timeout (s)', b, 'timeout_s', 0, 10800), num('Prioridade', b, 'prioridade', 0, 100)),
      info('Nunca sobe ganho, nunca troca cena ou roteamento. Alteração humana durante o vídeo suspende a regra e a restauração pula o que o humano mudou.'));
  }

  V.luz = function () {
    var L = S.luz, ctx = S.contexto;
    var EFEITOS = [['pulsacao-bumbo', 'Pulsação do bumbo', 'brilho bate com o bumbo'], ['acento-caixa', 'Acento da caixa', 'acento nos tempos 2 e 4'], ['onda', 'Onda nos grupos', 'percorre 1+6 → 2+3 → 4+5'],
      ['movimento-bpm', 'Respiração no ritmo', 'brilho sobe e desce no BPM (as cabeças não se movem)'], ['crescendo', 'Crescendo', 'sobe com a energia da parte'], ['cromatica', 'Transição cromática', 'troca de paleta na mudança de parte'], ['ambiente', 'Ambiente', 'estático, sem efeito']];
    var cv = h('canvas', { class: 'palco', 'aria-label': 'Prévia 2D dos grupos de luz' });
    setTimeout(function () { desenharPalco(cv); }, 0);
    return [cabecalho('Luz musical', 'C12', [h('a', { class: 'bt peq', href: '/luzes', text: 'Editor de luz' })]), alertas(),
      info('O estúdio de som só entrega eventos musicais e a animação escolhida. Quem manda na luz continua sendo o motor DMX da Ponte, com os limites dele. Sem estrobo.'),
      h('div', { class: 'grade-2' },
        h('div', { class: 'painel' }, h('div', { class: 'painel-cab' }, h('h2', { text: 'Prévia (simulada)' }), h('span', { class: 'pilula ' + (L.ativo ? 'ok' : ''), text: L.ativo ? 'enviando ao motor de luz' : 'só prévia' }),
          h('span', { class: 'pilula ' + (L.confianca < 0.5 ? 'alerta' : 'ok'), text: 'confiança ' + pct(L.confianca) })), cv,
          h('dl', { class: 'kv' }, h('dt', { text: 'Fonte' }), h('dd', { text: (ctx.click ? 'click (' + ctx.bpm + ' BPM)' : 'BPM estimado ' + (ctx.bpm || '—')) + ' · parte: ' + (ctx.parte || '—') }),
            h('dt', { text: 'Momento' }), h('dd', { text: ctx.momento + (ctx.momento === 'Pregação' ? ' — efeitos desligados' : '') }), h('dt', { text: 'Fallback' }), h('dd', { text: 'confiança baixa ou silêncio → ' + L.fallback }))),
        h('div', { class: 'painel' }, h('h2', { text: 'Animação' }),
          h('div', { class: 'efeitos' }, EFEITOS.map(function (e) { return h('button', { class: 'efeito', type: 'button', 'aria-pressed': String(L.animacao === e[0]), 'data-dica': e[2], onclick: function () { agir('luz/animacao', { animacao: e[0] }); } }, h('strong', { text: e[1] })); })),
          h('h4', { text: 'Grupos físicos (pares)' }),
          h('div', { class: 'ciclo' }, ['1+6', '2+3', '4+5'].map(function (g) { var on = L.grupos.indexOf(g) >= 0; return h('button', { class: 'bt peq', type: 'button', 'aria-pressed': String(on), text: 'Par ' + g, onclick: function () { var gs = L.grupos.filter(function (x) { return x !== g; }); if (!on) gs.push(g); agir('luz/animacao', { grupos: gs }); } }); })),
          h('div', { class: 'campos' },
            h('label', { class: 'campo' }, 'Modo', h('select', { onchange: function (e) { agir('luz/animacao', { modo: e.target.value }); } }, ['manual', 'reativo', 'coreografado', 'inteligente', 'ambiente'].map(function (m) { var o = h('option', { value: m, text: m }); if (L.modo === m) o.selected = true; return o; }))),
            h('label', { class: 'campo' }, 'Intensidade (' + pct(L.intensidade) + ')', eventosInteracao(h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: L.intensidade, onchange: function (e) { agir('luz/animacao', { intensidade: +e.target.value }); } }))),
            h('label', { class: 'campo' }, 'Velocidade máx. (' + pct(L.velocidade) + ')', eventosInteracao(h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: L.velocidade, onchange: function (e) { agir('luz/animacao', { velocidade: +e.target.value }); } }))),
            h('label', { class: 'campo' }, 'Sensibilidade (' + pct(L.sensibilidade) + ')', eventosInteracao(h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: L.sensibilidade, onchange: function (e) { agir('luz/animacao', { sensibilidade: +e.target.value }); } }))),
            h('label', { class: 'campo' }, 'Paleta', h('select', { onchange: function (e) { agir('luz/animacao', { paleta: e.target.value }); } }, ['quente', 'fria', 'igreja', 'monocromática'].map(function (m) { var o = h('option', { value: m, text: m }); if (L.paleta === m) o.selected = true; return o; })))),
          info('Estrobo e flashes rápidos ficam desligados e não aparecem aqui. Pan/tilt só dentro da faixa calibrada; sem calibração validada, as cabeças não se movem.'),
          h('div', { class: 'ciclo' }, h('button', { class: 'bt ' + (L.ativo ? 'perigo' : 'prim'), type: 'button', text: L.ativo ? 'Parar de enviar à luz' : 'Enviar ao motor de luz', disabled: !S.flags.luz_musical && !L.ativo, title: S.flags.luz_musical ? '' : 'Ligue a flag "Luz musical" (depois do gate G4)', onclick: function () { agir('luz/animacao', { ativo: !L.ativo }); } }))))];
  };
  function desenharPalco(cv) {
    var r = cv.getBoundingClientRect(); if (!r.width) return; var dpr = window.devicePixelRatio || 1;
    cv.width = r.width * dpr; cv.height = r.height * dpr; var x = cv.getContext('2d'), W = cv.width, H = cv.height;
    var L = S.luz, t = Date.now() / 1000, bpm = S.contexto.bpm || 100, bat = Math.pow(Math.max(0, Math.cos(t * bpm / 60 * Math.PI * 2)), 10);
    var ordem = [1, 2, 3, 4, 5, 6], par = { 1: '1+6', 6: '1+6', 2: '2+3', 3: '2+3', 4: '4+5', 5: '4+5' };
    x.fillStyle = 'rgba(255,255,255,.06)'; x.fillRect(0, H * 0.78, W, H * 0.22);
    ordem.forEach(function (n, i) {
      var cx = W * (i + 1) / 7, cy = H * 0.18, on = L.grupos.indexOf(par[n]) >= 0;
      var k = on ? (L.modo === 'ambiente' ? 0.35 : 0.25 + 0.75 * bat * L.intensidade) : 0.15;
      var cor = L.paleta === 'fria' ? [91, 160, 255] : L.paleta === 'igreja' ? [255, 214, 150] : L.paleta === 'monocromática' ? [230, 230, 230] : [255, 150, 70];
      var g = x.createLinearGradient(cx, cy, cx, H * 0.85);
      g.addColorStop(0, 'rgba(' + cor + ',' + (0.85 * k) + ')'); g.addColorStop(1, 'rgba(' + cor + ',0)');
      x.fillStyle = g; x.beginPath(); x.moveTo(cx - 8 * dpr, cy); x.lineTo(cx + 8 * dpr, cy); x.lineTo(cx + W / 14, H * 0.85); x.lineTo(cx - W / 14, H * 0.85); x.fill();
      x.fillStyle = on ? 'rgba(' + cor + ',1)' : '#555'; x.beginPath(); x.arc(cx, cy, 8 * dpr, 0, Math.PI * 2); x.fill();
      x.fillStyle = 'rgba(255,255,255,.7)'; x.font = (11 * dpr) + 'px sans-serif'; x.textAlign = 'center'; x.fillText(String(n), cx, cy - 14 * dpr);
    });
    if (cv.isConnected) requestAnimationFrame(function () { desenharPalco(cv); });
  }

  V.assistente = function () {
    var ia = S.ia;
    return [cabecalho('Assistente', 'C13', [h('div', { class: 'niveis', role: 'group', 'aria-label': 'Modo do assistente' }, [['observador', 'Observador'], ['copiloto', 'Copiloto'], ['autonomo', 'Autônomo']].map(function (m) {
      return h('button', { type: 'button', 'aria-pressed': String(ia.modo === m[0]), text: m[1], disabled: m[0] === 'autonomo' && !ia.autonomo_disponivel, title: m[0] === 'autonomo' && !ia.autonomo_disponivel ? ia.motivo_autonomo : '', onclick: function () { agir('ia/modo', { modo: m[0] }); } });
    }))]), alertas(),
      info('O assistente só mexe no mix DIGITAL, dentro de limites. Nunca na X32, no ganho, em cenas ou na luz. ' + (ia.modo === 'observador' ? 'Modo observador: sugere e não aplica nada.' : ia.modo === 'copiloto' ? 'Copiloto: aplica só o que você aprovar.' : '')),
      h('div', { class: 'grade-2' },
        h('div', { class: 'painel' }, h('h2', { text: 'Sugestões' }),
          ia.sugestoes.length ? h('div', { class: 'lista-sug' }, ia.sugestoes.map(function (s) {
            var porque = s.evidencia.join(' · ') + ' — ' + (s.contexto || '') + ' — limites: ' + s.limites;
            var nome = (String(s.alvo).match(/\(([^)]*)\)/) || [])[1] || s.alvo;
            return h('div', { class: 'sug' },
              h('strong', { text: nome }), h('span', { class: 'num', text: db(s.de) + ' → ' + db(s.para) + ' dB' }),
              h('span', { class: 'pilula azul', text: pct(s.confianca), 'data-dica': 'Confiança da sugestão' }),
              h('span', { class: 'info', tabindex: '0', 'aria-label': porque, 'data-dica': 'Por quê: ' + porque }, ic('info')),
              h('span', { class: 'acoes' },
                s.estado === 'pendente' ? btIc('ok', ia.modo === 'observador' ? 'No modo observador nada é aplicado' : 'Aprovar (aplica no mix digital)', function () { agir('ia/aprovar', { id: s.id }, 'Aplicado no mix digital.'); }, 'ok', { disabled: ia.modo === 'observador' }) : null,
                s.estado === 'pendente' ? btIc('x', 'Rejeitar', function () { agir('ia/rejeitar', { id: s.id, motivo: 'operador' }); }) : null,
                s.estado === 'aplicada' ? btIc('desfazer', 'Desfazer', function () { agir('ia/desfazer', { id: s.id }); }) : null,
                s.estado !== 'pendente' ? h('button', { class: 'bt-ic', type: 'button', 'aria-label': 'Ajudou', 'data-dica': 'Ajudou', onclick: function () { agir('ia/feedback', { id: s.id, nota: 'bom' }, 'Registrado.'); } }, '👍') : null,
                s.estado !== 'pendente' ? h('button', { class: 'bt-ic', type: 'button', 'aria-label': 'Piorou', 'data-dica': 'Piorou', onclick: function () { agir('ia/feedback', { id: s.id, nota: 'ruim' }, 'Registrado.'); } }, '👎') : null));
          })) : h('p', { class: 'vazio', text: 'Nenhuma sugestão agora.' })),
        h('div', { class: 'painel' }, h('h2', { text: 'Como está indo' }),
          h('dl', { class: 'kv' }, h('dt', { text: 'Aceitas' }), h('dd', { class: 'num', text: ia.metricas.aceitas }), h('dt', { text: 'Rejeitadas' }), h('dd', { class: 'num', text: ia.metricas.rejeitadas }),
            h('dt', { text: 'Desfeitas' }), h('dd', { class: 'num', text: ia.metricas.desfeitas }), h('dt', { text: 'Overrides' }), h('dd', { class: 'num', text: ia.metricas.overrides }), h('dt', { text: 'Política' }), h('dd', { text: ia.politica })),
          info(ia.motivo_autonomo),
          h('button', { class: 'bt perigo', type: 'button', text: 'Pausar o assistente', onclick: function () { agir('ia/modo', { modo: 'observador' }, 'Assistente em observador.'); } })))];
  };

  V.aprendizado = function () {
    var a = S.aprendizado;
    return [cabecalho('Aprendizado', 'C14'), alertas(),
      info('Padrões vêm de correções registradas e de feedback explícito. Nada é promovido sem avaliação no replay A/B (com um culto separado para teste) e sem revisão de uma pessoa. Isto são regras e estatística, não um modelo treinado.'),
      h('div', { class: 'painel' }, h('h2', { text: 'Padrões candidatos' }),
        a.candidatos.map(function (p) {
          return h('div', { class: 'painel', style: 'background:var(--area-2)' },
            h('div', { class: 'painel-cab' }, h('strong', { text: p.descricao }), h('span', { class: 'pilula ' + (p.estado === 'promovido' ? 'ok' : 'alerta'), text: p.estado })),
            info(p.correcoes + ' correções em ' + p.cultos + ' cultos · confiança ' + pct(p.confianca)),
            p.ab ? h('p', { class: 'num', text: 'Replay A/B no ' + p.ab.holdout + ': baseline ' + p.ab.baseline + ' × candidato ' + p.ab.candidato + ' (n=' + p.ab.n + ')' }) : null,
            h('div', { class: 'ciclo' },
              h('button', { class: 'bt', type: 'button', text: 'Avaliar no replay A/B', disabled: !!p.ab, onclick: function () { agir('aprendizado/avaliar', { id: p.id }, 'Avaliação concluída no replay.'); } }),
              h('button', { class: 'bt prim', type: 'button', text: 'Promover a perfil…', disabled: !p.ab || p.estado === 'promovido', onclick: function () {
                modal({ titulo: 'Promover padrão a perfil', corpo: h('label', { class: 'campo' }, 'Revisor (técnico)', h('input', { id: 'rev' })), confirmar: 'Promover', aoConfirmar: function (cx) { var rv = cx.querySelector('#rev').value.trim(); if (!rv) { toast('Informe o revisor.', true); return false; } agir('aprendizado/promover', { id: p.id, revisor: rv }); } });
              } })));
        })),
      h('div', { class: 'painel' }, h('h2', { text: 'Versões de perfil' }), h('table', { class: 'tab' }, h('tbody', {}, a.perfis.map(function (p) { return h('tr', {}, h('td', { text: p.nome }), h('td', { class: 'num', text: 'v' + p.versao }), h('td', { class: 'num', text: dataHora(p.promovido) }), h('td', { text: p.por })); }))))];
  };

  var TRILHAS = [['x32', 'X32', function (e) { return /^x32\./.test(e.type) || (e.resource || '').indexOf('x32/') === 0; }],
    ['audio', 'Áudio/mix', function (e) { return /^(audio|mixer)\./.test(e.type); }], ['projecao', 'Letras', function (e) { return /^(projecao|musica)\./.test(e.type); }],
    ['luz', 'Luz', function (e) { return /^luz\./.test(e.type); }], ['obs', 'OBS', function (e) { return /^(obs|distribuicao)\./.test(e.type); }],
    ['automacao', 'Automação', function (e) { return /^(automacao|comando)\./.test(e.type) && !/^x32/.test(e.resource || ''); }], ['ia', 'Assistente', function (e) { return /^(ia|feedback)\./.test(e.type); }],
    ['sistema', 'Sistema', function (e) { return /^(sistema|culto|telemetry|gravacao)\./.test(e.type); }]];

  V.historico = function () {
    var cont = h('div', { class: 'painel' }, h('p', { class: 'vazio', text: 'Carregando a linha do tempo…' }));
    var filtro = S._filtro || '';
    var f = { familia: filtro };
    Fonte.historico(f).then(function (r) { historicoCache = r; preencherHistorico(cont, r, filtro); });
    return [cabecalho('Linha do tempo', 'C15', [
      h('select', { 'aria-label': 'Filtrar por família', onchange: function (e) { setLocal('_filtro', e.target.value); render(); } },
        [['', 'Tudo'], ['x32', 'X32'], ['mixer', 'Mix digital'], ['projecao', 'Letras/projeção'], ['luz', 'Luz'], ['ia', 'Assistente'], ['automacao', 'Automação'], ['telemetry', 'Lacunas']].map(function (o) { var op = h('option', { value: o[0], text: o[1] }); if (o[0] === filtro) op.selected = true; return op; })),
      h('button', { class: 'bt-ic', type: 'button', 'aria-label': 'Exportar NDJSON', 'data-dica': 'Exportar eventos (NDJSON)', onclick: function () { exportar('ndjson'); } }, ic('baixar')),
      h('button', { class: 'bt peq', type: 'button', text: 'CSV', 'data-dica': 'Exportar eventos (CSV, abre na planilha)', onclick: function () { exportar('csv'); } })]), alertas(),
      info('Horários de observação da Ponte (Brasília). A mesa não dá horário próprio: quando um valor foi achado na reconciliação, mostramos o intervalo em que mudou, não um instante inventado.'),
      cont];
  };
  function exportar(fmt) {
    if (PROTO) { agir('historico/exportar', { formato: fmt }); return; }
    var q = new URLSearchParams({ formato: fmt }); if (S._filtro) q.set('familia', S._filtro);
    window.location.href = '/api/som/historico/exportar?' + q.toString();
  }
  function preencherHistorico(cont, r, filtro) {
    cont.innerHTML = '';
    var ev = r.eventos || [];
    if (!ev.length) { cont.appendChild(h('p', { class: 'vazio', text: 'Nenhum evento com esse filtro.' })); return; }
    var t0 = Date.parse(ev[0].observed_at), t1 = Date.parse(ev[ev.length - 1].observed_at); if (t1 <= t0) t1 = t0 + 60000;
    function pos(iso) { return ((Date.parse(iso) - t0) / (t1 - t0) * 100).toFixed(2) + '%'; }
    var sel = S._sel;
    var trilhas = h('div', { class: 'trilhas' });
    var ticks = h('div', { class: 'ticks' });
    for (var i = 0; i <= 4; i++) ticks.appendChild(h('span', { style: 'left:' + (i * 25) + '%', text: new Date(t0 + (t1 - t0) * i / 4).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' }) }));
    trilhas.appendChild(h('div', { class: 'eixo' }, h('span'), ticks));
    TRILHAS.forEach(function (tr) {
      var faixa = h('div', { class: 'faixa-t' });
      (r.lacunas || ev.filter(function (e) { return e.type === 'telemetry.gap'; })).forEach(function (g) {
        if (!g.payload || !g.payload.inicio) return;
        var a = Math.max(0, (Date.parse(g.payload.inicio) - t0) / (t1 - t0) * 100), b = Math.min(100, (Date.parse(g.payload.fim || g.observed_at) - t0) / (t1 - t0) * 100);
        faixa.appendChild(h('div', { class: 'gap', style: 'left:' + a + '%;width:' + Math.max(0.6, b - a) + '%', title: 'Lacuna: ' + g.payload.motivo }));
      });
      ev.filter(tr[2]).forEach(function (e) {
        var cls = e.type === 'telemetry.gap' ? 'erro' : e.origin === 'externa_origem_indeterminada' || e.origin === 'inferida_reconciliacao' ? 'ext' : /comando|ponte_confirmada/.test(e.type + e.origin) ? 'cmd' : '';
        faixa.appendChild(h('button', { class: 'marca ' + cls, type: 'button', style: 'left:' + pos(e.observed_at), 'aria-pressed': String(sel === e.event_id), title: hora(e.observed_at) + ' ' + e.type + ' ' + (e.resource || ''),
          'aria-label': e.type + ' às ' + hora(e.observed_at), onclick: function () { setLocal('_sel', e.event_id); inspecionar(e); preencherHistorico(cont, r, filtro); } }));
      });
      if (sel) { var es = ev.filter(function (e) { return e.event_id === sel; })[0]; if (es) faixa.appendChild(h('div', { class: 'cursor-t', style: 'left:' + pos(es.observed_at) })); }
      trilhas.appendChild(h('div', { class: 'trilha' }, h('span', { class: 'rot', text: tr[1] }), faixa));
    });
    cont.appendChild(trilhas);
    cont.appendChild(h('div', { class: 'rolar' }, h('table', { class: 'tab' },
      h('thead', {}, h('tr', {}, ['Hora', 'Evento', 'Recurso', 'Antes → depois', 'Origem', 'Música · parte · slide'].map(function (t) { return h('th', { text: t }); }))),
      h('tbody', {}, ev.slice().reverse().map(function (e) {
        var c = e.context || {};
        return h('tr', { style: sel === e.event_id ? 'background:var(--azul-fundo)' : '', onclick: function () { setLocal('_sel', e.event_id); inspecionar(e); preencherHistorico(cont, r, filtro); } },
          h('td', { class: 'num', text: hora(e.observed_at) }), h('td', { text: e.type }), h('td', { class: 'num fraco', text: e.resource || '—' }),
          h('td', { class: 'num', text: e.old != null || e.new != null ? val(e.old) + ' → ' + val(e.new) : '—' }),
          h('td', { text: ROT_ORIGEM[e.origin] || e.origin || '—' }), h('td', { class: 'nota', text: [c.musica, c.parte, c.slide].filter(Boolean).join(' · ') || '—' }));
      })))));
    if (sel) { var es2 = ev.filter(function (e) { return e.event_id === sel; })[0]; if (es2 && !document.querySelector('.gaveta')) inspecionar(es2); }
  }
  function inspecionar(e) {
    var c = e.context || {};
    var intervalo = e.payload && e.payload.intervalo;
    gaveta('Evento', [
      h('dl', { class: 'kv' },
        h('dt', { text: 'Tipo' }), h('dd', { text: e.type }), h('dt', { text: 'Observado em' }), h('dd', { class: 'num', text: dataHora(e.observed_at) + ' (±' + (e.clock_uncertainty_ms == null ? '?' : e.clock_uncertainty_ms) + ' ms)' }),
        h('dt', { text: 'Horário da fonte' }), h('dd', { text: e.source_at ? dataHora(e.source_at) : 'não fornecido pelo equipamento' }),
        intervalo ? [h('dt', { text: 'Mudou entre' }), h('dd', { class: 'num', text: hora(intervalo[0]) + ' e ' + hora(intervalo[1]) })] : null,
        h('dt', { text: 'Recurso' }), h('dd', { class: 'num', text: e.resource || '—' }), h('dt', { text: 'Antes → depois' }), h('dd', { class: 'num', text: val(e.old) + ' → ' + val(e.new) + ' ' + (e.unit || '') }),
        h('dt', { text: 'Origem' }), h('dd', { text: ROT_ORIGEM[e.origin] || e.origin || '—' }), h('dt', { text: 'Quem' }), h('dd', { text: e.actor_id || 'não identificado (sem evidência)' }),
        h('dt', { text: 'Qualidade' }), h('dd', { text: e.quality || '—' }), h('dt', { text: 'Música' }), h('dd', { text: c.musica || '—' }), h('dt', { text: 'Parte / slide' }), h('dd', { text: (c.parte || '—') + ' / ' + (c.slide || '—') + ' · contexto v' + (c.context_version || '?') }),
        h('dt', { text: 'Correlação' }), h('dd', { class: 'num', text: e.correlation_id || '—' }), h('dt', { text: 'Produtor' }), h('dd', { class: 'num', text: e.producer_id + ' #' + e.seq })),
      e.payload && Object.keys(e.payload).length ? h('pre', { class: 'num', style: 'white-space:pre-wrap;font-size:11px;background:var(--area-2);padding:8px;border-radius:6px', text: JSON.stringify(e.payload, null, 2) }) : null]);
  }

  V.replay = function () {
    var r = S.replay.aberto;
    if (!r) return [cabecalho('Replay', 'C16'), h('p', { class: 'vazio' }, 'Nenhuma gravação aberta. ', h('a', { href: '#gravacoes', text: 'Escolha uma em Gravações.' }))];
    var cont = h('div', { class: 'painel' });
    Fonte.historico({}).then(function (hst) { preencherHistorico(cont, hst, ''); });
    return [cabecalho('Replay', 'C16'), alertas(),
      info('Replay roda num relógio virtual, num mix separado. Nenhum comando vai à X32, à luz ou ao OBS de produção.'),
      h('div', { class: 'painel digital' }, h('div', { class: 'painel-cab' }, h('h2', { text: 'Sessão ' + r.id }), h('span', { class: 'pilula', text: 'relógio virtual' })),
        h('div', { class: 'ciclo' },
          h('button', { class: 'bt prim', type: 'button', text: r.tocando ? 'Pausar' : 'Tocar', onclick: function () { agir('replay/transporte', { tocando: !r.tocando }); } }),
          h('button', { class: 'bt', type: 'button', text: '−10 s', onclick: function () { agir('replay/transporte', { posicao_s: Math.max(0, r.posicao_s - 10) }); } }),
          h('button', { class: 'bt', type: 'button', text: '+10 s', onclick: function () { agir('replay/transporte', { posicao_s: Math.min(r.duracao_s, r.posicao_s + 10) }); } })),
        eventosInteracao(h('input', { type: 'range', min: 0, max: r.duracao_s, value: r.posicao_s, style: 'width:100%', 'aria-label': 'Posição do replay', onchange: function (e) { agir('replay/transporte', { posicao_s: +e.target.value }); } })),
        h('p', { class: 'num', text: Math.floor(r.posicao_s / 60) + ':' + String(Math.floor(r.posicao_s % 60)).padStart(2, '0') + ' de ' + Math.floor(r.duracao_s / 60) + ' min · letra vigente: "' + (S.contexto.parte || '—') + '" · ' + (S.contexto.bpm || '—') + ' BPM' })),
      cont];
  };

  V.config = function () {
    var F = [['captura', 'Captura de áudio', 'G1'], ['x32_leitura', 'Leitura da X32', 'G1'], ['x32_escrita', 'Escrita na X32 (allowlist)', 'G3'], ['srt', 'Envio SRT ao OBS', 'G2'], ['monitor', 'Monitor na LAN', 'G2'],
      ['gravacao', 'Gravação', 'G5'], ['automacoes', 'Automações', 'G3'], ['luz_musical', 'Luz musical', 'G4'], ['ia', 'Assistente (sugestões)', 'G6'], ['ia_autonomo', 'Assistente autônomo', 'G6'], ['controle_longe', 'Controle de longe (URL oficial)', 'G3']];
    return [cabecalho('Segurança e flags', 'C17'), alertas(),
      h('div', { class: 'grade' },
        h('div', { class: 'painel' }, h('h2', { text: 'Modo' }),
          h('div', { class: 'niveis', role: 'group', 'aria-label': 'Modo' }, [['simulacao', 'Simulação'], ['ensaio', 'Ensaio'], ['ao_vivo', 'Ao vivo']].map(function (m) {
            return h('button', { type: 'button', 'aria-pressed': String(S.modo === m[0]), text: m[1], onclick: function () {
              if (m[0] === 'simulacao') return agir('modo', { modo: m[0] });
              modal({ titulo: 'Mudar para ' + m[1].toUpperCase() + '?', corpo: h('p', { text: m[0] === 'ensaio' ? 'Ensaio permite hardware SELECIONADO e autorizado, com técnico presente e sem público.' : 'Ao vivo só liga o que estiver homologado nos gates.' }), confirmar: 'Mudar', perigo: m[0] === 'ao_vivo', aoConfirmar: function () { agir('modo', { modo: m[0] }); } });
            } });
          })),
          info('Simulação: nenhum hardware. Ensaio: hardware selecionado e autorizado. Ao vivo: só o que foi homologado.')),
        h('div', { class: 'painel' }, h('h2', { text: 'Homologação (gates presenciais)' }),
          h('table', { class: 'tab' }, h('tbody', {}, Object.keys(S.homologacao).map(function (g) { var v = S.homologacao[g]; var est = typeof v === 'string' ? v : v.estado; return h('tr', {}, h('td', { class: 'num', text: g }), h('td', {}, h('span', { class: 'pilula ' + (est === 'homologado' ? 'ok' : 'alerta'), text: est }))); }))),
          info('Gate só é marcado com técnico presente, data e evidência física. Aprovar o escopo não autoriza mexer na mesa.'))),
      h('div', { class: 'painel' }, h('h2', { text: 'Funções (desligadas até homologar)' }),
        h('table', { class: 'tab' }, h('thead', {}, h('tr', {}, ['Função', 'Gate', 'Estado', ''].map(function (t) { return h('th', { text: t }); }))),
          h('tbody', {}, F.map(function (f) {
            var on = !!S.flags[f[0]];
            return h('tr', {}, h('td', { text: f[1] }), h('td', { class: 'num', text: f[2] }), h('td', {}, h('span', { class: 'pilula ' + (on ? 'ok' : ''), text: on ? 'ligada' : 'desligada' })),
              h('td', {}, h('button', { class: 'bt peq', type: 'button', text: on ? 'Desligar' : 'Ligar', onclick: function () { agir('config/flag', { flag: f[0], valor: !on }); } })));
          })))),
      painelLonge()];
  };

  // -- aparelhos de longe (CONTRATOS.md §10): pareamento com código gerado aqui --------
  var LONGE = { r: null, em: 0 };
  function painelLonge() {
    var cont = h('div', { class: 'painel' }, h('h2', { text: 'Aparelhos de longe' }));
    var PERFIL = { operador: 'comanda', supervisor: 'comanda quando liberado', acompanhar: 'só olha' };
    function novo() {
      var nome = h('input', { type: 'text', maxlength: 40, placeholder: 'Celular do Paulo', 'aria-label': 'Nome do aparelho' });
      var perfil = h('select', { 'aria-label': 'Perfil' }, ['operador', 'supervisor', 'acompanhar'].map(function (p) { return h('option', { value: p, text: p + ' · ' + PERFIL[p] }); }));
      modal({ titulo: 'Parear aparelho de longe', corpo: [nome, perfil, info('No celular: ponte.igrejaparaiso.com.br/som, com a senha da equipe, e digite o código. Vale 10 min, uma vez.')],
        confirmar: 'Gerar código', aoConfirmar: function () {
          Fonte.acao('remoto/codigo', { nome: nome.value, perfil: perfil.value }).then(function (r) {
            if (!r || r.ok === false || !r.codigo) { toast((r && r.erro) || 'Não gerou.', true); return; }
            modal({ titulo: r.nome + ' · ' + r.perfil, corpo: [h('p', { class: 'num', style: 'font-size:40px;letter-spacing:.2em;text-align:center;margin:12px 0', text: r.codigo }),
              info('Digite em ponte.igrejaparaiso.com.br/som. Vale 10 minutos, um uso.')], cancelar: 'Fechar' });
            LONGE.em = 0;
          });
        } });
    }
    function desenhar(buscar) {
      // a tela redesenha a cada segundo: desenha da ultima lista e so busca de novo a cada 5 s
      var p = (buscar === false || (LONGE.r && Date.now() - LONGE.em < 5000 && buscar !== true)) ? Promise.resolve(LONGE.r)
        : (Fonte.remoto ? Fonte.remoto() : Promise.resolve(null)).then(function (r) { LONGE.r = r; LONGE.em = Date.now(); return r; });
      p.then(function (r) {
        while (cont.childNodes.length > 1) cont.removeChild(cont.lastChild);
        if (!r || r.indisponivel || !r.aparelhos) { cont.appendChild(h('p', { class: 'vazio', text: (r && (r.indisponivel || r.erro)) || 'Indisponível.' })); return; }
        cont.appendChild(h('div', { class: 'ciclo' },
          h('span', { class: 'pilula ' + (r.ativo ? 'ok' : ''), tabindex: '0', 'data-dica': 'Liga e desliga na tabela acima (Controle de longe). Só neste PC.', text: r.ativo ? 'controle de longe ligado' : 'controle de longe desligado' }),
          btIc('mais', 'Parear aparelho novo (gera código)', novo),
          h('button', { class: 'bt peq', type: 'button', 'data-dica': 'Supervisor comanda por 30 min', text: r.intervencao_ate ? 'Intervenção liberada' : 'Liberar supervisor 30 min',
            onclick: function () { agir('remoto/intervencao', { minutos: r.intervencao_ate ? 0 : 30 }).then(function () { desenhar(true); }); } })));
        if (r.codigos && r.codigos.length) cont.appendChild(h('p', { class: 'nota', text: r.codigos.length + ' código(s) esperando: ' + r.codigos.map(function (c) { return c.nome; }).join(', ') }));
        cont.appendChild(r.aparelhos.length ? h('table', { class: 'tab' }, h('tbody', {}, r.aparelhos.map(function (a) {
          return h('tr', {}, h('td', { text: a.nome }), h('td', { text: a.perfil, 'data-dica': PERFIL[a.perfil] || '' }),
            h('td', {}, btIc('lixo', 'Esquecer ' + a.nome + ' (não comanda mais)', function () { agir('remoto/esquecer', { id: a.id }).then(function () { desenhar(true); }); })));
        }))) : h('p', { class: 'vazio', text: 'Nenhum aparelho pareado.' }));
      });
    }
    desenhar();
    return cont;
  }

  // -- ações de mesa (CONTRATOS.md §9): botões nomeados, prévia, executar, desfazer --------
  var ACS = null;   // última resposta de GET /api/som/acoes
  var RES = null;   // último resultado mostrado: { acao, tipo: executar|desfazer|simular, r }
  var ROT_ST = { confirmado: 'confirmado', parcial: 'parcial', negado: 'negado', timeout: 'sem resposta', conflito: 'conflito', duplicado: 'repetido',
    nao_executado: 'não executado', restaurado: 'restaurado', pulado: 'pulado', sem_mudanca: 'já estava assim' };
  var ROT_TIPO = { ligar: 'Ligar', desligar: 'Desligar', fader: 'Fader', preset: 'Preset (TX)', transmissao: 'Transmissão ±dB' };
  function precisaAcoes() { var v = vistaAtual(); return PAGINA !== 'luz' && (v === 'operacional' || v === 'acoes'); }
  function carregarAcoes() {
    return Fonte.acoes().then(function (r) {
      if (r && Array.isArray(r.acoes)) ACS = r;
      else if (r && r.erro) ACS = { erro: r.erro, acoes: [], icones: [], alvos: [], presets: [], escrita_x32: false, desfazer_s: 0 };
      return ACS;
    }).catch(function () { return ACS; });
  }
  function icAcao(nome) { return ic(ICONES['a-' + nome] ? 'a-' + nome : 'a-estrela'); }
  function stCls(st) { return st === 'confirmado' || st === 'restaurado' || st === 'sem_mudanca' ? 'ok' : st === 'parcial' || st === 'duplicado' || st === 'pulado' || st === 'nao_executado' ? 'alerta' : 'critico'; }
  function valAcao(v) {
    if (v == null) return '—';
    if (v === '-inf') return '−∞';
    if (typeof v === 'number') return db(v);
    return String(v);
  }
  function mmss(s) { s = Math.max(0, Math.round(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }
  function bloqueioAcao(a) {
    if (a.fisica && ACS && ACS.escrita_x32 === false) return 'Escrita na X32 desligada (Segurança e flags › Escrita na X32).';
    return null;
  }
  function restaDesfazer(a) {
    var u = a.ultima;
    if (!u || !u.desfazer || !ACS) return 0;
    var s = ACS.desfazer_s || 0;
    return u.em ? Math.max(0, u.em + s - Date.now() / 1000) : s;
  }
  function dicaAcao(a) {
    return a.nome + ' · ' + (a.resumo || []).join(' · ') + (a.confirmar ? ' · pede confirmação' : '') + (a.fisica ? ' · mexe no SALÃO' : ' · só TRANSMISSÃO');
  }

  function executarAcao(a) {
    var bloq = bloqueioAcao(a);
    if (bloq) { toast(bloq, true); return; }
    function vai(confirmado) {
      return Fonte.acao('acoes/' + encodeURIComponent(a.id) + '/executar', { idempotency_key: chave(), confirmado: confirmado, motivo: 'botão "' + a.nome + '"' })
        .then(function (r) {
          r = r || { ok: false, erro: 'Sem resposta.' };
          RES = { acao: a, tipo: 'executar', r: r };
          if (r.ok === false) toast(a.nome + ': ' + (r.erro || ROT_ST[r.status] || 'não foi possível'), true);
          else toast(a.nome + ': ' + (r.nota || ROT_ST[r.status] || 'feito'));
          return atualizar();
        }).catch(function (e) { toast('Falhou: ' + e.message, true); });
    }
    if (!a.confirmar) { vai(false); return; }
    modal({ titulo: a.nome + '?', fisico: a.fisica, confirmar: 'Executar',
      corpo: [a.fisica ? h('span', { class: 'ident fisico', text: 'SALÃO · X32' }) : h('span', { class: 'ident digital', text: 'TRANSMISSÃO' }),
        h('ul', { class: 'resumo-acao' }, (a.resumo || []).map(function (t) { return h('li', { class: 'num', text: t }); }))],
      aoConfirmar: function () { vai(true); } });
  }
  function desfazerAcao(a) {
    var u = a.ultima || {};
    Fonte.acao('acoes/' + encodeURIComponent(a.id) + '/desfazer', { execucao_id: u.execucao_id }).then(function (r) {
      r = r || { ok: false, erro: 'Sem resposta.' };
      RES = { acao: a, tipo: 'desfazer', r: r };
      if (r.ok === false) toast(r.erro || 'Não foi possível desfazer.', true);
      else toast('Desfeito: ' + (r.restaurados || 0) + ' de volta' + (r.pulados ? ', ' + r.pulados + ' pulado(s)' : '') + '.', !!r.pulados);
      return atualizar();
    }).catch(function (e) { toast('Falhou: ' + e.message, true); });
  }

  function tabelaPassos(passos) {
    return h('table', { class: 'tab compacta' },
      h('thead', {}, h('tr', {}, ['Passo', 'Pedido', 'Enviado', 'Confirmado', ''].map(function (t) { return h('th', { text: t }); }))),
      h('tbody', {}, (passos || []).map(function (p) {
        var dica = (ROT_ST[p.status] || p.status) + (p.motivo ? ': ' + p.motivo : '');
        return h('tr', {}, h('td', { class: 'num', text: p.passo }), h('td', { class: 'num', text: valAcao(p.pedido) }), h('td', { class: 'num', text: valAcao(p.enviado) }),
          h('td', { class: 'num', text: valAcao(p.confirmado) }),
          h('td', {}, h('span', { class: 'st-ic ' + stCls(p.status), tabindex: '0', 'aria-label': dica, 'data-dica': dica }, ic(p.status === 'confirmado' ? 'ok' : p.status === 'nao_executado' ? 'info' : 'x'))));
      })));
  }
  function tabelaDesfazer(itens) {
    return h('table', { class: 'tab compacta' },
      h('thead', {}, h('tr', {}, ['Parâmetro', 'Agora', ''].map(function (t) { return h('th', { text: t }); }))),
      h('tbody', {}, (itens || []).map(function (i) {
        var dica = (ROT_ST[i.status] || i.status) + (i.motivo ? ': ' + i.motivo : '');
        return h('tr', {}, h('td', { class: 'num', text: i.caminho }), h('td', { class: 'num', text: valAcao(i.confirmado) }),
          h('td', {}, h('span', { class: 'st-ic ' + stCls(i.status), tabindex: '0', 'aria-label': dica, 'data-dica': dica }, ic(stCls(i.status) === 'ok' ? 'ok' : 'x'))));
      })));
  }
  function resultadoAcao(res, semFechar) {
    if (!res) return null;
    var r = res.r || {}, a = res.acao || {};
    var st = res.tipo === 'desfazer' ? (r.ok === false ? 'negado' : r.pulados ? 'pulado' : 'restaurado') : (r.status || (r.ok === false ? 'negado' : 'confirmado'));
    var rot = res.tipo === 'desfazer' ? (r.ok === false ? 'não desfeito' : 'desfeito') : (ROT_ST[st] || st);
    return h('div', { class: 'res-acao', role: 'status' },
      h('div', { class: 'painel-cab' }, icAcao(a.icone), h('strong', { text: a.nome || '' }),
        res.tipo === 'simular' || r.simulado ? h('span', { class: 'pilula azul', text: 'simulação', 'data-dica': r.nota || 'Mesa de mentira: nada foi à mesa do estúdio.' }) : null,
        res.tipo === 'desfazer' ? h('span', { class: 'pilula', text: 'desfazer' }) : null,
        h('span', { class: 'pilula ' + stCls(st), text: rot }),
        semFechar ? null : h('div', { class: 'direita' }, btIc('x', 'Esconder o resultado', function () { RES = null; render(); }))),
      r.erro ? h('p', { class: 'alerta alerta-alerta', text: r.erro }) : null,
      res.tipo === 'desfazer' ? (r.itens ? tabelaDesfazer(r.itens) : null) : (r.passos ? tabelaPassos(r.passos) : null),
      res.tipo === 'simular' && r.desfazer && r.desfazer.itens ? h('div', {}, h('h4', { text: 'Desfazer (na simulação)' }), tabelaDesfazer(r.desfazer.itens)) : null);
  }

  function botaoAcao(a) {
    var bloq = bloqueioAcao(a), resta = restaDesfazer(a);
    var dica = dicaAcao(a) + (bloq ? ' · ' + bloq : '');
    return h('div', { class: 'acao-grande-w' },
      h('button', { class: 'acao-grande ' + (a.fisica ? 'fis' : 'dig'), type: 'button', 'aria-disabled': bloq ? 'true' : null, 'aria-label': dica, 'data-dica': dica,
        onclick: function () { if (bloq) { toast(bloq, true); return; } executarAcao(a); } }, icAcao(a.icone), h('span', { text: a.nome })),
      resta > 0 ? btIc('desfazer', 'Desfazer "' + a.nome + '" · resta ' + mmss(resta), function () { desfazerAcao(a); }, 'desf-acao') : null);
  }
  function painelAcoesFavoritas() {
    if (!ACS) return null;
    var favs = ACS.acoes.filter(function (a) { return a.favorita; });
    return h('div', { class: 'painel' },
      h('div', { class: 'painel-cab' }, h('h2', { text: 'Ações de mesa' }),
        ACS.escrita_x32 === false ? h('span', { class: 'pilula alerta', text: 'SALÃO bloqueado', 'data-dica': 'Escrita na X32 desligada: só ações da transmissão funcionam.' }) : null,
        h('div', { class: 'direita' }, h('a', { class: 'bt-ic', href: '#acoes', 'aria-label': 'Gerenciar ações', 'data-dica': 'Gerenciar ações' }, ic('acoes')))),
      ACS.erro ? h('p', { class: 'fraco', text: ACS.erro }) : null,
      favs.length ? h('div', { class: 'acoes-grandes' }, favs.map(botaoAcao)) : h('p', { class: 'fraco' }, 'Nenhuma favorita. ', h('a', { href: '#acoes', text: 'Escolher' })),
      RES ? resultadoAcao(RES) : null);
  }

  V.acoes = function () {
    if (!ACS) { carregarAcoes().then(function () { if (!document.querySelector('.veu')) render(); }); return [cabecalho('Ações de mesa', 'C18'), h('p', { class: 'vazio', text: 'Carregando…' })]; }
    var lista = h('div', { class: 'lista-sug' }, ACS.acoes.map(function (a) {
      var bloq = bloqueioAcao(a), resta = restaDesfazer(a);
      return h('div', { class: 'sug linha-acao' },
        h('span', { class: 'ic-acao ' + (a.fisica ? 'fis' : 'dig') }, icAcao(a.icone)),
        h('strong', { tabindex: '0', text: a.nome, 'data-dica': dicaAcao(a) }),
        a.favorita ? h('span', { class: 'fav', 'aria-label': 'Favorita', 'data-dica': 'Favorita: botão grande no Operacional' }, icAcao('estrela')) : null,
        a.fisica ? h('span', { class: 'ident fisico', text: 'SALÃO', 'data-dica': 'Mexe na X32 do salão' }) : h('span', { class: 'ident digital', text: 'TX', 'data-dica': 'Só o mix da transmissão' }),
        h('span', { class: 'num fraco', text: 'v' + a.versao, 'data-dica': 'Versão ' + a.versao + ' · ' + (a.autor || '—') }),
        a.ultima ? h('span', { class: 'pilula ' + stCls(a.ultima.desfeita ? 'restaurado' : a.ultima.status), text: a.ultima.desfeita ? 'desfeita' : (ROT_ST[a.ultima.status] || a.ultima.status),
          'data-dica': 'Última: ' + (a.ultima.autor || '—') + (a.ultima.em ? ' às ' + hora(a.ultima.em * 1000) : '') }) : null,
        h('div', { class: 'acoes' },
          btIc('tocar', bloq || 'Executar', function () { if (bloq) { toast(bloq, true); return; } executarAcao(a); }, '', bloq ? { 'aria-disabled': 'true' } : null),
          resta > 0 ? btIc('desfazer', 'Desfazer · resta ' + mmss(resta), function () { desfazerAcao(a); }) : null,
          btIc('editar', 'Editar', function () { abrirEditor(a); }),
          btIc('copiar', 'Duplicar', function () { agir('acoes/duplicar', { id: a.id }, 'Cópia criada.'); }),
          btIc('lixo', 'Apagar', function () {
            modal({ titulo: 'Apagar "' + a.nome + '"?', perigo: true, confirmar: 'Apagar', corpo: h('p', { class: 'fraco', text: 'A mesa não muda.' }),
              aoConfirmar: function () { agir('acoes/apagar', { id: a.id, expected_versao: a.versao }, 'Ação apagada.'); } });
          })));
    }));
    return [cabecalho('Ações de mesa', 'C18', [
      ACS.escrita_x32 === false ? h('span', { class: 'pilula alerta', text: 'SALÃO bloqueado', tabindex: '0', 'data-dica': 'Escrita na X32 desligada: ações do salão ficam desabilitadas.' })
        : h('span', { class: 'pilula ok', text: 'SALÃO liberado', tabindex: '0', 'data-dica': 'Escrita na X32 permitida (só o que está na lista de permissões).' }),
      h('button', { class: 'bt prim', type: 'button', 'data-dica': 'Nova ação', 'aria-label': 'Nova ação', onclick: function () { abrirEditor(null); } }, ic('mais'), 'Nova')],
      info('Não é cena da X32: a Ponte nunca grava nem carrega cena.')), alertas(),
      ACS.erro ? h('p', { class: 'alerta alerta-alerta', text: ACS.erro }) : null,
      ACS.acoes.length ? h('div', { class: 'painel' }, lista) : h('p', { class: 'vazio', text: 'Nenhuma ação.' }),
      RES ? h('div', { class: 'painel' }, resultadoAcao(RES)) : null];
  };

  function abrirEditor(a) {
    var novo = !a;
    var versao = novo ? null : a.versao;
    var R = novo ? { nome: '', icone: 'estrela', favorita: false, confirmar: true, desfazer: true, passos: [{ tipo: 'ligar', alvo: '' }] }
      : { nome: a.nome, icone: a.icone, favorita: !!a.favorita, confirmar: !!a.confirmar, desfazer: a.desfazer !== false,
        passos: (a.passos || []).map(function (p) { return Object.assign({}, p); }) };
    var sujo = novo;
    var alvos = (ACS && ACS.alvos) || [], presets = (ACS && ACS.presets) || [], icones = (ACS && ACS.icones && ACS.icones.length) ? ACS.icones : ['estrela'];
    var caixaPassos = h('div', { class: 'ed-passos' });
    var caixaRes = h('div', { class: 'ed-res', 'aria-live': 'polite' });
    var btSimular = h('button', { class: 'bt', type: 'button', onclick: function () { simular(); } }, ic('areia'), 'Simular');

    function marcarSujo() { sujo = true; caixaRes.innerHTML = ''; estadoSimular(); }
    function estadoSimular() {
      var d = sujo ? (novo ? 'Salve antes de simular' : 'Salve as mudanças antes de simular') : 'Simular numa mesa de mentira (nada vai ao salão)';
      btSimular.setAttribute('data-dica', d); btSimular.setAttribute('aria-label', d);
      if (sujo) btSimular.setAttribute('aria-disabled', 'true'); else btSimular.removeAttribute('aria-disabled');
    }
    function numero(v) { var n = parseFloat(String(v == null ? '' : v).replace(',', '.')); return isNaN(n) ? null : n; }
    // corpo de escrita montado campo a campo (nunca o objeto lido)
    function acaoParaEnviar() {
      var o = { nome: String(R.nome || '').trim(), icone: R.icone, favorita: !!R.favorita, confirmar: !!R.confirmar, desfazer: !!R.desfazer,
        passos: R.passos.map(function (p) {
          if (p.tipo === 'fader') return { tipo: 'fader', alvo: String(p.alvo || '').trim(), db: numero(p.db), fade_s: numero(p.fade_s) };
          if (p.tipo === 'preset') return { tipo: 'preset', nome: p.nome || '' };
          if (p.tipo === 'transmissao') return { tipo: 'transmissao', delta_db: numero(p.delta_db) };
          return { tipo: p.tipo, alvo: String(p.alvo || '').trim() };
        }) };
      if (!novo) o.id = a.id;
      return o;
    }
    function campo(at) { return eventosInteracao(h('input', at)); }
    function desenharPassos() {
      caixaPassos.innerHTML = '';
      R.passos.forEach(function (p, i) {
        var linha = h('div', { class: 'ed-passo' }, h('span', { class: 'num fraco', text: i + 1 }));
        linha.appendChild(h('select', { 'aria-label': 'Tipo do passo ' + (i + 1), onchange: function (e) {
          var t = e.target.value; var alvo = p.alvo;
          R.passos[i] = t === 'fader' ? { tipo: t, alvo: alvo || '', db: -10, fade_s: 1.5 } : t === 'preset' ? { tipo: t, nome: presets[0] || '' }
            : t === 'transmissao' ? { tipo: t, delta_db: 3 } : { tipo: t, alvo: alvo || '' };
          marcarSujo(); desenharPassos();
        } }, Object.keys(ROT_TIPO).map(function (t) { var o = h('option', { value: t, text: ROT_TIPO[t] }); if (t === p.tipo) o.selected = true; return o; })));
        if (p.tipo === 'ligar' || p.tipo === 'desligar' || p.tipo === 'fader') {
          linha.appendChild(campo({ class: 'alvo num', list: 'alvos-acoes', value: p.alvo || '', placeholder: 'ch/17', 'aria-label': 'Alvo',
            'data-dica': 'Canal: ch/01–32, auxin/01–08, bus/01–16, mtx/01–06, dca/1–8, main/st', oninput: function (e) { p.alvo = e.target.value; marcarSujo(); } }));
          var al = alvos.filter(function (x) { return x.alvo === String(p.alvo || '').trim().toLowerCase(); })[0];
          if (al && al.nome) linha.appendChild(h('span', { class: 'fraco', text: al.nome }));
        }
        if (p.tipo === 'fader') {
          linha.appendChild(campo({ class: 'n num', type: 'number', min: -90, max: 0, step: 0.5, value: p.db, 'aria-label': 'Nível em dB', 'data-dica': 'Nível em dB (−90 a 0)', oninput: function (e) { p.db = e.target.value; marcarSujo(); } }));
          linha.appendChild(h('span', { class: 'fraco', text: 'dB' }));
          linha.appendChild(campo({ class: 'n num', type: 'number', min: 0, max: 10, step: 0.5, value: p.fade_s == null ? 1.5 : p.fade_s, 'aria-label': 'Fade em segundos', 'data-dica': 'Fade em segundos (0 a 10)', oninput: function (e) { p.fade_s = e.target.value; marcarSujo(); } }));
          linha.appendChild(h('span', { class: 'fraco', text: 's' }));
        }
        if (p.tipo === 'preset') {
          var nomes = presets.slice(); if (p.nome && nomes.indexOf(p.nome) < 0) nomes.unshift(p.nome);
          linha.appendChild(h('select', { 'aria-label': 'Preset digital', 'data-dica': 'Preset do mix da TRANSMISSÃO', onchange: function (e) { p.nome = e.target.value; marcarSujo(); } },
            nomes.length ? nomes.map(function (n) { var o = h('option', { value: n, text: n }); if (n === p.nome) o.selected = true; return o; }) : h('option', { value: '', text: 'nenhum preset' })));
        }
        if (p.tipo === 'transmissao') {
          linha.appendChild(campo({ class: 'n num', type: 'number', min: -6, max: 6, step: 0.5, value: p.delta_db, 'aria-label': 'Variação em dB', 'data-dica': 'Volume da transmissão: −6 a +6 dB', oninput: function (e) { p.delta_db = e.target.value; marcarSujo(); } }));
          linha.appendChild(h('span', { class: 'fraco', text: 'dB' }));
        }
        linha.appendChild(h('div', { class: 'acoes' },
          i > 0 ? btIc('subir', 'Subir o passo', function () { var x = R.passos.splice(i, 1)[0]; R.passos.splice(i - 1, 0, x); marcarSujo(); desenharPassos(); }) : null,
          btIc('x', 'Tirar o passo', function () { R.passos.splice(i, 1); marcarSujo(); desenharPassos(); }, '', R.passos.length < 2 ? { disabled: true } : null)));
        caixaPassos.appendChild(linha);
      });
      if (R.passos.length < 12) caixaPassos.appendChild(btIc('mais', 'Mais um passo', function () { R.passos.push({ tipo: 'ligar', alvo: '' }); marcarSujo(); desenharPassos(); }));
    }
    function previa() {
      caixaRes.innerHTML = ''; caixaRes.appendChild(h('p', { class: 'fraco', text: 'Conferindo…' }));
      Fonte.acao('acoes/previa', { acao: Object.assign(acaoParaEnviar(), novo ? { id: 'previa' } : {}) }).then(function (r) {
        caixaRes.innerHTML = '';
        if (!r || r.ok === false) { caixaRes.appendChild(h('p', { class: 'alerta alerta-alerta', text: (r && r.erro) || 'Sem resposta.' })); return; }
        caixaRes.appendChild(h('div', { class: 'painel-cab' }, ic('olho'), h('strong', { text: 'Prévia' }),
          h('span', { class: 'pilula ' + (r.pode ? 'ok' : 'critico'), text: r.pode ? 'pode agora' : 'não pode agora' })));
        caixaRes.appendChild(h('table', { class: 'tab compacta' },
          h('thead', {}, h('tr', {}, ['Passo', 'Agora', '', 'Depois', ''].map(function (t) { return h('th', { text: t }); }))),
          h('tbody', {}, (r.itens || []).map(function (i) {
            var dica = i.pode ? (i.muda === false ? 'Já está assim' : 'Pode') : (i.motivo || 'Não pode');
            return h('tr', { class: i.muda === false ? 'igual' : '' }, h('td', { class: 'num', text: i.passo }), h('td', { class: 'num', text: valAcao(i.agora) }), h('td', { class: 'fraco', text: '→' }),
              h('td', { class: 'num', text: valAcao(i.depois) }),
              h('td', {}, h('span', { class: 'st-ic ' + (i.pode ? 'ok' : 'critico'), tabindex: '0', 'aria-label': dica, 'data-dica': dica }, ic(i.pode ? 'ok' : 'x'))));
          }))));
        var negados = (r.itens || []).filter(function (i) { return !i.pode; });
        if (negados.length) caixaRes.appendChild(h('ul', { class: 'motivos' }, negados.map(function (i) { return h('li', { text: (i.indice + 1) + ': ' + i.motivo }); })));
      }).catch(function (e) { caixaRes.innerHTML = ''; caixaRes.appendChild(h('p', { class: 'alerta alerta-alerta', text: 'Falhou: ' + e.message })); });
    }
    function simular() {
      if (sujo) { toast(btSimular.getAttribute('data-dica'), true); return; }
      caixaRes.innerHTML = ''; caixaRes.appendChild(h('p', { class: 'fraco', text: 'Simulando…' }));
      Fonte.acao('acoes/' + encodeURIComponent(a.id) + '/simular', {}).then(function (r) {
        caixaRes.innerHTML = '';
        anexar(caixaRes, resultadoAcao({ acao: a, tipo: 'simular', r: r || { ok: false, erro: 'Sem resposta.' } }, true));
      }).catch(function (e) { caixaRes.innerHTML = ''; caixaRes.appendChild(h('p', { class: 'alerta alerta-alerta', text: 'Falhou: ' + e.message })); });
    }
    function salvar() {
      var corpo = { acao: acaoParaEnviar() };
      if (!novo) corpo.expected_versao = versao;
      Fonte.acao('acoes', corpo).then(function (r) {
        r = r || { ok: false, erro: 'Sem resposta.' };
        if (r.conflito) { toast(r.erro || 'Outra pessoa mudou esta ação. Recarregando.', true); fechar(); carregarAcoes().then(render); return; }
        if (r.ok === false || !r.acao) { toast(r.erro || 'Não foi possível salvar.', true); caixaRes.innerHTML = ''; caixaRes.appendChild(h('p', { class: 'alerta alerta-alerta', text: r.erro || 'Não foi possível salvar.' })); return; }
        toast(r.nota || 'Ação salva.');
        a = r.acao; novo = false; versao = r.acao.versao; sujo = false; estadoSimular();
        titulo.textContent = 'Editar ação · v' + versao;
        carregarAcoes();
      }).catch(function (e) { toast('Falhou: ' + e.message, true); });
    }
    function toggle(chave, rotulo, icone, dica) {
      var b = h('button', { class: 'bt peq', type: 'button', 'aria-pressed': String(!!R[chave]), 'data-dica': dica, onclick: function () {
        R[chave] = !R[chave]; b.setAttribute('aria-pressed', String(R[chave])); marcarSujo();
      } }, icone ? icAcao(icone) : null, rotulo);
      return b;
    }
    var grade = h('div', { class: 'ed-icones', role: 'radiogroup', 'aria-label': 'Ícone' }, icones.map(function (n) {
      var b = h('button', { class: 'bt-ic', type: 'button', role: 'radio', 'aria-checked': String(R.icone === n), 'aria-pressed': String(R.icone === n), 'aria-label': n, 'data-dica': n, onclick: function () {
        R.icone = n; grade.querySelectorAll('button').forEach(function (x) { var on = x === b; x.setAttribute('aria-pressed', String(on)); x.setAttribute('aria-checked', String(on)); }); marcarSujo();
      } }, icAcao(n));
      return b;
    }));
    desenharPassos(); estadoSimular();
    var fechar = modal({ titulo: novo ? 'Nova ação' : 'Editar ação · v' + versao, classe: 'larga', cancelar: 'Fechar', confirmar: 'Salvar',
      corpo: [
        h('datalist', { id: 'alvos-acoes' }, alvos.map(function (x) { return h('option', { value: x.alvo, label: x.alvo + (x.nome ? ' · ' + x.nome : '') + (x.max_db != null ? ' · máx ' + x.max_db + ' dB' : '') }); })),
        h('div', { class: 'ed-linha' },
          h('label', { class: 'campo', style: 'flex:1' }, 'Nome', eventosInteracao(h('input', { id: 'ed-nome', maxlength: 40, value: R.nome, oninput: function (e) { R.nome = e.target.value; marcarSujo(); } }))),
          toggle('favorita', 'Favorita', 'estrela', 'Botão grande no Operacional'),
          toggle('confirmar', 'Confirmar', null, 'Pede confirmação antes de executar'),
          toggle('desfazer', 'Desfazer', null, 'Permite desfazer por ' + mmss((ACS && ACS.desfazer_s) || 300))),
        grade,
        h('h4', { text: 'Passos' }), caixaPassos,
        alvos.length ? null : h('p', { class: 'fraco', text: 'Nenhum canal liberado na lista de permissões.' }),
        h('div', { class: 'ciclo' },
          h('button', { class: 'bt', type: 'button', 'data-dica': 'Ver o que muda, sem mexer em nada', onclick: previa }, ic('olho'), 'Prévia'),
          btSimular),
        caixaRes],
      aoConfirmar: function () { salvar(); return false; } });
    var titulo = document.querySelector('.modal.larga h2');
  }

  // -- render -----------------------------------------------------------------------------
  function render() {
    if (!S) return;
    var v = vistaAtual();
    var foco = document.activeElement && document.activeElement.id;
    var scroll = document.querySelector('.s-main') ? document.querySelector('.s-main').scrollTop : 0;
    app.innerHTML = '';
    esconderDica();
    if (S.fonte === 'prototipo') app.appendChild(h('div', { class: 'faixa proto', role: 'note', text: 'PROTÓTIPO · dados sintéticos', 'data-dica': 'Nada aqui fala com a X32, o OBS, a luz ou a rede.' }));
    else if (S.modo === 'simulacao') app.appendChild(h('div', { class: 'faixa sim', role: 'note', text: 'SIMULAÇÃO', 'data-dica': 'Nenhum equipamento real é acionado: captura sintética e X32 simulada.' }));
    if (S.indisponivel) app.appendChild(h('div', { class: 'faixa erro', role: 'alert', text: S.indisponivel }));
    app.appendChild(barra());
    var main = h('main', { class: 's-main', id: 'principal' });
    var conteudo;
    if (/^canal-\d+$/.test(v)) conteudo = V.canal(+v.split('-')[1]);
    else if (/^regra-/.test(v)) conteudo = V.regra(v.slice(6));
    else conteudo = (V[v] || V.operacional)();
    anexar(main, conteudo);
    app.appendChild(h('div', { class: 's-corpo' }, PAGINA === 'luz' ? h('nav', { class: 's-nav' }, h('a', { href: '/luzes', text: '← Luzes' }), h('a', { href: '/som', text: 'Estúdio de som' })) : nav(), main));
    main.scrollTop = scroll;
    if (foco) { var f = document.getElementById(foco); if (f) f.focus(); }
    if (PROTO && Proto) painelJornadas();
  }

  // -- jornadas do protótipo -------------------------------------------------------------
  var J = { idx: 0, passo: -1, min: false };
  function painelJornadas() {
    var js = window.SomPrototipo.jornadas, j = js[J.idx];
    var p = h('section', { class: 'jornada', 'aria-label': 'Demonstração das jornadas' },
      h('div', { class: 'linha' }, h('strong', { text: 'Jornadas' }),
        h('select', { 'aria-label': 'Jornada', onchange: function (e) { J.idx = +e.target.value; J.passo = -1; render(); } }, js.map(function (x, i) { var o = h('option', { value: i, text: x.id + ' · ' + x.nome }); if (i === J.idx) o.selected = true; return o; })),
        h('button', { class: 'min', type: 'button', text: J.min ? 'Abrir' : 'Recolher', onclick: function () { J.min = !J.min; render(); } })));
    if (!J.min) {
      p.appendChild(h('ol', {}, j.passos.map(function (s, i) { return h('li', { class: i === J.passo ? 'atual' : i < J.passo ? 'feito' : '', text: s.t }); })));
      p.appendChild(h('div', { class: 'linha' },
        h('button', { type: 'button', text: J.passo < 0 ? 'Começar' : 'Próximo passo', disabled: J.passo >= j.passos.length - 1, onclick: function () {
          J.passo += 1; var s = j.passos[J.passo]; if (s.f) s.f(); atualizar().then(function () { ir(s.ir); });
        } }),
        h('span', { text: J.passo >= 0 ? 'passo ' + (J.passo + 1) + ' de ' + j.passos.length : j.passos.length + ' passos' })));
    }
    app.appendChild(p);
  }

  // -- ciclo ------------------------------------------------------------------------------------
  function atualizar() {
    return Promise.all([Fonte.estado(), precisaAcoes() ? carregarAcoes() : null]).then(function (res) {
      var novo = res[0];
      if (novo && novo.indisponivel) {
        app.innerHTML = '';
        app.appendChild(h('div', { class: 'faixa erro', role: 'alert', text: novo.indisponivel }));
        app.appendChild(h('p', { class: 'vazio' }, 'Estúdio de som desligado neste PC. ', h('a', { href: '/operador', text: 'Voltar ao painel' })));
        return;
      }
      var local = S ? { _banco: S._banco, _wizard: S._wizard, _diff: S._diff, _filtro: S._filtro, _sel: S._sel, _comparar: S._comparar, _incidentes: S._incidentes } : {};
      if (PROTO && Proto) local = {};   // no protótipo o estado de tela mora na fonte (setLocal)
      S = Object.assign(novo, local);
      if (!interagindo && !document.querySelector('.veu')) render();
    }).catch(function (e) {
      if (!S) app.innerHTML = '<p class="vazio">O estúdio não respondeu: ' + String(e.message).replace(/</g, '&lt;') + '</p>';
      else { S.stale = true; }
    });
  }

  // dica flutuante: o detalhe aparece ao passar o mouse (ou com o foco do teclado)
  var dicaEl = null;
  function mostrarDica(alvo) {
    var t = alvo && alvo.getAttribute('data-dica');
    if (!t) return;
    if (!dicaEl) { dicaEl = h('div', { class: 'dica', role: 'tooltip' }); document.body.appendChild(dicaEl); }
    dicaEl.textContent = t; dicaEl.hidden = false;
    var r = alvo.getBoundingClientRect(), d = dicaEl.getBoundingClientRect();
    var x = Math.min(window.innerWidth - d.width - 8, Math.max(8, r.left + r.width / 2 - d.width / 2));
    var y = r.bottom + 8; if (y + d.height > window.innerHeight - 8) y = r.top - d.height - 8;
    dicaEl.style.left = x + 'px'; dicaEl.style.top = y + 'px';
  }
  function esconderDica() { if (dicaEl) dicaEl.hidden = true; }
  document.addEventListener('mouseover', function (e) { var a = e.target.closest && e.target.closest('[data-dica]'); if (a) mostrarDica(a); else esconderDica(); });
  document.addEventListener('focusin', function (e) { if (e.target.getAttribute && e.target.getAttribute('data-dica')) mostrarDica(e.target); });
  document.addEventListener('focusout', esconderDica);
  document.addEventListener('scroll', esconderDica, true);

  // um clique nunca pode cair no meio de um redesenho
  document.addEventListener('pointerdown', function () { interagindo = true; }, true);
  document.addEventListener('pointerup', function () { setTimeout(function () { if (!document.activeElement || !/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) interagindo = false; }, 250); }, true);
  window.addEventListener('hashchange', function () { var g = document.querySelector('.gaveta'); if (g) g.remove(); render(); var m = document.querySelector('.s-main'); if (m) m.scrollTop = 0; });
  Fonte.ouvirMedidores(function (m) { M = m; });
  requestAnimationFrame(loopMedidores);
  atualizar();
  setInterval(function () { tickVista += 1; if (vistaAtual() !== 'historico' || tickVista % 10 === 0) atualizar(); }, 1000);
})();
