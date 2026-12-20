/* Construtor de apresentacao: criar do zero, importar e montar o roteiro de cenas.
   Cada mudanca vai na hora para o rascunho pela acao `editar` (a mesma do modo
   Editar do GO); o servidor segue o rascunho e vale do proximo GO. A tela abre
   uma sessao de TREINO (nada vai para a igreja) so para poder editar.
   Dados do servidor entram sempre por textContent/atributos, nunca innerHTML. */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const operadorId = (() => {   // o mesmo aparelho/operador da tela do GO
    let v = localStorage.getItem('apresentacao.operador');
    if (!v) { v = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now()); localStorage.setItem('apresentacao.operador', v); }
    return v;
  })();
  const ZONAS = [['palco_principal', 'Palco principal'], ['cafeteria', 'Cafeteria'], ['parte_inferior', 'Parte de baixo'],
    ['foco_anjo', 'Foco do anjo'], ['plateia', 'Plateia']];
  const TRANSMISSOES = [['', 'Nenhuma'], ['iniciar_transmissao', 'Iniciar a transmissão'], ['parar_transmissao', 'Parar a transmissão'],
    ['iniciar_gravacao', 'Iniciar a gravação'], ['parar_gravacao', 'Parar a gravação']];

  let pid = '', projeto = null, previas = {}, opc = null, estado = null;
  let vista = 'lista';
  let foco = null;                 // cena aberta (so uma por vez)
  let painel = null;               // painel da luz: {cue, mud, usouPrevia, previaLigada}
  let leitura = false;             // sessao ao vivo: so olhar
  let ouvindo = null, ouvindoId = null;
  let fila = Promise.resolve();

  // -- utilidades -------------------------------------------------------------
  function el(tag, attrs, ...filhos) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v;
      else if (v !== null && v !== undefined && v !== false) e.setAttribute(k, v === true ? '' : v);
    }
    for (const f of filhos) if (f !== null && f !== undefined) e.append(f.nodeType ? f : document.createTextNode(String(f)));
    return e;
  }
  function icone(nome) { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); const u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); u.setAttribute('href', '#i-' + nome); s.append(u); return s; }
  const btnIcone = (ic, dica, fn, cls) => { const b = el('button', {class: 'btn ' + (cls || ''), type: 'button', title: dica, 'aria-label': dica}, icone(ic)); b.addEventListener('click', fn); return b; };
  function aviso(texto, erro) {
    const t = $('toast'); t.textContent = texto; t.className = 'aviso-flutuante' + (erro ? ' erro' : ''); t.hidden = false;
    clearTimeout(aviso._t); aviso._t = setTimeout(() => { t.hidden = true; }, erro ? 5000 : 2500);
  }
  function marcarSalvo(est) {
    const s = $('salvo'); clearTimeout(marcarSalvo._t);
    s.hidden = false; s.className = 'salvo ' + est;
    s.textContent = est === 'salvando' ? 'salvando…' : est === 'erro' ? 'não salvou' : 'salvo';
    if (est === 'salvo') marcarSalvo._t = setTimeout(() => { s.hidden = true; }, 2200);
  }
  async function api(caminho, corpo, metodo) {
    const op = {method: metodo || (corpo ? 'POST' : 'GET'), headers: {}};
    if (corpo) { op.headers = {'Content-Type': 'application/json', 'X-Ponte-Operador': '1'}; op.body = JSON.stringify(Object.assign({operador_id: operadorId}, corpo)); }
    const r = await fetch(caminho, op);
    let dados = {};
    try { dados = await r.json(); } catch (e) { dados = {erro: 'resposta inválida'}; }
    if (!r.ok) { const e = new Error(dados.erro || ('erro ' + r.status)); e.status = r.status; e.dados = dados; throw e; }
    return dados;
  }
  async function enviar(caminho, campos) {   // multipart (arquivo)
    const fd = new FormData();
    for (const [k, v] of Object.entries(campos)) fd.append(k, v);
    fd.append('operador_id', operadorId);
    const r = await fetch(caminho, {method: 'POST', headers: {'X-Ponte-Operador': '1'}, body: fd});
    let dados = {};
    try { dados = await r.json(); } catch (e) { dados = {}; }
    if (!r.ok) { const e = new Error(dados.erro || ('erro ' + r.status)); e.status = r.status; throw e; }
    return dados;
  }
  const enc = encodeURIComponent;
  const base = () => '/api/apresentacao/' + enc(pid);
  const novoId = () => (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now());
  const nomeAudio = (x) => String((x && x.rotulo) || '').replace(/\(\d+\)/g, '').replace(/\.(mp3|wav|m4a|ogg)$/i, '').replace(/\s+/g, ' ').trim() || String((x && x.id) || '');
  const bonito = (t) => { t = String(t || '').replace(/_/g, ' '); return t.charAt(0).toUpperCase() + t.slice(1); };
  const cueDe = (id) => projeto && projeto.cues.find((c) => c.id === id);
  function cssDe(rgbw) {
    const [r, g, b, w] = (rgbw || [0, 0, 0, 0]).map((x) => Math.max(0, Math.min(255, Number(x) || 0)));
    const c = (v) => Math.min(255, v + w).toString(16).padStart(2, '0');
    return '#' + c(r) + c(g) + c(b);
  }
  function corMaisProxima(rgbw) {
    const m = Math.max(...rgbw);
    if (!m) return 'apagado';
    const n = rgbw.map((v) => v / m);
    let melhor = 'branco', dist = Infinity;
    for (const nome of ORDEM_CORES) {
      if (nome === 'apagado') continue;
      const ref = PALETA[nome].rgbw, rm = Math.max(...ref);
      const d = ref.reduce((s, v, i) => s + Math.pow(v / rm - n[i], 2), 0);
      if (d < dist) { dist = d; melhor = nome; }
    }
    return melhor;
  }
  function estadoDaBarra(look) {
    const b = (look && look.barras) || {};
    const rgbw = b.rgbw_0_255 || [0, 0, 0, 0];
    const cor = b.cor && PALETA[b.cor] ? b.cor : corMaisProxima(rgbw);
    let forca = b.forca_pct;
    if (forca == null) {
      const ref = PALETA[cor] ? Math.max(...PALETA[cor].rgbw) : 255;
      forca = ref ? Math.round(Math.max(...rgbw) / ref * 100) : 0;
    }
    return {cor, forca: Math.max(0, Math.min(100, forca))};
  }

  // -- servidor: fila de edicoes ------------------------------------------------------
  // Uma edicao por vez: toques rapidos nao se atropelam e a ordem se mantem.
  function enfileirar(fn) {
    const p = fila.then(async () => {
      marcarSalvo('salvando');
      try { const r = await fn(); marcarSalvo('salvo'); return r; }
      catch (e) { aviso(e.message, true); marcarSalvo('erro'); return null; }
    });
    fila = p;
    return p;
  }
  function guardarEstado(r) { if (r && r.estado_sessao) estado = Object.assign(estado || {}, r.estado_sessao); }
  const editar = (op, dados) => enfileirar(async () => {
    const r = await api(base() + '/editar', Object.assign({op, cue: foco}, dados || {}));
    guardarEstado(r);
    await recarregar(); desenhar();
    return r;
  });
  const campos = (cue, c) => editar('campos', {cue, campos: c});
  const acao = (nome, dados) => enfileirar(async () => {
    const corpo = Object.assign({}, dados || {});
    if (['cena-nova', 'look-salvar'].includes(nome)) corpo.req_id = novoId();   // repetir o pedido nao cria duas vezes
    const r = await api(base() + '/' + nome, corpo);
    guardarEstado(r);
    await recarregar(); desenhar();
    return r || {};
  });

  async function recarregar() {
    const d = await api(base());
    projeto = d.projeto; previas = d.previas || {};
    $('titulo').textContent = projeto.nome;
    document.title = projeto.nome + ' — montar';
  }

  // as opcoes do servidor; sem a rota (Ponte antiga) sai do proprio projeto
  async function carregarOpcoes() {
    let o = null;
    try { o = await api(base() + '/opcoes'); } catch (e) { o = null; }
    o = o || {};
    const p = projeto || {};
    opc = {
      looks: o.looks || Object.values(p.looks || {}).filter((l) => !String(l.id || '').endsWith('-luz')).map((l) => ({id: l.id, nome: l.nome || l.id})),
      movimentos: o.movimentos || Object.values(p.movimentos || {}).map((m) => ({id: m.id, nome: m.nome || m.id})),
      audios: o.audios || Object.values(p.assets || {}).map((a) => ({id: a.id, rotulo: a.rotulo, estado: a.estado})),
      projecoes: (o.projecoes || Object.keys((p.mapeamento || {}).projecao || {})).filter((x) => x !== 'manter'),
      modos_ponte: o.modos_ponte || [],
      acoes_som: o.acoes_som || [],
      luzes_templo: o.luzes_templo || [],
      mics: o.mics || (p.mics || []).map((m) => m.id),
    };
  }
  const nomeLook = (id) => { const l = opc && opc.looks.find((x) => x.id === id); return l ? l.nome : (((projeto.looks || {})[id] || {}).nome || id); };

  // cena sem luz mantem a de antes: a luz vigente e a da cena mais proxima acima com luz
  function lookVigente(c) {
    const i = projeto.cues.findIndex((x) => x.id === c.id);
    for (let j = i; j >= 0; j -= 1) if (projeto.cues[j].look) return projeto.cues[j].look;
    return null;
  }

  // -- sessao de treino (so para poder editar) ---------------------------------------
  async function lerEstado() { return api(base() + '/estado?operador=' + enc(operadorId)); }
  async function garantirSessao() {
    let est = await lerEstado();
    if (!est.aberta) {
      try { await api(base() + '/abrir', {modo: 'simulacao'}); }
      catch (e) {
        if (e.status !== 409) throw e;
        const l = await api('/api/apresentacao');
        const outra = (l.apresentacoes || []).find((i) => i.sessao_aberta && i.id !== pid);
        if (!outra || !confirm('A apresentação "' + outra.nome + '" está com a sessão aberta. Encerrar essa sessão para montar esta?')) throw e;
        await api('/api/apresentacao/' + enc(outra.id) + '/encerrar', {});
        await api(base() + '/abrir', {modo: 'simulacao'});
      }
      est = await lerEstado();
    }
    if (est.modo !== 'ao_vivo' && !est.sou_operador) {
      try { await api(base() + '/assumir', {}); }
      catch (e) {
        if (e.dados && e.dados.precisa_forcar && confirm(e.message)) await api(base() + '/assumir', {forcar: true});
        else throw e;
      }
      est = await lerEstado();
    }
    estado = est;
    leitura = est.modo === 'ao_vivo' || !est.sou_operador;
    return est;
  }

  // -- lista ------------------------------------------------------------------------
  async function mostrarLista() {
    vista = 'lista'; painel = null; foco = null;
    $('tela-lista').hidden = false; $('tela-editor').hidden = true; $('btn-voltar').hidden = true;
    $('titulo').textContent = 'Montar apresentação'; $('selo').hidden = true; $('salvo').hidden = true; $('faixa').hidden = true;
    document.title = 'Montar apresentação — Ponte';
    history.replaceState(null, '', location.pathname);
    let l;
    try { l = await api('/api/apresentacao'); }
    catch (e) {
      $('lista-texto').textContent = e.status === 403 ? 'Este aparelho não está autorizado. No PC da projeção gere um código e abra /parear.' : 'A Ponte não respondeu: ' + e.message;
      return;
    }
    $('btn-importar').hidden = !l.local;
    const itens = l.apresentacoes || [];
    $('lista-texto').textContent = itens.length ? '' : 'Nenhuma apresentação ainda. Crie uma nova' + (l.local ? ' ou importe um pacote.' : '.');
    const caixa = $('lista-pecas'); caixa.textContent = '';
    for (const i of itens) {
      const abrir = el('button', {class: 'btn primario', type: 'button', title: 'Abrir para montar o roteiro'}, icone('lapis'), el('span', {text: 'Abrir'}));
      abrir.addEventListener('click', () => abrirEditor(i.id));
      caixa.append(el('div', {class: 'peca'},
        el('div', {class: 'peca-topo'}, el('strong', {text: i.nome}),
          el('span', {class: 'suave pequeno', text: 'Versão ' + i.atual + (i.aprovada ? ' · aprovada v' + i.aprovada : '') + (i.sessao_aberta ? ' · sessão aberta' : '')})),
        abrir));
    }
  }

  // -- abrir uma apresentacao ---------------------------------------------------------------
  async function abrirEditor(id) {
    pid = id; localStorage.setItem('apresentacao.p', pid);
    try {
      await garantirSessao();
      await recarregar();
      await carregarOpcoes();
    } catch (e) { aviso(e.message, true); return; }
    vista = 'editor';
    history.replaceState(null, '', location.pathname + '?p=' + enc(pid));
    $('tela-lista').hidden = true; $('tela-editor').hidden = false; $('btn-voltar').hidden = false;
    $('btn-abrir-go').href = '/apresentacao?p=' + enc(pid); $('link-go').href = '/apresentacao?p=' + enc(pid);
    const selo = $('selo'); selo.hidden = false;
    selo.textContent = estado.modo === 'ao_vivo' ? 'ao vivo' : estado.modo === 'ensaio_tecnico' ? 'ensaio de verdade' : 'treino';
    selo.className = 'selo ' + estado.modo;
    const f = $('faixa');
    f.hidden = !leitura;
    f.textContent = estado.modo === 'ao_vivo' ? 'A sessão está ao vivo: ao vivo não se edita. Só dá para olhar.' : 'Outro aparelho está operando. Só dá para olhar.';
    $('cenas').inert = leitura;
    foco = foco && cueDe(foco) ? foco : (projeto.cues.length === 1 ? projeto.cues[0].id : null);
    desenhar();
  }

  // ao voltar do GO (ou do bfcache) a sessao pode ter mudado
  async function revalidar() {
    if (vista !== 'editor' || !pid) return;
    try { await garantirSessao(); await recarregar(); await carregarOpcoes(); desenhar(); } catch (e) { aviso(e.message, true); }
  }

  // -- desenho do roteiro --------------------------------------------------------------------
  function resumo(c) {
    const itens = [];
    if (c.look) itens.push(['luz', nomeLook(c.look), 'Luz: ' + nomeLook(c.look)]);
    if (c.movimento) { const m = opc.movimentos.find((x) => x.id === c.movimento); itens.push(['mov', m ? m.nome : c.movimento, 'Movimento']); }
    const a = c.audio || {};
    if (a.acao === 'start') itens.push(['som', nomeAudio((projeto.assets || {})[a.asset] || {id: a.asset}), 'Toca um áudio']);
    else if (a.acao === 'stop') itens.push(['som', 'para', 'Para o áudio']);
    else if (a.acao === 'fade_stop') itens.push(['som', 'para devagar', 'Para o áudio devagar']);
    if (c.projecao && c.projecao !== 'manter') itens.push(['tela', bonito(c.projecao), 'Telão']);
    const mics = c.mics_abertos || [], mesa = c.mesa || [];
    if (mics.length || mesa.length) itens.push(['mic', (mics.length ? 'MIC ' + mics.join(',') : '') + (mesa.length ? (mics.length ? ' + ' : '') + mesa.length + ' ação' : ''), 'Mesa de som']);
    const t = c.templo ? Object.keys(c.templo).length : 0;
    if (t) itens.push(['templo', t + (t === 1 ? ' luz' : ' luzes'), 'Luzes do templo']);
    if (c.transmissao) itens.push(['radio', (TRANSMISSOES.find((x) => x[0] === c.transmissao) || [0, c.transmissao])[1], 'Transmissão (pede confirmação)']);
    return itens;
  }

  function desenhar() {
    if (vista !== 'editor' || !projeto) return;
    const ativo = document.activeElement;
    // nao refaz a tela debaixo de quem esta digitando: o campo guarda ao sair
    if (ativo && $('cenas').contains(ativo) && ativo.tagName === 'INPUT' && ativo.type !== 'range' && ativo.type !== 'file') return;
    const y = window.scrollY;
    const ol = $('cenas');
    ol.replaceChildren(...projeto.cues.map(cartao));
    $('btn-primeira').hidden = leitura || projeto.cues.length > 0;
    window.scrollTo(0, y);
  }

  function cartao(c) {
    const aberto = c.id === foco;
    const chips = el('span', {class: 'chips'});
    for (const [ic, txt, dica] of resumo(c)) chips.append(el('span', {class: 'etiqueta', title: dica}, icone(ic), txt));
    const cab = el('button', {class: 'cena-cab', type: 'button', 'aria-expanded': String(aberto), title: aberto ? 'Fechar a cena' : 'Editar esta cena'},
      el('span', {class: 'cue-id', text: c.id}), el('span', {class: 'cena-nome', text: c.nome || 'Sem nome'}), chips);
    cab.addEventListener('click', () => { foco = aberto ? null : c.id; desenhar(); });
    const li = el('li', {class: 'cena' + (aberto ? ' aberta' : '') + (c.subcue ? ' sub' : ''), 'data-id': c.id}, cab);
    if (aberto) li.append(corpo(c));
    return li;
  }

  const bloco = (ic, titulo, ...filhos) => el('section', {class: 'bloco-m'}, el('h4', {}, icone(ic), titulo), ...filhos);
  const seletor = (rotulo, opcoes, valor, aoMudar) => {
    const s = el('select', {'aria-label': rotulo});
    for (const [v, t] of opcoes) s.append(el('option', {value: v, text: t}));
    s.value = valor;
    s.addEventListener('change', () => aoMudar(s.value));
    return s;
  };

  function corpo(c) {
    const idx = projeto.cues.findIndex((x) => x.id === c.id);
    const nome = el('input', {class: 'campo-nome', type: 'text', value: c.nome, maxlength: '120', 'aria-label': 'Nome da cena', placeholder: 'Nome da cena'});
    nome.addEventListener('change', () => { if (!nome.value.trim()) { nome.value = c.nome; return; } campos(c.id, {nome: nome.value}); });
    const quando = el('input', {class: 'campo-quando', type: 'text', value: c.gatilho || '', maxlength: '200', 'aria-label': 'Quando', placeholder: 'ex.: quando Maria entra pela esquerda'});
    quando.addEventListener('change', () => campos(c.id, {gatilho: quando.value}));
    const acoes = el('div', {class: 'ed-acoes'},
      btnIcone('cima', 'Subir', () => editar('mover', {cue: c.id, posicao: idx - 1})),
      btnIcone('baixo', 'Descer', () => editar('mover', {cue: c.id, posicao: idx + 1})),
      btnIcone('copia', 'Duplicar a cena', async () => { const r = await editar('duplicar', {cue: c.id}); if (r && r.foco) { foco = r.foco; desenhar(); } }),
      btnIcone('lixo', 'Apagar a cena', async () => {
        if (!confirm('Apagar a cena ' + c.id + ' · ' + c.nome + '?')) return;
        const vizinha = (projeto.cues[idx - 1] || projeto.cues[idx + 1] || {}).id;
        const r = await editar('excluir', {cue: c.id});
        if (r) { foco = vizinha || null; desenhar(); }
      }, 'perigo'));
    acoes.children[0].disabled = idx <= 0;
    acoes.children[1].disabled = idx >= projeto.cues.length - 1;
    const nova = el('button', {class: 'btn', type: 'button', title: 'Nova cena logo depois desta'}, icone('mais'), el('span', {text: 'Cena depois desta'}));
    nova.addEventListener('click', () => novaCena(c.id));
    const testar = el('button', {class: 'btn aviso', type: 'button', title: 'Testar só esta cena em treino (nada vai para a igreja) e abrir o GO'}, icone('play'), el('span', {text: 'Testar esta cena'}));
    testar.addEventListener('click', () => testarCena(c));
    return el('div', {class: 'cena-corpo'},
      el('div', {class: 'ed-topo'}, nome),
      el('label', {class: 'ed-quando'}, el('span', {text: 'Quando'}), quando),
      blocoLuz(c), blocoMovimento(c), blocoAudio(c), blocoTelao(c), blocoMesa(c), blocoTemplo(c),
      el('div', {class: 'ed-acoes grande'}, nova, testar),
      acoes);
  }

  // -- bloco: Luz ------------------------------------------------------------------------
  function blocoLuz(c) {
    const vigente = c.look || lookVigente(c);
    const look = (projeto.looks || {})[vigente] || null;
    const opcoes = [['', 'Manter a luz como está']];
    for (const l of opc.looks) opcoes.push([l.id, l.nome]);
    if (c.look && !opc.looks.some((l) => l.id === c.look)) opcoes.push([c.look, nomeLook(c.look) + ' (só desta cena)']);
    const sel = seletor('Luz da cena', opcoes, c.look || '', (v) => escolherLook(c, v));
    const amostra = el('span', {class: 'amostra', title: look ? (c.look ? 'Cor do fundo' : 'Mantém a luz da cena anterior') : 'Sem luz definida'});
    if (look) amostra.style.background = cssDe((look.barras || {}).rgbw_0_255);
    const guardar = btnIcone('disco', c.look ? 'Guardar a luz desta cena como um look novo, para usar em outras cenas' : 'Ajuste a luz da cena (lápis) para poder guardá-la', () => salvarLook(c), 'grande-ic');
    guardar.disabled = !c.look;
    const cx = bloco('luz', 'Luz',
      el('div', {class: 'linha-controle'}, amostra, sel),
      el('div', {class: 'linha-controle'},
        btnIcone('lapis', 'Ajustar a luz desta cena (mostra no palco)', () => abrirPainelLuz(c), 'grande-ic'), guardar));
    if (!opc.looks.length) cx.append(el('span', {class: 'suave pequeno', text: 'Nenhuma luz guardada ainda: ajuste a luz da cena (lápis).'}));
    return cx;
  }
  async function escolherLook(c, id) {
    const r = await campos(c.id, {look: id || null});
    if (!r || !id || (cueDe(c.id) || {}).look === id) return;
    // servidor sem `look` entre os campos do painel: guarda a mesma luz (sem mudar nada) e liga a cena a ela
    const l = (projeto.looks || {})[id] || {};
    await acao('look-salvar', {id, nome: l.nome || id, luz: {}, cue: c.id});
  }
  // a luz da cena, no formato que `look-salvar` aceita (so areas, nunca canal solto)
  function luzDaCena(look) {
    const luz = {};
    const b = look.barras || {};
    if (b.rgbw_0_255) luz.barras = {rgbw: b.rgbw_0_255, cor: b.cor, forca_pct: b.forca_pct};
    if (look.cortina && look.cortina.intensidade_pct != null) luz.cortina = look.cortina.intensidade_pct;
    if (look.zonas) luz.zonas = look.zonas;
    if (look.fade_s != null) luz.fade_s = look.fade_s;
    luz.beam = look.beam && look.beam.efeito ? {efeito: look.beam.efeito, forca: look.beam.forca} : null;
    return luz;
  }
  async function salvarLook(c) {
    const look = (projeto.looks || {})[c.look];
    if (!look) { aviso('Esta cena mantém a luz de antes: ajuste a luz dela primeiro.', true); return; }
    const nome = prompt('Nome do look (para usar em outras cenas):', c.nome || '');
    if (nome === null || !nome.trim()) return;
    const r = await acao('look-salvar', {cue: c.id, nome: nome.trim(), luz: luzDaCena(look)});
    if (r) { await carregarOpcoes(); desenhar(); aviso('Look "' + nome.trim() + '" guardado e ligado a esta cena.'); }
  }

  // -- bloco: Movimento --------------------------------------------------------------------
  function blocoMovimento(c) {
    const opcoes = [['', 'Nenhum']];
    for (const m of opc.movimentos) opcoes.push([m.id, m.nome]);
    if (c.movimento && !opc.movimentos.some((m) => m.id === c.movimento)) opcoes.push([c.movimento, c.movimento]);
    for (const m of opc.modos_ponte) opcoes.push(['modo:' + m.id, 'Novo: ' + m.nome]);
    const sel = seletor('Movimento', opcoes, c.movimento || '', async (v) => {
      const dados = v.startsWith('modo:') ? {cue: c.id, modo_ponte: v.slice(5)} : {cue: c.id, movimento: v || null};
      const r = await acao('movimento-escolher', dados);
      if (r) { await carregarOpcoes(); desenhar(); }
    });
    const cx = bloco('mov', 'Movimento', sel);
    if (opc.movimentos.length || opc.modos_ponte.length) cx.append(el('span', {class: 'suave pequeno', text: 'Só anda no ensaio de verdade ou ao vivo, com o movimento aprovado pela equipe técnica.'}));
    else cx.append(el('span', {class: 'suave pequeno', text: 'Nenhum movimento neste projeto: configure na Área técnica.'}));
    return cx;
  }

  // -- bloco: Audio ------------------------------------------------------------------------
  function blocoAudio(c) {
    const a = c.audio || {acao: 'manter'};
    const atual = a.acao === 'hold_end' ? 'manter' : (a.acao || 'manter');
    const presentes = opc.audios.filter((x) => x.estado === 'presente');
    const seg = el('div', {class: 'seg', role: 'group', 'aria-label': 'O que o áudio faz'});
    const opcao = (valor, texto, dica) => {
      const b = el('button', {class: 'btn' + (atual === valor ? ' marcado' : ''), type: 'button', 'aria-pressed': String(atual === valor), title: dica, text: texto});
      b.addEventListener('click', () => {
        if (atual === valor) return;
        if (valor === 'start') {
          if (!presentes.length) { aviso('Nenhum áudio presente: envie um.', true); return; }
          editar('audio', {cue: c.id, acao: 'start', asset: presentes[0].id});
        } else editar('audio', {cue: c.id, acao: valor, asset: null});
      });
      seg.append(b);
    };
    opcao('manter', 'Continua', 'Continua o que está tocando');
    opcao('start', 'Tocar', 'Toca um áudio, do início');
    opcao('stop', 'Parar', 'Para o áudio na hora');
    opcao('fade_stop', 'Parar devagar', 'Para o áudio com fade (3 s)');
    const cx = bloco('som', 'Áudio', seg);
    if (atual === 'start') {
      const opcoes = presentes.map((x) => [x.id, nomeAudio(x)]);
      if (a.asset && !presentes.some((x) => x.id === a.asset)) opcoes.unshift([a.asset, nomeAudio((projeto.assets || {})[a.asset] || {id: a.asset}) + ' (falta o arquivo)']);
      const sel = seletor('Áudio a tocar', opcoes, a.asset || '', (v) => editar('audio', {cue: c.id, acao: 'start', asset: v, ganho_db: a.ganho_db}));
      const ouvir = btnIcone('play', 'Ouvir aqui (toca só neste aparelho, não na igreja)', () => {
        if (ouvindo) { ouvindo.pause(); const era = ouvindoId; ouvindo = null; ouvindoId = null; if (era === sel.value) return; }
        ouvindo = new Audio(base() + '/arquivo/' + enc(sel.value)); ouvindoId = sel.value; ouvindo.play().catch(() => { aviso('Não consegui tocar este áudio aqui.', true); });
      });
      cx.append(el('div', {class: 'linha-controle'}, sel, ouvir));
      const g = Number(a.ganho_db || 0);
      const v = el('b', {text: (g > 0 ? '+' : '') + g + ' dB'});
      const r = el('input', {type: 'range', min: '-12', max: '6', step: '1', value: String(g), 'aria-label': 'Volume desta cena'});
      r.addEventListener('input', () => { v.textContent = (r.value > 0 ? '+' : '') + r.value + ' dB'; });
      r.addEventListener('change', () => editar('audio', {cue: c.id, acao: 'start', asset: a.asset, ganho_db: Number(r.value)}));
      cx.append(el('div', {class: 'ajuste'}, el('label', {}, 'Volume desta cena', v), r));
    }
    const arq = el('input', {type: 'file', accept: 'audio/*', hidden: true});
    arq.addEventListener('change', () => { if (arq.files[0]) enviarAudio(c, arq.files[0]); });
    const up = el('button', {class: 'btn', type: 'button', title: 'Enviar um áudio novo (mp3, wav, m4a…) para esta apresentação'}, icone('envio'), el('span', {text: 'Enviar áudio novo'}));
    up.addEventListener('click', () => arq.click());
    cx.append(up, arq);
    if (!opc.audios.length) cx.append(el('span', {class: 'suave pequeno', text: 'Nenhum áudio neste projeto ainda: envie o primeiro.'}));
    return cx;
  }
  async function enviarAudio(c, arquivo) {
    const antes = new Set(Object.keys(projeto.assets || {}));
    aviso('Enviando o áudio…');
    const r = await enfileirar(async () => {
      const d = await enviar(base() + '/audio-enviar', {arquivo, cue: c.id, rotulo: arquivo.name.replace(/\.[^.]+$/, ''), req_id: novoId()});
      guardarEstado(d);
      await recarregar(); await carregarOpcoes(); desenhar();
      return d;
    });
    if (!r) return;
    const dito = r.asset && typeof r.asset === 'object' ? r.asset.id : r.asset;
    const novo = [dito, r.asset_id, r.id].find((x) => x && (projeto.assets || {})[x]) || Object.keys(projeto.assets || {}).find((id) => !antes.has(id));
    if (novo && projeto.assets[novo].estado === 'presente') { await editar('audio', {cue: c.id, acao: 'start', asset: novo}); aviso('Áudio enviado e escolhido para esta cena.'); }
    else aviso('Áudio enviado.');
  }

  // -- bloco: Telao ------------------------------------------------------------------------
  function blocoTelao(c) {
    const atual = c.projecao || 'manter';
    const opcoes = [['manter', 'Manter como está'], ['tela_preta', 'Tela preta'], ['tirar_telao', 'Tirar do telão (para o vídeo)']];
    for (const p of opc.projecoes) if (!['tela_preta', 'tirar_telao'].includes(p)) opcoes.push([p, bonito(p)]);
    if (!opc.projecoes.includes(atual) && !['manter', 'tela_preta', 'tirar_telao'].includes(atual)) opcoes.push([atual, bonito(atual)]);
    opcoes.push(['__novo__', 'Outro nome…']);
    const sel = seletor('Telão', opcoes, atual, (v) => {
      if (v !== '__novo__') { campos(c.id, {projecao: v}); return; }
      const n = prompt('Nome do telão (letras, números e _), ex.: slide_especial:', '');
      const nome = String(n || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
      if (!nome) { sel.value = atual; return; }
      campos(c.id, {projecao: nome}).then(() => carregarOpcoes()).then(desenhar);
    });
    return bloco('tela', 'Telão', sel,
      el('span', {class: 'suave pequeno'}, opc.projecoes.length ? '' : 'Nenhum telão nomeado ainda. ', 'O vídeo ou a imagem do Holyrics é escolhido na ', el('a', {href: '/apresentacao/tecnica', target: '_blank', rel: 'noopener', text: 'área técnica'}), '.'));
  }

  // -- bloco: Mesa de som -------------------------------------------------------------------
  function blocoMesa(c) {
    const abertos = c.mics_abertos || [], mesa = c.mesa || [];
    const donos = {}; for (const m of (projeto.mics || [])) donos[m.id] = (m.usuarios || []).join(' / ');
    const mics = el('div', {class: 'mics'});
    for (const id of opc.mics) {
      const aberto = abertos.includes(id);
      const b = el('button', {class: 'btn' + (aberto ? ' aberto' : ''), type: 'button', 'aria-pressed': String(aberto), title: aberto ? 'Aberto: toque para fechar' : 'Fechado: toque para abrir'},
        'MIC ' + id, el('small', {text: donos[id] || ''}), el('small', {text: aberto ? 'aberto' : 'fechado'}));
      b.addEventListener('click', () => campos(c.id, {mics_abertos: aberto ? abertos.filter((x) => x !== id) : abertos.concat([id]).sort((x, y) => x - y)}));
      mics.append(b);
    }
    const cx = bloco('mic', 'Mesa de som', opc.mics.length ? mics : el('span', {class: 'suave pequeno', text: 'Nenhum microfone neste projeto: configure na Área técnica.'}));
    if (opc.acoes_som.length) {
      const lista = el('div', {class: 'prontas quebra', role: 'group', 'aria-label': 'Ações da mesa'});
      for (const x of opc.acoes_som) {
        const marcada = mesa.includes(x.id);
        const livre = x.liberada !== false;
        const b = el('button', {class: 'pronta' + (marcada ? ' marcada' : ''), type: 'button', 'aria-pressed': String(marcada), text: x.nome,
          title: livre ? x.nome : 'Não liberada: libere em Configurações'});
        if (!livre && !marcada) b.disabled = true;
        b.addEventListener('click', () => campos(c.id, {mesa: marcada ? mesa.filter((y) => y !== x.id) : mesa.concat([x.id])}));
        lista.append(b);
      }
      cx.append(el('div', {class: 'rotulo-ajuste', text: 'Ações da mesa nesta cena'}), lista);
    } else cx.append(el('span', {class: 'suave pequeno', text: 'Nenhuma ação de mesa disponível: configure no Estúdio de som.'}));
    cx.append(el('span', {class: 'suave pequeno', text: 'A mesa só obedece no ensaio de verdade ou ao vivo, nunca no treino.'}));
    return cx;
  }

  // -- bloco: Luzes do templo e Transmissao -------------------------------------------------------
  function blocoTemplo(c) {
    const t = c.templo || {};
    const gravar = (novo) => campos(c.id, {templo: Object.keys(novo).length ? novo : null});
    const cx = bloco('templo', 'Luzes do templo e transmissão');
    if (opc.luzes_templo.length) {
      const lista = el('div', {class: 'prontas quebra', role: 'group', 'aria-label': 'Luzes do templo'});
      for (const l of opc.luzes_templo) {
        const v = t[l.id];
        const est = v === true ? 'liga' : v === false ? 'desliga' : 'mantém';
        const b = el('button', {class: 'pronta templo ' + (v === true ? 'liga' : v === false ? 'desliga' : ''), type: 'button',
          title: l.nome + ': ' + est + ' (toque para trocar)'}, el('span', {class: 'ponto'}), l.nome, el('small', {text: est}));
        b.addEventListener('click', () => {
          const novo = Object.assign({}, t);
          if (v === undefined) novo[l.id] = true; else if (v === true) novo[l.id] = false; else delete novo[l.id];
          gravar(novo);
        });
        lista.append(b);
      }
      const todas = (valor) => { const novo = {}; if (valor !== null) for (const l of opc.luzes_templo) novo[l.id] = valor; gravar(novo); };
      cx.append(lista, el('div', {class: 'linha-botoes'},
        Object.assign(el('button', {class: 'btn pequeno', type: 'button', text: 'Todas ligam', title: 'Todas as luzes do templo ligam nesta cena'}), {onclick: () => todas(true)}),
        Object.assign(el('button', {class: 'btn pequeno', type: 'button', text: 'Todas desligam', title: 'Todas as luzes do templo desligam nesta cena'}), {onclick: () => todas(false)}),
        Object.assign(el('button', {class: 'btn pequeno', type: 'button', text: 'Manter', title: 'Esta cena não mexe nas luzes do templo'}), {onclick: () => todas(null)})));
    } else cx.append(el('span', {class: 'suave pequeno', text: 'Luzes do templo não configuradas neste PC.'}));
    const sel = seletor('Transmissão', TRANSMISSOES, c.transmissao || '', (v) => {
      campos(c.id, {transmissao: v || null});   // o servidor poe a confirmacao na cena
    });
    cx.append(el('div', {class: 'rotulo-ajuste', text: 'Transmissão'}), sel);
    if (c.transmissao) cx.append(el('span', {class: 'aviso-bloco'}, icone('alerta'), 'O GO pede confirmação antes. Nunca roda no treino.'));
    return cx;
  }

  // -- cena nova, testar -------------------------------------------------------------------------
  async function novaCena(depoisDe) {
    const antes = new Set(projeto.cues.map((c) => c.id));
    const r = await acao('cena-nova', depoisDe ? {cue: depoisDe, depois_de: depoisDe} : {});
    if (!r) return;
    const nova = projeto.cues.find((c) => !antes.has(c.id));
    const dito = [r.id, r.foco, r.cue_id].find((x) => x && cueDe(x));
    foco = dito || (nova && nova.id) || foco;
    desenhar();
    const li = document.querySelector('.cena[data-id="' + CSS.escape(foco || '') + '"]');
    if (li) li.scrollIntoView({block: 'nearest', behavior: 'smooth'});
  }

  async function testarCena(c) {
    aviso('Preparando o teste…');
    try {
      await fila;                                         // edicoes pendentes primeiro
      let est = await lerEstado();
      if (est.modo !== 'simulacao') { await api(base() + '/modo', {modo: 'simulacao'}); est = await lerEstado(); }   // teste nunca toca a igreja
      if (est.alvo_id !== c.id) await api(base() + '/selecionar', {cue: c.id});
      await api(base() + '/go', {go_id: novoId(), alvo: c.id, decisoes: {audio_ativo: 'parar'}});
      location.href = '/apresentacao?p=' + enc(pid);
    } catch (e) { aviso(e.message, true); }
  }

  // -- painel da luz (previa no palco; so grava em "Guardar nesta cena") -------------------------
  function abrirPainelLuz(c) {
    painel = {cue: c.id, mud: {}, usouPrevia: false, previaLigada: true};
    desenharPainelLuz();
    $('painel').hidden = false;
  }
  async function fecharPainel(recompor) {
    const usou = painel && painel.usouPrevia;
    painel = null;
    $('painel').hidden = true;
    if ((usou || recompor) && estado && estado.atual_id) {
      try { await api(base() + '/recompor', {}); } catch (e) { /* nada executado ainda */ }
    }
  }
  function linhaForca(rotulo, valor, aoMudar) {
    const v = el('b', {text: valor + '%'});
    const r = el('input', {type: 'range', min: '0', max: '100', step: '5', value: String(valor), 'aria-label': rotulo});
    r.addEventListener('input', () => { v.textContent = r.value + '%'; aoMudar(Number(r.value)); });
    return el('div', {class: 'ajuste'}, el('label', {}, rotulo, v), r);
  }
  let previaTimer = null;
  function desenharPainelLuz() {
    const c = painel && cueDe(painel.cue); if (!c) return;
    const corpo = $('painel-corpo'); corpo.textContent = '';
    $('painel-titulo').textContent = 'Luz · cena ' + c.id;
    const mud = painel.mud;
    const vigente = c.look || lookVigente(c);
    const base0 = mud.partir_de ? projeto.looks[mud.partir_de] : (projeto.looks || {})[vigente];
    const look = JSON.parse(JSON.stringify(base0 || {}));
    if (mud.barras) look.barras = Object.assign({}, look.barras, {rgbw_0_255: mud.barras.rgbw, cor: mud.barras.cor, forca_pct: mud.barras.forca_pct});
    if (mud.cortina != null) look.cortina = Object.assign({}, look.cortina, {intensidade_pct: mud.cortina});
    if (mud.zonas) look.zonas = Object.assign({}, look.zonas, mud.zonas);
    const itens = previas[vigente] || [];
    const estadoDe = (area) => { const i = itens.find((x) => x.area === area); return i ? i.estado : 'executavel'; };

    const previa = () => {
      clearTimeout(previaTimer);
      if (!painel.previaLigada) return;
      previaTimer = setTimeout(async () => {
        try { await api(base() + '/previa-luz', {cue: c.id, luz: painel.mud}); painel.usouPrevia = true; }
        catch (e) { aviso(e.message, true); }
      }, 200);
    };
    const mudou = () => { guardar.disabled = false; previa(); };

    const liga = el('input', {type: 'checkbox'}); liga.checked = painel.previaLigada;
    liga.addEventListener('change', () => { painel.previaLigada = liga.checked; if (liga.checked) previa(); });
    corpo.append(el('label', {class: 'caixa destaque'}, liga, 'Mostrar no palco enquanto mexo' + (estado && estado.modo === 'simulacao' ? ' (simulação)' : '')));

    const prontas = el('div', {class: 'prontas'});
    for (const [id, l] of Object.entries(projeto.looks || {})) {
      if (id.endsWith('-luz')) continue;
      const b = el('button', {class: 'pronta' + (mud.partir_de === id ? ' marcada' : ''), type: 'button'},
        el('span', {class: 'ponto'}), l.nome || id);
      b.firstChild.style.background = cssDe((l.barras || {}).rgbw_0_255);
      b.addEventListener('click', () => { painel.mud = {partir_de: id}; desenharPainelLuz(); guardar.disabled = false; previa(); });
      prontas.append(b);
    }
    corpo.append(el('div', {class: 'rotulo-ajuste', text: 'Começar de uma pronta'}), prontas);

    const eb = estadoDaBarra(look);
    const semAparelho = [];
    if (estadoDe('barras') === 'pendente') semAparelho.push('fundo (barras)');
    else {
      const cores = el('div', {class: 'cores'});
      const aplicar = (cor, forca) => {
        mud.barras = {cor, forca_pct: forca, rgbw: PALETA[cor].rgbw.map((v) => Math.round(v * forca / 100))};
        mudou();
      };
      let forcaAtual = eb.forca || 100;
      for (const nome of ORDEM_CORES) {
        const b = el('button', {class: 'cor' + (nome === eb.cor ? ' marcada' : ''), type: 'button', title: PALETA[nome].nome, 'aria-label': PALETA[nome].nome});
        b.style.background = PALETA[nome].css;
        b.addEventListener('click', () => { for (const x of cores.children) x.classList.remove('marcada'); b.classList.add('marcada'); eb.cor = nome; aplicar(nome, forcaAtual); });
        cores.append(b);
      }
      corpo.append(el('div', {class: 'area'}, el('div', {class: 'rotulo-ajuste', text: 'Fundo (barras) · cor'}), cores,
        linhaForca('Força', eb.forca, (v) => { forcaAtual = v; aplicar(eb.cor, v); })));
    }
    const pc = ((look.cortina || {}).intensidade_pct) || 0;
    if (estadoDe('cortina') === 'pendente') semAparelho.push('cortina');
    else corpo.append(el('div', {class: 'area'}, linhaForca('Cortina', pc, (v) => { mud.cortina = v; mudou(); })));
    for (const [z, n] of ZONAS) {
      const pz = (look.zonas || {})[z] || 0;
      if (estadoDe(z) === 'pendente') semAparelho.push(n.toLowerCase());
      else corpo.append(el('div', {class: 'area'}, linhaForca(n, pz, (v) => { mud.zonas = Object.assign({}, mud.zonas, {[z]: v}); mudou(); })));
    }
    if (semAparelho.length) corpo.append(el('div', {class: 'area-off', title: 'A equipe técnica liga essas áreas no mapeamento da área técnica.',
      text: 'Sem aparelho ligado (não acendem): ' + semAparelho.join(', ') + '.'}));
    corpo.append(el('p', {class: 'suave pequeno', text: 'O beam se ajusta no modo Editar do GO. Ao guardar, esta cena ganha uma luz só dela; as outras cenas não mudam.'}));

    const guardar = el('button', {class: 'btn primario', type: 'button', text: 'Guardar nesta cena'});
    guardar.disabled = !Object.keys(mud).length;
    guardar.addEventListener('click', async () => {
      const r = await editar('luz', {cue: c.id, luz: painel.mud});
      if (r) { aviso('Luz guardada na cena ' + c.id + '.'); fecharPainel(true); }
    });
    const cancelar = el('button', {class: 'btn', type: 'button', text: 'Cancelar'});
    cancelar.addEventListener('click', () => fecharPainel());
    corpo.append(el('div', {class: 'modal-botoes'}, cancelar, guardar));
  }

  // -- eventos ------------------------------------------------------------------------------------
  $('btn-voltar').addEventListener('click', () => { fecharPainel(); mostrarLista(); });
  $('painel-fechar').addEventListener('click', () => fecharPainel());
  $('painel').addEventListener('click', (e) => { if (e.target === $('painel')) fecharPainel(); });
  $('btn-primeira').addEventListener('click', () => novaCena(null));
  $('cenas').addEventListener('focusout', () => setTimeout(desenhar, 0));
  $('btn-salvar-versao').addEventListener('click', () => enfileirar(async () => {
    const r = await api(base() + '/concluir', {});
    aviso(r.versao ? 'Versão ' + r.versao + ' salva (' + r.nota + ').' : 'Nada mudou desde a última versão.');
    await recarregar(); desenhar();
  }));

  // nova apresentacao
  $('btn-nova').addEventListener('click', () => { $('form-nova').reset(); $('modal-nova').hidden = false; $('nova-nome').focus(); });
  $('nova-cancelar').addEventListener('click', () => { $('modal-nova').hidden = true; });
  $('modal-nova').addEventListener('click', (e) => { if (e.target === $('modal-nova')) $('modal-nova').hidden = true; });
  $('form-nova').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const nome = $('nova-nome').value.trim(), local = $('nova-local').value.trim();
    if (!nome) return;
    $('nova-ok').disabled = true;
    try {
      const r = await api('/api/apresentacao/criar', {nome, local, req_id: novoId()});
      $('modal-nova').hidden = true;
      await abrirEditor(r.id);
    } catch (e) { aviso(e.message, true); }
    $('nova-ok').disabled = false;
  });

  // importar pacote (so no PC local)
  $('btn-importar').addEventListener('click', () => $('arq-pacote').click());
  $('arq-pacote').addEventListener('change', async (ev) => {
    const arquivo = ev.target.files[0]; ev.target.value = '';
    if (!arquivo) return;
    aviso('Importando… (conferindo os arquivos)');
    try {
      const fd = new FormData(); fd.append('pacote', arquivo);
      const r = await fetch('/api/apresentacao/importar', {method: 'POST', headers: {'X-Ponte-Operador': '1'}, body: fd});
      const d = await r.json(); if (!r.ok) throw new Error(d.erro || 'falhou');
      aviso('Importado: ' + d.contagem.cues + ' cenas, versão ' + d.versao + '.');
      await mostrarLista();
    } catch (e) { aviso(e.message, true); }
  });

  document.addEventListener('visibilitychange', () => { if (!document.hidden) revalidar(); });
  window.addEventListener('pageshow', (e) => { if (e.persisted) revalidar(); });

  if (params.get('p')) abrirEditor(params.get('p')).then(() => { if (vista !== 'editor') mostrarLista(); });
  else mostrarLista();
})();
