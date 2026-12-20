/* Cadastro de aparelhos (/aparelhos). Quem valida e a Ponte (ponte/aparelhos.py):
   esta tela so edita um rascunho, salva com debounce de 400 ms e mostra os
   problemas (vermelho, bloqueiam Ativar) e avisos (ambar) que o servidor devolve.
   O corpo do PUT e montado campo a campo a partir do estado da tela, nunca
   reenviando o objeto lido. O mapa 1-512 usa a ocupacao do servidor; enquanto
   uma mudanca nao foi salva, as luzes editadas sao postas no lugar novo na hora. */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const svg = (p, s) => '<svg width="' + (s || 20) + '" height="' + (s || 20) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + p + '</svg>';
  const I = {
    voltar: svg('<path d="M15 5l-7 7 7 7"/>'),
    luz: svg('<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.5 1 2.5h6c0-1 .3-1.8 1-2.5A6 6 0 0 0 12 3z"/>'),
    camera: svg('<path d="M3 8h4l2-3h6l2 3h4v12H3z"/><circle cx="12" cy="13" r="3.5"/>'),
    modelos: svg('<path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/>'),
    versoes: svg('<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 3"/>'),
    mais: svg('<path d="M12 5v14M5 12h14"/>'),
    menos: svg('<path d="M5 12h14"/>'),
    trava: svg('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>', 12),
    copia: svg('<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>'),
    lixo: svg('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>'),
    pino: svg('<path d="M12 21s-7-6.5-7-12a7 7 0 0 1 14 0c0 5.5-7 12-7 12z"/><circle cx="12" cy="9" r="2.5"/>', 16),
    aviso: svg('<path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18v.5"/>'),
    certo: svg('<path d="M5 13l4 4L19 7"/>'),
    semRede: svg('<path d="M2 8.8a15 15 0 0 1 4.2-2.7M10.7 5.1A15 15 0 0 1 22 8.8M5 12.6a10 10 0 0 1 5-2.5M16.8 11.1a10 10 0 0 1 2.2 1.5M8.5 16.4a5 5 0 0 1 7 0M12 20h.01M3 3l18 18"/>'),
  };
  const ULTIMO = 512;
  const ID_OK = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;
  const CORES = ['#5B8CFF', '#2FD180', '#A78BFA', '#FFB224', '#F472B6', '#22D3EE', '#F97316', '#84CC16'];
  const SEM_GRUPO = '#8C97AB', CONFLITO = '#FF4D4F', LIVRE = '#1A2130';
  // Os campos que o servidor aceita no PUT (ponte/aparelhos.py, limpar_corpo).
  const CAMPOS = {
    luz: ['id', 'modelo', 'modo', 'endereco', 'grupo', 'equipamento', 'nome'],
    grupo: ['id', 'nome', 'passos', 'sem_movimento'],
    camera: ['id', 'modelo', 'modo', 'endereco', 'equipamento', 'nome', 'rede', 'fonte_obs'],
    rede: ['ip', 'porta'],
    modelo: ['id', 'nome', 'categoria', 'confianca', 'fonte', 'protegido', 'motor', 'modos', 'recursos', 'controles', 'protocolo', 'ligacao', 'nota'],
    canal: ['funcao', 'rotulo', 'sempre_zero', 'proibido', 'aberto', 'nota'],
    controle: ['funcao', 'min', 'max', 'opcoes', 'nota'],
    recursos: ['pan', 'tilt', 'zoom', 'foco', 'iris', 'presets', 'tally', 'home'],
  };
  const CONFIANCA = {a_medir: 'canais a medir', conferido: 'conferido na igreja', manual: 'manual do fabricante'};
  const espera = (ms) => new Promise((r) => setTimeout(r, ms));
  const copia = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
  const tres = (n) => String(n).padStart(3, '0');

  function el(tag, props, ...filhos) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k === 'html') e.innerHTML = v;
      else if (k === 'texto') e.textContent = v;
      else if (k === 'valor') e.value = v;
      else e.setAttribute(k, v === true ? '' : v);
    }
    e.append(...filhos.flat().filter((f) => f != null && f !== false));
    return e;
  }
  const ic = (nome) => el('span', {html: I[nome], style: 'display:inline-flex'});
  function bt(conteudo, fn, props) {
    const p = Object.assign({type: 'button', class: 'ap-bt', onclick: fn}, props || {});
    if (props && props.class) p.class = 'ap-bt ' + props.class;
    return el('button', p, ...[].concat(conteudo));
  }
  const btIc = (nome, dica, fn, props) => bt(ic(nome), fn, Object.assign({class: 'ap-ic', title: dica, 'aria-label': dica}, props || {}));
  // Botao de escolha (modelo, modo, grupo): marcado com aria-pressed.
  const escolha = (texto, marcado, fn, props) => bt(texto, fn, Object.assign({'aria-pressed': marcado ? 'true' : 'false'}, props || {}));

  // -- estado -------------------------------------------------------------------
  let S = null;              // a ultima resposta de GET /api/aparelhos
  let C = null;              // o rascunho que a tela edita: {modelos, grupos, luzes, cameras}
  let semConexao = null;     // texto do erro de leitura, ou null
  let aba = 'luzes';
  let sel = null;            // id da luz aberta na ficha
  let wiz = null;            // Nova luz: {passo, modelo, modo, nome, grupo}
  let msel = null, mmodo = null;   // aba Modelos
  let feito = false;         // faixa verde depois de Ativar
  let ident = null;          // {luz, fim, sim}
  let versaoLocal = 0, versaoServidor = 0, salvando = false, salvarTimer = null, tentarTimer = null;

  // -- servidor -----------------------------------------------------------------
  let avisoTimer = null;
  function avisar(texto, erro) {
    const a = $('aviso'); a.textContent = texto; a.className = 'ap-aviso' + (erro ? ' erro' : ''); a.hidden = false;
    clearTimeout(avisoTimer); avisoTimer = setTimeout(() => { a.hidden = true; }, erro ? 6000 : 2600);
  }
  async function chamar(metodo, url, corpo) {
    const opc = {method: metodo, cache: 'no-store', headers: {}};
    if (metodo !== 'GET') opc.headers['X-Ponte-Operador'] = '1';
    if (corpo !== undefined) { opc.headers['Content-Type'] = 'application/json'; opc.body = JSON.stringify(corpo); }
    try {
      const r = await fetch(url, opc);
      const j = await r.json().catch(() => ({}));
      return {ok: r.ok, status: r.status, j: j && typeof j === 'object' ? j : {}};
    } catch (e) {
      return {ok: false, status: 0, j: {erro: 'Sem conexão com a Ponte.'}};
    }
  }
  const obj = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});
  const lista = (x) => (Array.isArray(x) ? x.filter((i) => i && typeof i === 'object') : []);
  const textos = (x) => (Array.isArray(x) ? x.map(String) : []);

  function normalizar(j) {
    const f = obj(j.funcoes);
    return {
      ativo: j.ativo && typeof j.ativo === 'object' ? j.ativo : null,
      rascunho: obj(j.rascunho),
      tem_rascunho: !!j.tem_rascunho,
      catalogo: obj(j.catalogo),
      problemas: textos(j.problemas),
      avisos: textos(j.avisos),
      ocupacao: obj(j.ocupacao),
      mudancas: textos(j.mudancas),
      som_desatualizado: !!j.som_desatualizado,
      simulacao: !!j.simulacao,
      funcoes: {luz: textos(f.luz), sempre: new Set(textos(f.sempre_zero)), nomes: obj(f.nomes)},
    };
  }

  // Campo a campo: so o que o servidor aceita, nunca o objeto lido inteiro.
  function pegar(o, campos) {
    const r = {};
    if (!o || typeof o !== 'object') return r;
    for (const k of campos) if (o[k] !== undefined) r[k] = copia(o[k]);
    return r;
  }
  function limparModelo(m) {
    const r = pegar(m, CAMPOS.modelo);
    if (r.modos && typeof r.modos === 'object' && !Array.isArray(r.modos)) {
      const modos = {};
      for (const [nome, canais] of Object.entries(r.modos)) modos[nome] = Array.isArray(canais) ? canais.map((c) => pegar(c, CAMPOS.canal)) : canais;
      r.modos = modos;
    }
    if (r.recursos && typeof r.recursos === 'object') r.recursos = pegar(r.recursos, CAMPOS.recursos);
    if (Array.isArray(r.controles)) r.controles = r.controles.map((c) => pegar(c, CAMPOS.controle));
    return r;
  }
  function limparCamera(c) {
    const r = pegar(c, CAMPOS.camera);
    if (r.rede && typeof r.rede === 'object') r.rede = pegar(r.rede, CAMPOS.rede);
    return r;
  }
  function montar(fonte) {
    const modelos = {};
    for (const [id, m] of Object.entries(obj(fonte.modelos))) modelos[id] = limparModelo(m);
    return {
      modelos,
      grupos: lista(fonte.grupos).map((g) => pegar(g, CAMPOS.grupo)),
      luzes: lista(fonte.luzes).map((l) => pegar(l, CAMPOS.luz)),
      cameras: lista(fonte.cameras).map(limparCamera),
    };
  }

  async function ler(forcar) {
    const r = await chamar('GET', '/api/aparelhos');
    if (!r.ok) {
      semConexao = r.status === 0 ? 'Sem conexão com a Ponte.' : (r.j.erro || 'A Ponte recusou a leitura (' + r.status + ').');
      desenhar();
      clearTimeout(tentarTimer); tentarTimer = setTimeout(() => ler(), 5000);
      return false;
    }
    const voltou = semConexao !== null;
    semConexao = null;
    S = normalizar(r.j);
    if (forcar || C === null || versaoLocal === versaoServidor) { C = montar(S.rascunho); versaoServidor = versaoLocal; }
    if (sel && !C.luzes.some((l) => l.id === sel)) sel = null;
    desenhar();
    if (voltou && versaoLocal !== versaoServidor) salvar();
    return true;
  }

  function corpoDoRascunho() {
    const modelos = {};
    for (const [id, m] of Object.entries(C.modelos)) modelos[id] = limparModelo(m);
    return {
      modelos,
      grupos: C.grupos.map((g) => pegar(g, CAMPOS.grupo)),
      luzes: C.luzes.map((l) => pegar(l, CAMPOS.luz)),
      cameras: C.cameras.map(limparCamera),
    };
  }

  function mudou() {
    versaoLocal++;
    feito = false;
    desenhar();
    clearTimeout(salvarTimer);
    salvarTimer = setTimeout(salvar, 400);
  }
  async function salvar() {
    clearTimeout(salvarTimer); salvarTimer = null;
    if (salvando) { salvarTimer = setTimeout(salvar, 150); return; }
    if (versaoLocal === versaoServidor) return;
    salvando = true; desenharTopo();
    const v = versaoLocal;
    const r = await chamar('PUT', '/api/aparelhos/rascunho', corpoDoRascunho());
    salvando = false;
    if (!r.ok) {
      if (r.status === 0) { semConexao = 'Sem conexão com a Ponte.'; clearTimeout(tentarTimer); tentarTimer = setTimeout(() => ler(), 5000); }
      avisar(r.status === 0 ? 'Sem conexão com a Ponte: o rascunho ainda não foi salvo.' : (r.j.erro || 'O rascunho não foi salvo.'), true);
      desenhar();
      return;
    }
    versaoServidor = v;
    await ler();
  }
  async function salvarJa() {
    while (salvando) await espera(50);
    if (versaoLocal !== versaoServidor) await salvar();
    while (salvando) await espera(50);
    return versaoLocal === versaoServidor;
  }

  // -- leitura do rascunho --------------------------------------------------------
  function modelo(id) {
    if (!S || typeof id !== 'string') return null;
    const m = S.catalogo[id] || C.modelos[id];
    return m && typeof m === 'object' ? m : null;
  }
  const protegido = (id) => !!(S && S.catalogo[id]);
  function modelosDe(categoria) {
    const saida = [];
    for (const [id, m] of Object.entries(S.catalogo)) if (m && m.categoria === categoria) saida.push([id, m]);
    for (const [id, m] of Object.entries(C.modelos)) if (m && (m.categoria || 'luz') === categoria && !S.catalogo[id]) saida.push([id, m]);
    return saida;
  }
  const modosDe = (m) => (m && m.modos && typeof m.modos === 'object' ? Object.keys(m.modos) : []);
  function canaisDe(item) {
    const m = modelo(item.modelo);
    const c = m && m.modos && typeof m.modos === 'object' ? m.modos[item.modo] : null;
    return Array.isArray(c) ? c : [];
  }
  const largura = (item) => canaisDe(item).length;
  const nomeModelo = (id) => { const m = modelo(id); return m ? (m.nome || id) : (id || 'sem modelo'); };
  const grupoDe = (gid) => C.grupos.find((g) => g.id === gid) || null;
  const nomeGrupo = (gid) => { const g = grupoDe(gid); return g ? (g.nome || g.id) : (gid ? gid : 'Sem grupo'); };
  function corGrupo(gid) {
    const i = C.grupos.findIndex((g) => g.id === gid);
    return i < 0 ? SEM_GRUPO : CORES[i % CORES.length];
  }
  const nomeFuncao = (f) => (S.funcoes.nomes[f] || String(f || '').replace(/_/g, ' '));
  const travado = (c) => S.funcoes.sempre.has(c.funcao) || c.sempre_zero === true;
  // Canal que a tela nao deixa mudar de funcao nem tirar (Ruling 21): sempre 0
  // (sem_uso incluso) e estrobo. Trocar e voltar tiraria a trava.
  const fixo = (c) => !!c && (travado(c) || c.funcao === 'estrobo');
  // O ultimo canal so sai se nao tem trava nem faixa proibida: tirar deixaria
  // o canal fisico sem trava nenhuma.
  const naoSai = (c) => !!c && (fixo(c) || (Array.isArray(c.proibido) && c.proibido.length > 0));
  const faixa = (e, n) => (n ? e + '–' + (e + n - 1) : String(e));
  const usam = (id) => C.luzes.filter((l) => l.modelo === id).length + C.cameras.filter((c) => c.modelo === id).length;

  // A ocupacao que a tela mostra: a do servidor; com mudanca ainda nao salva,
  // as luzes vao para o lugar novo na hora (as cameras DMX ficam como o servidor disse).
  function ocupacaoTela() {
    const base = {};
    for (const [c, ids] of Object.entries(S.ocupacao)) if (Array.isArray(ids)) base[+c] = ids.map(String);
    if (versaoLocal === versaoServidor) return base;
    const deLuz = new Set(C.luzes.map((l) => l.id).concat(lista(S.rascunho.luzes).map((l) => l.id)));
    const saida = {};
    for (const [c, ids] of Object.entries(base)) { const f = ids.filter((i) => !deLuz.has(i)); if (f.length) saida[c] = f; }
    for (const l of C.luzes) {
      const n = largura(l), e = l.endereco;
      if (!n || !Number.isInteger(e)) continue;
      for (let c = Math.max(1, e); c <= Math.min(ULTIMO, e + n - 1); c++) (saida[c] = saida[c] || []).push(l.id);
    }
    return saida;
  }
  function emConflito(oc) {
    const ruins = new Set();
    for (const ids of Object.values(oc)) if (ids.length > 1) ids.forEach((i) => ruins.add(i));
    for (const l of C.luzes) { const n = largura(l); if (n && Number.isInteger(l.endereco) && l.endereco + n - 1 > ULTIMO) ruins.add(l.id); }
    return ruins;
  }
  function primeiroLivre(oc, n, ignorar) {
    if (!n) return null;
    let inicio = 1;
    while (inicio + n - 1 <= ULTIMO) {
      let bateu = 0;
      for (let c = inicio; c < inicio + n; c++) if ((oc[c] || []).some((i) => i !== ignorar)) bateu = c;
      if (!bateu) return inicio;
      inicio = bateu + 1;
    }
    return null;
  }

  // -- desenho --------------------------------------------------------------------
  function desenhar() {
    // Quem esta digitando nao perde o campo quando a resposta do servidor chega.
    const at = document.activeElement;
    const chave = at && at.dataset ? at.dataset.chave : null;
    let valor, ini, fim;
    if (chave) { valor = at.value; try { ini = at.selectionStart; fim = at.selectionEnd; } catch (e) { /* select */ } }
    desenharTopo();
    desenharFaixas();
    desenharCorpo();
    if (chave) {
      const novo = document.querySelector('[data-chave="' + (window.CSS && CSS.escape ? CSS.escape(chave) : chave) + '"]');
      if (novo) {
        if (valor !== undefined && novo.tagName === 'INPUT') novo.value = valor;
        novo.focus();
        try { if (ini != null) novo.setSelectionRange(ini, fim); } catch (e) { /* number */ }
      }
    }
  }

  function desenharTopo() {
    $('voltar').innerHTML = I.voltar;
    $('bt-versoes').innerHTML = I.versoes;
    $('bt-versoes').disabled = !S;
    const partes = ['universo DMX 1'];
    if (S) {
      partes.push(S.ativo ? 'em uso: versão ' + S.ativo.versao : 'em uso: mapa v3 fixo');
      if (S.simulacao) partes.push('simulação');
    }
    if (salvando || (C && versaoLocal !== versaoServidor)) partes.push('salvando…');
    $('resumo').textContent = partes.join(' · ');
    const abas = $('abas'); abas.textContent = '';
    for (const [k, nome, icone] of [['luzes', 'Luzes', 'luz'], ['cameras', 'Câmeras', 'camera'], ['modelos', 'Modelos', 'modelos']]) {
      abas.append(el('button', {type: 'button', 'aria-pressed': aba === k ? 'true' : 'false', onclick: () => { aba = k; desenhar(); }}, ic(icone), nome));
    }
  }

  function faixaEl(cor, icone, texto, ...botoes) {
    return el('div', {class: 'ap-faixa ' + cor, role: 'status'}, icone ? ic(icone) : null, el('span', {class: 'txt', texto}), ...botoes);
  }

  function desenharFaixas() {
    const f = $('faixas'); f.textContent = '';
    if (semConexao) {
      f.append(faixaEl('vermelho', 'semRede', semConexao.indexOf('Sem conexão') === 0 ? 'Sem conexão com a Ponte. Tento de novo sozinho a cada 5 s.' : semConexao,
        bt('Tentar agora', () => ler())));
    }
    if (!S) return;
    if (S.som_desatualizado) f.append(faixaEl('ambar', 'aviso', 'Atualize o PC do som: ele ainda não conhece o cadastro.'));
    else if (S.som_sem_cadastro) f.append(faixaEl('vermelho', 'aviso', 'O PC do som não aplicou o cadastro ativo: segue nos endereços antigos e nada se move. Veja o registro dele.'));
    if (ident) {
      const resta = Math.max(0, Math.ceil((ident.fim - Date.now()) / 1000));
      const texto = ident.sim
        ? 'Só no desenho (simulação): ' + ident.luz + ' pisca no mapa por ' + resta + ' s.'
        : ident.luz + ' acesa em branco a 30%, sem mover nem piscar. Volta ao que estava em ' + resta + ' s.';
      f.append(faixaEl('azul', 'luz', texto, bt('Apagar agora', apagarIdent)));
    }
    if (feito) f.append(faixaEl('verde', 'certo', 'Ativado. A versão anterior ficou guardada para voltar.'));
    if (S.tem_rascunho) {
      const np = S.problemas.length, nm = S.mudancas.length;
      const texto = np ? 'Rascunho com ' + np + ' problema(s): resolva antes de ativar. As luzes ainda não mudaram.'
        : nm ? 'Rascunho: ' + nm + ' mudança(s). As luzes ainda não mudaram.'
          : 'Rascunho igual ao que está em uso.';
      f.append(faixaEl('ambar', null, texto, bt('Descartar', descartar), bt('Revisar e ativar', abrirRevisao, {class: 'forte'})));
    }
  }

  function desenharCorpo() {
    const corpo = $('corpo'); corpo.textContent = '';
    if (!S || !C) {
      corpo.append(el('div', {class: 'ap-vazio', texto: semConexao ? 'Sem conexão com a Ponte. O cadastro aparece quando ela responder.' : 'Carregando…'}));
      return;
    }
    if (aba === 'luzes') corpo.append(...abaLuzes());
    else if (aba === 'cameras') corpo.append(...abaCameras());
    else corpo.append(...abaModelos());
  }

  // -- aba Luzes ----------------------------------------------------------------------
  function abaLuzes() {
    const oc = ocupacaoTela(), ruins = emConflito(oc);
    const escolhida = C.luzes.find((l) => l.id === sel) || null;
    let ultimo = 0;
    const cels = [];
    for (let c = 1; c <= ULTIMO; c++) {
      const ids = oc[c] || [];
      if (ids.length) ultimo = c;
      const dono = ids.length ? C.luzes.find((l) => l.id === ids[0]) : null;
      const cor = ids.length > 1 ? CONFLITO : ids.length ? (dono ? corGrupo(dono.grupo) : SEM_GRUPO) : LIVRE;
      const classes = ['ap-cel'];
      if (ids.length) classes.push('dono');
      if (escolhida && ids.indexOf(escolhida.id) >= 0) classes.push('sel');
      if (ident && ids.indexOf(ident.luz) >= 0) classes.push('pisca');
      cels.push(el('div', {class: classes.join(' '), style: 'background:' + cor, title: 'canal ' + c + ': ' + (ids.join(' + ') || 'livre'),
        onclick: dono ? () => abrirLuz(dono.id) : null}));
    }
    const legenda = C.grupos.map((g) => el('span', {}, el('i', {class: 'ap-quad', style: 'background:' + corGrupo(g.id)}), g.nome || g.id))
      .concat([el('span', {}, el('i', {class: 'ap-quad', style: 'background:' + CONFLITO}), 'Conflito'),
        el('span', {}, el('i', {class: 'ap-quad', style: 'background:' + LIVRE + ';border:1px solid #33405A'}), 'Livre')]);
    const mapa = el('section', {class: 'ap-cd', 'aria-label': 'Canais 1 a 512'},
      el('div', {class: 'ap-linha', style: 'justify-content:space-between;margin-bottom:10px'}, el('b', {texto: 'Canais 1 a 512'}),
        el('span', {class: 'ap-suave', texto: (ultimo < ULTIMO ? 'livre do ' + (ultimo + 1) + ' ao 512 · ' : '') + 'toque ou passe o mouse num quadrado para ver de quem é'})),
      el('div', {class: 'ap-mapa'}, cels),
      el('div', {class: 'ap-legenda'}, legenda));

    const colLista = el('div', {class: 'ap-lista'},
      el('div', {class: 'ap-linha'}, el('b', {style: 'flex:1;font-size:17px', texto: 'Luzes do templo'}),
        bt([ic('mais'), 'Nova luz'], () => { wiz = {passo: 1}; sel = null; desenhar(); const f = document.querySelector('.ap-ficha'); if (f && f.getBoundingClientRect().top > window.innerHeight) f.scrollIntoView({behavior: 'smooth', block: 'start'}); }, {class: 'forte', title: 'Cadastrar uma luz nova'})));
    if (versaoLocal === versaoServidor && S.problemas.length) {
      colLista.append(el('div', {class: 'ap-caixa vermelho', role: 'alert'}, el('b', {texto: 'Impede ativar:'}),
        el('ul', {}, S.problemas.map((p) => el('li', {texto: p})))));
    }
    if (!C.luzes.length) colLista.append(el('div', {class: 'ap-vazio', texto: 'Nenhuma luz no cadastro. Toque em Nova luz para começar.'}));
    const gruposUsados = C.grupos.map((g) => g.id);
    const semGrupo = C.luzes.filter((l) => !gruposUsados.includes(l.grupo));
    const blocos = C.grupos.map((g) => [g.id, g.nome || g.id, C.luzes.filter((l) => l.grupo === g.id)]);
    if (semGrupo.length) blocos.push([null, 'Sem grupo', semGrupo]);
    for (const [gid, nome, luzes] of blocos) {
      if (!luzes.length) continue;
      const m0 = luzes[0];
      colLista.append(el('div', {},
        el('div', {class: 'ap-grupo-tit'}, el('i', {class: 'ap-quad', style: 'background:' + (gid ? corGrupo(gid) : SEM_GRUPO)}), el('b', {texto: nome}),
          el('span', {class: 'ap-suave', texto: nomeModelo(m0.modelo) + ' · ' + luzes.length + (luzes.length === 1 ? ' luz' : ' luzes')})),
        el('div', {class: 'ap-linha'}, luzes.map((l) => botaoLuz(l, ruins)))));
    }

    const colFicha = el('section', {class: 'ap-cd ap-ficha', 'aria-label': 'Ficha'});
    if (wiz) colFicha.append(...novaLuz(oc));
    else if (escolhida) colFicha.append(...ficha(escolhida, oc));
    else colFicha.append(el('div', {class: 'ap-dica', texto: 'Toque numa luz para ver e mudar o modelo, o modo e o endereço.'}));
    return [mapa, el('div', {class: 'ap-duas'}, colLista, colFicha)];
  }

  function botaoLuz(l, ruins) {
    const n = largura(l), ruim = ruins.has(l.id), m = modelo(l.modelo);
    const aviso = ruim ? ['conflito', '#FF8A8B'] : !m ? ['sem modelo', '#FF8A8B'] : !n ? ['sem modo', '#FF8A8B']
      : m.confianca === 'a_medir' ? ['canais a medir', '#FFC75A'] : null;
    const classes = 'ap-lz' + (l.id === sel ? ' sel' : '') + (ruim ? ' ruim' : '');
    return el('button', {type: 'button', class: classes, 'aria-pressed': l.id === sel ? 'true' : 'false', title: nomeModelo(l.modelo) + ' · ' + (l.modo || ''),
      onclick: () => abrirLuz(l.id)},
    el('b', {texto: l.id}), el('span', {class: 'ap-suave', texto: Number.isInteger(l.endereco) ? faixa(l.endereco, n) : 'sem endereço'}),
    aviso ? el('small', {style: 'color:' + aviso[1], texto: aviso[0]}) : null);
  }

  // No celular a ficha fica embaixo da lista: leva a pessoa ate ela.
  function abrirLuz(id) {
    sel = id; wiz = null; desenhar();
    const f = document.querySelector('.ap-ficha');
    if (f && f.getBoundingClientRect().top > window.innerHeight) f.scrollIntoView({behavior: 'smooth', block: 'start'});
  }
  function editarLuz(l, mud) { Object.assign(C.luzes.find((x) => x.id === l.id) || l, mud); mudou(); }

  // Os problemas do servidor que falam desta luz ou do grupo dela (os de canais
  // divididos ja aparecem na caixa vermelha de conflito).
  function problemasDa(l) {
    if (versaoLocal !== versaoServidor) return [];
    const fala = (p, palavra) => new RegExp('(^|[^A-Za-z0-9_-])' + palavra.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([^A-Za-z0-9_-]|$)').test(p);
    return S.problemas.filter((p) => p.indexOf('usam os mesmos canais') < 0 && (fala(p, l.id) || (l.grupo && fala(p, 'grupo ' + l.grupo))));
  }

  function ficha(l, oc) {
    const m = modelo(l.modelo), n = largura(l), e = l.endereco;
    const temEnd = Number.isInteger(e);
    const outros = new Set();
    if (temEnd) for (let c = e; c < e + n; c++) (oc[c] || []).forEach((x) => { if (x !== l.id) outros.add(x); });
    const passa = temEnd && n && e + n - 1 > ULTIMO;
    const sug = primeiroLivre(oc, n, l.id);
    const partes = [];
    partes.push(el('div', {class: 'ap-linha'},
      el('b', {style: 'flex:1;font-size:20px', texto: l.id + ' · ' + nomeGrupo(l.grupo)}),
      bt([ic('luz'), 'Identificar'], () => identificar(l), {title: 'Acender só esta luz por 20 s, para achar qual é no templo', disabled: !n})));

    partes.push(el('div', {}, el('span', {class: 'ap-lb', texto: 'Modelo'}),
      el('div', {class: 'ap-linha'}, modelosDe('luz').map(([id, mm]) => escolha(mm.nome || id, id === l.modelo,
        () => { if (id !== l.modelo) editarLuz(l, {modelo: id, modo: modosDe(mm)[0]}); })),
      !m ? el('span', {class: 'ap-suave', texto: 'O modelo ' + (l.modelo || '') + ' não existe mais.'}) : null)));
    if (m) {
      partes.push(el('div', {}, el('span', {class: 'ap-lb', texto: 'Modo (o display do aparelho mostra, ex.: 14CH)'}),
        el('div', {class: 'ap-linha'}, modosDe(m).map((k) => escolha(k, k === l.modo, () => { if (k !== l.modo) editarLuz(l, {modo: k}); })))));
    }
    partes.push(el('div', {}, el('span', {class: 'ap-lb', texto: 'Grupo'}),
      el('div', {class: 'ap-linha'}, C.grupos.map((g) => escolha(g.nome || g.id, g.id === l.grupo, () => { if (g.id !== l.grupo) editarLuz(l, {grupo: g.id}); })))));

    const mudarEnd = (v) => { if (Number.isInteger(v) && v >= 1 && v <= ULTIMO && v !== l.endereco) editarLuz(l, {endereco: v}); else desenhar(); };
    partes.push(el('div', {}, el('span', {class: 'ap-lb', texto: 'Endereço inicial'}),
      el('div', {class: 'ap-end'},
        btIc('menos', 'Endereço menos 1', () => mudarEnd((temEnd ? e : 2) - 1), {disabled: temEnd && e <= 1}),
        el('input', {class: 'ap-in', type: 'number', inputmode: 'numeric', min: 1, max: ULTIMO, 'aria-label': 'Endereço inicial', 'data-chave': 'end-' + l.id,
          valor: temEnd ? String(e) : '', onchange: (ev) => mudarEnd(parseInt(ev.target.value, 10)),
          onkeydown: (ev) => { if (ev.key === 'Enter') ev.target.blur(); }}),
        btIc('mais', 'Endereço mais 1', () => mudarEnd((temEnd ? e : 0) + 1), {disabled: temEnd && e >= ULTIMO}))));

    if (outros.size || passa) {
      const texto = outros.size ? 'Divide canais com ' + Array.from(outros).join(', ') + '.' : 'Passa do canal 512.';
      partes.push(el('div', {class: 'ap-caixa vermelho', role: 'alert'}, el('span', {texto}),
        sug ? bt('Usar ' + sug, () => editarLuz(l, {endereco: sug}), {title: 'O primeiro lugar com ' + n + ' canais livres'})
          : el('span', {texto: 'Não há ' + n + ' canais livres seguidos.'})));
    }
    const probs = problemasDa(l);
    if (probs.length) partes.push(el('div', {class: 'ap-caixa vermelho'}, el('ul', {}, probs.map((p) => el('li', {texto: p})))));

    if (temEnd && n) {
      partes.push(el('div', {class: 'ap-no-aparelho'},
        el('span', {}, 'No aparelho: ', el('b', {texto: 'd' + tres(e)}), ', modo ', el('b', {texto: l.modo}), ' · canais ' + faixa(e, n)),
        l.equipamento
          ? el('a', {href: '/templo#modelo:' + encodeURIComponent(l.equipamento), title: 'Abrir o desenho do templo com este aparelho'}, ic('pino'), 'posicionar no desenho')
          : el('span', {class: 'ap-suave', texto: 'sem posição no desenho'})));
    }
    if (n) {
      partes.push(el('div', {}, canaisDe(l).map((c, i) => linhaCanal(temEnd ? String(e + i) : '+' + i, c))));
    } else if (m) {
      partes.push(el('div', {class: 'ap-caixa ambar', texto: 'Escolha um modo com canais.'}));
    }
    partes.push(el('div', {}, bt([ic('lixo'), 'Tirar do cadastro'], () => {
      C.luzes = C.luzes.filter((x) => x.id !== l.id); sel = null; mudou(); avisar(l.id + ' saiu do rascunho.');
    }, {class: 'perigo'})));
    return partes;
  }

  // Uma linha de canal: numero, funcao, cadeado (sempre 0), faixa proibida, aberto.
  function linhaCanal(num, c, controle) {
    c = c && typeof c === 'object' ? c : {};
    const trava = travado(c);
    const proibido = Array.isArray(c.proibido) ? c.proibido.filter((f) => Array.isArray(f) && f.length === 2) : [];
    const textoFaixa = c.nota && proibido.length ? c.nota : proibido.map((f) => f[0] + '–' + f[1]).join(', ') + ' proibido';
    return el('div', {class: 'ap-row'},
      el('span', {class: 'num', texto: num}),
      controle || el('span', {class: 'func' + (trava ? ' travada' : ''), title: c.nota || null, texto: c.rotulo || nomeFuncao(c.funcao)}),
      trava ? el('span', {class: 'ap-pill trava', title: 'Sai sempre 0: não destrava'}, ic('trava'), 'sempre 0') : null,
      c.funcao === 'a_medir' ? el('span', {class: 'ap-pill trava', texto: 'a medir', title: 'Ainda não medido no aparelho'}) : null,
      c.funcao === 'estrobo' && !trava ? el('span', {class: 'ap-pill perigo', texto: 'estrobo: sai 0', title: 'O estrobo sai 0 em cena, mesa e rede'}) : null,
      proibido.length ? el('span', {class: 'ap-pill perigo', texto: textoFaixa, title: 'Esta faixa sai 0 (estrobo)'}) : null,
      Number.isInteger(c.aberto) ? el('span', {class: 'ap-pill aberto', texto: 'aberto ' + c.aberto, title: 'Valor que deixa a luz aberta'}) : null);
  }

  // -- Nova luz em 3 passos -------------------------------------------------------------
  function sugerirNome(gid) {
    const ids = new Set(C.luzes.map((l) => l.id));
    const doGrupo = C.luzes.filter((l) => l.grupo === gid).map((l) => l.id);
    const m = doGrupo.length ? /^(.*?)(\d+)$/.exec(doGrupo[0]) : null;
    const prefixo = m ? m[1] : 'L';
    let n = 1;
    for (const id of doGrupo) { const k = new RegExp('^' + prefixo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(\\d+)$').exec(id); if (k) n = Math.max(n, +k[1] + 1); }
    while (ids.has(prefixo + n)) n++;
    return prefixo + n;
  }

  function novaLuz(oc) {
    const w = wiz, partes = [];
    partes.push(el('div', {class: 'ap-linha'}, el('b', {style: 'flex:1;font-size:17px', texto: 'Nova luz · passo ' + w.passo + ' de 3'}),
      w.passo > 1 ? bt('Voltar', () => { w.passo--; desenhar(); }) : null,
      bt('Cancelar', () => { wiz = null; desenhar(); })));
    if (w.passo === 1) {
      const mods = modelosDe('luz');
      partes.push(el('span', {class: 'ap-lb', texto: 'Qual é o modelo?'}));
      if (!mods.length) partes.push(el('div', {class: 'ap-vazio', texto: 'Nenhum modelo de luz cadastrado.'}));
      for (const [id, m] of mods) {
        partes.push(el('button', {type: 'button', class: 'ap-lz largo', onclick: () => {
          wiz = {passo: 2, modelo: id}; const ms = modosDe(m); if (ms.length === 0) wiz.passo = 1; desenhar();
        }}, el('b', {texto: m.nome || id}), el('span', {class: 'ap-suave', texto: (protegido(id) ? CONFIANCA[m.confianca] || 'catálogo' : 'seu modelo') + ' · ' + modosDe(m).join(', ')})));
      }
      partes.push(el('a', {href: '#', style: 'color:#A9C2FF;min-height:44px;display:inline-flex;align-items:center', onclick: (ev) => { ev.preventDefault(); wiz = null; aba = 'modelos'; desenhar(); }},
        'O modelo não está aqui: criar na aba Modelos'));
    } else if (w.passo === 2) {
      const m = modelo(w.modelo);
      partes.push(el('span', {class: 'ap-lb', texto: 'Em que modo está o aparelho? (o display mostra, ex.: 14CH)'}));
      partes.push(el('div', {class: 'ap-linha'}, modosDe(m).map((k) => bt(k + ' · ' + (Array.isArray(m.modos[k]) ? m.modos[k].length : 0) + ' canais', () => {
        // O grupo sugerido: o que ja junta luzes deste modelo e modo.
        const igual = C.luzes.find((l) => l.modelo === w.modelo && l.modo === k && grupoDe(l.grupo));
        w.modo = k; w.passo = 3; w.grupo = igual ? igual.grupo : null; w.nome = sugerirNome(w.grupo); desenhar();
      }, {style: 'min-width:120px'}))));
    } else {
      const n = largura({modelo: w.modelo, modo: w.modo});
      const end = primeiroLivre(oc, n, null);
      const nome = (w.nome || '').trim();
      const repetido = C.luzes.some((l) => l.id === nome);
      const nomeOk = ID_OK.test(nome) && !repetido;
      partes.push(el('label', {class: 'ap-lb'}, 'Nome curto (letras, números, - e _)',
        el('input', {class: 'ap-in', valor: w.nome || '', placeholder: 'T7', maxlength: 32, 'data-chave': 'wiz-nome', autocomplete: 'off',
          oninput: (ev) => { w.nome = ev.target.value; const okAgora = ID_OK.test(w.nome.trim()) && !C.luzes.some((l) => l.id === w.nome.trim()); const b = $('wiz-add'); if (b) b.disabled = !okAgora || !end; const d = $('wiz-dica'); if (d) d.hidden = okAgora; }})));
      partes.push(el('span', {id: 'wiz-dica', class: 'ap-suave', style: 'color:#FF8A8B', hidden: nomeOk, texto: repetido ? 'Já existe uma luz com esse nome.' : 'Use só letras, números, - e _ (sem espaço).'}));
      partes.push(el('div', {}, el('span', {class: 'ap-lb', texto: 'Grupo'}),
        el('div', {class: 'ap-linha'}, C.grupos.map((g) => escolha(g.nome || g.id, g.id === w.grupo, () => {
          const antes = sugerirNome(w.grupo);
          w.grupo = g.id; if (!w.nome || w.nome === antes) w.nome = sugerirNome(g.id); desenhar();
        })))));
      partes.push(end
        ? el('div', {class: 'ap-caixa verde'}, el('span', {}, el('b', {texto: 'Endereço ' + end}), ' (canais ' + faixa(end, n) + '): o primeiro lugar livre. No aparelho, coloque ',
          el('b', {texto: 'd' + tres(end)}), '.'))
        : el('div', {class: 'ap-caixa vermelho', texto: 'Não há ' + n + ' canais livres seguidos. Tire ou mova uma luz antes.'}));
      partes.push(bt([ic('mais'), 'Pôr no rascunho'], () => {
        const id = (w.nome || '').trim();
        const luz = {id, modelo: w.modelo, modo: w.modo, endereco: end};
        if (w.grupo) luz.grupo = w.grupo;
        C.luzes.push(luz); sel = id; wiz = null; mudou();
      }, {class: 'forte', id: 'wiz-add', disabled: !nomeOk || !end}));
    }
    return partes;
  }

  // -- Identificar ----------------------------------------------------------------------
  let identTimer = null;
  function comecarIdent(luz, segundos, sim) {
    ident = {luz, fim: Date.now() + segundos * 1000, sim};
    clearInterval(identTimer);
    identTimer = setInterval(() => {
      if (!ident || Date.now() >= ident.fim) { ident = null; clearInterval(identTimer); desenhar(); return; }
      desenharFaixas();
    }, 1000);
    desenhar();
  }
  async function apagarIdent() {
    const era = ident;
    ident = null; clearInterval(identTimer); desenhar();
    if (era && !era.sim) {
      const r = await chamar('POST', '/api/aparelhos/identificar/apagar', {});
      if (!r.ok) avisar(r.j.erro || 'Não consegui apagar.', true);
    }
  }
  async function pedirIdent(l, confirmado) {
    const r = await chamar('POST', '/api/aparelhos/identificar', {luz: l.id, confirmado});
    if (r.ok && r.j.so_desenho) { comecarIdent(l.id, 20, true); return null; }
    if (r.ok) { comecarIdent(l.id, Number(r.j.segundos) || 20, false); return null; }
    return r;
  }
  async function identificar(l) {
    if (!(await salvarJa())) { avisar('Salve o rascunho antes: sem conexão com a Ponte.', true); return; }
    if (S.simulacao) {
      const r = await pedirIdent(l, false);
      if (r) avisar(r.j.erro || 'Não deu para identificar.', true);
      return;
    }
    janela('Identificar ' + l.id, [el('p', {texto: 'Isto acende ' + l.id + ' de verdade no templo. Não use com culto acontecendo.'})],
      [bt('Cancelar', fecharJanela), bt([ic('luz'), 'Acender ' + l.id], async () => {
        fecharJanela();
        const r = await pedirIdent(l, true);
        if (r) avisar(r.j.erro || 'Não deu para identificar.', true);
      }, {class: 'forte'})]);
  }

  // -- janela (dialog) ----------------------------------------------------------------------
  function janela(titulo, conteudo, botoes) {
    const d = $('dlg'); d.textContent = '';
    d.append(el('div', {class: 'ap-col'}, el('h3', {texto: titulo}), ...conteudo, el('div', {class: 'dlg-botoes'}, ...botoes)));
    if (!d.open) { if (d.showModal) d.showModal(); else d.setAttribute('open', ''); }
  }
  function fecharJanela() { const d = $('dlg'); if (d.open) { if (d.close) d.close(); else d.removeAttribute('open'); } }

  // -- rascunho: descartar, revisar, ativar, versoes ---------------------------------------
  function descartar() {
    janela('Descartar o rascunho?', [el('p', {texto: 'As mudanças que ainda não foram ativadas se perdem. As luzes continuam como estão.'})],
      [bt('Voltar', fecharJanela), bt('Descartar', async () => {
        fecharJanela();
        clearTimeout(salvarTimer); salvarTimer = null;
        while (salvando) await espera(50);
        const r = await chamar('DELETE', '/api/aparelhos/rascunho');
        if (!r.ok) { avisar(r.j.erro || 'Não consegui descartar.', true); return; }
        versaoLocal++; versaoServidor = versaoLocal; feito = false;
        await ler(true);
        avisar('Rascunho descartado.');
      }, {class: 'perigo'})]);
  }

  async function abrirRevisao() {
    if (!(await salvarJa())) { avisar('Sem conexão com a Ponte: o rascunho ainda não foi salvo.', true); return; }
    await ler();
    if (!S) return;
    const np = S.problemas.length;
    const conteudo = [];
    if (np) {
      conteudo.push(el('div', {class: 'ap-caixa vermelho'}, el('b', {texto: 'Resolva antes de ativar:'}), el('ul', {}, S.problemas.map((p) => el('li', {texto: p})))));
    } else if (S.mudancas.length) {
      conteudo.push(el('b', {texto: 'O que muda'}), el('ul', {}, S.mudancas.map((m) => el('li', {texto: m}))));
    } else {
      conteudo.push(el('p', {texto: 'Nada muda em relação ao que está em uso.'}));
    }
    if (S.avisos.length) conteudo.push(el('div', {class: 'ap-caixa ambar'}, el('b', {texto: 'Atenção'}), el('ul', {}, S.avisos.map((a) => el('li', {texto: a})))));
    conteudo.push(el('p', {class: 'ap-suave', texto: 'Cenas salvas que usavam os canais antigos de uma luz que mudou de endereço ficam sem efeito nela.'}));
    janela('Revisar antes de ativar', conteudo, [bt('Voltar', fecharJanela),
      bt([ic('certo'), 'Ativar'], ativar, {class: 'forte', disabled: np > 0 || !S.tem_rascunho,
        title: np ? 'Resolva os problemas antes de ativar' : 'Pôr o rascunho em uso agora'})]);
  }

  async function ativar() {
    const r = await chamar('POST', '/api/aparelhos/ativar', {confirmado: true});
    if (!r.ok) {
      const extra = Array.isArray(r.j.problemas) && r.j.problemas.length ? ' ' + r.j.problemas.join(' ') : '';
      avisar((r.j.erro || 'Não consegui ativar.') + extra, true);
      await ler();
      return;
    }
    fecharJanela();
    feito = true;
    await ler(true);
  }

  function rotuloVersao(nome) {
    const m = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})-v(\d+)$/.exec(nome);
    return m ? m[3] + '/' + m[2] + '/' + m[1] + ' às ' + m[4] + ':' + m[5] + ' · versão ' + m[7] + (m[7] === '0' ? ' (mapa v3)' : '') : nome;
  }
  async function abrirVersoes() {
    const r = await chamar('GET', '/api/aparelhos/versoes');
    if (!r.ok) { avisar(r.j.erro || 'Não consegui ler as versões.', true); return; }
    const versoes = textos(r.j.versoes);
    const conteudo = [el('p', {texto: 'A versão escolhida vira o rascunho (o rascunho atual é trocado). Nada muda nas luzes até você ativar.'})];
    if (!versoes.length) conteudo.push(el('div', {class: 'ap-vazio', texto: 'Ainda não há versões guardadas. Cada Ativar guarda a anterior aqui.'}));
    conteudo.push(el('div', {class: 'ap-col', style: 'gap:8px;overflow:auto;max-height:50vh'}, versoes.map((v) => el('button', {type: 'button', class: 'ap-lz largo', onclick: async () => {
      clearTimeout(salvarTimer); salvarTimer = null;
      while (salvando) await espera(50);
      const x = await chamar('POST', '/api/aparelhos/versoes/' + encodeURIComponent(v) + '/rascunho', {});
      if (!x.ok) { avisar(x.j.erro || 'Não consegui trazer a versão.', true); return; }
      fecharJanela();
      versaoLocal++; versaoServidor = versaoLocal; feito = false;
      await ler(true);
      avisar('A versão virou rascunho: revise e ative.');
    }}, el('b', {texto: rotuloVersao(v)})))));
    janela('Voltar a uma versão', conteudo, [bt('Fechar', fecharJanela)]);
  }

  // -- aba Câmeras --------------------------------------------------------------------------
  function abaCameras() {
    const partes = [el('div', {class: 'ap-caixa cinza', texto: 'A Ponte ainda não comanda câmeras pelo cadastro. Aqui fica o que cada modelo diz que a câmera tem.'})];
    if (!C.cameras.length) { partes.push(el('div', {class: 'ap-vazio', texto: 'Nenhuma câmera no cadastro.'})); return partes; }
    partes.push(el('div', {class: 'ap-cams'}, C.cameras.map(cartaoCamera)));
    return partes;
  }
  function cartaoCamera(c) {
    const m = modelo(c.modelo);
    const rec = m ? obj(m.recursos) : {};
    const linhas = [];
    const par = (rotulo, valor) => (valor ? el('div', {class: 'ap-row'}, el('span', {class: 'ap-suave', style: 'width:110px;flex:none', texto: rotulo}), el('span', {class: 'func', texto: valor})) : null);
    const temRec = [rec.pan && rec.tilt ? 'PTZ' : rec.pan ? 'pan' : rec.tilt ? 'tilt' : null, rec.zoom ? 'zoom' : null, rec.foco ? 'foco' : null,
      rec.iris ? 'íris' : null, rec.home ? 'posição inicial' : null, rec.tally ? 'tally' : null].filter(Boolean);
    linhas.push(par('Modelo', m ? (m.nome || c.modelo) : (c.modelo ? c.modelo + ' (não existe)' : 'sem modelo')));
    linhas.push(par('Tem', temRec.join(', ')));
    linhas.push(par('Posições', Number.isInteger(rec.presets) ? String(rec.presets) + ' guardadas na câmera' : null));
    linhas.push(par('Ligação', m && Array.isArray(m.ligacao) ? m.ligacao.map((x) => String(x).toUpperCase()).join(', ') : null));
    linhas.push(par('Protocolo', m && m.protocolo ? String(m.protocolo).toUpperCase() : null));
    const rede = obj(c.rede);
    linhas.push(par('Rede', rede.ip ? rede.ip + (rede.porta ? ':' + rede.porta : '') : null));
    linhas.push(par('Fonte no OBS', c.fonte_obs || null));
    linhas.push(par('Endereço DMX', Number.isInteger(c.endereco) ? 'd' + tres(c.endereco) : null));
    const controles = m && Array.isArray(m.controles) ? m.controles : [];
    return el('div', {class: 'ap-cd ap-col'},
      el('b', {style: 'font-size:17px', texto: c.nome || c.id}),
      el('div', {}, linhas),
      controles.length ? el('details', {}, el('summary', {style: 'min-height:44px;display:flex;align-items:center;cursor:pointer', texto: 'Controles que o modelo diz'}),
        el('ul', {class: 'ap-suave'}, controles.map((k) => el('li', {texto: nomeFuncao(k.funcao) + (Array.isArray(k.opcoes) ? ': ' + k.opcoes.join(' ou ') : (k.min != null ? ': ' + k.min + ' a ' + k.max : ''))})))) : null,
      m && m.nota ? el('div', {class: 'ap-caixa cinza', texto: m.nota}) : null,
      c.equipamento ? el('a', {href: '/templo#modelo:' + encodeURIComponent(c.equipamento), style: 'color:#A9C2FF;min-height:44px;display:inline-flex;align-items:center;gap:6px'}, ic('pino'), 'posicionar no desenho') : null);
  }

  // -- aba Modelos ----------------------------------------------------------------------------
  function idLivre(base) {
    let id = base.slice(0, 32), n = 2;
    while (S.catalogo[id] || C.modelos[id]) id = (base.slice(0, 29) + '-' + n++);
    return id;
  }
  function duplicar(id) {
    const m = modelo(id);
    if (!m) return;
    const novo = limparModelo(m);
    delete novo.protegido;
    delete novo.motor;          // validar recusa motor em modelo do usuario (Ruling 6)
    const nid = idLivre(id + '-copia');
    novo.id = nid;
    novo.nome = (m.nome || id) + ' (cópia)';
    novo.fonte = 'cópia de ' + (m.nome || id);
    C.modelos[nid] = novo;
    msel = nid; mmodo = modosDe(novo).indexOf(mmodo) >= 0 ? mmodo : modosDe(novo)[0];
    mudou();
    avisar('Cópia criada: agora dá para mudar os canais.');
  }
  function novoModelo() {
    const nid = idLivre('novo');
    C.modelos[nid] = {id: nid, nome: 'Modelo novo', categoria: 'luz', confianca: 'manual', fonte: 'feito na tela de aparelhos', modos: {'1CH': [{funcao: 'forca'}]}};
    msel = nid; mmodo = '1CH';
    mudou();
  }
  // Renomeia um modo e leva junto as luzes que o usam.
  function renomearModo(mid, de, para) {
    const m = C.modelos[mid];
    if (!m || de === para || !para || m.modos[para]) return false;
    const novo = {};
    for (const [k, v] of Object.entries(m.modos)) novo[k === de ? para : k] = v;
    m.modos = novo;
    C.luzes.forEach((l) => { if (l.modelo === mid && l.modo === de) l.modo = para; });
    if (mmodo === de) mmodo = para;
    return true;
  }
  // Depois de mudar o numero de canais, um modo chamado "NCH" acompanha.
  function ajustarNomeModo(mid, modo) {
    const m = C.modelos[mid], n = m.modos[modo].length;
    if (/^\d+CH$/.test(modo) && modo !== n + 'CH' && !m.modos[n + 'CH']) renomearModo(mid, modo, n + 'CH');
  }

  function abaModelos() {
    const todos = modelosDe('luz').concat(modelosDe('camera'));
    if (!msel || !modelo(msel)) msel = todos.length ? todos[0][0] : null;
    const colLista = el('div', {class: 'ap-col'});
    if (!todos.length) colLista.append(el('div', {class: 'ap-vazio', texto: 'Nenhum modelo.'}));
    for (const [id, m] of todos) {
      const n = usam(id);
      colLista.append(el('button', {type: 'button', class: 'ap-lz largo' + (id === msel ? ' sel' : ''), 'aria-pressed': id === msel ? 'true' : 'false',
        onclick: () => { msel = id; mmodo = null; desenhar(); }},
      el('b', {texto: m.nome || id}),
      el('span', {class: 'ap-suave', texto: (m.categoria === 'camera' ? 'Câmera' : 'Luz') + ' · ' + (protegido(id) ? 'catálogo' : 'seu modelo')}),
      el('small', {class: 'ap-suave', texto: n === 1 ? '1 aparelho usa' : n + ' aparelhos usam'})));
    }
    colLista.append(bt([ic('mais'), 'Novo modelo'], novoModelo, {title: 'Modelo de luz novo, para preencher canal a canal'}));
    const ficha = el('section', {class: 'ap-cd ap-col', 'aria-label': 'Modelo'});
    if (msel) ficha.append(...fichaModelo(msel, modelo(msel)));
    return [el('div', {class: 'ap-modelos'}, colLista, ficha)];
  }

  function fichaModelo(id, m) {
    const prot = protegido(id), luz = (m.categoria || 'luz') === 'luz', partes = [];
    const modos = modosDe(m);
    if (!mmodo || modos.indexOf(mmodo) < 0) mmodo = modos[0] || null;
    const emUso = usam(id);
    partes.push(el('div', {class: 'ap-linha'},
      prot ? el('b', {style: 'flex:1;font-size:20px', texto: m.nome || id})
        : el('input', {class: 'ap-in', style: 'flex:1;font-size:18px;font-weight:700;min-width:160px', 'aria-label': 'Nome do modelo', valor: m.nome || '', 'data-chave': 'mnome-' + id,
          onchange: (ev) => { const v = ev.target.value.trim(); if (v && v !== m.nome) { C.modelos[id].nome = v; mudou(); } }}),
      luz ? bt([ic('copia'), 'Duplicar'], () => duplicar(id), {title: 'Fazer uma cópia que dá para mudar'}) : null,
      !prot ? btIc('lixo', emUso ? 'Em uso: não dá para apagar' : 'Apagar este modelo', () => { delete C.modelos[id]; msel = null; mudou(); },
        {disabled: emUso > 0, class: 'ap-ic perigo'}) : null));
    if (prot) {
      partes.push(el('div', {class: 'ap-caixa cinza', texto: 'Modelo do catálogo (' + (CONFIANCA[m.confianca] || m.confianca || 'sem dado') + '). ' + (m.fonte ? m.fonte + '. ' : '') + 'Protegido: para mudar, duplique.'}));
    }
    if (m.motor === 'beam') partes.push(el('div', {class: 'ap-caixa cinza', texto: 'Comandado pela tela Beam.'}));
    if (!luz) {
      const rec = obj(m.recursos);
      partes.push(el('div', {class: 'ap-caixa cinza', texto: 'Câmera: ' + (Object.keys(rec).filter((k) => rec[k]).map((k) => (k === 'presets' ? rec[k] + ' posições' : k)).join(', ') || 'sem recursos cadastrados') + '.'}));
      if (m.nota) partes.push(el('p', {class: 'ap-suave', texto: m.nota}));
      return partes;
    }
    partes.push(el('div', {}, el('span', {class: 'ap-lb', texto: 'Modos'}),
      el('div', {class: 'ap-linha'}, modos.map((k) => escolha(k, k === mmodo, () => { mmodo = k; desenhar(); })),
        !prot ? bt([ic('mais'), 'Novo modo'], () => {
          let k = '1CH', n = 2; while (m.modos[k]) k = '1CH-' + n++;
          C.modelos[id].modos[k] = [{funcao: 'forca'}]; mmodo = k; mudou();
        }, {title: 'Outro modo do mesmo aparelho'}) : null)));
    if (!mmodo) { partes.push(el('div', {class: 'ap-caixa ambar', texto: 'Este modelo não tem modo com canais.'})); return partes; }
    const canais = m.modos[mmodo];
    if (!prot) {
      partes.push(el('label', {class: 'ap-lb'}, 'Nome do modo (como o display mostra)',
        el('input', {class: 'ap-in', valor: mmodo, maxlength: 16, 'data-chave': 'mmodo-' + id, onchange: (ev) => {
          const v = ev.target.value.trim();
          if (renomearModo(id, mmodo, v)) mudou(); else { if (v !== mmodo) avisar(v ? 'Já existe um modo com esse nome.' : 'O modo precisa de um nome.', true); desenhar(); }
        }})));
    }
    const opcoes = S.funcoes.luz;
    partes.push(el('div', {}, (Array.isArray(canais) ? canais : []).map((c, i) => {
      if (prot) return linhaCanal('+' + i, c);
      c = c && typeof c === 'object' ? c : {};
      // Canal travado (sempre 0, sem_uso incluso) ou estrobo nao muda de funcao
      // (Ruling 21). Canal novo nasce a_medir, que muda a vontade.
      const travadoAqui = fixo(c);
      const select = el('select', {class: 'ap-in', 'aria-label': 'Função do canal +' + i, 'data-chave': 'func-' + id + '-' + mmodo + '-' + i, style: 'min-height:44px',
        disabled: travadoAqui,
        title: travadoAqui ? (c.funcao === 'estrobo' ? 'Estrobo: não muda de função (sai 0)' : 'Canal travado: não muda') : null,
        onchange: (ev) => {
          if (travadoAqui) { desenhar(); return; }
          // Funcao nova: o rotulo e a nota eram da antiga. A faixa proibida e a trava ficam (seguranca).
          const novo = {funcao: ev.target.value};
          if (c.sempre_zero === true) novo.sempre_zero = true;
          if (Array.isArray(c.proibido)) novo.proibido = copia(c.proibido);
          if (Number.isInteger(c.aberto) && novo.funcao === 'obturador') novo.aberto = c.aberto;
          C.modelos[id].modos[mmodo][i] = novo; mudou();
        }}, opcoes.map((f) => el('option', {value: f, selected: f === c.funcao, texto: nomeFuncao(f)})));
      if (opcoes.indexOf(c.funcao) < 0) select.prepend(el('option', {value: c.funcao, selected: true, texto: String(c.funcao)}));
      return linhaCanal('+' + i, c, select);
    })));
    if (!prot) {
      partes.push(el('div', {class: 'ap-linha'},
        bt([ic('mais'), 'Adicionar canal'], () => { C.modelos[id].modos[mmodo].push({funcao: 'a_medir'}); ajustarNomeModo(id, mmodo); mudou(); },
          {title: 'O canal novo entra como "a medir": escolha a função depois de testar no aparelho'}),
        bt([ic('menos'), 'Tirar o último'], () => {
          const l = C.modelos[id].modos[mmodo];
          if (l.length > 1 && !naoSai(l[l.length - 1])) { l.pop(); ajustarNomeModo(id, mmodo); mudou(); }
        }, {disabled: canais.length <= 1 || naoSai(canais[canais.length - 1]),
          title: naoSai(canais[canais.length - 1]) ? 'O último canal tem trava ou faixa proibida: não sai' : null}),
        modos.length > 1 ? bt([ic('lixo'), 'Apagar modo'], () => {
          delete C.modelos[id].modos[mmodo]; mmodo = null; mudou();
        }, {class: 'perigo', disabled: C.luzes.some((l) => l.modelo === id && l.modo === mmodo), title: 'Só dá para apagar um modo que nenhuma luz usa'}) : null));
      if (emUso) partes.push(el('p', {class: 'ap-suave', texto: 'Mudar o número de canais move o fim das luzes que usam este modelo: confira o mapa na aba Luzes.'}));
    }
    return partes;
  }

  // -- partida --------------------------------------------------------------------------
  $('bt-versoes').addEventListener('click', abrirVersoes);
  window.addEventListener('beforeunload', (ev) => { if (C && versaoLocal !== versaoServidor) { salvar(); ev.preventDefault(); ev.returnValue = ''; } });
  desenhar();
  ler();
})();
