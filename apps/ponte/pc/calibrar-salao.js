/* Calibrar pelo salao inteiro (/calibrar, 20/12/2026). Cada cabeca mira de 4
   a 6 X no chao (palco e corredor); a conta (ponte/templo_fiel.py) acha onde a
   cabeca esta e como gira. "O desenho bate?" manda todas para o mesmo X; a que
   ficar fora volta para refazer. A sessao (ponte/calibracao.py) guarda a cena
   de antes e a devolve sozinha. */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const svg = (p, s) => '<svg width="' + (s || 20) + '" height="' + (s || 20) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + p + '</svg>';
  const I = {voltar: svg('<path d="M15 6l-6 6 6 6"/>'), esq: svg('<path d="M15 6l-6 6 6 6"/>', 24), dir: svg('<path d="M9 6l6 6-6 6"/>', 24), sobe: svg('<path d="M6 15l6-6 6 6"/>', 24),
    desce: svg('<path d="M6 9l6 6 6-6"/>', 24), certo: svg('<path d="M5 12l5 5 9-10"/>', 26), ir: svg('<path d="M9 6l6 6-6 6"/>', 18), refazer: svg('<path d="M4 12a8 8 0 1 0 2.3-5.7M4 4v4h4"/>', 18),
    parar: svg('<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor"/>', 16), mira: svg('<circle cx="12" cy="12" r="7"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>', 18),
    x: svg('<path d="M6 6l12 12M18 6L6 18"/>', 18), olho: svg('<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>', 18),
    regua: svg('<path d="M3 17L17 3l4 4L7 21z"/><path d="M7 13l2 2M10 10l2 2M13 7l2 2"/>', 18), varinha: svg('<path d="M4 20L16 8M14 4v3M19 9h-3M18 5l-2 2"/>', 18),
    girar: svg('<path d="M20 12a8 8 0 1 1-2.3-5.7M20 4v4h-4"/>', 18), pular: svg('<path d="M6 6l8 6-8 6zM18 6v12"/>', 18), salvar: svg('<path d="M5 12l5 5 9-10"/>', 18)};
  const PASSOS = [['fino', 'Fino', 1], ['medio', 'Médio', 3], ['rapido', 'Rápido', 10]];
  const COR = {bate: 'var(--verde)', perto: 'var(--ambar)', longe: 'var(--vermelho)', parcial: 'var(--azul)', falta: '#6B7690'};
  const ROTULO = {bate: 'Bate', perto: 'Perto', longe: 'Longe', falta: 'Falta'};
  const RECOMENDADO = 5;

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
  const ic = (n) => el('span', {html: I[n], style: 'display:inline-flex'});
  const metros = (v) => v == null ? '' : v.toFixed(1).replace('.', ',') + ' m';

  let D = null, ok = false, vista = 'inicio', unidade = null, passo = 'medio', seq = 0, batida = null;
  let pulados = new Set(), fora = new Set(), conferindo = null, medidas = {};

  let avisoTimer = null;
  function avisar(texto, erro) {
    const a = $('aviso'); a.textContent = texto; a.className = 'm-aviso' + (erro ? ' erro' : ''); a.hidden = false;
    clearTimeout(avisoTimer); avisoTimer = setTimeout(() => { a.hidden = true; }, erro ? 5000 : 2200);
  }
  async function pedir(acao, corpo, quieto) {
    try {
      const r = await fetch('/api/templo-fiel/' + acao, {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Ponte-Operador': '1'}, body: JSON.stringify(corpo || {}), keepalive: acao === 'terminar'});
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { if (!quieto) avisar(j.erro || 'não deu certo', true); return null; }
      D = j; if (j.aviso) avisar(j.aviso, true); return j;
    } catch (e) { if (!quieto) avisar('Sem contato com a Ponte', true); return null; }
  }
  async function ler() {
    try {
      const r = await fetch('/api/templo-fiel', {cache: 'no-store'}), j = await r.json();
      if (!r.ok) { faixa(j.nao_autorizado ? 'Este aparelho não está pareado. <a href="/parear">Parear</a>' : (j.erro || 'Sem acesso')); return; }
      D = j;
      if (!D.sessao.ativa && (vista === 'mirar' || vista === 'conferir')) {
        vista = 'inicio'; unidade = null; pararBatida();
        avisar(D.sessao.ultimo_motivo ? 'Calibração fechada: ' + D.sessao.ultimo_motivo : 'Calibração fechada', true);
      }
      desenhar();
    } catch (e) { faixa('Sem contato com a Ponte'); }
  }
  function faixa(html) { $('faixa').innerHTML = html || ''; $('faixa').hidden = !html; }
  const cab = (id) => D.cabecas.find((c) => c.id === id);
  const completa = (c) => c.marcas.length >= D.minimo;
  const proximaMarca = (c) => D.marcas.find((m) => !c.marcas.includes(m.id) && !pulados.has(m.id));
  const situacao = (c) => c.validada ? 'bate' : c.situacao;

  // -- planta (vista de cima) ------------------------------------------------------
  function planta(opcoes) {
    const o = Object.assign({w: 340, h: 250}, opcoes);
    const L = +D.dimensoes.largura || 14, P = +D.dimensoes.profundidade || 22;
    const esc = Math.min((o.w - 20) / L, (o.h - 16) / P), ox = (o.w - L * esc) / 2, oy = (o.h - P * esc) / 2;
    const X = (x) => (ox + x * esc).toFixed(1), Y = (y) => (oy + y * esc).toFixed(1);
    const pal = D.palco;
    let h = '<rect x="' + X(0) + '" y="' + Y(0) + '" width="' + (L * esc).toFixed(1) + '" height="' + (P * esc).toFixed(1) + '" rx="3" fill="#141922" stroke="#33405A"/>' +
      '<rect x="' + X(+pal.x) + '" y="' + Y(+pal.y) + '" width="' + (+pal.largura * esc).toFixed(1) + '" height="' + (+pal.profundidade * esc).toFixed(1) + '" fill="#0C0F15" stroke="#3A475F"/>';
    for (const b of D.plateia || []) {
      h += '<rect x="' + X(+b.x) + '" y="' + Y(+b.y) + '" width="' + (+b.largura * esc).toFixed(1) + '" height="' + (+b.profundidade * esc).toFixed(1) + '" rx="2" fill="#1D212A" stroke="#2A303C"/>';
    }
    const ondeCab = (c) => c.posicao || c.no_modelo;
    for (const f of o.fachos || []) {
      const c = cab(f.id), p = ondeCab(c);
      if (p && p.x != null) h += '<path d="M' + X(+p.x) + ' ' + Y(+p.y) + 'L' + X(f.x) + ' ' + Y(f.y) + '" stroke="' + f.cor + '" stroke-width="2" opacity=".75"' + (f.tracejado ? ' stroke-dasharray="4 4"' : '') + '/>';
    }
    for (const m of D.marcas) {
      const cor = (o.feitas || []).includes(m.id) ? '#2FD180' : m.id === o.agora ? '#FFB224' : pulados.has(m.id) && o.cabeca ? '#3A4357' : '#6B7690';
      const x = +X(m.x), y = +Y(m.y);
      if (m.id === o.agora) h += '<circle cx="' + x + '" cy="' + y + '" r="12" fill="none" stroke="#FFB224" stroke-width="1.5" opacity=".6"/>';
      h += '<g' + (o.tocar ? ' data-marca="' + m.id + '" style="cursor:pointer"' : '') + '><circle cx="' + x + '" cy="' + y + '" r="14" fill="transparent"/>' +
        '<path d="M' + (x - 6) + ' ' + (y - 6) + 'L' + (x + 6) + ' ' + (y + 6) + 'M' + (x + 6) + ' ' + (y - 6) + 'L' + (x - 6) + ' ' + (y + 6) + '" stroke="' + cor + '" stroke-width="3" stroke-linecap="round"/></g>';
    }
    for (const c of D.cabecas) {
      const p = ondeCab(c);
      if (!p || p.x == null) continue;
      const sel = c.id === o.cabeca, cor = (o.cores || {})[c.id] || (c.posicao ? COR[situacao(c)] : '#4A556B');
      h += '<circle cx="' + X(+p.x) + '" cy="' + Y(+p.y) + '" r="' + (sel ? 7 : 5) + '" fill="' + (sel ? '#fff' : cor) + '" stroke="' + (sel ? '#5B8CFF' : '#0B0E14') + '" stroke-width="' + (sel ? 2.5 : 1) + '"/>' +
        '<text x="' + X(+p.x) + '" y="' + (+Y(+p.y) - 10) + '" font-size="10" font-weight="' + (sel ? 700 : 600) + '" text-anchor="middle" fill="' + (sel ? '#EEF1F6' : '#A3ADBF') + '">' + c.nome + '</text>';
    }
    const caixa = el('div', {style: 'flex:none;background:var(--area);border:1px solid var(--borda);border-radius:12px;overflow:hidden',
      html: '<svg viewBox="0 0 ' + o.w + ' ' + o.h + '" style="display:block;stroke:none;width:100%;height:auto;max-width:' + o.w + 'px;aspect-ratio:' + o.w + '/' + o.h + ';margin:0 auto" role="img" aria-label="Planta do templo vista de cima">' + h + '</svg>'});
    if (o.tocar) caixa.addEventListener('click', (ev) => { const g = ev.target.closest('[data-marca]'); if (g) o.tocar(g.getAttribute('data-marca')); });
    return caixa;
  }

  // -- 1. inicio -------------------------------------------------------------------
  function telaInicio() {
    $('voltar').href = '/movimentos';
    $('tit').replaceChildren(el('h1', {texto: 'Calibrar'}), el('span', {texto: 'Luz por luz, no salão inteiro'}));
    $('topo-dir').replaceChildren(bt(ic('regua'), () => { vista = 'medidas'; medidas = {}; desenhar(); }, {class: 'm-bt m-ic', title: 'Medidas do templo', 'aria-label': 'Medidas do templo'}));
    const pode = D.pode_mudar && !D.bloqueio;
    const prontas = D.cabecas.filter(completa), batem = D.cabecas.filter((c) => completa(c) && situacao(c) === 'bate');
    const erros = prontas.map((c) => c.erro_m).filter((v) => v != null);
    const caixa = el('button', {type: 'button', class: 'm-confirma', role: 'checkbox', 'aria-checked': String(ok), disabled: !pode, onclick: () => { ok = !ok; desenhar(); }},
      el('span', {class: 'm-caixa', html: ok ? svg('<path d="M5 12l5 5 9-10"/>', 16) : ''}),
      el('span', {style: 'display:flex;flex-direction:column;gap:2px'}, el('b', {texto: 'Salão vazio e fora do culto'}), el('span', {style: 'font-size:12px;color:#A3ADBF', texto: 'Só este aparelho manda na luz'})));
    const resumo = el('section', {style: 'padding:14px;background:var(--area);border:1px solid var(--borda);border-radius:14px;display:flex;align-items:center;gap:14px'},
      el('div', {style: 'flex:1;display:flex;flex-direction:column;gap:2px'}, el('span', {style: 'font-size:12px;color:#A3ADBF', texto: 'O desenho bate?'}),
        el('b', {style: 'font-size:22px', texto: batem.length + ' de ' + D.cabecas.length + ' batem'}),
        el('span', {style: 'font-size:12px;color:#A3ADBF', texto: erros.length ? 'erro médio ' + metros(erros.reduce((a, b) => a + b, 0) / erros.length) : 'nenhuma calibrada'})),
      bt([ic('olho'), 'Conferir'], () => abrirConferir(), {class: 'm-bt', disabled: !ok || !pode || !prontas.length, title: 'Todas as luzes no mesmo X',
        style: 'min-height:48px;border-color:var(--verde);background:var(--verde-fundo);color:var(--verde);font-weight:700'}));
    const linhas = D.cabecas.map((c) => {
      const n = c.marcas.length, sit = situacao(c), cheia = completa(c);
      const rotulo = cheia ? ROTULO[sit] : n ? n + ' de ' + D.minimo : 'Falta';
      const det = !n ? null : c.validada ? n + ' marcas · conferida' : cheia ? n + ' marcas' + (c.sem_conferencia ? ' · confira' : '') : 'continuar';
      return el('div', {class: 'm-par'}, el('span', {class: 'nome', texto: c.nome}),
        el('span', {style: 'flex:1;min-width:0;display:flex;flex-direction:column;gap:4px'},
          el('span', {style: 'display:flex;align-items:center;gap:8px'},
            el('span', {'aria-hidden': 'true', style: 'width:12px;height:12px;border-radius:50%;flex:none;box-sizing:border-box;' + (n ? 'background:' + COR[cheia ? sit : 'parcial'] : 'border:2px dashed #6B7690')}),
            el('b', {texto: rotulo}), cheia && c.erro_m != null ? el('span', {style: 'margin-left:auto;font-size:20px;font-weight:700;color:' + COR[sit], texto: metros(c.erro_m)}) : null),
          det ? el('span', {style: 'font-size:12px;color:#A3ADBF', texto: det}) : null),
        bt(ic(cheia ? 'refazer' : 'ir'), () => comecar(c, cheia), {class: 'm-bt m-ic', disabled: !ok || !pode, title: cheia ? 'Mirar mais X ou refazer' : 'Calibrar',
          'aria-label': (cheia ? 'Refazer ' : 'Calibrar ') + c.nome, style: !cheia && n ? 'border-color:var(--azul);background:var(--azul-fundo)' : null}));
    });
    $('corpo').replaceChildren(caixa, resumo, ...linhas);
    const prox = D.cabecas.find((c) => !completa(c)) || D.cabecas.find((c) => situacao(c) !== 'bate');
    $('rodape').replaceChildren(bt([ic('mira'), prox ? (prox.marcas.length ? 'Continuar pela ' : 'Começar pela ') + prox.nome : 'Tudo calibrado'],
      () => prox && comecar(prox, false), {class: 'm-bt m-azul cresce', disabled: !ok || !pode || !prox}));
  }

  async function abrirSessao() {
    if (D.sessao.ativa) return true;
    if (!await pedir('iniciar', {confirmado: ok})) return false;
    ligarBatida(); return true;
  }
  async function comecar(c, cheia) {
    pulados = new Set();
    const refazer = cheia && (c.fora || !proximaMarca(c));
    if (refazer && !confirm('Apagar os X da ' + c.nome + ' e mirar de novo?')) return;
    if (!await abrirSessao()) return;
    if (refazer && !await pedir('apagar', {unidade: c.id})) return;
    unidade = c.id; vista = 'mirar'; desenhar();
    pedir('acender', {unidade: c.id});
    levarPerto(true);
  }
  function ligarBatida() { if (!batida) batida = setInterval(() => pedir('batimento', {}, true), 5000); }
  function pararBatida() { clearInterval(batida); batida = null; }
  async function terminar() {
    pararBatida(); unidade = null; vista = 'inicio'; conferindo = null;
    await pedir('terminar'); avisar('Luz de antes devolvida'); desenhar();
  }

  // -- 2. mirar --------------------------------------------------------------------
  // Setas: um pedido por vez; o que se toca enquanto um pedido anda soma e vai
  // no proximo (ate 10 por eixo). Cada cabeca guarda neste aparelho quantas
  // vezes girou e se espelha (o mesmo do /calibrar antigo).
  let falta = {p: 0, t: 0}, andando = false, repetir = null;
  const setas = (id) => { try { return JSON.parse(localStorage.getItem('calibrar.setas.' + id)) || {r: 0, m: false}; } catch (e) { return {r: 0, m: false}; } };
  const guardarSetas = (id, v) => localStorage.setItem('calibrar.setas.' + id, JSON.stringify(v));
  function andar(dx, dy) {
    const n = PASSOS.find((p) => p[0] === passo)[2], s = setas(unidade);
    let x = s.m ? -dx : dx, y = dy;
    for (let i = 0; i < s.r; i++) [x, y] = [-y, x];
    falta.p += x * n; falta.t += y * n; enviar();
  }
  async function enviar() {
    if (andando || (!falta.p && !falta.t) || !unidade) return;
    const lim = (v) => Math.max(-10, Math.min(10, v)), p = lim(falta.p), t = lim(falta.t);
    falta.p -= p; falta.t -= t; andando = true;
    await pedir('mover', {unidade, dpan: p, dtilt: t, id_comando: Date.now().toString(36) + '-' + (++seq)}, true);
    andando = false;
    enviar();
  }
  function soltar() { clearInterval(repetir); clearTimeout(repetir); repetir = null; }
  function seta(icone, rotulo, dp, dt) {
    return el('button', {type: 'button', 'aria-label': rotulo, title: rotulo, html: I[icone],
      onpointerdown: (ev) => { ev.preventDefault(); soltar(); andar(dp, dt); repetir = setTimeout(() => { repetir = setInterval(() => { if (!andando) andar(dp, dt); }, 140); }, 380); },
      onpointerup: soltar, onpointerleave: soltar, onpointercancel: soltar, oncontextmenu: (ev) => ev.preventDefault(),
      onclick: (ev) => { if (ev.detail === 0) andar(dp, dt); }});
  }
  async function levarPerto(quieto) {
    const c = cab(unidade), m = c && proximaMarca(c);
    if (!m || c.marcas.length < 2) { if (!quieto) avisar('Mire 2 X com as setas antes', true); return; }
    if (await pedir('perto', {unidade, marca: m.id, id_comando: 'p-' + Date.now().toString(36)}, quieto) && !quieto) avisar('Indo para perto do X: acerte com as setas');
  }
  async function marcar(m) {
    while (andando || falta.p || falta.t) await new Promise((r) => setTimeout(r, 30));     // marca onde o feixe PAROU
    if (!await pedir('marcar', {unidade, marca: m.id})) return;
    const c = cab(unidade), prox = proximaMarca(c);
    if (!prox || c.marcas.length >= RECOMENDADO + (pulados.size ? 0 : 1)) {
      avisar(c.nome + ': ' + (completa(c) ? 'erro ' + metros(c.erro_m) : 'pronta')); unidade = null; vista = 'inicio'; desenhar(); return;
    }
    desenhar(); levarPerto(true);
  }
  function telaMirar() {
    const c = cab(unidade), m = proximaMarca(c);
    if (!m) { vista = 'inicio'; unidade = null; return telaInicio(); }
    const total = Math.max(D.minimo, Math.min(D.marcas.length - pulados.size, RECOMENDADO + 1)), feitas = c.marcas.length;
    $('voltar').href = '#';
    $('tit').replaceChildren(el('h1', {texto: 'Cabeça ' + c.nome}), el('span', {texto: 'Marca ' + (feitas + 1) + ' de ' + total}));
    $('topo-dir').replaceChildren(el('span', {class: 'm-barras', 'aria-hidden': 'true'}, Array.from({length: total}, (_, i) => el('i', {class: i < feitas ? 'ok' : i === feitas ? 'agora' : ''}))));
    const feitasLista = D.marcas.filter((x) => c.marcas.includes(x.id));
    $('corpo').replaceChildren(planta({feitas: c.marcas, agora: m.id, cabeca: c.id}),
      el('p', {class: 'm-instrucao', style: 'justify-content:center'}, el('span', {html: I.x, style: 'display:inline-flex;color:var(--ambar)'}), m.nome),
      bt([ic('varinha'), 'Levar perto'], () => levarPerto(false), {class: 'm-bt', disabled: feitas < 2, title: 'A luz vai sozinha até perto do X; você só acerta',
        style: 'min-height:46px;border-color:var(--azul);background:var(--azul-fundo);color:#CFE0FF;font-weight:700'}),
      el('div', {class: 'm-cruz'}, el('span'), seta('sobe', 'Inclinar para um lado', 0, -1), el('span'),
        seta('esq', 'Girar para um lado', -1, 0), el('button', {type: 'button', class: 'ok', 'aria-label': 'Está no X', title: 'Está no X', html: I.certo, onclick: () => marcar(m)}), seta('dir', 'Girar para o outro', 1, 0),
        el('span'), seta('desce', 'Inclinar para o outro', 0, 1), el('span')),
      el('div', {style: 'display:flex;gap:8px;align-items:center'},
        el('div', {class: 'm-seg', role: 'radiogroup', 'aria-label': 'Tamanho do passo', style: 'flex:1'},
          PASSOS.map(([id, n]) => el('button', {type: 'button', role: 'radio', 'aria-checked': String(passo === id), texto: n, onclick: () => { passo = id; desenhar(); }}))),
        bt(ic('girar'), () => { const s = setas(c.id); s.r = (s.r + 1) % 4; if (s.r === 0) s.m = !s.m; guardarSetas(c.id, s); avisar('Setas giradas: teste ▲ de novo'); },
          {class: 'm-bt m-ic', title: 'A seta vai para o lado errado? Girar as setas', 'aria-label': 'Girar as setas'}),
        bt(ic('pular'), () => { pulados.add(m.id); if (!proximaMarca(c)) { avisar('Sem mais X para esta cabeça'); unidade = null; vista = 'inicio'; } desenhar(); levarPerto(true); },
          {class: 'm-bt m-ic', title: 'Não alcança este X: pular', 'aria-label': 'Pular esta marca'})),
      feitasLista.length ? el('div', {style: 'display:flex;flex-wrap:wrap;gap:6px;justify-content:center'},
        feitasLista.map((x) => bt([ic('refazer'), x.id + (c.erros[x.id] != null && completa(c) ? ' · ' + metros(c.erros[x.id]) : '')],
          async () => { if (await pedir('desmarcar', {unidade: c.id, marca: x.id})) { avisar('X apagado: mire de novo'); desenhar(); } },
          {class: 'm-bt', title: 'Refazer ' + x.nome, style: 'font-size:13px;min-height:36px'}))) : '');
    $('rodape').replaceChildren(bt([ic('parar'), 'Parar e devolver a luz'], terminar, {class: 'm-bt m-perigo cresce'}));
  }

  // -- 3. o desenho bate? -----------------------------------------------------------
  async function abrirConferir() {
    if (!await abrirSessao()) return;
    fora = new Set(D.cabecas.filter((c) => c.fora).map((c) => c.id)); conferindo = null; vista = 'conferir'; desenhar();
  }
  async function conferirEm(id) {
    const m = D.marcas.find((x) => x.id === id);
    if (await pedir('conferir_ir', {marca: id, id_comando: 'c-' + Date.now().toString(36)})) { conferindo = m; desenhar(); }
  }
  function telaConferir() {
    $('voltar').href = '#';
    $('tit').replaceChildren(el('h1', {texto: 'O desenho bate?'}), el('span', {texto: 'Todas as luzes no mesmo X'}));
    $('topo-dir').replaceChildren();
    const prontas = D.cabecas.filter(completa);
    const fachos = conferindo ? prontas.map((c) => ({id: c.id, x: conferindo.x, y: conferindo.y, cor: fora.has(c.id) ? '#FF8A8C' : '#FFFFFF', tracejado: fora.has(c.id)})) : [];
    const cores = {};
    prontas.forEach((c) => { cores[c.id] = fora.has(c.id) ? 'var(--vermelho)' : 'var(--verde)'; });
    $('corpo').replaceChildren(planta({h: 290, agora: conferindo && conferindo.id, fachos, cores, tocar: conferirEm}),
      el('p', {style: 'margin:0;text-align:center;font-weight:600', texto: conferindo ? 'Toque na luz que ficou fora do X.' : 'Toque num X para mandar as luzes.'}),
      el('div', {style: 'display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px'}, prontas.map((c) => {
        const f = fora.has(c.id), cor = f ? 'var(--vermelho)' : 'var(--verde)';
        return el('button', {type: 'button', 'aria-pressed': String(f), title: f ? 'Ficou fora: refazer' : 'Bateu', onclick: () => { f ? fora.delete(c.id) : fora.add(c.id); desenhar(); },
          style: 'min-height:64px;border-radius:12px;border:1px solid ' + cor + ';background:' + (f ? 'var(--vermelho-fundo)' : 'var(--verde-fundo)') + ';color:var(--texto);font:inherit;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;cursor:pointer'},
          el('span', {style: 'display:flex;align-items:center;gap:6px;font-weight:700'}, el('span', {html: f ? I.x : I.certo, style: 'display:inline-flex;color:' + cor}), c.nome),
          el('span', {style: 'font-size:12px;color:#A3ADBF', texto: metros(c.erro_m)}));
      })),
      el('div', {style: 'display:flex;align-items:center;gap:8px;font-size:12px;color:#A3ADBF', texto: 'O número é o erro que a conta espera em cada luz.'}));
    $('rodape').replaceChildren(bt([ic('parar'), 'Devolver a luz'], terminar, {class: 'm-bt m-perigo cresce'}),
      bt([ic('salvar'), 'Guardar'], async () => {
        if (!conferindo) { avisar('Toque num X antes', true); return; }
        if (await pedir('conferir_guardar', {fora: [...fora]})) { avisar(fora.size ? 'Guardado: refaça as marcadas' : 'Guardado: o desenho bate'); await terminar(); }
      }, {class: 'm-bt m-verde cresce'}));
  }

  // -- 4. medidas ------------------------------------------------------------------
  function telaMedidas() {
    $('voltar').href = '#';
    $('tit').replaceChildren(el('h1', {texto: 'Medidas'}), el('span', {texto: 'Com a trena, uma vez só'}));
    $('topo-dir').replaceChildren(el('span', {class: 'm-bt m-ic', role: 'img', html: svg('<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>', 18),
      title: 'O que ainda é estimado acompanha na proporção. Meça antes de calibrar.', 'aria-label': 'O que ainda é estimado acompanha na proporção'}));
    const linha = (m) => {
      const cor = m.medido || medidas[m.id] != null ? 'var(--verde)' : 'var(--ambar)';
      return el('label', {style: 'display:flex;align-items:center;gap:10px;padding:5px 10px;background:var(--area);border:1px solid var(--borda);border-radius:12px'},
        el('span', {'aria-hidden': 'true', style: 'width:12px;height:12px;border-radius:50%;flex:none;box-sizing:border-box;' + (m.medido || medidas[m.id] != null ? 'background:' + cor : 'border:2px dashed ' + cor)}),
        el('span', {style: 'flex:1;font-weight:600', texto: m.nome.replace(/ do (salão|palco)$/, '')}),
        el('input', {type: 'text', inputmode: 'decimal', value: medidas[m.id] != null ? medidas[m.id] : String(m.valor == null ? '' : m.valor).replace('.', ','), 'aria-label': m.nome,
          style: 'width:96px;height:40px;border-radius:8px;border:1px solid var(--borda-forte);background:var(--area-2);color:var(--texto);font:inherit;font-size:17px;font-weight:700;text-align:right;padding:0 10px;box-sizing:border-box',
          onchange: (ev) => { medidas[m.id] = ev.target.value.trim(); }}),
        el('span', {style: 'color:#A3ADBF;width:14px', texto: 'm'}));
    };
    const sec = (t) => el('h2', {style: 'margin:4px 0 0;font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#A3ADBF', texto: t});
    const legenda = el('div', {style: 'display:flex;gap:14px;justify-content:center;font-size:12px;color:#A3ADBF'},
      el('span', {style: 'display:flex;align-items:center;gap:6px'}, el('span', {style: 'width:10px;height:10px;border-radius:50%;background:var(--verde)'}), 'medido'),
      el('span', {style: 'display:flex;align-items:center;gap:6px'}, el('span', {style: 'width:10px;height:10px;border-radius:50%;border:2px dashed var(--ambar);box-sizing:border-box'}), 'estimado'));
    const ms = D.medidas;
    $('corpo').replaceChildren(planta({h: 200}), legenda, sec('Salão'), ...ms.filter((m) => m.id.startsWith('salao')).map(linha),
      sec('Palco'), ...ms.filter((m) => m.id.startsWith('palco')).map(linha));
    $('rodape').replaceChildren(bt([ic('salvar'), 'Salvar medidas'], async () => {
      document.activeElement && document.activeElement.blur();
      const valores = {};
      for (const m of ms) {
        const v = medidas[m.id];
        if (v != null && v !== String(m.valor).replace('.', ',')) valores[m.id] = v;
      }
      if (!Object.keys(valores).length) { avisar('Nada mudou', true); return; }
      const j = await pedir('medidas', {valores});
      if (j) { medidas = {}; avisar(j.ativou ? 'Medidas salvas e em uso' : 'Salvas no rascunho do modelo: ative no Modelo do templo'); vista = 'inicio'; desenhar(); }
    }, {class: 'm-bt m-azul cresce', disabled: !D.pode_mudar}));
  }

  function desenhar() {
    if (!D) return;
    faixa(!D.pode_mudar ? 'Calibre no PC da projeção ou no celular do operador' : D.bloqueio ? D.bloqueio : D.simulacao ? 'Simulação: nada vai para as luzes' : '');
    if ((vista === 'mirar' || vista === 'conferir') && !D.sessao.ativa) vista = 'inicio';
    ({inicio: telaInicio, mirar: telaMirar, conferir: telaConferir, medidas: telaMedidas})[vista]();
  }
  document.head.append(el('style', {texto: '.m-cruz button,.m-seg button{touch-action:manipulation;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}'}));
  $('voltar').innerHTML = I.voltar;
  $('voltar').addEventListener('click', (ev) => {
    if (vista === 'inicio') return;
    ev.preventDefault();
    if (vista === 'medidas') { vista = 'inicio'; desenhar(); } else terminar();
  });
  window.addEventListener('pagehide', () => { if (D && D.sessao.ativa) pedir('terminar', {}, true); });
  setInterval(() => { if (vista === 'inicio') ler(); }, 4000);
  ler();
})();
