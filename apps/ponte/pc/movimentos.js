/* Cenas de movimento (/movimentos). Quem opera toca no palco, ponto a ponto,
   e diz o tempo entre eles; o servidor (ponte/trajetos.py) faz a conta de
   pan/tilt com as marcas do /calibrar. Nada de canal DMX aqui. */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const svg = (p, s, extra) => '<svg width="' + (s || 20) + '" height="' + (s || 20) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"' + (extra || '') + '>' + p + '</svg>';
  const I = {
    voltar: svg('<path d="M15 6l-6 6 6 6"/>'), mais: svg('<path d="M12 5v14M5 12h14"/>', 22), tocar: svg('<path d="M8 5l11 7-11 7z" fill="currentColor"/>', 18),
    pausa: svg('<path d="M7 6h3v12H7zM14 6h3v12h-3z" fill="currentColor"/>', 18), parar: svg('<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor"/>', 18),
    beam: svg('<path d="M12 21l-4-8h8z"/><path d="M12 13L6 3M12 13l6-10"/>', 22), mira: svg('<circle cx="12" cy="12" r="7"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>', 22),
    lixo: svg('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>', 16), olho: svg('<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
    repetir: svg('<path d="M4 12a8 8 0 0 1 14-5.3M20 12a8 8 0 0 1-14 5.3M18 3v4h-4M6 21v-4h4"/>', 14), espelho: svg('<path d="M12 3v18"/><path d="M9 7L4 12l5 5zM15 7l5 5-5 5z"/>', 18),
    chegar: svg('<path d="M4 12h13M13 7l5 5-5 5"/>', 18), relogio: svg('<circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/>', 18),
    luz: svg('<path d="M12 20l-5-9h10z"/><path d="M8 4h8"/>', 14), dedo: svg('<path d="M9 11V5a2 2 0 0 1 4 0v6M13 10a2 2 0 0 1 4 0v3a7 7 0 0 1-7 7 6 6 0 0 1-5-3l-2-4a1.6 1.6 0 0 1 2.6-1.8L9 14"/>', 14)};
  const FINS = [['uma', 'Uma vez'], ['repetir', 'Repetir'], ['vai', 'Vai e volta']];
  const USOS = [['culto', 'Culto'], ['teatro', 'Teatro']];
  // O chao do palco no desenho (vista da plateia): fundo em cima, frente embaixo.
  const CHAO = {fundo: 74, frente: 198, esq: [68, 24], dir: [290, 334]};
  const limitar = (v, a, b) => Math.max(a, Math.min(b, v));

  function el(tag, props, ...filhos) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k === 'html') e.innerHTML = v;
      else if (k === 'texto') e.textContent = v;
      else e.setAttribute(k, v === true ? '' : v);
    }
    e.append(...filhos.flat().filter((f) => f != null && f !== false));
    return e;
  }
  const bt = (conteudo, fn, props) => el('button', Object.assign({type: 'button', class: 'm-bt', onclick: fn}, props), ...[].concat(conteudo));
  const ic = (nome) => el('span', {html: I[nome], style: 'display:inline-flex'});

  let D = null, tela = 'lista', filtro = 'todos', R = null, sel = 0, previa = null;

  // -- servidor ------------------------------------------------------------------
  let avisoTimer = null;
  function avisar(texto, erro) {
    const a = $('aviso'); a.textContent = texto; a.className = 'm-aviso' + (erro ? ' erro' : ''); a.hidden = false;
    clearTimeout(avisoTimer); avisoTimer = setTimeout(() => { a.hidden = true; }, erro ? 5000 : 2200);
  }
  async function pedir(acao, corpo) {
    try {
      const r = await fetch('/api/movimentos/' + acao, {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Ponte-Operador': '1'}, body: JSON.stringify(corpo || {})});
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { avisar(j.erro || 'não deu certo', true); return null; }
      D = j; desenhar(); return j;
    } catch (e) { avisar('Sem contato com a Ponte', true); return null; }
  }
  async function ler() {
    try {
      const r = await fetch('/api/movimentos', {cache: 'no-store'}), j = await r.json();
      if (!r.ok) { faixa(j.nao_autorizado ? 'Este aparelho não está pareado. <a href="/parear">Parear</a>' : (j.erro || 'Sem acesso')); return; }
      const mudou = JSON.stringify(j) !== JSON.stringify(D);
      D = j;
      if (!mudou) return;
      if (tela === 'lista') desenhar();
      else avisoDoTopo();
    } catch (e) { faixa('Sem contato com a Ponte'); }
  }
  function faixa(html) { $('faixa').innerHTML = html || ''; $('faixa').hidden = !html; }

  // -- conta da linha do tempo (a mesma de ponte/linha_tempo.py) -------------------
  const suave = (k) => { k = limitar(k, 0, 1); return k * k * (3 - 2 * k); };
  function onde(pts, fim, t) {
    const tp = pts.map((p) => [Math.max(.5, +p.tempo || 0), Math.max(0, +p.pausa || 0)]), n = tp.length;
    const ini = tp.map((x, i) => [x[0], i, x[1]]); ini[0] = [0, 0, tp[0][1]];          // a previa comeca no ponto 1
    let ciclo = [];
    if (n > 1 && fim === 'repetir') ciclo = tp.map((x, i) => [x[0], i, x[1]]);
    if (n > 1 && fim === 'vai') { for (let i = n - 2; i >= 0; i--) ciclo.push([tp[i + 1][0], i, tp[i][1]]); for (let i = 1; i < n; i++) ciclo.push([tp[i][0], i, tp[i][1]]); }
    const andar = (lista, t, de) => { for (const [ida, i, pausa] of lista) { if (t < ida) return [de, i, suave(ida ? t / ida : 1)]; t -= ida; if (t < pausa) return [i, i, 1]; t -= pausa; de = i; } return null; };
    let r = andar(ini, t, 0);
    if (r) return r;
    const dur = ciclo.reduce((a, x) => a + x[0] + x[2], 0);
    if (!ciclo.length || !dur) return [n - 1, n - 1, 1];
    const gasto = ini.reduce((a, x) => a + x[0] + x[2], 0);
    return andar(ciclo, (t - gasto) % dur, n - 1) || [n - 1, n - 1, 1];
  }
  const duracao = (pts) => pts.reduce((a, p) => a + Math.max(.5, +p.tempo || 0) + Math.max(0, +p.pausa || 0), 0);

  // -- desenho do palco ----------------------------------------------------------------
  const paraTela = (x, y) => { const e = CHAO.esq[0] + (CHAO.esq[1] - CHAO.esq[0]) * y, d = CHAO.dir[0] + (CHAO.dir[1] - CHAO.dir[0]) * y; return [e + (d - e) * x, CHAO.fundo + (CHAO.frente - CHAO.fundo) * y]; };
  const daTela = (X, Y) => { const y = limitar((Y - CHAO.fundo) / (CHAO.frente - CHAO.fundo), 0, 1), e = CHAO.esq[0] + (CHAO.esq[1] - CHAO.esq[0]) * y, d = CHAO.dir[0] + (CHAO.dir[1] - CHAO.dir[0]) * y; return [limitar((X - e) / (d - e), 0, 1), y]; };
  function desenhoPalco() {
    const pts = R.pontos.map((p) => paraTela(p.x, p.y));
    let h = '<rect width="358" height="232" fill="#10151F"/><rect x="114" y="24" width="130" height="38" rx="3" fill="#161D2A" stroke="#33405A"/>' +
      '<text x="179" y="47" fill="#A3ADBF" font-size="11" text-anchor="middle">Telão</text><polygon points="24,198 334,198 290,74 68,74" fill="#141B27" stroke="#33405A"/>';
    for (const [x, y] of Object.values(D.marcas)) { const [X, Y] = paraTela(x, y); h += '<path d="M' + (X - 5) + ' ' + (Y - 4) + 'L' + (X + 5) + ' ' + (Y + 4) + 'M' + (X + 5) + ' ' + (Y - 4) + 'L' + (X - 5) + ' ' + (Y + 4) + '" stroke="#33405A" stroke-width="2"/>'; }
    const ativas = new Set(R.luzes);
    D.unidades.forEach((u, i) => { const x = 40 + i * (278 / Math.max(1, D.unidades.length - 1)); h += '<circle cx="' + x + '" cy="12" r="5" fill="' + (ativas.has(u.id) ? '#5B8CFF' : '#33405A') + '"/><text x="' + (x + 9) + '" y="15" fill="#A3ADBF" font-size="9">' + u.nome + '</text>'; });
    if (pts.length > 1) h += '<polyline points="' + pts.map((p) => p.join(',')).join(' ') + '" fill="none" stroke="#5B8CFF" stroke-width="2" stroke-dasharray="5 5" stroke-linejoin="round"/>';
    pts.forEach(([X, Y], i) => {
      const on = i === sel;
      if (on) h += '<circle cx="' + X + '" cy="' + Y + '" r="17" fill="none" stroke="#5B8CFF" stroke-opacity=".45" stroke-width="2"/>';
      h += '<circle cx="' + X + '" cy="' + Y + '" r="11" fill="' + (on ? '#5B8CFF' : '#10151F') + '" stroke="#5B8CFF" stroke-width="2"/><text x="' + X + '" y="' + (Y + 4) + '" fill="' + (on ? '#08101F' : '#EEF1F6') + '" font-size="12" font-weight="700" text-anchor="middle">' + (i + 1) + '</text>';
    });
    h += '<g id="previa"></g><rect x="0" y="206" width="358" height="26" fill="#3A1216"/><text x="179" y="223" fill="#FF8A8C" font-size="11" font-weight="600" text-anchor="middle">Plateia · a luz não entra</text>';
    return h;
  }
  function palco() {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 358 232'); s.setAttribute('class', 'm-palco'); s.setAttribute('role', 'img');
    s.setAttribute('aria-label', 'Palco visto da plateia. Toque para pôr um ponto; arraste um ponto para mudar.');
    s.innerHTML = desenhoPalco();
    let arrastando = null;
    const aqui = (ev) => { const r = s.getBoundingClientRect(); return [(ev.clientX - r.left) / r.width * 358, (ev.clientY - r.top) / r.height * 232]; };
    s.addEventListener('pointerdown', (ev) => {
      const [X, Y] = aqui(ev);
      if (Y > 204 || Y < 60) return;
      const perto = R.pontos.findIndex((p) => { const [a, b] = paraTela(p.x, p.y); return Math.hypot(a - X, b - Y) < 16; });
      if (perto >= 0) { sel = perto; arrastando = perto; }
      else {
        if (R.pontos.length >= D.limites.pontos) { avisar('No máximo ' + D.limites.pontos + ' pontos', true); return; }
        const [x, y] = daTela(X, Y);
        R.pontos.splice(sel + 1, 0, {x, y, tempo: 3, pausa: 0}); sel = Math.min(sel + 1, R.pontos.length - 1); if (R.pontos.length === 1) sel = 0;
        arrastando = sel;
      }
      s.setPointerCapture(ev.pointerId); s.innerHTML = desenhoPalco();
    });
    s.addEventListener('pointermove', (ev) => {
      if (arrastando == null || !s.hasPointerCapture(ev.pointerId)) return;
      const [x, y] = daTela(...aqui(ev)); Object.assign(R.pontos[arrastando], {x, y}); s.innerHTML = desenhoPalco();
    });
    s.addEventListener('pointerup', () => { if (arrastando != null) { arrastando = null; montar(); } });
    return s;
  }
  function animarPrevia(agora) {
    if (!previa) return;
    const g = document.getElementById('previa');
    if (!g || !R.pontos.length) { previa = null; return; }
    const t = (agora - previa) / 1000, [de, ate, k] = onde(R.pontos, R.fim, t), a = R.pontos[de], b = R.pontos[ate];
    const [X, Y] = paraTela(a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k);
    g.innerHTML = '<circle cx="' + X + '" cy="' + Y + '" r="20" fill="rgba(47,209,128,.22)"/><circle cx="' + X + '" cy="' + Y + '" r="7" fill="#2FD180"/>';
    if (R.fim === 'uma' && t > duracao(R.pontos) + 1) { previa = null; g.innerHTML = ''; return; }
    requestAnimationFrame(animarPrevia);
  }

  // -- lista -----------------------------------------------------------------------------
  function mini(c) {
    const pts = c.pontos.map((p) => [6 + p.x * 52, 6 + p.y * 36].map((v) => v.toFixed(1)).join(','));
    const cor = D.no_ar === 't_' + c.id ? '#2FD180' : '#5B8CFF';
    return el('span', {html: '<svg class="mini" width="64" height="48" viewBox="0 0 64 48" aria-hidden="true"><path d="M4 44h56" stroke="#33405A"/>' +
      (pts.length > 1 ? '<polyline points="' + pts.join(' ') + '" fill="none" stroke="' + cor + '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>' : '') +
      (pts.length ? '<circle cx="' + pts[0].split(',')[0] + '" cy="' + pts[0].split(',')[1] + '" r="3" fill="' + cor + '"/>' : '') + '</svg>', style: 'display:inline-flex'});
  }
  function nomesLuzes(c) {
    const l = c.luzes.slice();
    if (c.beam) l.push('Beam');
    return l.length === D.unidades.length && !c.beam ? 'Todas móveis' : l.join(' · ');
  }
  function telaLista() {
    $('voltar').href = '/operador';
    $('tit').replaceChildren(el('h1', {texto: 'Movimentos'}));
    $('topo-dir').replaceChildren(bt(ic('mais'), () => abrir(null), {class: 'm-bt m-ic m-azul', title: 'Novo movimento', 'aria-label': 'Novo movimento'}));
    const lista = D.cenas.filter((c) => filtro === 'todos' || c.usos.includes(filtro));
    const fim = (f) => (FINS.find((x) => x[0] === f) || FINS[0])[1];
    $('corpo').replaceChildren(
      el('div', {class: 'm-seg', role: 'group', 'aria-label': 'Filtrar'}, [['todos', 'Todos'], ['culto', 'Culto'], ['teatro', 'Teatro']].map(([id, n]) =>
        el('button', {type: 'button', 'aria-pressed': String(filtro === id), texto: n, onclick: () => { filtro = id; desenhar(); }}))),
      ...(lista.length ? lista.map((c) => {
        const noAr = D.no_ar === 't_' + c.id;
        return el('div', {class: 'm-card' + (noAr ? ' no-ar' : '')},
          el('button', {type: 'button', class: 'abrir', 'aria-label': 'Editar ' + c.nome, onclick: () => abrir(c)}, mini(c),
            el('span', {style: 'flex:1;min-width:0'}, el('b', {texto: c.nome}),
              el('span', {class: 'm-meta'}, el('span', {class: 'm-pilula', texto: nomesLuzes(c)}), el('span', {texto: c.pontos.length + (c.pontos.length === 1 ? ' ponto' : ' pontos') + ' · ' + c.duracao + ' s'}),
                el('span', {title: fim(c.fim), 'aria-label': fim(c.fim), html: c.fim === 'uma' ? '' : I.repetir, style: 'display:inline-flex'}),
                c.usos.map((u) => el('span', {class: 'm-' + u, texto: u === 'culto' ? 'Culto' : 'Teatro'})),
                c.estimadas.length ? el('span', {class: 'm-teatro', title: 'Sem calibração: posição aproximada', texto: '≈'}) : null))),
          bt(ic(noAr ? 'pausa' : 'tocar'), () => noAr ? pedir('parar') : pedir('tocar', {id: c.id}),
            {class: 'm-bt m-ic', style: noAr ? 'border-color:var(--verde);background:var(--verde-fundo);color:var(--verde)' : null, title: noAr ? 'Parar' : 'Pôr no ar', 'aria-label': (noAr ? 'Parar ' : 'Pôr no ar ') + c.nome}));
      }) : [el('div', {class: 'm-vazio'}, el('span', {texto: D.cenas.length ? 'Nada aqui.' : 'Nenhum movimento ainda.'}), bt([ic('mais'), 'Novo movimento'], () => abrir(null), {class: 'm-bt m-azul'}))]));
    $('rodape').replaceChildren(
      bt([ic('parar'), 'Parar movimento'], () => pedir('parar'), {class: 'm-bt m-perigo cresce'}),
      el('a', {class: 'm-bt m-ic', href: '/beam', title: 'Beam', 'aria-label': 'Beam', html: I.beam}),
      el('a', {class: 'm-bt m-ic', href: '/calibrar', title: 'Calibrar', 'aria-label': 'Calibrar', html: I.mira}));
  }

  // -- montar ------------------------------------------------------------------------------
  function abrir(c) {
    R = c ? JSON.parse(JSON.stringify({id: c.id, nome: c.nome, luzes: c.luzes, beam: c.beam, pontos: c.pontos, fim: c.fim, usos: c.usos}))
      : {id: null, nome: '', luzes: D.unidades.map((u) => u.id), beam: null, pontos: [], fim: 'uma', usos: ['culto']};
    sel = 0; previa = null; tela = 'montar'; history.pushState({}, '', '#montar'); desenhar();
  }
  function passo(rotulo, icone, valor, fn) {
    return el('div', {class: 'm-passo', title: rotulo}, el('span', {html: I[icone], style: 'display:inline-flex;color:#A3ADBF', role: 'img', 'aria-label': rotulo}),
      el('button', {type: 'button', 'aria-label': 'Menos', onclick: () => fn(-1), texto: '−'}), el('b', {texto: valor + ' s'}), el('button', {type: 'button', 'aria-label': 'Mais', onclick: () => fn(1), texto: '+'}));
  }
  function montar() {
    $('voltar').href = '#';
    const nome = el('input', {type: 'text', maxlength: 30, value: R.nome, placeholder: 'Nome do movimento', 'aria-label': 'Nome', oninput: () => { R.nome = nome.value; }});
    $('tit').replaceChildren(nome);
    $('topo-dir').replaceChildren(R.id ? bt(ic('lixo'), apagar, {class: 'm-bt m-ic', style: 'color:#FF8A8C', title: 'Apagar o movimento', 'aria-label': 'Apagar o movimento'}) : '');
    const unidades = D.unidades.map((u) => {
      const on = R.luzes.includes(u.id);
      return bt([ic('luz'), u.nome, u.calibrada ? null : el('i', {class: 'ponto-ambar', title: 'Sem calibração'})], () => {
        R.luzes = on ? R.luzes.filter((x) => x !== u.id) : D.unidades.map((x) => x.id).filter((x) => x === u.id || R.luzes.includes(x)); montar();
      }, {class: 'm-chip', 'aria-pressed': String(on), title: u.calibrada ? 'Par ' + u.nome : 'Par ' + u.nome + ': sem calibração, posição aproximada'});
    });
    const beam = D.beam.ligado && D.beam.efeitos.length ? el('select', {class: 'm-sel', 'aria-label': 'Beam junto', onchange: (ev) => { R.beam = ev.target.value || null; }},
      el('option', {value: '', texto: 'Beam: não'}), D.beam.efeitos.map((x) => el('option', {value: x.id, texto: 'Beam: ' + x.nome, selected: R.beam === x.id}))) : null;
    const faltam = D.unidades.filter((u) => R.luzes.includes(u.id) && !u.calibrada).map((u) => u.nome);
    const linha = [];
    R.pontos.forEach((p, i) => {
      if (i) linha.push(el('span', {class: 'm-seta', html: p.tempo + ' s<svg width="30" height="8" viewBox="0 0 30 8" aria-hidden="true"><path d="M0 4h26M22 1l4 3-4 3" fill="none" stroke="#5D677A" stroke-width="1.5"/></svg>'}));
      linha.push(el('button', {type: 'button', class: 'm-pt', 'aria-pressed': String(i === sel), 'aria-label': 'Ponto ' + (i + 1), texto: i + 1, onclick: () => { sel = i; montar(); }}));
    });
    const p = R.pontos[sel];
    const mudar = (campo, d) => { p[campo] = limitar(Math.round((p[campo] + d) * 2) / 2, campo === 'tempo' ? D.limites.tempo[0] : 0, 60); montar(); };
    $('corpo').replaceChildren(...[
      el('div', {class: 'm-chips'}, unidades, beam),
      faltam.length ? el('p', {class: 'm-dica', style: 'color:#FFC75A', html: 'Sem calibração (' + faltam.join(', ') + '): posição aproximada. <a href="/calibrar" style="color:#fff">Calibrar</a>'}) : null,
      palco(),
      el('p', {class: 'm-dica'}, ic('dedo'), R.pontos.length ? 'Toque no palco para pôr um ponto · arraste para mudar' : 'Toque no palco para pôr o primeiro ponto'),
      R.pontos.length ? el('div', {class: 'm-linha-tempo'}, linha) : null,
      p ? el('section', {class: 'm-ponto', 'aria-label': 'Ponto escolhido'},
        el('div', {class: 'cab'}, el('b', {texto: 'Ponto ' + (sel + 1)}), el('span', {style: 'flex:1'}),
          bt(ic('lixo'), () => { R.pontos.splice(sel, 1); sel = Math.max(0, sel - 1); montar(); }, {class: 'm-bt m-ic', style: 'min-height:36px;width:36px;color:#FF8A8C', title: 'Apagar o ponto', 'aria-label': 'Apagar o ponto'})),
        el('div', {class: 'm-passos'}, passo(sel ? 'Tempo para chegar aqui' : 'Tempo para chegar ao primeiro ponto', 'chegar', p.tempo, (d) => mudar('tempo', d)), passo('Tempo parado aqui', 'relogio', p.pausa, (d) => mudar('pausa', d)))) : null,
      el('div', {class: 'm-seg', role: 'radiogroup', 'aria-label': 'Quando acabar'}, FINS.map(([id, n]) => el('button', {type: 'button', role: 'radio', 'aria-checked': String(R.fim === id), texto: n, onclick: () => { R.fim = id; montar(); }}))),
      el('div', {class: 'm-chips'}, USOS.map(([id, n]) => { const on = R.usos.includes(id); return bt(n, () => { R.usos = on ? R.usos.filter((x) => x !== id) : R.usos.concat(id); montar(); },
        {class: 'm-chip', 'aria-pressed': String(on), style: 'flex:1;justify-content:center' + (on && id === 'teatro' ? ';border-color:var(--ambar);background:var(--ambar-fundo);color:var(--ambar)' : '')}); }))].filter(Boolean));
    $('rodape').replaceChildren(
      bt(ic('olho'), () => { previa = performance.now(); requestAnimationFrame(animarPrevia); }, {class: 'm-bt m-ic', title: 'Prévia no desenho', 'aria-label': 'Prévia no desenho', disabled: !R.pontos.length}),
      bt([ic('tocar'), 'Testar'], testar, {class: 'm-bt m-ambar cresce', disabled: !R.pontos.length}),
      bt('Salvar', salvar, {class: 'm-bt m-azul cresce'}));
    if (previa) requestAnimationFrame(animarPrevia);
  }
  function cenaDaTela() { return {id: R.id, nome: R.nome.trim(), luzes: R.luzes, beam: R.beam, pontos: R.pontos, fim: R.fim, usos: R.usos}; }
  function confirmar(titulo, texto, sim, classe) {
    return new Promise((ok) => {
      const d = $('dlg'), f = $('dlg-form'); let s = false;
      f.replaceChildren(el('h2', {texto: titulo}), el('p', {texto}), el('div', {class: 'linha'}, bt('Cancelar', () => d.close()), bt(sim, () => { s = true; d.close(); }, {class: 'm-bt ' + (classe || 'm-ambar')})));
      f.onsubmit = (ev) => ev.preventDefault();
      d.onclose = () => ok(s); d.showModal();
    });
  }
  async function testar() {
    if (!R.luzes.length) { avisar('Escolha ao menos uma luz', true); return; }
    if (!await confirmar('Testar no palco?', 'As cabeças escolhidas vão andar de verdade. O botão Parar, na lista, devolve a cena.', 'Testar')) return;
    if (await pedir('testar', {cena: cenaDaTela()})) avisar('No palco');
  }
  async function salvar() {
    if (!R.nome.trim()) { avisar('Dê um nome ao movimento', true); $('tit').querySelector('input').focus(); return; }
    const j = await pedir('salvar', {cena: cenaDaTela()});
    if (j) { avisar('Salvo: ' + R.nome.trim()); R.id = j.salvo; voltarLista(); }
  }
  async function apagar() {
    if (!await confirmar('Apagar “' + R.nome + '”?', 'As cenas do teatro que usam este movimento ficam sem ele.', 'Apagar', 'm-perigo')) return;
    if (await pedir('apagar', {id: R.id})) { avisar('Apagado'); voltarLista(); }
  }
  function voltarLista() { tela = 'lista'; previa = null; if (location.hash) history.replaceState({}, '', location.pathname); desenhar(); }

  function avisoDoTopo() {
    faixa(D.calibrando ? 'Calibração aberta em <a href="/calibrar">/calibrar</a>: termine lá antes' : D.simulacao ? 'Simulação: nada vai para as luzes' :
      !D.tem_luz ? 'A luz está desligada neste PC' : D.som === 'antigo' ? 'Atualize o PC do som: até lá a luz fica parada' : D.som === 'sem_contato' ? 'Sem contato com o PC do som' : '');
  }
  function desenhar() {
    if (!D) return;
    avisoDoTopo();
    (tela === 'montar' && R ? montar : telaLista)();
  }
  $('voltar').innerHTML = I.voltar;
  $('voltar').addEventListener('click', (ev) => { if (tela === 'montar') { ev.preventDefault(); voltarLista(); } });
  window.addEventListener('popstate', () => { if (tela === 'montar') voltarLista(); });
  setInterval(() => { if (!$('dlg').open) ler(); }, 2500);
  ler();
})();
