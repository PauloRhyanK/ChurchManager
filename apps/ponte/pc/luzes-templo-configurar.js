/* Configurar as luzes do templo (/luzes-templo/configurar): a ligacao ao Smart
   Life (Tuya), os grupos de luzes e as cenas. Le GET /api/luzes-templo; grava em
   POST /api/luzes-templo/config (ligacao) e /api/luzes-templo/grupos (grupos e
   cenas). As duas so gravam no PC da projecao: de fora, mostra o que o servidor
   responder. O Access Secret nunca volta do servidor (so "tem_segredo").
   Texto que vem do servidor entra sempre por textContent. */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const svg = (p, s) => '<svg width="' + (s || 20) + '" height="' + (s || 20) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + p + '</svg>';
  const I = {   // so desenhos fixos, escritos aqui
    voltar: svg('<path d="M15 5l-7 7 7 7"/>', 22),
    lampada: svg('<path d="M9 18h6"/><path d="M10 21h4"/><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z"/>', 22),
    nuvem: svg('<path d="M7 18a4 4 0 0 1-.6-8A6 6 0 0 1 18 9.5 4.3 4.3 0 0 1 17.5 18z"/>'),
    lupa: svg('<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>'),
    mais: svg('<path d="M12 5v14M5 12h14"/>'),
    lixo: svg('<path d="M4 7h16"/><path d="M10 11v6M14 11v6"/><path d="M6 7l1 13h10l1-13"/><path d="M9 7V4h6v3"/>')};

  function el(tag, props, ...filhos) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k === 'icone') e.insertAdjacentHTML('afterbegin', v);   // so as constantes de I
      else if (k === 'texto') e.textContent = v;
      else if (k === 'valor') e.value = v;
      else e.setAttribute(k, v === true ? '' : v);
    }
    e.append(...filhos.flat().filter((f) => f != null && f !== false));
    return e;
  }
  const copia = (v) => JSON.parse(JSON.stringify(v));
  const MAX_GRUPOS = 12, MAX_CENAS = 16;   // ponte/luzes_templo.py

  let D = null;              // GET /api/luzes-templo
  let G = [];                // grupos em edicao: {id?, _k, nome, luzes: []}
  let S = [];                // cenas em edicao: {id?, _k, nome, grupos: {_k do grupo: bool}}
  let sujo = false;          // grupos/cenas mudaram
  let ligacaoSuja = false;   // campos da ligacao mudaram
  let ocupado = false;
  let achados = [];          // aparelhos da conta, de "Procurar aparelhos"
  let novos = 0;             // chave local dos itens criados aqui

  // -- avisos ------------------------------------------------------------------------
  let avisoTimer = null;
  function avisar(texto, erro) {
    const a = $('aviso'); a.textContent = texto; a.className = 't-aviso' + (erro ? ' erro' : ''); a.hidden = false;
    clearTimeout(avisoTimer); avisoTimer = setTimeout(() => { a.hidden = true; }, erro ? 7000 : 2200);
  }
  function faixa(texto) { $('faixa').textContent = texto || ''; $('faixa').hidden = !texto; }
  function mensagemDeErro(r, j) {
    if (j && typeof j.erro === 'string' && j.erro) return j.erro;
    if (r.status === 403) return 'Só o PC da projeção pode fazer isto.';
    if (r.status === 404) return 'A Ponte neste PC ainda não tem isto. Atualize a Ponte.';
    return 'Não deu certo (erro ' + r.status + ').';
  }
  async function pedir(url, corpo) {   // {ok, j, erro}; nunca levanta
    try {
      const r = await fetch(url, corpo === undefined ? {cache: 'no-store'}
        : {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Ponte-Operador': '1'}, body: JSON.stringify(corpo)});
      const j = await r.json().catch(() => ({}));
      if (!r.ok) return {ok: false, j, erro: mensagemDeErro(r, j)};
      return {ok: true, j};
    } catch (e) { return {ok: false, erro: 'Sem contato com a Ponte.'}; }
  }

  // -- leitura -----------------------------------------------------------------------
  async function ler() {
    const r = await pedir('/api/luzes-templo');
    if (!r.ok) { faixa(r.erro); return false; }
    receber(r.j);
    return true;
  }
  function receber(j) {
    D = j;
    if (!sujo) {
      G = (D.grupos || []).map((g) => ({id: g.id, _k: g.id, nome: g.nome, luzes: (g.luzes || []).map(String)}));
      S = (D.cenas || []).map((c) => ({id: c.id, _k: c.id, nome: c.nome, grupos: copia(c.grupos || {})}));
    }
    faixa(D.local === false ? 'Só o PC da projeção salva esta tela. Aqui você só vê.' : '');
    desenharLigacao();
    desenharGrupos();
    desenharCenas();
  }
  const vagas = () => (D && D.config && Array.isArray(D.config.luzes)) ? D.config.luzes : [];
  const nomeDaVaga = (id) => { const v = vagas().find((x) => String(x.id) === id); return v && v.nome ? v.nome : id; };
  // Luzes que se podem por num grupo: as de operar, as vagas com aparelho e as que ja estao em algum grupo.
  function luzesEscolhiveis() {
    const ids = new Set(((D && D.luzes) || []).map((l) => String(l.id)));
    vagas().forEach((v) => { if (v.device_id) ids.add(String(v.id)); });
    G.forEach((g) => g.luzes.forEach((i) => ids.add(i)));
    return [...ids].sort((a, b) => parseInt(a.slice(1), 10) - parseInt(b.slice(1), 10));
  }
  function mudou() { sujo = true; }

  // -- foco: redesenhar sem perder onde a pessoa estava ---------------------------------
  function comFoco(desenho) {
    const ativo = document.activeElement;
    const foco = ativo && ativo.dataset ? ativo.dataset.foco : null;
    desenho();
    if (foco) { const alvo = document.querySelector('[data-foco="' + CSS.escape(foco) + '"]'); if (alvo) alvo.focus(); }
  }

  // -- ligacao ao Smart Life -----------------------------------------------------------
  const cfgTuya = () => (D && D.config && D.config.tuya) || {};
  const temSegredo = () => !!(D && D.config && (D.config.tem_segredo || cfgTuya().tem_segredo));
  function desenharLigacao() {
    const et = $('estado-ligacao'), com = vagas().filter((v) => v.device_id).length;
    if (D.driver === 'simulado') { et.textContent = 'Simulado'; et.className = 't-etiqueta'; }
    else if (cfgTuya().client_id && temSegredo()) { et.textContent = 'Ligado · ' + com + (com === 1 ? ' luz' : ' luzes'); et.className = 't-etiqueta ok'; }
    else { et.textContent = 'Sem ligação'; et.className = 't-etiqueta atencao'; }
    if (!$('ligacao-corpo').hidden && !ligacaoSuja) preencherLigacao();
  }
  function preencherLigacao() {
    const t = cfgTuya();
    $('f-regiao').value = ['us', 'eu', 'cn', 'in'].includes(t.regiao) ? t.regiao : 'us';
    $('f-id').value = t.client_id || '';
    $('f-uid').value = t.uid || '';
    $('f-segredo').value = '';
    $('f-segredo').placeholder = temSegredo() ? 'já salvo (deixe em branco para manter)' : '';
    desenharVagas(true);
  }
  // T1..T8: nome + aparelho. "forcar" refaz do que esta salvo; senao guarda o que foi escolhido.
  function desenharVagas(forcar) {
    const atual = {};
    if (!forcar) for (const c of $('vagas').querySelectorAll('[data-id]')) atual[c.dataset.id] = {nome: c.querySelector('input').value, dev: c.querySelector('select').value};
    $('vagas').replaceChildren(...vagas().map((v) => {
      const id = String(v.id), a = atual[id] || {nome: v.nome || '', dev: String(v.device_id || '')};
      const sel = el('select', {'aria-label': 'Aparelho de ' + id, title: 'Qual aparelho do Smart Life é esta luz'});
      sel.append(el('option', {value: '', texto: '— vaga vazia —'}));
      const vistos = new Set(['']);
      for (const d of achados) {
        const val = String(d.device_id || '');
        if (!val || vistos.has(val)) continue;
        vistos.add(val);
        sel.append(el('option', {value: val, texto: (d.nome || val) + (d.online === false ? ' (sem conexão)' : '')}));
      }
      if (a.dev && !vistos.has(a.dev)) sel.append(el('option', {value: a.dev, texto: 'Atual: ' + a.dev}));
      sel.value = a.dev || '';
      const nome = el('input', {type: 'text', maxlength: '40', placeholder: 'Nome (ex.: Amarela 1)', 'aria-label': 'Nome de ' + id, valor: a.nome});
      return el('div', {class: 't-vaga', 'data-id': id}, el('b', {texto: id}), el('div', {}, nome, sel));
    }));
  }
  function corpoLigacao() {
    const t = {regiao: $('f-regiao').value, client_id: $('f-id').value.trim(), client_secret: $('f-segredo').value, uid: $('f-uid').value.trim()};
    const ls = [...$('vagas').querySelectorAll('[data-id]')].map((c) => ({id: c.dataset.id, nome: c.querySelector('input').value.trim(), device_id: c.querySelector('select').value}));
    return {driver: 'tuya_nuvem', tuya: t, luzes: ls};
  }
  async function salvarLigacao() {
    const r = await pedir('/api/luzes-templo/config', corpoLigacao());
    if (!r.ok) { avisar(r.erro, true); return false; }
    $('f-segredo').value = '';
    ligacaoSuja = false;
    receber(r.j);
    preencherLigacao();
    return true;
  }
  async function procurar() {
    // O servidor usa o que esta salvo: se a pessoa digitou os dados agora, salva antes de procurar.
    const t = corpoLigacao().tuya;
    if (ligacaoSuja && t.client_id && (t.client_secret || temSegredo()) && !await salvarLigacao()) return;
    const r = await pedir('/api/luzes-templo/descobrir', {});
    if (!r.ok) { avisar(r.erro, true); return; }
    achados = ((r.j && r.j.dispositivos) || []).filter((d) => d && d.device_id);
    $('achados-nota').textContent = achados.length ? achados.length + (achados.length === 1 ? ' aparelho achado' : ' aparelhos achados') : 'Nenhum aparelho na conta';
    desenharVagas();
  }
  function alternarLigacao() {
    const corpo = $('ligacao-corpo'), abrir = corpo.hidden;
    corpo.hidden = !abrir;
    $('alterar').setAttribute('aria-expanded', abrir ? 'true' : 'false');
    $('alterar').textContent = abrir ? 'Fechar' : 'Alterar';
    if (abrir && !ligacaoSuja) preencherLigacao();
    if (abrir) $('f-id').focus();
  }

  // -- grupos ------------------------------------------------------------------------
  function desenharGrupos() {
    comFoco(() => {
      const escolhiveis = luzesEscolhiveis();
      $('lista-grupos').replaceChildren(...(G.length ? G.map((g) => {
        const nome = el('input', {type: 'text', maxlength: '30', placeholder: 'Nome do grupo (ex.: Amarelas)', 'aria-label': 'Nome do grupo', valor: g.nome,
          'data-foco': 'gnome:' + g._k, oninput: (ev) => { g.nome = ev.target.value; mudou(); desenharCenasCab(); }});
        const lixo = el('button', {type: 'button', class: 't-bt t-ic t-transp t-lixo', icone: I.lixo, title: 'Apagar o grupo', 'aria-label': 'Apagar o grupo ' + (g.nome || ''),
          onclick: () => {
            G = G.filter((x) => x !== g);
            S.forEach((c) => { delete c.grupos[g._k]; });
            mudou(); desenharGrupos(); desenharCenas();
          }});
        const chips = escolhiveis.map((id) => {
          const dentro = g.luzes.includes(id);
          return el('button', {type: 'button', class: 't-chip', 'aria-pressed': dentro ? 'true' : 'false', 'data-foco': 'chip:' + g._k + ':' + id,
            title: (dentro ? 'Tirar ' : 'Pôr ') + nomeDaVaga(id) + (dentro ? ' do grupo' : ' no grupo'),
            onclick: () => {
              g.luzes = dentro ? g.luzes.filter((x) => x !== id) : g.luzes.concat(id);
              mudou(); desenharGrupos();
            }}, el('b', {texto: id}), nomeDaVaga(id) !== id ? nomeDaVaga(id) : null);
        });
        return el('div', {class: 't-g-ed'}, el('div', {class: 't-g-ed-cab'}, nome, lixo),
          chips.length ? el('div', {class: 't-chips', role: 'group', 'aria-label': 'Luzes do grupo'}, ...chips)
            : el('p', {class: 't-nota', texto: 'Nenhuma luz ligada ainda: ligue as vagas em “Ligação ao Smart Life”.'}));
      }) : [el('p', {class: 't-nota', texto: 'Nenhum grupo. Sem grupos, a tela de operar mostra as luzes soltas.'})]));
      $('novo-grupo').disabled = G.length >= MAX_GRUPOS;
    });
  }
  function novoGrupo() {
    const g = {_k: '_novo' + (++novos), nome: '', luzes: []};
    G.push(g);
    mudou(); desenharGrupos(); desenharCenas();
    const campo = document.querySelector('[data-foco="gnome:' + g._k + '"]');
    if (campo) campo.focus();
  }

  // -- cenas -------------------------------------------------------------------------
  const CICLO = {acende: 'Acende', apaga: 'Apaga', nao: 'Não mexe'};
  const estadoDe = (c, g) => c.grupos[g._k] === true ? 'acende' : c.grupos[g._k] === false ? 'apaga' : 'nao';
  function desenharCenasCab() {   // so os nomes dos grupos no cabecalho (enquanto se digita)
    const ths = $('tabela-cenas').querySelectorAll('th[data-g]');
    ths.forEach((th) => { const g = G.find((x) => x._k === th.dataset.g); if (g) th.textContent = g.nome || 'Sem nome'; });
  }
  function desenharCenas() {
    comFoco(() => {
      const caixa = $('tabela-cenas');
      $('nova-cena').disabled = !G.length || S.length >= MAX_CENAS;
      if (!G.length) { caixa.replaceChildren(el('p', {class: 't-nota', texto: 'Crie um grupo primeiro: a cena diz o que cada grupo faz.'})); return; }
      if (!S.length) { caixa.replaceChildren(el('p', {class: 't-nota', texto: 'Nenhuma cena. Sem cenas, a tela de operar mostra “Tudo aceso” e “Tudo apagado”.'})); return; }
      const cab = el('tr', {}, el('th', {scope: 'col', texto: 'Cena'}), ...G.map((g) => el('th', {scope: 'col', 'data-g': g._k, texto: g.nome || 'Sem nome'})),
        el('th', {scope: 'col', 'aria-label': 'Apagar'}));
      const linhas = S.map((c) => el('tr', {},
        el('td', {}, el('input', {type: 'text', maxlength: '30', placeholder: 'Nome (ex.: Louvor)', 'aria-label': 'Nome da cena', valor: c.nome,
          'data-foco': 'cnome:' + c._k, oninput: (ev) => { c.nome = ev.target.value; mudou(); }})),
        ...G.map((g) => {
          const e = estadoDe(c, g);
          return el('td', {}, el('button', {type: 'button', class: 't-ciclo ' + e, 'data-foco': 'ciclo:' + c._k + ':' + g._k,
            title: (g.nome || 'Grupo') + ': ' + CICLO[e].toLowerCase() + ' (toque para trocar)', 'aria-label': (c.nome || 'Cena') + ', ' + (g.nome || 'grupo') + ': ' + CICLO[e],
            onclick: () => {
              if (e === 'acende') c.grupos[g._k] = false; else if (e === 'apaga') delete c.grupos[g._k]; else c.grupos[g._k] = true;
              mudou(); desenharCenas();
            }}, CICLO[e]));
        }),
        el('td', {}, el('button', {type: 'button', class: 't-bt t-ic t-transp t-lixo', icone: I.lixo, title: 'Apagar a cena', 'aria-label': 'Apagar a cena ' + (c.nome || ''),
          onclick: () => { S = S.filter((x) => x !== c); mudou(); desenharCenas(); }}))));
      caixa.replaceChildren(el('table', {class: 't-tab'}, el('thead', {}, cab), el('tbody', {}, ...linhas)));
    });
  }
  function novaCena() {
    const c = {_k: '_novo' + (++novos), nome: '', grupos: {}};
    G.forEach((g) => { c.grupos[g._k] = true; });   // comeca com tudo aceso; toque troca
    S.push(c);
    mudou(); desenharCenas();
    const campo = document.querySelector('[data-foco="cnome:' + c._k + '"]');
    if (campo) campo.focus();
  }

  // -- salvar ------------------------------------------------------------------------
  // id a partir do nome (minusculas, sem acento); depois de criado, nao muda mais.
  function slug(nome, usados, padrao) {
    const base = String(nome || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || padrao;
    let id = base, n = 2;
    while (usados.has(id)) { const suf = '-' + n++; id = base.slice(0, 24 - suf.length) + suf; }
    usados.add(id);
    return id;
  }
  function erroLocal() {
    for (const g of G) {
      if (!g.nome.trim()) return 'Dê um nome a cada grupo.';
      if (!g.luzes.length) return 'O grupo “' + g.nome.trim() + '” não tem nenhuma luz.';
    }
    for (const c of S) {
      if (!c.nome.trim()) return 'Dê um nome a cada cena.';
      if (!Object.keys(c.grupos).length) return 'A cena “' + c.nome.trim() + '” não mexe em nenhum grupo.';
    }
    return '';
  }
  function corpoGrupos() {
    const usadosG = new Set(G.filter((g) => g.id).map((g) => g.id)), idDe = {};
    G.filter((g) => g.id).forEach((g) => { idDe[g._k] = g.id; });
    G.filter((g) => !g.id).forEach((g) => { idDe[g._k] = slug(g.nome, usadosG, 'grupo'); });
    const usadosC = new Set(S.filter((c) => c.id).map((c) => c.id));
    return {
      grupos: G.map((g) => ({id: idDe[g._k], nome: g.nome.trim(), luzes: g.luzes.slice()})),
      cenas: S.map((c) => {
        const grupos = {};
        Object.keys(c.grupos).forEach((k) => { if (idDe[k]) grupos[idDe[k]] = c.grupos[k]; });
        return {id: c.id || slug(c.nome, usadosC, 'cena'), nome: c.nome.trim(), grupos};
      })};
  }
  async function salvar() {
    if (ocupado) return;
    const abertaLigacao = !$('ligacao-corpo').hidden && ligacaoSuja;
    if (!sujo && !abertaLigacao) { avisar('Nada mudou.'); return; }
    const erro = sujo ? erroLocal() : '';
    if (erro) { avisar(erro, true); return; }
    ocupado = true; $('salvar').disabled = true; $('salvar').setAttribute('aria-busy', 'true');
    try {
      if (abertaLigacao && !await salvarLigacao()) return;
      if (sujo) {
        const r = await pedir('/api/luzes-templo/grupos', corpoGrupos());
        if (!r.ok) { avisar(r.erro, true); return; }
        sujo = false;
        receber(r.j);
      }
      avisar('Salvo');
    } finally {
      ocupado = false; $('salvar').disabled = false; $('salvar').removeAttribute('aria-busy');
    }
  }

  // -- partida -----------------------------------------------------------------------
  $('voltar').insertAdjacentHTML('afterbegin', I.voltar);
  $('operar').insertAdjacentHTML('afterbegin', I.lampada);
  $('ic-nuvem').insertAdjacentHTML('afterbegin', I.nuvem);
  $('procurar').append(el('span', {icone: I.lupa, style: 'display:inline-flex'}), 'Procurar aparelhos');
  $('novo-grupo').append(el('span', {icone: I.mais, style: 'display:inline-flex'}), 'Novo grupo');
  $('nova-cena').append(el('span', {icone: I.mais, style: 'display:inline-flex'}), 'Nova cena');
  $('alterar').addEventListener('click', alternarLigacao);
  $('ligacao-corpo').addEventListener('input', () => { ligacaoSuja = true; });
  $('ligacao-corpo').addEventListener('change', () => { ligacaoSuja = true; });
  $('ligacao-corpo').addEventListener('submit', (ev) => { ev.preventDefault(); salvar(); });
  $('procurar').addEventListener('click', async () => {
    if (ocupado) return;
    ocupado = true; $('procurar').disabled = true;
    try { await procurar(); } finally { ocupado = false; $('procurar').disabled = false; }
  });
  $('novo-grupo').addEventListener('click', novoGrupo);
  $('nova-cena').addEventListener('click', novaCena);
  $('salvar').addEventListener('click', salvar);
  window.addEventListener('beforeunload', (ev) => { if (sujo || ligacaoSuja) { ev.preventDefault(); ev.returnValue = ''; } });
  ler();
})();
