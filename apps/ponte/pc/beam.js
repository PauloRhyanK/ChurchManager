/* Controle do beam HB 230 7R (/beam). Quem calcula os canais e a Ponte
   (ponte/beam.py); esta tela pede em graus da AREA LIBERADA e desenha uma
   previa. Cor e desenho de cada numero so aparecem depois que alguem os viu
   no aparelho (Configurar > Conferir): ate la, vai o numero. */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const svg = (p, s) => '<svg width="' + (s || 20) + '" height="' + (s || 20) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + p + '</svg>';
  const I = {
    voltar: svg('<path d="M15 5l-7 7 7 7"/>'), direita: svg('<path d="M9 5l7 7-7 7"/>'), sobe: svg('<path d="M5 15l7-7 7 7"/>'), desce: svg('<path d="M5 9l7 7 7-7"/>'),
    mais: svg('<path d="M12 5v14M5 12h14"/>'), lapis: svg('<path d="M4 20l4-1L19 8l-3-3L5 16z"/>', 18), certo: svg('<path d="M5 13l4 4L19 7"/>', 18),
    trava: svg('<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>', 18),
    ajuste: svg('<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>')};
  const VISTAS = [['branco', '#ffffff'], ['vermelho', '#ff3b30'], ['laranja', '#ff8a1f'], ['amarelo', '#ffd21f'], ['verde', '#37d05b'], ['verde-claro', '#b8f04a'], ['ciano', '#22d3ee'],
    ['azul', '#2f7bff'], ['azul-escuro', '#1a2fd0'], ['ultravioleta', '#4b2bff'], ['roxo', '#a24bff'], ['magenta', '#ff3df0'], ['rosa', '#ff8fc8'], ['branco quente', '#ffe9a8']];
  const estrela = (n, a, b) => { let d = ''; for (let i = 0; i < n * 2; i++) { const r = i % 2 ? b : a, t = Math.PI * i / n; d += (i ? 'L' : 'M') + (r * Math.sin(t)).toFixed(1) + ' ' + (-r * Math.cos(t)).toFixed(1); } return d + 'Z'; };
  const pontos = (n, r, q) => { let d = ''; for (let i = 0; i < n; i++) { const t = 2 * Math.PI * i / n, x = r * Math.sin(t), y = r * Math.cos(t); d += 'M' + (x - q).toFixed(1) + ' ' + y.toFixed(1) + 'a' + q + ' ' + q + ' 0 1 0 ' + 2 * q + ' 0a' + q + ' ' + q + ' 0 1 0 ' + -2 * q + ' 0Z'; } return d; };
  const FORMAS = ['', pontos(1, 0, 5), pontos(3, 5, 2.6), estrela(5, 9, 4), estrela(6, 9, 3), pontos(6, 6, 2), estrela(4, 9, 2.5), estrela(8, 9, 5), pontos(8, 7, 1.6), 'M-9 -2H9V2H-9Z', 'M-8 -6H8V-3H-8ZM-8 -1H8V2H-8ZM-8 4H8V7H-8Z',
    estrela(3, 9, 4.5), estrela(12, 9, 6), pontos(5, 6, 2.6), 'M-2 -9H2V-2H9V2H2V9H-2V2H-9V-2H-2Z', estrela(7, 9, 2.5), pontos(10, 7, 1.3), estrela(3, 8, 1.5)];
  const ABAS = [['posicao', 'Posição'], ['filtros', 'Filtros'], ['movimento', 'Movimento'], ['efeitos', 'Efeitos']];
  const MOVS = [['parado', 'Parado', 'M17 7v14M31 7v14'], ['circulo', 'Círculo', 'M24 3a11 11 0 1 1-.1 0'], ['pendulo', 'Pêndulo', 'M6 8Q24 30 42 8'], ['entre', 'Entre dois pontos', 'M8 14H40M34 8l6 6-6 6M14 8l-6 6 6 6']];
  const CONFERIR = {abrir: 'Abrir e força', girar: 'Girar e inclinar', fino: 'Ajuste fino', cores: '14 cores', gobos: '17 gobos', prisma: 'Prisma', frost: 'Frost'};
  const limitar = (v, a, b) => Math.max(a, Math.min(b, v));
  const espera = (ms) => new Promise((r) => setTimeout(r, ms));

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
  const bt = (conteudo, fn, props) => el('button', Object.assign({type: 'button', class: 'b-bt', onclick: fn}, props), ...[].concat(conteudo));
  const ic = (nome) => el('span', {html: I[nome], style: 'display:inline-flex'});

  let D = null;               // o ultimo retrato do servidor
  let tela = 'controle';      // controle | area | configurar
  let aba = 'posicao';
  let editando = false;       // lapis das posicoes
  let mexeu = 0;              // quando a pessoa mexeu: o retrato nao passa por cima
  let marcas = {}, mira = {pan: 128, tilt: 128}, renovar = null;
  let testando = null;        // item da conferencia em andamento

  // -- servidor -------------------------------------------------------------------
  let avisoTimer = null;
  function avisar(texto, erro) {
    const a = $('aviso'); a.textContent = texto; a.className = 'b-aviso' + (erro ? ' erro' : ''); a.hidden = false;
    clearTimeout(avisoTimer); avisoTimer = setTimeout(() => { a.hidden = true; }, erro ? 5000 : 2200);
  }
  async function pedir(acao, corpo, quieto) {
    try {
      const r = await fetch('/api/beam/' + acao, {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Ponte-Operador': '1'}, body: JSON.stringify(corpo || {}), keepalive: acao === 'sair-da-mira'});
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { if (!quieto) avisar(j.erro || 'não deu certo', true); return null; }
      return j;
    } catch (e) { if (!quieto) avisar('Sem contato com a Ponte', true); return null; }
  }
  async function agir(acao, corpo) {
    while (fila || mandando) await espera(20);      // o que foi arrastado chega antes
    const j = await pedir(acao, corpo);
    if (j) { D = j; mexeu = 0; desenhar(); }
    return j;
  }
  // Arrastar: manda o ultimo valor, no maximo um pedido por vez.
  let fila = null, mandando = false;
  async function mandarFila() {
    if (mandando) return;
    mandando = true;
    while (fila) {
      const f = fila; fila = null;
      await pedir(f.acao, f.corpo);
      await espera(70);
    }
    mandando = false;
  }
  function mudar(estado, escuro) {
    mexeu = Date.now();
    Object.assign(D.estado, estado); D.efeito = null;
    const antes = fila && fila.acao === 'mudar' ? fila.corpo : {estado: {}};
    fila = {acao: 'mudar', corpo: {estado: Object.assign(antes.estado, estado), escuro: !!(escuro || antes.escuro)}};
    mandarFila();
  }
  async function ler() {
    try {
      const r = await fetch('/api/beam', {cache: 'no-store'}), j = await r.json();
      if (!r.ok) { faixa(j.nao_autorizado ? 'Este aparelho não está pareado. <a href="/parear">Parear</a>' : (j.erro || 'Sem acesso')); return; }
      if (Date.now() - mexeu < 1500 || mandando || testando) return;
      const mudou = JSON.stringify(j) !== JSON.stringify(D);
      D = j;
      if (mudou && !$('dlg').open) desenhar();
    } catch (e) { faixa('Sem contato com a Ponte'); }
  }

  // -- pan/tilt <-> tela. Os lados foram marcados por quem olhava o palco ------------
  const paraTela = (p) => { const l = D.lados; return l ? {x: (p.pan - l.esquerda) / (l.direita - l.esquerda), y: (p.tilt - l.alto) / (l.baixo - l.alto)} : {x: .5, y: .5}; };
  const daTela = (x, y) => { const l = D.lados; return {pan: l.esquerda + limitar(x, 0, 1) * (l.direita - l.esquerda), tilt: l.alto + limitar(y, 0, 1) * (l.baixo - l.alto)}; };
  const perto = (a, b) => Math.abs(a.pan - b.pan) < .3 && Math.abs(a.tilt - b.tilt) < .3;
  const posicaoAtual = () => D.posicoes.find((p) => perto(p, D.estado));
  const nomeMov = (m) => (MOVS.find((x) => x[0] === m) || MOVS[0])[1];
  const corDe = (e) => e.cor_gira ? VISTAS[1 + Math.floor(Date.now() / 220) % 13][1] : e.cor === 0 ? '#ffffff' : D.cores[e.cor] || '#dfe6f5';

  // -- previa do palco --------------------------------------------------------------
  let fase = 0, antes = 0;
  function pontoAgora(dt) {
    const e = D.estado;
    let p = {pan: e.pan, tilt: e.tilt};
    if (e.mov !== 'parado') {
      fase = (fase + dt / (16 - 12.5 * e.velocidade / 100)) % 1;
      const w = fase * 2 * Math.PI, g = 45 * e.tamanho / 100, gp = g * 255 / 540, gt = g * 255 / 270;
      if (e.mov === 'circulo') p = {pan: p.pan + gp * Math.cos(w), tilt: p.tilt + gt * Math.sin(w)};
      if (e.mov === 'pendulo') p.pan += gp * Math.sin(w);
      if (e.mov === 'entre' && e.de && e.ate) { const k = (1 - Math.cos(w)) / 2; p = {pan: e.de.pan + (e.ate.pan - e.de.pan) * k, tilt: e.de.tilt + (e.ate.tilt - e.de.tilt) * k}; }
    }
    const t = paraTela(p);
    return {x: limitar(t.x, 0, 1), y: limitar(t.y, 0, 1)};
  }
  function desenharFeixe(agora) {
    requestAnimationFrame(desenharFeixe);
    const g = $('feixe');
    if (!g || !D || tela !== 'controle') return;
    const dt = Math.min(.1, (agora - antes) / 1000); antes = agora;
    const parado = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const p = pontoAgora(parado ? 0 : dt), e = D.estado, o = D.aberto ? .15 + .85 * e.forca / 100 : 0, cor = corDe(e);
    const n = e.gobo_modo === 'roda' ? 1 + Math.floor(agora / 260) % 17 : e.gobo, d = n ? FORMAS[D.gobos[n]] : '';
    const treme = e.gobo_modo === 'tremendo' && n && !parado ? Math.sin(agora / 40) * 2 : 0;
    let h = '';
    for (const dx of (e.prisma === 'sem' ? [0] : [-34, 0, 34])) {
      const giro = e.prisma === 'girando' && !parado ? agora / 900 : 0, r = dx ? 12 : e.prisma === 'sem' ? 18 : 12;
      const X = 40 + p.x * 310 + dx * Math.cos(giro) + treme, Y = 18 + p.y * 110 + dx * Math.sin(giro) * .5;
      h += '<polygon points="61,138 69,138 ' + (X + r) + ',' + Y + ' ' + (X - r) + ',' + Y + '" fill="' + cor + '" opacity="' + (e.frost ? .2 : .36) * o + '"/><circle cx="' + X + '" cy="' + Y + '" r="' + r + '" fill="' + cor + '" opacity="' + (e.frost ? .5 : .9) * o + '"/>' +
        (n ? '<g transform="translate(' + X + ' ' + Y + ') scale(' + r / 12 + ')" fill="#090C12" opacity="' + o * (e.frost ? .4 : 1) + '">' + (d ? '<path d="' + d + '"/>' : '<text text-anchor="middle" y="4" font-size="12" font-weight="800">' + n + '</text>') + '</g>' : '');
    }
    g.innerHTML = h;
    const m = document.querySelector('.b-pad .mira');
    if (m && m.dataset.vivo) { m.style.left = 12 + p.x * 76 + '%'; m.style.top = 14 + p.y * 64 + '%'; m.style.background = D.aberto ? cor : 'transparent'; }
  }
  const PALCO = '<svg viewBox="0 0 390 170" role="img" aria-label="Prévia do feixe no palco"><polygon points="40,128 350,128 390,170 0,170" fill="#151C2C"/><rect x="130" y="28" width="130" height="74" fill="#26304A"/><rect x="186" y="104" width="20" height="34" fill="#3A4663"/><g id="feixe"></g>' +
    '<rect x="52" y="143" width="26" height="12" rx="3" fill="#8C97AB"/><circle cx="65" cy="140" r="8" fill="#C7CFDD"/><text x="65" y="167" text-anchor="middle" font-size="11" fill="#C7CFDD">Beam</text></svg>';

  // -- pecas ------------------------------------------------------------------------
  function deslizador(nome, valor, fn, travado) {
    const b = el('b', {texto: Math.round(valor) + '%'});
    const i = el('input', {type: 'range', min: 0, max: 100, value: Math.round(valor), disabled: travado, 'aria-label': nome, oninput: () => { b.textContent = i.value + '%'; fn(+i.value); }});
    return el('label', {class: 'b-desl'}, el('span', {}, el('span', {texto: nome}), b), i);
  }
  const segmentos = (nome, opcoes, atual, fn) => el('div', {class: 'b-seg', role: 'group', 'aria-label': nome}, opcoes.map(([v, t]) => bt(t, () => { fn(v); desenhar(); }, {'aria-pressed': String(v === atual)})));
  function arrastavel(pad, fn) {
    const aqui = (ev, inicio) => { const r = pad.getBoundingClientRect(); fn((ev.clientX - r.left) / r.width, (ev.clientY - r.top) / r.height, inicio); };
    pad.addEventListener('pointerdown', (ev) => { ev.preventDefault(); pad.setPointerCapture(ev.pointerId); aqui(ev, true); });
    pad.addEventListener('pointermove', (ev) => { if (pad.hasPointerCapture(ev.pointerId)) aqui(ev, false); });
    return pad;
  }
  // As setas andam no que a pessoa VE: direita e sempre a direita do palco.
  function setas(passo) {
    const l = [['voltar', 'Esquerda', -1, 0], ['sobe', 'Subir', 0, -1], ['desce', 'Descer', 0, 1], ['direita', 'Direita', 1, 0]];
    return l.map(([i, n, x, y]) => bt(ic(i), () => passo(x, y), {class: 'b-bt b-ic', title: n, 'aria-label': n}));
  }
  function pedirNome(titulo, valor, extras) {
    return new Promise((ok) => {
      const d = $('dlg'), f = $('dlg-form');
      const campo = el('input', {type: 'text', maxlength: 30, value: valor || '', 'aria-label': 'Nome', autocomplete: 'off'});
      let saida = null;
      const fim = (acao) => { saida = {acao, nome: campo.value.trim()}; d.close(); };
      f.replaceChildren(el('h2', {texto: titulo}), campo, ...(extras || []).map(([a, t, c]) => bt(t, () => fim(a), {class: 'b-bt ' + (c || '')})),
        el('div', {class: 'b-linha'}, bt('Cancelar', () => d.close()), el('button', {type: 'submit', class: 'b-bt b-verde', texto: 'Salvar'})));
      f.onsubmit = (ev) => { ev.preventDefault(); if (campo.value.trim()) fim('salvar'); else campo.focus(); };
      d.onclose = () => ok(saida);
      d.showModal(); campo.focus(); campo.select();
    });
  }
  async function novo(tipo) {
    const r = await pedirNome(tipo === 'posicao' ? 'Salvar esta posição' : 'Salvar o que está agora', '');
    if (r && await agir('salvar', {tipo, nome: r.nome})) avisar('Salvo: ' + r.nome);
  }
  async function editar(tipo, x) {
    const r = await pedirNome(tipo === 'posicao' ? 'Posição' : 'Efeito', x.nome, [['trocar', tipo === 'posicao' ? 'Trocar pela posição de agora' : 'Trocar pelo que está agora'], ['apagar', 'Apagar', 'b-perigo']]);
    if (!r) return;
    if (r.acao === 'apagar') {
      const s = await confirmar('Apagar “' + x.nome + '”?', tipo === 'efeito' ? 'As cenas que usam este efeito ficam sem beam.' : 'Os efeitos já salvos não mudam.', 'Apagar');
      if (s) agir('apagar', {tipo, id: x.id});
    } else if (await agir('salvar', {tipo, id: x.id, nome: r.nome || x.nome, so_nome: r.acao === 'salvar'})) avisar('Salvo: ' + (r.nome || x.nome));
  }
  function confirmar(titulo, texto, sim) {
    return new Promise((ok) => {
      const d = $('dlg'), f = $('dlg-form'); let s = false;
      f.replaceChildren(el('h2', {texto: titulo}), el('p', {class: 'b-sub', texto}), el('div', {class: 'b-linha'}, bt('Cancelar', () => d.close(), {class: 'b-bt cresce'}), bt(sim, () => { s = true; d.close(); }, {class: 'b-bt b-perigo cresce'})));
      f.onsubmit = (ev) => ev.preventDefault();
      d.onclose = () => ok(s); d.showModal();
    });
  }
  function faixa(html) { $('faixa').innerHTML = html || ''; $('faixa').hidden = !html; }

  // -- abas ---------------------------------------------------------------------------
  function abaPosicao() {
    const pad = arrastavel(el('div', {class: 'b-pad', role: 'group', 'aria-label': 'Arraste para apontar o feixe'},
      el('div', {class: 'cerca', style: 'left:12%;right:12%;top:14%;bottom:22%'}, el('span', {texto: 'Área liberada'})),
      el('span', {class: 'fora', texto: 'Público: o feixe não entra aqui'}), el('span', {class: 'mira', 'data-vivo': '1'})), (x, y, inicio) => {
      const p = daTela((x - .12) / .76, (y - .14) / .64);
      const longe = Math.hypot(p.pan - D.estado.pan, p.tilt - D.estado.tilt) > 8;
      mudar(p, inicio && longe);        // toque longe: fecha, anda no escuro e abre la
      topo();
    });
    const fino = (x, y) => { const l = D.lados; mudar({pan: D.estado.pan + x * .25 * Math.sign(l.direita - l.esquerda), tilt: D.estado.tilt + y * .25 * Math.sign(l.baixo - l.alto)}); topo(); };
    const atual = posicaoAtual();
    return [pad, el('div', {class: 'b-linha'}, el('span', {class: 'cresce', texto: 'Ajuste fino'}), setas(fino)),
      el('div', {class: 'b-linha'}, el('span', {class: 'b-lab cresce', texto: editando ? 'Toque na posição para editar' : 'Posições salvas'}),
        D.posicoes.length ? bt(ic(editando ? 'certo' : 'lapis'), () => { editando = !editando; desenhar(); }, {class: 'b-bt b-ic', 'aria-pressed': String(editando), title: editando ? 'Pronto' : 'Editar posições', 'aria-label': editando ? 'Pronto' : 'Editar posições'}) : null),
      el('div', {class: 'b-chips'}, D.posicoes.map((p) => bt(p.nome, () => editando ? editar('posicao', p) : agir('ir', {id: p.id}), {'aria-pressed': String(p === atual)})),
        bt([ic('mais'), 'Salvar esta'], () => novo('posicao'), {class: 'b-bt b-novo'}))];
  }
  function tilesCor(atual, fn) {
    return Array.from({length: 15}, (_, i) => el('button', {type: 'button', class: 'b-cor', 'aria-pressed': String(i === atual), 'aria-label': i ? 'Cor ' + i : 'Branco', title: i ? 'Cor ' + i : 'Branco',
      style: i === 0 ? 'background:#fff' : D.cores[i] ? 'background:' + D.cores[i] : null, texto: i && !D.cores[i] ? i : '', onclick: () => fn(i)}));
  }
  const desenhoGobo = (d) => '<svg width="36" height="36" viewBox="-12 -12 24 24" aria-hidden="true"><circle r="11" fill="#EEF1F6"/><path d="' + d + '" fill="#161D2A"/></svg>';
  function tilesGobo(atual, fn) {
    return Array.from({length: 18}, (_, i) => el('button', {type: 'button', class: 'b-gobo', 'aria-pressed': String(i === atual), 'aria-label': i ? 'Gobo ' + i : 'Sem gobo', title: i ? 'Gobo ' + i : 'Sem gobo',
      html: i && !D.gobos[i] ? String(i) : desenhoGobo(FORMAS[i ? D.gobos[i] : 0]), onclick: () => fn(i)}));
  }
  function abaFiltros() {
    const e = D.estado, por = (m) => { mudar(m); desenhar(); };
    const falta = Object.keys(D.cores).length < 14 || Object.keys(D.gobos).length < 17;
    return [
      el('section', {class: 'b-card'}, el('div', {class: 'b-par'}, el('b', {texto: 'Cor'}), bt('Roda girando', () => por({cor_gira: !e.cor_gira}), {'aria-pressed': String(e.cor_gira)})),
        el('div', {class: 'b-cores'}, tilesCor(e.cor_gira ? -1 : e.cor, (i) => por({cor: i, cor_gira: false})))),
      el('section', {class: 'b-card'}, el('b', {texto: 'Gobo (desenho no feixe)'}),
        segmentos('Modo do gobo', [['fixo', 'Fixo'], ['tremendo', 'Tremendo'], ['roda', 'Roda girando']], e.gobo_modo, (v) => mudar({gobo_modo: v})),
        el('div', {class: 'b-gobos'}, tilesGobo(e.gobo_modo === 'roda' ? -1 : e.gobo, (i) => por({gobo: i, gobo_modo: e.gobo_modo === 'roda' ? 'fixo' : e.gobo_modo})))),
      falta ? el('p', {class: 'b-sub'}, 'Os números viram cor e desenho depois de conferidos no aparelho. ', el('a', {href: '#configurar', style: 'color:#8FB0FF', texto: 'Conferir'})) : null,
      el('section', {class: 'b-card'}, el('b', {texto: 'Prisma (multiplica o feixe)'}),
        segmentos('Prisma', [['sem', 'Sem'], ['parado', 'Parado'], ['girando', 'Girando']], e.prisma, (v) => mudar({prisma: v})),
        el('div', {class: 'b-par'}, el('b', {texto: 'Frost (borda suave)'}), bt(e.frost ? 'Ligado' : 'Desligado', () => por({frost: !e.frost}), {'aria-pressed': String(e.frost)})))];
  }
  function abaMovimento() {
    const e = D.estado, saida = [el('div', {class: 'b-movs'}, MOVS.map(([id, nome, d]) => bt([el('span', {html: '<svg width="48" height="28" viewBox="0 0 48 28" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true"><path d="' + d + '"/></svg>'}), nome], () => {
      const m = {mov: id};
      if (id === 'entre' && (!e.de || !e.ate) && D.posicoes.length > 1) { m.de = D.posicoes[0]; m.ate = D.posicoes[1]; }
      if (id === 'entre' && D.posicoes.length < 2) { avisar('Salve duas posições antes', true); return; }
      fase = 0; mudar(m); desenhar();
    }, {'aria-pressed': String(e.mov === id)})))];
    if (e.mov === 'entre') {
      const escolha = (chave, nome) => {
        const s = el('select', {class: 'b-sel', 'aria-label': nome, onchange: () => { const p = D.posicoes.find((x) => x.id === s.value); if (p) { mudar({[chave]: {pan: p.pan, tilt: p.tilt}}); } }});
        const atual = D.posicoes.find((p) => e[chave] && perto(p, e[chave]));
        if (!atual) s.append(el('option', {value: '', texto: 'Escolher', selected: true}));
        D.posicoes.forEach((p) => s.append(el('option', {value: p.id, texto: p.nome, selected: p === atual})));
        return s;
      };
      saida.push(el('div', {class: 'b-linha'}, el('span', {class: 'b-sub', texto: 'De'}), escolha('de', 'De'), el('span', {class: 'b-sub', texto: 'até'}), escolha('ate', 'Até')));
    }
    if (e.mov !== 'parado') saida.push(el('section', {class: 'b-card'}, e.mov === 'entre' ? null : deslizador('Tamanho', e.tamanho, (v) => mudar({tamanho: v})), deslizador('Velocidade', e.velocidade, (v) => mudar({velocidade: v}))));
    saida.push(el('p', {class: 'b-sub', texto: e.mov === 'entre' ? 'O feixe vai e volta entre os dois pontos, sem sair da área liberada.' : 'O movimento gira em volta da posição escolhida e nunca sai da área liberada.'}));
    return saida;
  }
  function bola(e) {
    const c = e.cor_gira ? 'conic-gradient(#ff3b30,#ffd21f,#37d05b,#2f7bff,#a24bff,#ff3b30)' : e.cor === 0 ? '#fff' : D.cores[e.cor];
    return el('span', {class: 'b-bola', style: c ? 'background:' + c : null, texto: c ? '' : e.cor});
  }
  function descrever(e) {
    const p = D.posicoes.find((x) => perto(x, e));
    return [e.gobo_modo === 'roda' ? 'gobos girando' : e.gobo ? 'gobo ' + e.gobo + (e.gobo_modo === 'tremendo' ? ' tremendo' : '') : null, e.prisma !== 'sem' ? 'prisma' + (e.prisma === 'girando' ? ' girando' : '') : null,
      e.frost ? 'frost' : null, p ? p.nome : null, e.mov === 'parado' ? 'parado' : nomeMov(e.mov).toLowerCase(), e.forca + '%'].filter(Boolean).join(' · ');
  }
  function abaEfeitos() {
    return [...D.efeitos.map((x) => el('div', {class: 'b-efeito' + (D.efeito === x.id ? ' no-ar' : '')}, bola(x.estado), el('div', {class: 'cresce', style: 'flex:1;min-width:0'}, el('b', {texto: x.nome}), el('p', {class: 'b-sub', texto: descrever(x.estado)})),
      bt(ic('lapis'), () => editar('efeito', x), {class: 'b-bt b-ic', title: 'Editar', 'aria-label': 'Editar ' + x.nome}), bt(D.efeito === x.id ? 'No ar' : 'Usar', () => agir('usar', {id: x.id}), {'aria-pressed': String(D.efeito === x.id)}))),
    bt([ic('mais'), 'Salvar o que está agora'], () => novo('efeito'), {class: 'b-bt b-novo', style: 'min-height:52px'}),
    el('p', {class: 'b-sub', texto: 'Os efeitos salvos aparecem nas cenas do teatro e na Mesa de luz.'})];
  }

  // -- telas ----------------------------------------------------------------------------
  function topo() {
    const e = D.estado, p = posicaoAtual();
    $('titulo').textContent = tela === 'area' ? 'Até onde o feixe pode ir' : tela === 'configurar' ? 'Beam HB 230 7R' : 'Beam';
    $('resumo').textContent = tela !== 'controle' || !D.area ? '' : (p ? p.nome : 'Posição livre') + ' · ' + nomeMov(e.mov);
    $('chip').hidden = tela !== 'controle'; $('chip').textContent = D.aberto ? 'Aberto' : 'Fechado'; $('chip').className = 'b-chip' + (D.aberto ? ' aberto' : '');
    $('ir-config').hidden = tela !== 'controle';
    faixa(D.calibrando ? 'Calibração aberta em <a href="/calibrar">/calibrar</a>: termine lá antes' : D.simulacao ? 'Simulação: nada vai para as luzes' :
      !D.tem_luz ? 'A luz está desligada neste PC' : D.som === 'antigo' ? 'Atualize o PC do som: até lá o feixe abre parado, sem movimento' : D.som === 'sem_contato' ? 'Sem contato com o PC do som: nada chega ao beam' : '');
  }
  function vazio(texto, botao, fn) { return [el('section', {class: 'b-card', style: 'align-items:center;text-align:center;padding:28px 16px'}, el('p', {style: 'margin:0', texto}), bt(botao, fn, {class: 'b-bt b-verde', style: 'flex:none'}))]; }
  function telaControle() {
    const pronto = D.ligado && D.area;
    if (!$('feixe')) $('palco').innerHTML = PALCO;
    $('abas').replaceChildren(...ABAS.map(([id, n]) => el('button', {type: 'button', 'aria-pressed': String(aba === id), onclick: () => { aba = id; history.replaceState(null, '', '#' + id); desenhar(); }, texto: n})));
    $('corpo').replaceChildren(...(!D.ligado ? vazio('O beam está desligado na Ponte.', 'Configurar', () => ir('configurar')) : !D.area ? vazio('Antes de usar, marque até onde o feixe pode ir.', 'Marcar a área', () => ir('area')) :
      {posicao: abaPosicao, filtros: abaFiltros, movimento: abaMovimento, efeitos: abaEfeitos}[aba]()).filter(Boolean));
    $('rodape').replaceChildren(el('div', {}, deslizador('Força', D.estado.forca, (v) => mudar({forca: v}), !pronto),
      el('button', {type: 'button', class: 'b-grande' + (D.aberto ? ' fechar' : ''), disabled: !pronto && !D.aberto, texto: D.aberto ? 'Fechar o feixe' : 'Abrir o feixe', onclick: () => D.aberto ? agir('fechar') : agir('mudar', {aberto: true})})));
  }

  // Marcar a area: feixe fraco, sem cerca. A mira precisa de noticia da tela a
  // cada poucos segundos; sem ela (aba fechada, celular apagado), fecha so.
  function mirarAgora() { fila = {acao: 'mirar', corpo: {pan: mira.pan, tilt: mira.tilt}}; mandarFila(); }
  function telaArea() {
    $('palco').innerHTML = ''; $('abas').replaceChildren();
    const pos = (v) => v / 255 * 100;
    const ponto = el('span', {class: 'mira', style: 'background:rgba(255,255,255,.85)'}), cerca = el('div', {class: 'cerca'});
    const nomes = {esquerda: ['Esquerda', 'pan'], direita: ['Direita', 'pan'], alto: ['Alto', 'tilt'], baixo: ['Baixo', 'tilt']};
    const por = () => {
      ponto.style.left = pos(mira.pan) + '%'; ponto.style.top = pos(mira.tilt) + '%';
      const a = marcas, x = [a.esquerda ?? 0, a.direita ?? 255].sort((p, q) => p - q), y = [a.alto ?? 0, a.baixo ?? 255].sort((p, q) => p - q);
      cerca.hidden = !Object.keys(a).length;
      cerca.style.cssText += ';left:' + pos(x[0]) + '%;right:' + (100 - pos(x[1])) + '%;top:' + pos(y[0]) + '%;bottom:' + (100 - pos(y[1])) + '%';
    };
    const andar = (pan, tilt) => { mira = {pan: limitar(pan, 0, 255), tilt: limitar(tilt, 0, 255)}; por(); mirarAgora(); };
    const pad = arrastavel(el('div', {class: 'b-pad alto', role: 'group', 'aria-label': 'Arraste para levar o feixe'}, cerca, ponto), (x, y) => andar(x * 255, y * 255));
    const n = Object.keys(marcas).length;
    $('corpo').replaceChildren(el('p', {class: 'b-faixa', style: 'margin:0;border-radius:10px;text-align:left', texto: 'Faça com o salão vazio. O feixe fica fraco, em 10%.'}),
      el('p', {style: 'margin:0', texto: 'Olhando para o palco: leve o feixe até cada limite e toque no lado para marcar.'}), pad,
      el('div', {class: 'b-linha'}, el('span', {class: 'cresce', texto: 'Andar devagar'}), setas((x, y) => andar(mira.pan + x, mira.tilt + y))),
      el('div', {class: 'b-movs'}, Object.entries(nomes).map(([k, [nome, eixo]]) => el('button', {type: 'button', class: 'b-bt', style: 'min-height:52px;flex-direction:row' + (k in marcas ? ';background:var(--verde-fundo);border-color:var(--verde);color:var(--verde)' : ''),
        onclick: () => { marcas[k] = mira[eixo]; desenhar(); }}, k in marcas ? ic('certo') : '', k in marcas ? nome : 'Marcar ' + nome.toLowerCase()))),
      el('p', {class: 'b-sub', texto: 'Sem esta área, as cenas e os movimentos não abrem o beam.'}));
    $('rodape').replaceChildren(el('div', {class: 'lado'}, bt('Recomeçar', () => { marcas = {}; desenhar(); }), bt(n < 4 ? (n === 3 ? 'Falta 1 lado' : 'Faltam ' + (4 - n) + ' lados') : 'Guardar área', async () => {
      fila = null; clearInterval(renovar); renovar = null;
      while (mandando) await espera(30);
      if (await agir('area', {lados: marcas})) { avisar('Área guardada'); marcas = {}; aba = 'posicao'; ir('posicao'); } else comecarMira();
    }, {class: 'b-bt b-verde', disabled: n < 4})));
    por();
  }
  function comecarMira() { if (!renovar) { mirarAgora(); renovar = setInterval(mirarAgora, 2500); } }
  function pararMira() { if (renovar) { clearInterval(renovar); renovar = null; fila = null; pedir('sair-da-mira', {}, true); } }

  function telaConfigurar() {
    $('palco').innerHTML = ''; $('abas').replaceChildren(); $('rodape').replaceChildren();
    const som = {pronto: ['Pronto', 'ok'], antigo: ['Falta atualizar', 'alerta'], sem_contato: ['Sem contato', 'alerta']}[D.som];
    const feitos = D.itens_conferencia.filter((i) => D.conferencia[i] === 'certo').length;
    const par = (a, b, c) => el('div', {class: 'b-par'}, el('span', {texto: a}), el('b', {class: c, texto: b}));
    $('corpo').replaceChildren(
      el('section', {class: 'b-card'}, el('div', {class: 'b-par'}, el('div', {}, el('b', {texto: 'Usar o beam'}), el('p', {class: 'b-sub', texto: 'Desligue quando devolver o aparelho'})),
        bt(D.ligado ? 'Ligado' : 'Desligado', () => agir('ligar', {ligar: !D.ligado}), {style: D.ligado ? 'background:var(--verde-fundo);border-color:var(--verde);color:var(--verde)' : null, 'aria-pressed': String(D.ligado)})),
      par('Endereço', '209 · 20 canais'), par('Este PC', D.simulacao ? 'Simulação' : 'Pronto', 'ok'), som ? par('PC do som', som[0], som[1]) : null,
      D.ligado ? bt(D.area ? 'Refazer a área liberada' : 'Marcar a área liberada', () => ir('area')) : null),
      el('section', {class: 'b-card'}, el('div', {class: 'b-par'}, el('b', {texto: 'Conferir no aparelho'}), el('span', {class: 'b-sub', texto: feitos + ' de ' + D.itens_conferencia.length})),
        el('p', {class: 'b-sub', texto: D.area ? 'Toque em Testar, olhe o beam e diga se funcionou. O feixe abre dentro da área liberada.' : 'Marque a área liberada antes de testar.'}),
        D.itens_conferencia.map(linhaConferir)),
      el('section', {class: 'b-card'}, el('b', {class: 'b-linha'}, ic('trava'), 'Sempre bloqueados'), el('p', {class: 'b-sub', texto: 'Estrobo, reset, macros e ligar ou desligar a lâmpada. A lâmpada é só no menu do aparelho.'})));
  }
  function linhaConferir(item) {
    const v = D.conferencia[item], linha = el('div', {class: 'risco'});
    if (testando && testando.item === item) {
      linha.append(el('b', {texto: CONFERIR[item]}), ...(testando.roda ? painelRoda() : [el('div', {class: 'b-linha', style: 'margin-top:8px'}, el('span', {class: 'cresce', texto: 'Funcionou?'}), bt('Não', () => responder(false), {class: 'b-bt b-perigo'}), bt('Sim', () => responder(true), {class: 'b-bt b-verde', style: 'flex:none'}))]));
      return linha;
    }
    linha.append(el('div', {class: 'b-linha'}, el('span', {class: 'cresce', texto: CONFERIR[item]}), v ? el('b', {class: v === 'certo' ? 'ok' : 'alerta', texto: v === 'certo' ? '✓ Certo' : 'Não funcionou'}) : null,
      bt(v ? 'De novo' : 'Testar', () => testar(item), {disabled: !D.ligado || !D.area || !!testando})));
    return linha;
  }
  const centro = () => daTela(.5, .5);
  const LIMPO = {cor: 0, cor_gira: false, gobo: 0, gobo_modo: 'fixo', prisma: 'sem', frost: false, mov: 'parado', forca: 60};
  async function testar(item) {
    const meu = testando = {item, roda: item === 'cores' ? 'cores' : item === 'gobos' ? 'gobos' : null, n: 1};
    desenhar();
    const passo = async (estado, ms) => { if (testando !== meu) return false; const r = await pedir('mudar', {estado, aberto: true}); if (!r) { testando = null; desenhar(); return false; } await espera(ms); return true; };
    if (!await passo(Object.assign({}, LIMPO, centro()), meu.roda ? 200 : 2500)) return;
    const c = centro(), passos = {
      abrir: [[{forca: 100}, 1200], [{forca: 25}, 1200], [{forca: 60}, 0]],
      girar: [[daTela(0, .5), 2500], [daTela(1, .5), 3500], [daTela(.5, 0), 2500], [daTela(.5, 1), 2500], [c, 0]],
      fino: Array.from({length: 12}, (_, i) => [{pan: c.pan + (i < 6 ? i : 12 - i) * .25}, 350]),
      prisma: [[{prisma: 'parado'}, 2500], [{prisma: 'girando'}, 0]],
      frost: [[{frost: true}, 2000], [{frost: false}, 2000], [{frost: true}, 0]]}[item];
    if (meu.roda) { mostrarNumero(); return; }
    for (const [e, ms] of passos) if (!await passo(e, ms)) return;
  }
  function mostrarNumero() { pedir('mudar', {estado: testando.roda === 'cores' ? {cor: testando.n} : {gobo: testando.n}, aberto: true}); }
  function painelRoda() {
    const cores = testando.roda === 'cores', total = cores ? 14 : 17;
    const seguir = async (dados) => {
      const meu = testando, r = dados && await pedir('rotular', Object.assign({roda: meu.roda, numero: meu.n}, dados));
      if (dados && !r) return;
      if (r) D = r;
      if (testando !== meu) return;
      if (meu.n >= total) return responder(cores ? Object.keys(D.cores).length === 14 : Object.keys(D.gobos).length === 17);
      meu.n++; mostrarNumero(); desenhar();
    };
    return [el('p', {class: 'b-sub', style: 'margin:6px 0', texto: (cores ? 'Cor ' : 'Gobo ') + testando.n + ' de ' + total + '. Toque no mais parecido com o que você vê:'}),
      cores ? el('div', {class: 'b-cores'}, VISTAS.map(([n, hex]) => el('button', {type: 'button', class: 'b-cor', title: n, 'aria-label': n, style: 'background:' + hex, onclick: () => seguir({hex})}))) :
        el('div', {class: 'b-gobos'}, FORMAS.slice(1).map((d, i) => el('button', {type: 'button', class: 'b-gobo', 'aria-label': 'Desenho ' + (i + 1), html: desenhoGobo(d), onclick: () => seguir({forma: i + 1})}))),
      el('div', {class: 'b-linha', style: 'margin-top:8px'}, bt('Parar', () => fimDoTeste()), bt('Pular', () => seguir(null)), bt('Não mudou nada', () => responder(false), {class: 'b-bt b-perigo'}))];
  }
  async function fimDoTeste() { testando = null; await pedir('mudar', {estado: Object.assign({}, LIMPO, {forca: 80})}, true); await agir('fechar'); }
  async function responder(certo) { const item = testando.item; await fimDoTeste(); await agir('conferir', {item, certo}); }

  // -- navegacao ---------------------------------------------------------------------------
  function ir(nome) { if (location.hash === '#' + nome) rota(); else location.hash = nome; }
  function rota() {
    const h = location.hash.slice(1), nova = h === 'area' || h === 'configurar' ? h : 'controle';
    if (tela === 'area' && nova !== 'area') { pararMira(); marcas = {}; }
    if (testando && nova !== 'configurar') fimDoTeste();
    if (ABAS.some(([id]) => id === h)) aba = h;
    tela = nova;
    document.body.classList.toggle('controle', tela === 'controle');
    if (D) {
      if (tela === 'area') {
        if (!D.ligado) { ir('configurar'); return; }
        mira = {pan: D.estado.pan, tilt: D.estado.tilt}; comecarMira();
      }
      desenhar();
    }
    window.scrollTo(0, 0);
  }
  function desenhar() { if (!D) return; topo(); ({controle: telaControle, area: telaArea, configurar: telaConfigurar})[tela](); }

  $('voltar').innerHTML = I.voltar; $('ir-config').innerHTML = I.ajuste;
  $('ir-config').onclick = () => ir('configurar');
  $('voltar').onclick = (ev) => { if (tela !== 'controle') { ev.preventDefault(); ir(aba); } };
  window.addEventListener('hashchange', rota);
  window.addEventListener('pagehide', () => { pararMira(); });
  document.addEventListener('visibilitychange', () => { if (tela !== 'area') return; if (document.hidden) pararMira(); else if (D && D.ligado) comecarMira(); });
  setInterval(() => { if (tela !== 'area') ler(); }, 2000);
  requestAnimationFrame(desenharFeixe);
  ler().then(rota);
})();
