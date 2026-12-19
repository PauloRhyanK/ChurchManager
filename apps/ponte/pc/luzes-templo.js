/* Luzes do templo (/luzes-templo): liga/desliga das 8 luzes (Smart Life / Tuya).
   Quem fala com a Tuya e a Ponte (ponte/luzes_templo.py); esta tela so pede e mostra.
   Texto que vem do servidor entra sempre por textContent. */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const svg = (p, s) => '<svg width="' + (s || 20) + '" height="' + (s || 20) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + p + '</svg>';
  const I = {   // so desenhos fixos, escritos aqui
    voltar: svg('<path d="M15 5l-7 7 7 7"/>'),
    liga: svg('<path d="M12 3v8"/><path d="M6.4 6.6a8 8 0 1 0 11.2 0"/>'),
    desliga: svg('<circle cx="12" cy="12" r="8"/><path d="M8 12h8"/>'),
    teste: svg('<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>'),
    todas: svg('<circle cx="6" cy="12" r="2.5"/><circle cx="12" cy="12" r="2.5"/><circle cx="18" cy="12" r="2.5"/>', 22),
    nenhuma: svg('<circle cx="6" cy="12" r="2.5" stroke-dasharray="2 2.5"/><circle cx="12" cy="12" r="2.5" stroke-dasharray="2 2.5"/><circle cx="18" cy="12" r="2.5" stroke-dasharray="2 2.5"/>', 22),
    meia: svg('<circle cx="6" cy="12" r="2.5" fill="currentColor"/><circle cx="12" cy="12" r="2.5" stroke-dasharray="2 2.5"/><circle cx="18" cy="12" r="2.5" fill="currentColor"/>', 22),
    penumbra: svg('<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>', 22),
    nuvem: svg('<path d="M7 18a4 4 0 0 1-.6-8A6 6 0 0 1 18 9.5 4.3 4.3 0 0 1 17.5 18z"/>'),
    lupa: svg('<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>'),
    salvar: svg('<path d="M5 13l4 4L19 7"/>')};
  const espera = (ms) => new Promise((r) => setTimeout(r, ms));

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
  const icone = (html) => el('span', {icone: html, style: 'display:inline-flex'});

  let D = null;              // ultimo retrato de GET /api/luzes-templo
  let ocupado = false;       // um pedido de comando em curso
  let seq = 0;               // leituras fora de ordem nao passam por cima
  let achados = [];          // dispositivos da conta, de "Procurar luzes"
  let cartoes = {};          // id -> {raiz, nome, sit, ligar, desligar, testar}
  let chaveIds = '';
  let configPronta = false;

  // -- avisos e erros ----------------------------------------------------------------
  let avisoTimer = null;
  function avisar(texto, erro) {
    const a = $('aviso'); a.textContent = texto; a.className = 'l-aviso' + (erro ? ' erro' : ''); a.hidden = false;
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
    if (r.status === 403) return 'Só o PC da projeção pode fazer isto.';
    if (r.status === 404) return 'A Ponte neste PC ainda não tem as luzes do templo. Atualize a Ponte.';
    return 'Não deu certo (erro ' + r.status + ').';
  }
  // Devolve {ok, j, erro}; nunca levanta.
  async function pedir(url, corpo) {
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
      return;
    }
    faixa('');
    D = r.j;
    desenhar();
  }
  const luzes = () => (D && Array.isArray(D.luzes) ? D.luzes : []);
  function situacao(l) {
    if (!l.configurada) return ['aconfigurar', 'A configurar'];
    if (l.ligada === true) return ['ligada', 'Ligada'];
    if (l.ligada === false && l.online !== false) return ['desligada', 'Desligada'];
    return ['semresp', 'Sem resposta'];
  }
  function montarCartoes() {
    const ids = luzes().map((l) => String(l.id));
    const chave = ids.join('|');
    if (chave === chaveIds) return;
    chaveIds = chave; cartoes = {};
    const cs = luzes().map((l) => {
      const id = String(l.id);
      const nome = el('span', {class: 'l-nome'}), sit = el('span');
      const ligar = el('button', {type: 'button', class: 'l-bt', title: 'Ligar ' + id, onclick: () => comando(ligar, () => ligarUma(id, true))}, icone(I.liga), 'Ligar');
      const desligar = el('button', {type: 'button', class: 'l-bt', title: 'Desligar ' + id, onclick: () => comando(desligar, () => ligarUma(id, false))}, icone(I.desliga), 'Desligar');
      const testar = el('button', {type: 'button', class: 'l-bt l-ic', title: 'Testar: inverte esta luz', 'aria-label': 'Testar ' + id, onclick: () => comando(testar, () => testarUma(id))}, icone(I.teste));
      const raiz = el('article', {class: 'l-card'},
        el('div', {class: 'l-cab'}, el('span', {class: 'l-id', texto: id}), nome),
        el('div', {class: 'l-sit', role: 'status'}, el('span', {class: 'l-bola'}), sit),
        el('div', {class: 'l-acoes'}, ligar, desligar, testar));
      cartoes[id] = {raiz, nome, sit, ligar, desligar, testar};
      return raiz;
    });
    $('grade').replaceChildren(...cs);
    if (configPronta) desenharMapa();   // so quando mudam as luzes: nao atropela o que a pessoa esta escolhendo
  }
  function desenhar() {
    montarCartoes();
    let acesas = 0, conf = 0;
    for (const l of luzes()) {
      const c = cartoes[String(l.id)], [classe, texto] = situacao(l);
      if (!c) continue;
      c.raiz.className = 'l-card ' + classe;
      c.nome.textContent = l.nome || String(l.id);
      c.nome.title = l.nome || String(l.id);
      c.sit.textContent = texto;
      c.sit.parentElement.title = l.erro || texto;
      if (l.configurada) conf++;
      if (l.ligada === true) acesas++;
    }
    $('resumo').textContent = !D.configurado || !conf ? 'Nenhuma luz configurada' : conf + (conf === 1 ? ' luz configurada' : ' luzes configuradas');
    const chip = $('chip');
    chip.hidden = !conf; chip.textContent = acesas + ' de ' + luzes().length + ' acesas'; chip.className = 'l-chip' + (acesas ? ' aceso' : '');
    if (D.driver === 'simulado') $('resumo').textContent += ' · simulado';
    atualizarBotoes();
    const pode = D.local === undefined ? ['localhost', '127.0.0.1', '[::1]', '::1'].includes(location.hostname) : !!D.local;
    $('conf').hidden = !pode;
    if (pode && !configPronta) { configPronta = true; preencherConfig(); }
  }
  function atualizarBotoes() {
    for (const l of luzes()) {
      const c = cartoes[String(l.id)];
      if (!c) continue;
      const sem = !l.configurada;
      c.ligar.disabled = c.desligar.disabled = c.testar.disabled = ocupado || sem;
    }
    for (const b of document.querySelectorAll('#atalhos .l-bt')) b.disabled = ocupado || !luzes().some((l) => l.configurada);
    $('bt-procurar').disabled = $('bt-salvar').disabled = ocupado;
  }

  // -- comandos ----------------------------------------------------------------------
  // Bloqueia tudo enquanto o pedido esta em curso; depois le o estado de novo.
  async function comando(botao, fazer) {
    if (ocupado) return;
    ocupado = true; botao.setAttribute('aria-busy', 'true'); atualizarBotoes();
    try { await fazer(); } finally {
      ocupado = false; botao.removeAttribute('aria-busy'); atualizarBotoes();
    }
    await ler();
  }
  function falhasDe(j, ids) {
    const r = (j && (j.resultado || j.resultados)) || j || {};
    const ruins = [];
    for (const id of ids) {
      const x = r && typeof r === 'object' ? r[id] : null;
      if (x && x.ok === false) ruins.push(id + (x.detalhe ? ' (' + x.detalhe + ')' : ''));
    }
    return ruins;
  }
  async function aplicar(estado, rotulo) {
    const ids = Object.keys(estado);
    if (!ids.length) { avisar('Nenhuma luz configurada.', true); return; }
    const r = await pedir('/api/luzes-templo/aplicar', {luzes: estado});
    if (!r.ok) { avisar(r.erro, true); return; }
    const ruins = falhasDe(r.j, ids);
    if (ruins.length) avisar('Não respondeu: ' + ruins.join(', '), true); else avisar(rotulo);
  }
  const ligarUma = (id, ligada) => aplicar({[id]: ligada}, id + (ligada ? ' ligada' : ' desligada'));
  async function testarUma(id) {
    const l = luzes().find((x) => String(x.id) === id);
    const r = await pedir('/api/luzes-templo/' + encodeURIComponent(id) + '/testar', {ligada: !(l && l.ligada === true)});
    if (!r.ok) { avisar(r.erro, true); return; }
    if (r.j && r.j.ok === false) avisar(r.j.detalhe || r.j.erro || 'A luz não respondeu.', true); else avisar('Teste em ' + id);
  }
  const ATALHOS = [
    ['todas', 'Todas ligadas', 'Ligar todas as luzes', (i) => true],
    ['nenhuma', 'Todas desligadas', 'Desligar todas as luzes', (i) => false],
    ['meia', 'Meia', 'Metade: só as de índice par (1ª, 3ª, 5ª…)', (i) => i % 2 === 0],
    ['penumbra', 'Penumbra', 'Só as duas primeiras ligadas', (i) => i < 2]];
  function montarAtalhos() {
    $('atalhos').replaceChildren(...ATALHOS.map(([ic, nome, dica, regra]) => {
      const b = el('button', {type: 'button', class: 'l-bt', title: dica, 'aria-label': dica, disabled: true,
        onclick: () => comando(b, () => {
          const estado = {};
          luzes().forEach((l, i) => { if (l.configurada) estado[String(l.id)] = regra(i); });
          return aplicar(estado, nome);
        })}, icone(I[ic]), el('span', {texto: nome}));
      return b;
    }));
  }

  // -- Conectar ao Smart Life (so no PC da projeção) ----------------------------------
  const cfgTuya = () => (D && D.config && D.config.tuya) || {};
  const temSegredo = () => !!(D && D.config && (D.config.tem_segredo || cfgTuya().tem_segredo));
  function dispositivoDe(id) {
    const lista = (D && D.config && Array.isArray(D.config.luzes)) ? D.config.luzes : [];
    const c = lista.find((x) => String(x.id) === id);
    return c ? String(c.device_id || '') : '';
  }
  function preencherConfig() {
    const t = cfgTuya(), cfg = (D && D.config) || {};
    $('f-regiao').value = ['us', 'eu', 'cn', 'in'].includes(t.regiao || cfg.regiao) ? (t.regiao || cfg.regiao) : 'us';
    $('f-id').value = t.client_id || cfg.client_id || '';
    $('f-uid').value = t.uid || cfg.uid || '';
    $('f-segredo').value = '';
    $('f-segredo').placeholder = temSegredo() ? 'já salvo (deixe em branco para manter)' : '';
    desenharMapa(true);
  }
  // linhas T1..T8: nome + dispositivo. "forcar" refaz do que esta salvo; senao guarda o que foi escolhido.
  function desenharMapa(forcar) {
    const atual = {};
    if (!forcar) for (const l of luzes()) { const id = String(l.id), c = $('mapa').querySelector('[data-id="' + id + '"]'); if (c) atual[id] = {nome: c.querySelector('input').value, dev: c.querySelector('select').value}; }
    const linhas = luzes().map((l) => {
      const id = String(l.id), a = atual[id] || {nome: l.nome || '', dev: dispositivoDe(id)};
      const sel = el('select', {'aria-label': 'Dispositivo de ' + id, title: 'Qual dispositivo do Smart Life é esta luz'});
      sel.append(el('option', {value: '', texto: '— nenhum —'}));
      const vistos = new Set(['']);
      for (const d of achados) {
        const v = String(d.device_id || '');
        if (!v || vistos.has(v)) continue;
        vistos.add(v);
        sel.append(el('option', {value: v, texto: (d.nome || v) + (d.online === false ? ' (sem conexão)' : '')}));
      }
      if (a.dev && !vistos.has(a.dev)) sel.append(el('option', {value: a.dev, texto: 'Atual: ' + a.dev}));
      sel.value = a.dev || '';
      const nome = el('input', {type: 'text', maxlength: '40', placeholder: 'Nome (ex.: Entrada)', 'aria-label': 'Nome de ' + id, value: a.nome});
      return el('div', {class: 'l-lin', 'data-id': id}, el('b', {texto: id}), el('div', {}, nome, sel));
    });
    $('mapa').replaceChildren(...linhas);
  }
  function corpoConfig() {
    const t = {regiao: $('f-regiao').value, client_id: $('f-id').value.trim(), client_secret: $('f-segredo').value, uid: $('f-uid').value.trim()};
    const ls = luzes().map((l) => {
      const c = $('mapa').querySelector('[data-id="' + String(l.id) + '"]');
      return {id: String(l.id), nome: c ? c.querySelector('input').value.trim() : (l.nome || ''), device_id: c ? c.querySelector('select').value : ''};
    });
    return {driver: 'tuya_nuvem', tuya: t, luzes: ls};
  }
  async function salvarConfig(quieto) {
    const r = await pedir('/api/luzes-templo/config', corpoConfig());
    if (!r.ok) { avisar(r.erro, true); return false; }
    $('f-segredo').value = '';
    if (!quieto) avisar('Salvo');
    return true;
  }
  async function procurar() {
    // O servidor usa o que esta salvo: se a pessoa digitou os dados agora, salva antes de procurar.
    const t = corpoConfig().tuya;
    if (t.client_id && (t.client_secret || temSegredo()) && !await salvarConfig(true)) return;
    const r = await pedir('/api/luzes-templo/descobrir', {});
    if (!r.ok) { avisar(r.erro, true); return; }
    const lista = Array.isArray(r.j) ? r.j : (r.j && (r.j.dispositivos || r.j.devices || r.j.achados)) || [];
    achados = lista.filter((d) => d && d.device_id);
    $('achados-nota').textContent = achados.length ? achados.length + (achados.length === 1 ? ' dispositivo achado' : ' dispositivos achados') : 'Nenhum dispositivo na conta';
    desenharMapa();
  }

  // -- partida -----------------------------------------------------------------------
  $('voltar').insertAdjacentHTML('afterbegin', I.voltar);
  $('conf-sum').append(icone(I.nuvem), 'Conectar ao Smart Life');
  $('bt-procurar').append(icone(I.lupa), 'Procurar luzes');
  $('bt-procurar').title = 'Listar os dispositivos da conta Smart Life';
  $('bt-salvar').append(icone(I.salvar), 'Salvar');
  $('bt-salvar').title = 'Salvar a conexão e as luzes';
  $('bt-procurar').addEventListener('click', () => comando($('bt-procurar'), procurar));
  $('conf-form').addEventListener('submit', (ev) => {
    ev.preventDefault();
    comando($('bt-salvar'), async () => { if (await salvarConfig()) { configPronta = false; } });
  });
  montarAtalhos();
  ler();
  setInterval(() => { if (!document.hidden && !ocupado) ler(); }, 5000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) ler(); });
})();
