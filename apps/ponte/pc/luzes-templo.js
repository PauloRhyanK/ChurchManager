/* Luzes do templo (/luzes-templo): operar as luzes do Smart Life (Tuya) por
   cena, por grupo e luz por luz. Grupos, cenas e a ligacao se configuram em
   /luzes-templo/configurar. Quem fala com a Tuya e a Ponte (ponte/luzes_templo.py);
   esta tela so pede e mostra. Texto que vem do servidor entra sempre por textContent. */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const svg = (p, s) => '<svg width="' + (s || 20) + '" height="' + (s || 20) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + p + '</svg>';
  const I = {   // so desenhos fixos, escritos aqui
    voltar: svg('<path d="M15 5l-7 7 7 7"/>', 22),
    engrenagem: svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>', 22),
    seta: svg('<path d="M9 6l6 6-6 6"/>'),
    alerta: svg('<path d="M12 3l10 18H2z"/><path d="M12 10v5"/><path d="M12 18h.01"/>', 14)};

  function el(tag, props, ...filhos) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k === 'icone') e.insertAdjacentHTML('afterbegin', v);   // so as constantes de I
      else if (k === 'texto') e.textContent = v;
      else e.setAttribute(k, v === true ? '' : v);
    }
    e.append(...filhos.flat().filter((f) => f != null && f !== false));
    return e;
  }

  let D = null;              // ultimo retrato de GET /api/luzes-templo
  let ocupado = false;       // um comando em curso
  let seq = 0;               // leituras fora de ordem nao passam por cima
  const abertos = new Set(); // grupos com as luzes abertas

  // -- avisos ------------------------------------------------------------------------
  let avisoTimer = null;
  function avisar(texto, erro) {
    const a = $('aviso'); a.textContent = texto; a.className = 't-aviso' + (erro ? ' erro' : ''); a.hidden = false;
    clearTimeout(avisoTimer); avisoTimer = setTimeout(() => { a.hidden = true; }, erro ? 6000 : 2200);
  }
  function faixa(texto, link) {
    const f = $('faixa');
    if (!texto) { f.hidden = true; f.replaceChildren(); return; }
    f.replaceChildren(texto);
    if (link) f.append(' ', el('a', {href: link[0], texto: link[1]}));
    f.hidden = false;
  }
  function mensagemDeErro(r, j) {
    if (j && j.nao_autorizado) return 'Este aparelho não está pareado.';
    if (j && typeof j.erro === 'string' && j.erro) return j.erro;
    if (r.status === 401) return 'Este aparelho não está pareado.';
    if (r.status === 403) return 'Este aparelho não pode fazer isto.';
    if (r.status === 404) return 'A Ponte neste PC ainda não tem isto. Atualize a Ponte.';
    return 'Não deu certo (erro ' + r.status + ').';
  }
  async function pedir(url, corpo) {   // {ok, j, erro}; nunca levanta
    try {
      const r = await fetch(url, corpo === undefined ? {cache: 'no-store'}
        : {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Ponte-Operador': '1'}, body: JSON.stringify(corpo)});
      const j = await r.json().catch(() => ({}));
      if (!r.ok) return {ok: false, j, naoPareado: !!(j && j.nao_autorizado) || r.status === 401, erro: mensagemDeErro(r, j)};
      return {ok: true, j};
    } catch (e) { return {ok: false, erro: 'Sem contato com a Ponte.'}; }
  }

  // -- leitura -----------------------------------------------------------------------
  async function ler() {
    const n = ++seq;
    const r = await pedir('/api/luzes-templo');
    if (n !== seq) return;
    if (!r.ok) {
      if (r.naoPareado) faixa('Este aparelho não está pareado.', ['/parear', 'Parear']); else faixa(r.erro);
      if (!D) $('resumo').textContent = '';
      return;
    }
    faixa('');
    D = r.j;
    desenhar();
  }
  const luzes = () => (D && Array.isArray(D.luzes) ? D.luzes : []);
  const grupos = () => (D && Array.isArray(D.grupos) ? D.grupos : []);
  const cenas = () => (D && Array.isArray(D.cenas) ? D.cenas : []);
  const luz = (id) => luzes().find((l) => String(l.id) === id);
  // offline: nao respondeu, sem conexao ou sem estado lido
  const offline = (l) => !l || l.online === false || !!l.erro || typeof l.ligada !== 'boolean';
  const nomeDe = (l) => l.nome || String(l.id);

  // -- desenho -----------------------------------------------------------------------
  function desenhar() {
    const ativo = document.activeElement;
    const foco = ativo && ativo.dataset ? ativo.dataset.foco : null;
    desenharResumo();
    desenharCenas();
    desenharGrupos();
    if (foco) { const alvo = document.querySelector('[data-foco="' + CSS.escape(foco) + '"]'); if (alvo) alvo.focus(); }
  }
  function desenharResumo() {
    const ls = luzes(), acesas = ls.filter((l) => l.ligada === true).length;
    const valendo = cenas().find((c) => c.id === D.cena_valendo);
    let t = ls.length ? acesas + ' de ' + ls.length + ' acesas' : 'Nenhuma luz ligada à Ponte';
    if (valendo) t += ' · cena ' + valendo.nome;
    if (D.driver === 'simulado') t += ' · simulado';
    $('resumo').textContent = t;
  }
  function desenharCenas() {
    const lista = cenas(), sec = $('sec-cenas');
    sec.hidden = !luzes().length;
    $('criar-cenas').hidden = !!lista.length;
    if (lista.length) {
      $('cenas').replaceChildren(...lista.map((c) => {
        const vale = c.id === D.cena_valendo;
        return el('button', {type: 'button', class: 't-cena' + (vale ? ' valendo' : ''), 'data-foco': 'cena:' + c.id, disabled: ocupado,
          title: descreverCena(c) + (vale ? ' (valendo agora)' : ''), 'aria-pressed': vale ? 'true' : 'false',
          onclick: (ev) => comando(ev.currentTarget, () => aplicarCena(c))},
        el('span', {texto: c.nome}), vale ? el('small', {texto: 'valendo'}) : null);
      }));
    } else {
      // Sem cenas: so os dois atalhos de sempre.
      const todas = (ligar) => { const e = {}; luzes().forEach((l) => { e[String(l.id)] = ligar; }); return e; };
      const tudo = (ligar) => luzes().length && luzes().every((l) => l.ligada === ligar);
      $('cenas').replaceChildren(
        el('button', {type: 'button', class: 't-cena' + (tudo(true) ? ' valendo' : ''), 'data-foco': 'cena:_acesa', disabled: ocupado, title: 'Acender todas as luzes',
          onclick: (ev) => comando(ev.currentTarget, () => aplicar(todas(true), 'Tudo aceso'))}, el('span', {texto: 'Tudo aceso'})),
        el('button', {type: 'button', class: 't-cena' + (tudo(false) ? ' valendo' : ''), 'data-foco': 'cena:_apagada', disabled: ocupado, title: 'Apagar todas as luzes',
          onclick: (ev) => comando(ev.currentTarget, () => aplicar(todas(false), 'Tudo apagado'))}, el('span', {texto: 'Tudo apagado'})));
    }
  }
  function descreverCena(c) {
    const nomes = {};
    grupos().forEach((g) => { nomes[g.id] = g.nome; });
    const m = c.grupos || {};
    return Object.keys(m).map((k) => {   // "Amarelas acendem · Altar apaga"
      const nome = nomes[k] || k, plural = /s$/i.test(String(nome).trim());
      return nome + ' ' + (m[k] ? (plural ? 'acendem' : 'acende') : (plural ? 'apagam' : 'apaga'));
    }).join(' · ');
  }
  function desenharGrupos() {
    const ls = luzes(), gs = grupos(), sec = $('sec-grupos');
    $('vazio').hidden = !!ls.length;
    $('vazio').textContent = 'Nenhuma luz ligada à Ponte. Toque na engrenagem para ligar ao Smart Life.';
    sec.hidden = !ls.length;
    if (!ls.length) return;
    const ids = new Set(ls.map((l) => String(l.id)));
    const usadas = new Set();
    const cartoes = [];
    for (const g of gs) {
      const membros = (g.luzes || []).filter((i) => ids.has(String(i)));
      membros.forEach((i) => usadas.add(String(i)));
      if (membros.length) cartoes.push(cartaoGrupo('g:' + g.id, g.nome, membros));
    }
    const soltas = ls.map((l) => String(l.id)).filter((i) => !usadas.has(i));
    $('criar-grupos').hidden = !!gs.length;
    if (!gs.length) {
      // Sem grupos: as luzes soltas, uma por uma.
      $('tit-grupos').textContent = 'Luzes';
      $('grupos').replaceChildren(el('div', {class: 't-soltas'}, ...soltas.map(botaoLuz)));
      return;
    }
    $('tit-grupos').textContent = 'Grupos';
    if (soltas.length) cartoes.push(cartaoGrupo('outras', 'Outras', soltas));
    $('grupos').replaceChildren(...cartoes);
  }
  function cartaoGrupo(chave, nome, membros) {
    const ls = membros.map(luz).filter(Boolean);
    const vivas = ls.filter((l) => !offline(l));
    const acesas = ls.filter((l) => l.ligada === true).length;
    const mudos = ls.filter(offline);
    const todas = ls.length > 0 && acesas === ls.length;
    let sit;
    if (ls.length === 1) sit = acesas ? 'acesa' : 'apagada';
    else sit = todas ? 'todas acesas' : acesas ? acesas + ' de ' + ls.length + ' acesas' : 'apagadas';
    const aberto = abertos.has(chave);
    const idLista = 'lista-' + chave.replace(/[^a-z0-9_-]/gi, '_');
    // Toque no interruptor: tudo aceso apaga; qualquer outra coisa acende.
    const ligar = !(vivas.length && vivas.every((l) => l.ligada === true));
    const interruptor = el('button', {type: 'button', role: 'switch', class: 't-switch' + (acesas && !todas ? ' meio' : ''), 'aria-checked': todas ? 'true' : 'false',
      'aria-label': nome + ': ' + sit, title: (ligar ? 'Acender ' : 'Apagar ') + nome, 'data-foco': 'sw:' + chave, disabled: ocupado || !vivas.length,
      onclick: (ev) => {
        const estado = {};
        vivas.forEach((l) => { estado[String(l.id)] = ligar; });
        comando(ev.currentTarget, () => aplicar(estado, nome + (ligar ? ' acesas' : ' apagadas')));
      }});
    const seta = el('button', {type: 'button', class: 't-seta', icone: I.seta, 'aria-expanded': aberto ? 'true' : 'false', 'aria-controls': idLista,
      title: aberto ? 'Fechar as luzes' : 'Ver as luzes, uma por uma', 'aria-label': (aberto ? 'Fechar ' : 'Abrir ') + nome, 'data-foco': 'seta:' + chave,
      onclick: () => { if (abertos.has(chave)) abertos.delete(chave); else abertos.add(chave); desenhar(); }});
    const aviso = mudos.length ? el('span', {class: 't-alerta', icone: I.alerta, title: mudos.map((l) => nomeDe(l) + ': ' + (l.erro || 'sem resposta')).join(' · '),
      texto: mudos.length === 1 ? '1 sem resposta' : mudos.length + ' sem resposta'}) : null;
    return el('article', {class: 't-grupo' + (acesas ? ' acesa' : '')},
      el('div', {class: 't-g-cab'}, seta, el('div', {class: 't-g-tit'}, el('b', {texto: nome, title: nome}), el('span', {}, sit, aviso)), interruptor),
      el('div', {class: 't-g-luzes', id: idLista, hidden: !aberto}, ...membros.map(botaoLuz)));
  }
  function botaoLuz(id) {
    const l = luz(id);
    if (!l) return null;
    const off = offline(l), acesa = l.ligada === true;
    return el('button', {type: 'button', class: 't-luz' + (off ? ' offline' : acesa ? ' acesa' : ''), 'data-foco': 'luz:' + id,
      'aria-pressed': off ? null : (acesa ? 'true' : 'false'), disabled: ocupado || off,
      title: off ? nomeDe(l) + ': ' + (l.erro || 'sem resposta') : nomeDe(l) + ': toque para ' + (acesa ? 'apagar' : 'acender'),
      onclick: (ev) => comando(ev.currentTarget, () => aplicar({[id]: !acesa}, nomeDe(l) + (acesa ? ' apagada' : ' acesa')))},
    el('span', {class: 't-bola'}), el('span', {class: 't-id', texto: id}), el('b', {texto: nomeDe(l)}),
    el('small', {texto: off ? 'offline' : acesa ? 'acesa' : 'apagada'}));
  }

  // -- comandos ----------------------------------------------------------------------
  async function comando(botao, fazer) {
    if (ocupado) return;
    ocupado = true; botao.setAttribute('aria-busy', 'true'); desenhar();
    try { await fazer(); } finally { ocupado = false; }
    await ler();
  }
  function falhasDe(r, ids) {
    const ruins = [];
    for (const id of ids) {
      const x = r && typeof r === 'object' ? r[id] : null;
      if (x && x.ok === false) ruins.push((luz(id) ? nomeDe(luz(id)) : id) + (x.detalhe ? ' (' + x.detalhe + ')' : ''));
    }
    return ruins;
  }
  async function aplicar(estado, rotulo) {
    const ids = Object.keys(estado);
    if (!ids.length) { avisar('Nenhuma luz respondendo.', true); return; }
    const r = await pedir('/api/luzes-templo/aplicar', {luzes: estado});
    if (!r.ok) { avisar(r.erro, true); return; }
    const ruins = falhasDe(r.j, ids);
    if (ruins.length) avisar('Não respondeu: ' + ruins.join(', '), true); else avisar(rotulo);
  }
  async function aplicarCena(c) {
    const r = await pedir('/api/luzes-templo/cena', {cena: c.id});
    if (!r.ok) { avisar(r.erro, true); return; }
    const ruins = falhasDe(r.j.luzes, Object.keys(r.j.luzes || {}));
    if (ruins.length) avisar('Não respondeu: ' + ruins.join(', '), true); else avisar('Cena ' + (r.j.nome || c.nome));
  }

  // -- partida -----------------------------------------------------------------------
  $('voltar').insertAdjacentHTML('afterbegin', I.voltar);
  $('configurar').insertAdjacentHTML('afterbegin', I.engrenagem);
  ler();
  setInterval(() => { if (!document.hidden && !ocupado) ler(); }, 5000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) ler(); });
})();
