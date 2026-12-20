/* Calibracao simples (/calibrar): cada par de cabecas mirado em 3 X no chao
   do palco. A sessao (ponte/calibracao.py) guarda a cena de antes e a devolve
   sozinha; aqui so se escolhe o par, anda com as setas e marca. */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const svg = (p, s) => '<svg width="' + (s || 20) + '" height="' + (s || 20) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + p + '</svg>';
  const I = {voltar: svg('<path d="M15 6l-6 6 6 6"/>'), esq: svg('<path d="M15 6l-6 6 6 6"/>', 22), dir: svg('<path d="M9 6l6 6-6 6"/>', 22), sobe: svg('<path d="M6 15l6-6 6 6"/>', 22),
    desce: svg('<path d="M6 9l6 6 6-6"/>', 22), certo: svg('<path d="M5 12l5 5 9-10"/>', 24), ir: svg('<path d="M9 6l6 6-6 6"/>', 18), refazer: svg('<path d="M4 12a8 8 0 1 0 2.3-5.7M4 4v4h4"/>', 18),
    parar: svg('<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor"/>', 16), mira: svg('<circle cx="12" cy="12" r="7"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>', 18),
    x: svg('<path d="M6 6l12 12M18 6L6 18"/>', 18)};
  const ORDEM = [['centro', 'Centro', 'do centro'], ['esquerda', 'Canto esq.', 'do canto esquerdo'], ['direita', 'Canto dir.', 'do canto direito']];
  const PASSOS = [['fino', 'Fino', 1], ['medio', 'Médio', 3], ['rapido', 'Rápido', 10]];
  const CHAO = {fundo: 66, frente: 206, esq: [68, 24], dir: [290, 334]};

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

  let D = null, ok = false, unidade = null, passo = 'medio', seq = 0, batida = null;

  let avisoTimer = null;
  function avisar(texto, erro) {
    const a = $('aviso'); a.textContent = texto; a.className = 'm-aviso' + (erro ? ' erro' : ''); a.hidden = false;
    clearTimeout(avisoTimer); avisoTimer = setTimeout(() => { a.hidden = true; }, erro ? 5000 : 2200);
  }
  async function pedir(acao, corpo, quieto) {
    try {
      const r = await fetch('/api/marcas-palco/' + acao, {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Ponte-Operador': '1'}, body: JSON.stringify(corpo || {}), keepalive: acao === 'terminar'});
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { if (!quieto) avisar(j.erro || 'não deu certo', true); return null; }
      D = j; return j;
    } catch (e) { if (!quieto) avisar('Sem contato com a Ponte', true); return null; }
  }
  async function ler() {
    try {
      const r = await fetch('/api/marcas-palco', {cache: 'no-store'}), j = await r.json();
      if (!r.ok) { faixa(j.nao_autorizado ? 'Este aparelho não está pareado. <a href="/parear">Parear</a>' : (j.erro || 'Sem acesso')); return; }
      D = j;
      if (!D.sessao.ativa && unidade) { unidade = null; avisar(D.sessao.ultimo_motivo ? 'Calibração fechada: ' + D.sessao.ultimo_motivo : 'Calibração fechada', true); }
      desenhar();
    } catch (e) { faixa('Sem contato com a Ponte'); }
  }
  function faixa(html) { $('faixa').innerHTML = html || ''; $('faixa').hidden = !html; }
  const barras = (u, agora) => el('span', {class: 'm-barras', 'aria-hidden': 'true'}, ORDEM.map(([k], i) => el('i', {class: u.marcas.includes(k) ? 'ok' : i === agora ? 'agora' : ''})));
  const proxima = (u) => ORDEM.findIndex(([k]) => !u.marcas.includes(k));

  function telaInicio() {
    $('voltar').href = '/movimentos';
    $('tit').replaceChildren(el('h1', {texto: 'Calibrar'}), el('span', {texto: '3 marcas por cabeça'}));
    $('topo-dir').replaceChildren(el('a', {class: 'm-bt', href: '/calibrar/avancado', style: 'font-size:13px;min-height:36px', texto: 'Avançado'}));
    const pode = D.pode_mudar && !D.bloqueio;
    const linhas = D.unidades.map((u) => {
      const n = u.marcas.length;
      return el('div', {class: 'm-par'}, el('span', {class: 'nome', style: u.calibrada ? 'color:var(--verde)' : null, texto: u.nome}),
        el('span', {style: 'flex:1;display:flex;flex-direction:column;gap:6px'}, el('b', {texto: 'Cabeça ' + u.nome}),
          el('span', {style: 'display:flex;align-items:center;gap:8px'}, barras(u, -1), el('span', {style: 'font-size:12px;color:' + (u.calibrada ? 'var(--verde)' : n ? '#8FB0FF' : '#A3ADBF'), texto: u.calibrada ? 'Pronto' : n ? n + ' de 3' : 'Falta'}))),
        bt(ic(u.calibrada ? 'refazer' : 'ir'), () => comecar(u), {class: 'm-bt m-ic', disabled: !ok || !pode, title: u.calibrada ? 'Refazer' : 'Calibrar', 'aria-label': (u.calibrada ? 'Refazer ' : 'Calibrar ') + u.nome,
          style: !u.calibrada && n ? 'border-color:var(--azul);background:var(--azul-fundo)' : null}));
    });
    const caixa = el('button', {type: 'button', class: 'm-confirma', role: 'checkbox', 'aria-checked': String(ok), disabled: !pode, onclick: () => { ok = !ok; desenhar(); }},
      el('span', {class: 'm-caixa', html: ok ? svg('<path d="M5 12l5 5 9-10"/>', 16) : ''}),
      el('span', {style: 'display:flex;flex-direction:column;gap:2px'}, el('b', {texto: 'Salão vazio e fora do culto'}), el('span', {style: 'font-size:12px;color:#A3ADBF', texto: 'Só este aparelho manda na luz'})));
    $('corpo').replaceChildren(caixa, ...linhas,
      el('div', {class: 'm-par'}, el('span', {class: 'nome', style: 'color:var(--ambar)', texto: 'Beam'}), el('span', {style: 'flex:1;display:flex;flex-direction:column;gap:2px'}, el('b', {texto: 'Beam'}),
        el('span', {style: 'font-size:12px;color:#A3ADBF', texto: 'Usa zonas escuras'})), el('a', {class: 'm-bt m-ic', href: '/beam#zonas', title: 'Zonas escuras', 'aria-label': 'Zonas escuras do beam', html: I.ir})));
    const primeiro = D.unidades.find((u) => !u.calibrada);
    $('rodape').replaceChildren(bt([ic('mira'), primeiro ? 'Começar pela ' + primeiro.nome : 'Tudo calibrado'], () => primeiro && comecar(primeiro),
      {class: 'm-bt m-azul cresce', disabled: !ok || !pode || !primeiro}));
  }

  async function comecar(u) {
    if (!D.sessao.ativa && !await pedir('iniciar', {confirmado: ok})) return;
    if (u.calibrada && !await pedir('apagar', {unidade: u.id})) return;
    unidade = u.id; ligarBatida(); desenhar();
    pedir('acender', {unidade: u.id});      // so este par aceso, em branco: da para ver o feixe
  }
  function ligarBatida() { if (!batida) batida = setInterval(() => pedir('batimento', {}, true), 5000); }
  async function terminar() {
    clearInterval(batida); batida = null; unidade = null;
    await pedir('terminar'); avisar('Luz de antes devolvida'); desenhar();
  }

  function palco(u, agora) {
    const pt = (x, y) => { const e = CHAO.esq[0] + (CHAO.esq[1] - CHAO.esq[0]) * y, d = CHAO.dir[0] + (CHAO.dir[1] - CHAO.dir[0]) * y; return [e + (d - e) * x, CHAO.fundo + (CHAO.frente - CHAO.fundo) * y]; };
    let h = '<rect width="358" height="220" fill="#10151F"/><rect x="114" y="18" width="130" height="36" rx="3" fill="#161D2A" stroke="#33405A"/><polygon points="24,206 334,206 290,66 68,66" fill="#141B27" stroke="#33405A"/>';
    ORDEM.forEach(([k, nome], i) => {
      const [X, Y] = pt(...D.marcas[k]), cor = u.marcas.includes(k) ? '#2FD180' : i === agora ? '#FFB224' : '#5D677A';
      h += '<path d="M' + (X - 7) + ' ' + (Y - 5) + 'L' + (X + 7) + ' ' + (Y + 5) + 'M' + (X + 7) + ' ' + (Y - 5) + 'L' + (X - 7) + ' ' + (Y + 5) + '" stroke="' + cor + '" stroke-width="3" stroke-linecap="round"/>' +
        '<text x="' + X + '" y="' + (Y - 12) + '" fill="' + cor + '" font-size="11" font-weight="600" text-anchor="middle">' + nome + '</text>';
    });
    return el('div', {html: '<svg viewBox="0 0 358 220" class="m-palco" style="cursor:default" role="img" aria-label="Palco com as três marcas no chão">' + h + '</svg>'});
  }
  // Setas (19/12/2026): um pedido por vez. O que se toca enquanto um pedido
  // anda soma e vai no proximo (ate 10 por eixo, o maximo da sessao). Segurar
  // a seta repete. No celular, toque rapido nao vira zoom.
  let falta = {p: 0, t: 0}, andando = false, repetir = null;
  // A seta segue o que a pessoa VE (19/12/2026: "movendo pra cima ele vai pro
  // lado"). Cada cabeca guarda neste aparelho quantas vezes girou e se espelha.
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
    await pedir('mover', {unidade, dpan: p, dtilt: t, id_comando: Date.now().toString(36) + '-' + (++seq)});
    andando = false;
    enviar();
  }
  function soltar() { clearInterval(repetir); clearTimeout(repetir); repetir = null; }
  function seta(icone, rotulo, dp, dt) {
    return el('button', {type: 'button', 'aria-label': rotulo, title: rotulo, html: I[icone], class: 'm-seta',
      onpointerdown: (ev) => { ev.preventDefault(); soltar(); andar(dp, dt); repetir = setTimeout(() => { repetir = setInterval(() => { if (!andando) andar(dp, dt); }, 140); }, 380); },
      onpointerup: soltar, onpointerleave: soltar, onpointercancel: soltar, oncontextmenu: (ev) => ev.preventDefault(),
      onclick: (ev) => { if (ev.detail === 0) andar(dp, dt); }});     // teclado (Enter/Espaco)
  }
  async function desmarcar(u, k) {
    if (await pedir('desmarcar', {unidade: u.id, marca: k})) { avisar('Marca apagada: mire de novo'); desenhar(); }
  }
  async function marcar(u, k) {
    while (andando || falta.p || falta.t) await new Promise((r) => setTimeout(r, 30));     // marca onde o feixe PAROU
    const j = await pedir('marcar', {unidade: u.id, marca: k});
    if (!j) return;
    const nova = D.unidades.find((x) => x.id === u.id);
    if (nova.calibrada) { avisar(u.nome + ' pronta'); unidade = null; }
    desenhar();
  }
  function telaMirar() {
    const u = D.unidades.find((x) => x.id === unidade), agora = proxima(u);
    $('voltar').href = '#';
    $('tit').replaceChildren(el('h1', {texto: 'Cabeça ' + u.nome}), el('span', {texto: 'Marca ' + Math.min(agora + 1, 3) + ' de 3'}));
    $('topo-dir').replaceChildren(barras(u, agora));
    const k = ORDEM[agora];
    $('corpo').replaceChildren(palco(u, agora),
      el('p', {class: 'm-instrucao'}, el('span', {html: I.x, style: 'display:inline-flex;color:var(--ambar)'}), 'Leve o feixe até o X ' + k[2]),
      el('div', {class: 'm-cruz'}, el('span'), seta('sobe', 'Inclinar para um lado', 0, -1), el('span'),
        seta('esq', 'Girar para um lado', -1, 0), el('button', {type: 'button', class: 'ok', 'aria-label': 'Está no X', title: 'Está no X', html: I.certo, onclick: () => marcar(u, k[0])}), seta('dir', 'Girar para o outro', 1, 0),
        el('span'), seta('desce', 'Inclinar para o outro', 0, 1), el('span')),
      el('div', {class: 'm-seg', role: 'radiogroup', 'aria-label': 'Tamanho do passo', style: 'max-width:240px;margin:0 auto;width:100%'},
        PASSOS.map(([id, n]) => el('button', {type: 'button', role: 'radio', 'aria-checked': String(passo === id), texto: n, onclick: () => { passo = id; desenhar(); }}))),
      el('div', {class: 'm-refazer'}, el('span', {texto: 'A seta vai para o lado errado?'}),
        bt('Girar setas', () => { const s = setas(u.id); s.r = (s.r + 1) % 4; guardarSetas(u.id, s); avisar('Setas giradas: teste ▲ de novo'); }, {class: 'm-bt', style: 'font-size:13px;min-height:36px'}),
        bt('Inverter lados', () => { const s = setas(u.id); s.m = !s.m; guardarSetas(u.id, s); avisar('Esquerda e direita trocadas'); }, {class: 'm-bt', style: 'font-size:13px;min-height:36px'})),
      u.marcas.length ? el('div', {class: 'm-refazer'}, el('span', {texto: 'Marcou sem querer?'}),
        ORDEM.filter(([m]) => u.marcas.includes(m)).map(([m, nome]) => bt([ic('refazer'), 'Refazer ' + nome], () => desmarcar(u, m), {class: 'm-bt', style: 'font-size:13px;min-height:36px'}))) : null);
    $('rodape').replaceChildren(bt([ic('parar'), 'Parar e devolver a luz'], terminar, {class: 'm-bt m-perigo cresce'}));
  }

  function desenhar() {
    if (!D) return;
    faixa(!D.pode_mudar ? 'Calibre no PC da projeção ou no celular do operador' : D.bloqueio ? D.bloqueio : D.simulacao ? 'Simulação: nada vai para as luzes' : '');
    (unidade && D.sessao.ativa ? telaMirar : telaInicio)();
  }
  document.head.append(el('style', {texto: '.m-cruz button,.m-seg button{touch-action:manipulation;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}' +
    '.m-refazer{display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:center;font-size:13px;color:#A3ADBF;margin-top:6px}'}));
  $('voltar').innerHTML = I.voltar;
  $('voltar').addEventListener('click', (ev) => { if (unidade) { ev.preventDefault(); unidade = null; desenhar(); } });
  window.addEventListener('pagehide', () => { if (D && D.sessao.ativa) pedir('terminar', {}, true); });
  setInterval(() => { if (!unidade) ler(); }, 4000);
  ler();
})();
