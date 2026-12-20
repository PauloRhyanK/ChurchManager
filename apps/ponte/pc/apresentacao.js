/* Modo Apresentacao: tela do GO. O navegador e controle remoto: nao toca
   audio, nao guarda estado de verdade (quem manda e o servidor) e nunca
   executa nada ao abrir, reconectar ou tocar numa linha do roteiro. */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  let pid = params.get('p') || localStorage.getItem('apresentacao.p') || '';
  const operadorId = (() => {
    let v = localStorage.getItem('apresentacao.operador');
    if (!v) { v = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now()); localStorage.setItem('apresentacao.operador', v); }
    return v;
  })();

  let projeto = null, versaoCarregada = null, estado = null, previas = {};
  let goPendente = null;          // {go_id, alvo} enquanto o servidor responde
  let pollTimer = null;
  let ultimoErroRede = 0;

  // -- utilidades -------------------------------------------------------------
  function el(tag, attrs, ...filhos) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (v !== null && v !== undefined) e.setAttribute(k, v);
    }
    for (const f of filhos) if (f !== null && f !== undefined) e.append(f.nodeType ? f : document.createTextNode(String(f)));
    return e;
  }
  function icone(nome) { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); const u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); u.setAttribute('href', '#i-' + nome); s.append(u); return s; }
  function tempo(s) { if (s == null || isNaN(s)) return '0:00'; s = Math.max(0, Math.floor(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }
  function aviso(texto, erro) {
    const t = $('toast'); t.textContent = texto; t.className = 'aviso-flutuante' + (erro ? ' erro' : ''); t.hidden = false;
    clearTimeout(aviso._t); aviso._t = setTimeout(() => { t.hidden = true; }, erro ? 5000 : 2500);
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
  const cueDe = (id) => projeto && projeto.cues.find((c) => c.id === id);
  const indiceDe = (id) => projeto ? projeto.cues.findIndex((c) => c.id === id) : -1;

  // -- carga -----------------------------------------------------------------
  async function iniciar() {
    let lista;
    try { lista = await api('/api/apresentacao'); } catch (e) {
      if (e.status === 403) { mostrarInicio('Este aparelho não está autorizado. No PC da projeção gere um código e abra /parear.'); return; }
      mostrarInicio('A Ponte não respondeu: ' + e.message); return;
    }
    const itens = lista.apresentacoes || [];
    ponteDeTreino = !!lista.simulacao;
    if (!pid || !itens.some((i) => i.id === pid)) {
      const aberta = itens.find((i) => i.sessao_aberta);
      pid = aberta ? aberta.id : (itens.length === 1 ? itens[0].id : '');
    }
    if (!pid) { mostrarInicio(itens.length ? 'Escolha a apresentação.' : 'Nenhuma apresentação cadastrada. Importe o pacote na Área técnica do PC da projeção.', itens); return; }
    localStorage.setItem('apresentacao.p', pid);
    await carregarProjeto();
    agendar(0);
  }

  let cenasLuz = [];      // as cenas do painel, como estao agora (19/12/2026)
  async function carregarProjeto() {
    const dados = await api('/api/apresentacao/' + encodeURIComponent(pid));
    projeto = dados.projeto; previas = dados.previas || {}; versaoCarregada = projeto.versao; cenasLuz = dados.cenas_luz || [];
    $('nome-espetaculo').textContent = projeto.nome;
    document.title = projeto.nome + ' — GO';
    $('link-pdf').href = '/api/apresentacao/' + encodeURIComponent(pid) + '/roteiro.pdf';
    $('link-pdf').hidden = false;
    desenharLista();
    desenharMics();
    if (window.Editor && Editor.ativo()) Editor.desenhar();
  }

  // -- entrada: Treinar / Ensaiar de verdade / Ao vivo ----------------------
  const ICONE_AREA = {luz: 'luz', telao: 'tela', som: 'som'};
  const NOME_AREA = {luz: 'Luz', telao: 'Telão', som: 'Som'};
  let assinaturaInicio = '';
  let ponteDeTreino = false;   // Ponte de simulacao: o ensaio de verdade nem aparece

  async function abrirSessao(id, modo, extra) {
    pid = id; localStorage.setItem('apresentacao.p', pid);
    await api('/api/apresentacao/' + encodeURIComponent(pid) + '/abrir', Object.assign({modo}, extra || {}));
    await carregarProjeto(); agendar(0);
  }

  // As tres confirmacoes do ensaio de verdade. `aoConfirmar` recebe o mapa.
  function pedirConfirmacoes(aoConfirmar) {
    const m = $('modal-ensaio'), ok = $('ensaio-ok');
    const caixas = [...m.querySelectorAll('[data-conf]')];
    for (const c of caixas) c.checked = false;
    ok.disabled = true;
    const conferir = () => { ok.disabled = !caixas.every((c) => c.checked); };
    for (const c of caixas) c.onchange = conferir;
    $('ensaio-cancelar').onclick = () => { m.hidden = true; };
    ok.onclick = async () => {
      const conf = {}; for (const c of caixas) conf[c.dataset.conf] = c.checked;
      ok.disabled = true;
      try { await aoConfirmar(conf); m.hidden = true; } catch (e) { aviso(e.message, true); conferir(); }
    };
    m.hidden = false;
  }

  function escolha(tipo, titulo, texto, ic, acao) {
    const b = el('button', {class: 'escolha ' + tipo, type: 'button'},
      el('span', {class: 'escolha-ic'}, icone(ic)), el('span', {class: 'escolha-txt'}, el('b', {text: titulo}), el('small', {text: texto})));
    b.addEventListener('click', async () => {
      if (b.disabled) return;
      try { await acao(); } catch (e) { aviso(e.message, true); }
    });
    return b;
  }

  function desenharPronto(caixa, p) {
    caixa.textContent = '';
    for (const l of p.linhas) {
      let fazer = null;
      if (l.acao === 'tecnica') fazer = el('a', {href: '/apresentacao/tecnica', text: 'Resolver'});
      if (l.acao === 'tocador') fazer = el('span', {class: 'suave pequeno', text: 'no PC da projeção'});
      caixa.append(el('div', {class: 'linha-pronto ' + l.estado, title: NOME_AREA[l.area] || l.area},
        icone(ICONE_AREA[l.area] || 'alerta'), el('span', {}, el('b', {text: NOME_AREA[l.area] + ' '}), l.texto), fazer));
    }
  }

  function cartaoDaPeca(i) {
    const pronto = el('div', {class: 'pronto'}, el('div', {class: 'suave pequeno', text: 'Conferindo luz, telão e som…'}));
    const cartao = el('div', {class: 'peca'},
      el('div', {class: 'peca-topo'}, el('strong', {text: i.nome}),
        el('span', {class: 'suave pequeno', text: 'Versão ' + i.atual + (i.aprovada ? ' · aprovada v' + i.aprovada : '')})));
    if (i.sessao_aberta) {
      cartao.append(escolha('continuar', 'Continuar', 'A sessão já está aberta: volta para o GO.', 'play', async () => {
        pid = i.id; localStorage.setItem('apresentacao.p', pid); await carregarProjeto(); agendar(0);
      }));
      return cartao;
    }
    const treinar = escolha('treino', 'Treinar', 'Nada acende nem toca na igreja. Para decorar o roteiro.', 'lista',
      () => abrirSessao(i.id, 'simulacao'));
    const ensaiar = escolha('ensaio', 'Ensaiar de verdade', 'Luz, telão e som da igreja obedecem ao GO.', 'luz',
      () => pedirConfirmacoes((conf) => abrirSessao(i.id, 'ensaio_tecnico', {confirmacoes: conf})));
    // Ao vivo pelo celular (19/12/2026): as tres confirmacoes, e a ultima
    // versao (com o que foi editado no lapis) fica aprovada na hora.
    const aoVivo = escolha('aovivo', 'Ao vivo', 'Com público. Usa a última versão, com o que você editou.', 'escudo',
      () => pedirConfirmacoes((conf) => abrirSessao(i.id, 'ao_vivo', {confirmacoes: conf, aprovar_agora: true, confirmo_pendencias: true})));
    const editar = el('button', {class: 'btn mais-editar', type: 'button'}, icone('lapis'), 'Editar cenas');
    editar.addEventListener('click', async () => {
      try { sessionStorage.setItem('apresentacao.editar', '1'); await abrirSessao(i.id, 'simulacao'); } catch (e) { aviso(e.message, true); }
    });
    cartao.append(el('div', {class: 'rotulo', text: 'Pronto?'}), pronto,
      el('div', {class: 'escolhas'}, treinar, ensaiar, aoVivo), editar);
    api('/api/apresentacao/' + encodeURIComponent(i.id) + '/pronto').then((p) => {
      desenharPronto(pronto, p);
      for (const [b, motivo] of [[ensaiar, p.ensaio], [aoVivo, p.ao_vivo]]) {
        if (!motivo) continue;
        b.disabled = true; b.title = motivo;
        b.querySelector('small').textContent = motivo.charAt(0).toUpperCase() + motivo.slice(1) + '.';
      }
    }).catch((e) => { pronto.textContent = 'Não consegui conferir: ' + e.message; });
    return cartao;
  }

  function mostrarInicio(texto, itens) {
    $('tela-go').hidden = true; $('tela-inicio').hidden = false; $('abrir-roteiro').hidden = true; $('selo-modo').textContent = 'sem sessão';
    $('faixa-modo').hidden = true; assinaturaFaixa = '';
    $('nome-espetaculo').textContent = 'Teatro'; $('selo-modo').hidden = true;
    // o ciclo redesenha a cada 0,7 s: so refaz a entrada quando ela muda
    const assinatura = JSON.stringify([texto, (itens || []).map((i) => [i.id, i.atual, i.aprovada, i.sessao_aberta])]);
    if (assinatura === assinaturaInicio) return;
    assinaturaInicio = assinatura;
    $('inicio-texto').textContent = texto || '';
    const caixa = $('inicio-lista'); caixa.textContent = '';
    for (const i of (itens || [])) caixa.append(cartaoDaPeca(i));
  }

  // Faixa grossa do modo no topo do GO: quem olha sabe se a igreja obedece.
  let assinaturaFaixa = '';
  function desenharFaixaModo() {
    const f = $('faixa-modo');
    const chave = estado.modo + '|' + !!estado.sou_operador;
    f.hidden = false;
    if (chave === assinaturaFaixa) return;
    assinaturaFaixa = chave;
    f.className = 'faixa-modo ' + estado.modo; f.textContent = '';
    const textos = {simulacao: ['TREINO', 'nada vai para a igreja'], ensaio_tecnico: ['ENSAIO DE VERDADE', 'luz, telão e som da igreja'],
                    ao_vivo: ['AO VIVO', 'com público']};
    const [t, sub] = textos[estado.modo] || [estado.nome_modo, ''];
    f.append(el('span', {}, el('b', {text: t}), ' · ' + sub));
    if (estado.modo === 'simulacao' && estado.sou_operador && !ponteDeTreino) {
      const b = el('button', {class: 'btn aviso', type: 'button', text: 'Passar para ensaio de verdade'});
      b.addEventListener('click', () => pedirConfirmacoes(async (conf) => {
        await api(base() + '/modo', {modo: 'ensaio_tecnico', confirmacoes: conf});
        aviso('Ensaio de verdade: a igreja obedece ao GO.'); agendar(0);
      }));
      f.append(b);
    }
  }

  // -- ciclo de estado --------------------------------------------------------
  function agendar(ms) { clearTimeout(pollTimer); pollTimer = setTimeout(atualizar, ms); }
  async function atualizar() {
    if (!pid) return;
    try {
      const novo = await api('/api/apresentacao/' + encodeURIComponent(pid) + '/estado?operador=' + encodeURIComponent(operadorId));
      estado = novo; ultimoErroRede = 0;
      if (estado.aberta && estado.versao !== versaoCarregada) await carregarProjeto();
      desenhar();
      $('faixa').hidden = !$('faixa').dataset.rede;
      delete $('faixa').dataset.rede;
    } catch (e) {
      ultimoErroRede = ultimoErroRede || Date.now();
      if (Date.now() - ultimoErroRede > 2500) { const f = $('faixa'); f.textContent = 'Sem conexão com a Ponte. Nada foi executado; tentando de novo…'; f.className = 'faixa erro'; f.hidden = false; }
    }
    agendar(document.hidden ? 3000 : 700);
  }

  // -- desenho ----------------------------------------------------------------
  function desenhar() {
    if (!estado.aberta) {
      api('/api/apresentacao').then((l) => mostrarInicio('', l.apresentacoes)).catch(() => {});
      return;
    }
    $('tela-inicio').hidden = true; $('tela-go').hidden = false; $('abrir-roteiro').hidden = false;
    assinaturaInicio = '';
    if (projeto) $('nome-espetaculo').textContent = projeto.nome;
    desenharFaixaModo();
    const selo = $('selo-modo'); selo.textContent = estado.nome_modo; selo.className = 'selo ' + estado.modo;
    selo.hidden = true;   // a faixa grossa do modo ja diz isso

    // operador
    const chip = $('chip-operador'); chip.hidden = false;
    if (estado.sou_operador) { chip.textContent = 'Você opera'; chip.className = 'chip eu'; }
    else if (estado.operador && estado.operador.ativo) { chip.textContent = 'Acompanhando · ' + estado.operador.nome; chip.className = 'chip'; }
    else { chip.textContent = 'Ninguém opera'; chip.className = 'chip'; }

    // faixa de aviso
    const f = $('faixa');
    const avisos = [];
    if (!estado.sou_operador) avisos.push(estado.operador && estado.operador.ativo ? 'Só acompanhando: toque em "Assumir" para operar.' : 'Toque em "Assumir" para operar.');
    const semSom = !estado.playback.online;
    if (avisos.length || semSom) {
      f.textContent = avisos.join(' '); f.className = 'faixa' + (semSom ? ' erro' : ''); f.hidden = false; f.dataset.rede = '1';
      if (semSom) {
        // O audio toca no PC da projecao: o botao abre o tocador LA, de longe.
        const abrir = el('button', {class: 'btn', type: 'button', text: 'Abrir o tocador no PC da projeção'});
        abrir.addEventListener('click', async () => {
          abrir.disabled = true;
          try { const r = await api('/api/apresentacao/' + encodeURIComponent(pid) + '/abrir-tocador', {}); aviso(r.texto || 'tocador aberto'); }
          catch (e) { aviso(e.message, true); }
          setTimeout(() => { abrir.disabled = false; }, 8000);
        });
        f.append((avisos.length ? ' ' : ''), el('b', {text: 'Som desligado: as cenas seguem SEM áudio. '}),
          estado.modo === 'simulacao' ? el('span', {text: 'No Treino o som não toca.'}) : abrir);
      }
    }
    desenharAssumir();

    desenharAgora();
    desenharProxima();
    desenharGo();
    desenharAudio();
    marcarLista();
    const aj = estado.ajustes || {};
    const ov = [];
    if (aj.frente) ov.push('frontal ' + (aj.frente > 0 ? '+' : '') + aj.frente);
    if (aj.fundo) ov.push('fundo ' + (aj.fundo > 0 ? '+' : '') + aj.fundo);
    const mudos = Object.keys(estado.mics_override || {});
    if (mudos.length) ov.push('mudo MIC ' + mudos.join(', '));
    if (estado.playback.trim_db) ov.push('volume ' + (estado.playback.trim_db > 0 ? '+' : '') + estado.playback.trim_db + ' dB');
    $('overrides').textContent = ov.length ? 'Ajustes ativos' + (aj.escopo === 'global' ? ' (todas as cenas)' : ' (esta cena)') + ': ' + ov.join(' · ') : '';
    $('btn-recompor').hidden = !estado.recompor_luz;
    $('btn-acertar').hidden = !(estado.sou_operador && estado.modo !== 'ao_vivo' && estado.atual_id);
    if (window.Editor) Editor.desenhar();
    $('aj-marcar').hidden = !(estado.playback.estado === 'tocando');
  }

  function desenharAssumir() {
    let b = document.getElementById('btn-assumir');
    if (estado.sou_operador || !estado.pode_comandar) { if (b) b.parentElement.remove(); return; }
    if (!b) {
      b = el('button', {class: 'btn primario', id: 'btn-assumir', text: 'Assumir'});
      b.addEventListener('click', async () => {
        try { await api(base() + '/assumir', {}); }
        catch (e) {
          if (e.dados && e.dados.precisa_forcar && confirm(e.message)) { await api(base() + '/assumir', {forcar: true}).catch((x) => aviso(x.message, true)); }
          else aviso(e.message, true);
        }
        agendar(0);
      });
      $('faixa').after(el('div', {style: 'padding:8px 12px'}, b));
    }
  }

  function zonaChip(item) {
    let cor = null;
    if (item.cor) cor = item.cor;
    const pct = typeof item.pedido === 'number' ? item.pedido + '%' : (Array.isArray(item.pedido) ? '' : item.pedido);
    const c = el('span', {class: 'zona' + (item.estado === 'pendente' ? ' pendente' : ''), title: item.estado === 'pendente' ? ('Não sai: ' + (item.motivo || '')) : 'Sai pela Ponte (sem retorno do Art-Net)'});
    if (cor) c.append(el('span', {class: 'ponto', style: 'background:' + cor}));
    else if (typeof item.pedido === 'number') c.append(el('span', {class: 'ponto', style: 'background:rgba(255,214,140,' + Math.max(0.08, item.pedido / 100) + ')'}));
    c.append(item.nome.replace(' (cenário A)', '') + ' ', el('b', {text: pct}));
    return c;
  }

  function desenharAgora() {
    const cue = cueDe(estado.atual_id);
    $('agora-id').textContent = cue ? cue.id : '—';
    $('agora-nome').textContent = cue ? cue.nome : 'Nada executado ainda';
    const prev = $('agora-previa'); prev.textContent = '';
    const itens = (estado.luz_logica && estado.luz_logica.itens) || [];
    for (const i of itens) { if (i.area === 'teto' || i.area === 'cortina_cor') continue; if (typeof i.pedido === 'number' && i.pedido === 0 && i.estado === 'pendente') continue; prev.append(zonaChip(i)); }
    // subcues da cena principal atual
    const sub = $('agora-subcues'); sub.textContent = '';
    if (cue) {
      const pai = cue.subcue ? cue.pai : cue.id;
      const idxAtual = indiceDe(cue.id);
      for (const s of projeto.cues.filter((c) => c.subcue && c.pai === pai)) {
        const i = indiceDe(s.id);
        const marca = (estado.marcas || {})[s.id];
        const b = el('button', {class: 'subcue' + (i <= idxAtual ? ' feita' : '') + (s.id === estado.alvo_id ? ' proxima' : ''),
          text: s.id + ' ' + s.nome.split('—').pop().trim() + (marca ? ' · ' + tempo(marca.pos) : ''), title: s.gatilho});
        b.addEventListener('click', () => selecionar(s.id));
        sub.append(b);
      }
    }
    const res = $('agora-resultados'); res.textContent = '';
    const ex = estado.execucao;
    if (ex && ex.resultados) {
      const nomes = {luz: ['luz', 'Luz'], audio: ['som', 'Áudio'], microfones: ['mic', 'Mics'], projecao: ['tela', 'Projeção'], movimento: ['mov', 'Movimento']};
      for (const [k, r] of Object.entries(ex.resultados)) {
        const [ic, rot] = nomes[k] || ['alerta', k];
        const rotulo = {ok: 'ok', enviado: 'enviado', simulado: 'simulado', bloqueado: 'bloqueado', pendente: 'sem mapa', manual: 'à mão', orientacao: 'orientação', pulado: 'pulado', erro: 'erro'}[r.estado] || r.estado;
        res.append(el('span', {class: 'res ' + r.estado, title: r.detalhe || ''}, icone(ic), rot + ': ' + rotulo));
      }
    }
  }

  function desenharProxima() {
    const req = estado.requisitos || {};
    const cue = cueDe(estado.alvo_id);
    $('proxima-rotulo').textContent = estado.selecionada_id ? 'Selecionada' : 'Próxima';
    $('aviso-salto').hidden = !estado.selecionada_id;
    $('prox-id').textContent = cue ? cue.id : '—';
    $('prox-nome').textContent = cue ? cue.nome : (req.fim ? 'Fim do roteiro' : '—');
    $('prox-gatilho').textContent = cue ? (cue.gatilho || '—') : '—';
    const et = $('prox-etiquetas'); et.textContent = '';
    if (cue) {
      if (cue.confirmacoes.length) et.append(el('span', {class: 'etiqueta alerta', title: cue.confirmacoes.join(' · ')}, icone('alerta'), 'Lembrete: ' + cue.confirmacoes.join(' · ')));
      const a = cue.audio;
      if (a.acao === 'start') et.append(el('span', {class: 'etiqueta' + (req.midia_indisponivel ? ' ruim' : ''), title: req.midia_indisponivel ? req.midia_indisponivel.motivo : ''}, icone('som'), (req.midia_indisponivel ? 'Mídia indisponível: ' : 'Toca ') + a.asset));
      else if (a.acao === 'stop') et.append(el('span', {class: 'etiqueta'}, icone('parar'), 'Para o áudio'));
      else if (a.acao === 'fade_stop') et.append(el('span', {class: 'etiqueta'}, icone('parar'), 'Para o áudio com fade'));
      else if (a.acao === 'hold_end') et.append(el('span', {class: 'etiqueta'}, icone('som'), 'Deixa ' + a.asset + ' terminar'));
      et.append(el('span', {class: 'etiqueta'}, icone('mic'), cue.mics_abertos.length ? 'MIC ' + cue.mics_abertos.join(', ') : 'MICs do teatro fechados'));
      et.append(el('span', {class: 'etiqueta'}, icone('luz'), 'Luz: ' + (cue.look ? (((projeto.looks[cue.look] || {}).nome) || cue.look) : 'mantém a de antes')));
      if (cue.movimento) et.append(el('span', {class: 'etiqueta alerta', title: (req.movimento && req.movimento.motivo) || ''}, icone('mov'), cue.movimento + (req.movimento && !req.movimento.liberado ? ' bloqueado' : '')));
      if (cue.projecao && cue.projecao !== 'manter') et.append(el('span', {class: 'etiqueta'}, icone('tela'), 'Telão: ' + cue.projecao));
      if (cue.observacao) et.append(el('span', {class: 'etiqueta', title: cue.observacao}, cue.observacao.length > 70 ? cue.observacao.slice(0, 68) + '…' : cue.observacao));
    }
    const ato = $('prox-ato');
    const proxAto = cueDe(estado.proximo_ato_id);
    if (proxAto && cue && cue.subcue && proxAto.id !== cue.id) { ato.hidden = false; ato.textContent = 'Depois: ato ' + proxAto.id + ' · ' + proxAto.nome + ' — ' + proxAto.gatilho; }
    else ato.hidden = true;
    desenharNavCenas();
  }

  function desenharGo() {
    const go = $('go');
    const req = estado.requisitos || {};
    const pode = estado.sou_operador && !req.fim && !goPendente && !(window.Editor && Editor.ativo());
    go.disabled = !pode;
    go.setAttribute('aria-label', 'GO ' + (req.alvo || ''));
    go.classList.toggle('salto', !!estado.selecionada_id);
    go.classList.toggle('ocupado', !!goPendente);
    $('go-alvo').textContent = goPendente ? 'executando ' + goPendente.alvo + '…' : (req.fim ? 'fim do roteiro' : (req.alvo ? req.alvo + ' · ' + (cueDe(req.alvo) || {}).nome : ''));
  }

  function desenharAudio() {
    const pb = estado.playback;
    const asset = pb.asset && projeto.assets[pb.asset];
    $('audio-nome').textContent = asset ? asset.id + ' · ' + asset.rotulo : (pb.online ? 'Nada tocando' : 'Tocador sem sinal');
    const rot = {tocando: 'tocando', pausado: 'pausado', parado: 'parado', terminou: 'terminou · aguardando GO', parando: 'parando…', sem_sinal: 'sem sinal', carregando: 'carregando'}[pb.estado] || (pb.estado || '—');
    const est = $('audio-estado'); est.textContent = rot; est.className = 'estado-audio ' + (pb.estado || '');
    const dur = pb.dur || (asset && asset.duracao_s) || 0;
    $('audio-tempo').textContent = tempo(pb.pos) + ' / ' + tempo(dur);
    $('audio-barra').style.width = dur ? Math.min(100, (pb.pos || 0) / dur * 100) + '%' : '0';
    const tocando = ['tocando', 'pausado'].includes(pb.estado);
    const bp = $('btn-pausa');
    bp.disabled = !estado.sou_operador || !tocando;
    bp.querySelector('span').textContent = pb.estado === 'pausado' ? 'Retomar' : 'Pausar';
    bp.querySelector('use').setAttribute('href', pb.estado === 'pausado' ? '#i-play' : '#i-pausa');
    $('btn-parar').disabled = !estado.sou_operador || !tocando;
  }

  // -- roteiro ----------------------------------------------------------------
  function desenharLista() {
    const ol = $('lista'); ol.textContent = '';
    for (const c of projeto.cues) {
      const icones = el('span', {class: 'licones'});
      if (c.audio.acao === 'start') icones.append('♪ ' + c.audio.asset);
      if (c.movimento) icones.append(' · ' + c.movimento);
      if (c.confirmacoes.length) icones.append(' · lembrete');
      if (c.mics_abertos.length) icones.append(' · MIC ' + c.mics_abertos.join(','));
      const b = el('button', {class: 'linha' + (c.subcue ? ' sub' : ''), 'data-id': c.id, 'data-busca': [c.id, c.nome, c.gatilho, c.observacao, c.look, c.audio.asset].join(' ').toLowerCase()},
        el('span', {class: 'lid', text: c.id}), el('span', {class: 'lnome'}, c.nome, ' ', el('span', {class: 'marcador'})),
        el('span', {class: 'lgat', text: c.gatilho}), icones);
      b.addEventListener('click', () => selecionar(c.id));
      ol.append(el('li', {}, b));
    }
    filtrar();
  }
  function marcarLista() {
    const atual = estado.atual_id, prox = estado.proxima_id, sel = estado.selecionada_id;
    const iAtual = indiceDe(atual);
    for (const b of document.querySelectorAll('.linha')) {
      const id = b.dataset.id, i = indiceDe(id);
      b.classList.toggle('atual', id === atual); b.classList.toggle('prox', id === prox && !sel); b.classList.toggle('sel', id === sel);
      b.classList.toggle('feita', iAtual >= 0 && i < iAtual);
      const m = b.querySelector('.marcador');
      m.className = 'marcador'; m.textContent = '';
      if (id === atual) { m.classList.add('atual'); m.textContent = 'NO AR'; }
      else if (id === sel) { m.classList.add('sel'); m.textContent = 'SELECIONADA'; }
      else if (id === prox) { m.classList.add('prox'); m.textContent = sel ? 'NA ORDEM' : 'PRÓXIMA'; }
    }
    if (!marcarLista._rolou && atual) { const b = document.querySelector('.linha.atual'); if (b) b.scrollIntoView({block: 'center'}); marcarLista._rolou = true; }
  }
  function filtrar() {
    const q = $('busca').value.trim().toLowerCase();
    for (const b of document.querySelectorAll('.linha')) b.parentElement.hidden = q && !b.dataset.busca.includes(q);
  }

  // Anterior/Seguinte (20/12/2026): no celular trocar de cena pedia abrir o
  // roteiro pelo icone do canto. Andam a partir da cena que o GO vai executar;
  // so selecionam (quem executa e o GO). Chegar na proxima da ordem tira a selecao.
  function vizinha(passo) {
    if (!projeto || !estado) return null;
    const cues = projeto.cues;
    let i = indiceDe(estado.alvo_id);
    if (i < 0) i = passo < 0 ? cues.length : -1;
    const c = cues[i + passo];
    return c ? c.id : null;
  }
  function desenharNavCenas() {
    const pode = !!(estado && estado.sou_operador) && !(window.Editor && Editor.ativo());
    for (const [id, passo] of [['cena-ant', -1], ['cena-seg', 1]]) {
      const alvo = vizinha(passo), b = $(id);
      b.disabled = !pode || !alvo;
      b.title = alvo ? (passo < 0 ? 'Anterior: ' : 'Seguinte: ') + alvo + ' · ' + cueDe(alvo).nome + '. Só escolhe; o GO executa.' : '';
    }
  }
  function andarCena(passo) {
    const alvo = vizinha(passo);
    if (alvo) selecionar(alvo, {semAlternar: true});
  }

  async function selecionar(id, opcoes) {
    if (window.Editor && Editor.ativo()) { Editor.focar(id); $('roteiro').classList.remove('aberto'); return; }
    if (!estado || !estado.sou_operador) { aviso('Assuma a operação para selecionar.', true); return; }
    const semAlternar = opcoes && opcoes.semAlternar;
    const cue = semAlternar ? (id === estado.proxima_id ? '' : id) : (id === estado.selecionada_id ? '' : id);
    try {
      estado = await api(base() + '/selecionar', {cue});
      Object.assign(estado, {sou_operador: true, pode_comandar: true});
      desenhar();
      $('roteiro').classList.remove('aberto');
      if (estado.selecionada_id) aviso('Selecionada ' + id + '. Nada foi executado: o GO executa.');
      else if (semAlternar) aviso('De volta à ordem: ' + id + '. O GO executa.');
    } catch (e) { aviso(e.message, true); }
  }

  // -- GO -------------------------------------------------------------------
  function base() { return '/api/apresentacao/' + encodeURIComponent(pid); }
  function novoId() { return (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now()); }

  function aoTocarGo() {
    if (goPendente || !estado || !estado.sou_operador) return;
    const req = estado.requisitos || {};
    if (!req.alvo) return;
    // O GO muda a cena direto. So abre a janela num salto com audio
    // tocando, para escolher entre manter e parar.
    if (req.decidir_audio_ativo || req.confirmar_transmissao) abrirConfirmacao(req); else dispararGo(req.alvo, {});
  }

  function abrirConfirmacao(req) {
    const corpo = $('modal-corpo'); corpo.textContent = '';
    const cue = cueDe(req.alvo);
    corpo.append(el('p', {}, el('b', {text: req.alvo + ' · ' + cue.nome})));
    const decisoes = {};
    const caixas = [];
    if (req.salto) corpo.append(el('p', {class: 'requisito'}, icone('alerta'), 'Fora da ordem. O GO aplica a luz e os mutes completos desta cena e cancela movimentos.'));
    for (const c of req.confirmacoes || []) {
      const cx = el('input', {type: 'checkbox'}); caixas.push(cx);
      corpo.append(el('label', {class: 'requisito'}, cx, c));
    }
    if (req.confirmar_transmissao) {
      const cx = el('input', {type: 'checkbox'}); caixas.push(cx);
      const pergunta = {iniciar_transmissao: 'Iniciar a transmissão?', parar_transmissao: 'Parar a transmissão?',
        iniciar_gravacao: 'Iniciar a gravação?', parar_gravacao: 'Parar a gravação?'}[req.transmissao || req.confirmar_transmissao] || 'Mexer na transmissão?';
      corpo.append(el('label', {class: 'requisito'}, cx, pergunta + ' (vai para o público)'));
    }
    if (req.midia_indisponivel) {
      const cx = el('input', {type: 'checkbox'}); caixas.push(cx);
      cx.addEventListener('change', () => { decisoes.sem_audio = cx.checked; });
      corpo.append(el('p', {class: 'requisito', style: 'color:var(--vermelho)'}, icone('alerta'), req.midia_indisponivel.motivo));
      corpo.append(el('label', {class: 'requisito'}, cx, 'Executar SEM áudio (luz, mics e projeção). Nenhum outro arquivo toca no lugar.'));
    }
    if (req.decidir_audio_ativo) {
      const manter = el('button', {class: 'btn', type: 'button', text: 'Manter o áudio'});
      const parar = el('button', {class: 'btn', type: 'button', text: 'Parar com fade'});
      const marcar = (b, v) => { decisoes.audio_ativo = v; manter.classList.toggle('marcado', v === 'manter'); parar.classList.toggle('marcado', v === 'parar'); atualizarOk(); };
      manter.addEventListener('click', () => marcar(manter, 'manter'));
      parar.addEventListener('click', () => marcar(parar, 'parar'));
      corpo.append(el('p', {text: 'Há áudio tocando. O que fazer com ele?'}), el('div', {class: 'escolha'}, manter, parar));
    }
    const ok = $('modal-ok');
    function atualizarOk() { ok.disabled = caixas.some((c) => !c.checked) || (req.decidir_audio_ativo && !decisoes.audio_ativo); }
    for (const c of caixas) c.addEventListener('change', atualizarOk);
    atualizarOk();
    ok.textContent = 'GO ' + req.alvo;
    ok.onclick = () => { fecharModal(); if ((req.confirmacoes && req.confirmacoes.length) || req.confirmar_transmissao) decisoes.confirmado = true; dispararGo(req.alvo, decisoes); };
    $('modal').hidden = false;
  }
  function fecharModal() { $('modal').hidden = true; }

  async function dispararGo(alvo, decisoes) {
    goPendente = {go_id: novoId(), alvo};
    desenharGo();
    if (navigator.vibrate) navigator.vibrate(30);
    let tentativas = 0;
    while (true) {
      try {
        const r = await api(base() + '/go', {go_id: goPendente.go_id, alvo, decisoes});
        estado = Object.assign(r.estado_sessao, {sou_operador: true, pode_comandar: true});
        goPendente = null;
        const problemas = Object.entries(r.resultados || {}).filter(([, x]) => x.estado === 'erro').map(([k]) => k);
        aviso((r.duplicado ? 'Já executado: ' : 'GO ') + r.cue + (problemas.length ? ' · erro em ' + problemas.join(', ') : ''), problemas.length > 0);
        desenhar();
        return;
      } catch (e) {
        // Rede caiu no meio: repete o MESMO go_id (o servidor nao executa duas vezes).
        if (!e.status && tentativas < 3) { tentativas += 1; await new Promise((ok) => setTimeout(ok, 600)); continue; }
        goPendente = null;
        if (e.status === 428 && e.dados && e.dados.requisitos) { aviso('Confirme antes do GO.', true); agendar(0); }
        else { aviso(e.message, true); agendar(0); }
        desenharGo();
        return;
      }
    }
  }

  // -- audio e ajustes -----------------------------------------------------------
  async function audio(acao, extra) {
    try { estado = Object.assign(await api(base() + '/audio', Object.assign({acao}, extra || {})), {sou_operador: true, pode_comandar: true}); desenhar(); }
    catch (e) { aviso(e.message, true); }
  }
  function desenharMics() {
    const caixa = $('aj-mics'); caixa.textContent = '';
    for (const m of projeto.mics || []) {
      const mapa = ((projeto.mapeamento || {}).mics || {})[String(m.id)] || {};
      const b = el('button', {class: 'btn', 'data-mic': m.id}, 'MIC ' + m.id, el('small', {text: (m.usuarios || []).join(' / ')}), el('small', {text: mapa.canal && mapa.confirmado ? 'canal ' + mapa.canal : 'sem canal'}));
      b.addEventListener('click', async () => {
        const mudo = !(estado.mics_override || {})[String(m.id)];
        await ajuste({mic: m.id, mudo, reaplicar: false});
      });
      caixa.append(b);
    }
  }
  async function ajuste(campos) {
    try { estado = Object.assign(await api(base() + '/ajuste', campos), {sou_operador: true, pode_comandar: true}); desenhar(); preencherGaveta(); }
    catch (e) { aviso(e.message, true); }
  }
  function preencherGaveta() {
    const aj = estado.ajustes || {};
    $('aj-frente').value = aj.frente || 0; $('aj-frente-v').textContent = (aj.frente > 0 ? '+' : '') + (aj.frente || 0);
    $('aj-fundo').value = aj.fundo || 0; $('aj-fundo-v').textContent = (aj.fundo > 0 ? '+' : '') + (aj.fundo || 0);
    $('aj-global').checked = aj.escopo === 'global';
    $('aj-volume').value = estado.playback.trim_db || 0; $('aj-volume-v').textContent = (estado.playback.trim_db > 0 ? '+' : '') + (estado.playback.trim_db || 0) + ' dB';
    for (const b of document.querySelectorAll('[data-mic]')) b.classList.toggle('ativo', !!(estado.mics_override || {})[b.dataset.mic]);
  }

  // -- eventos --------------------------------------------------------------------
  $('go').addEventListener('click', aoTocarGo);
  $('modal-cancelar').addEventListener('click', fecharModal);
  $('btn-pausa').addEventListener('click', () => audio(estado.playback.estado === 'pausado' ? 'retomar' : 'pausar'));
  $('btn-parar').addEventListener('click', () => { if (confirm('Parar o áudio com fade?')) audio('fade_parar'); });
  $('btn-parar-video').addEventListener('click', async () => {
    try { const r = await api('/api/apresentacao/' + encodeURIComponent(pid) + '/parar-video', {}); aviso(r.texto || 'vídeo parado'); }
    catch (e) { aviso(e.message, true); }
  });
  $('btn-ajustes').addEventListener('click', () => { if (!estado.sou_operador) { aviso('Assuma a operação para ajustar.', true); return; } preencherGaveta(); $('gaveta').hidden = false; });
  $('gaveta-fechar').addEventListener('click', () => { $('gaveta').hidden = true; });
  $('gaveta').addEventListener('click', (e) => { if (e.target === $('gaveta')) $('gaveta').hidden = true; });
  $('modal').addEventListener('click', (e) => { if (e.target === $('modal')) fecharModal(); });
  for (const id of ['aj-frente', 'aj-fundo']) {
    $(id).addEventListener('input', () => { $(id + '-v').textContent = ($(id).value > 0 ? '+' : '') + $(id).value; });
    $(id).addEventListener('change', () => ajuste({[id.slice(3)]: Number($(id).value), reaplicar: true}));
  }
  $('aj-global').addEventListener('change', () => ajuste({escopo: $('aj-global').checked ? 'global' : 'cena'}));
  $('aj-volume').addEventListener('input', () => { $('aj-volume-v').textContent = ($('aj-volume').value > 0 ? '+' : '') + $('aj-volume').value + ' dB'; });
  $('aj-volume').addEventListener('change', () => audio('volume', {trim_db: Number($('aj-volume').value)}));
  for (const b of document.querySelectorAll('[data-pular]')) b.addEventListener('click', () => audio('ir_para', {delta: Number(b.dataset.pular)}));
  $('aj-parar-mov').addEventListener('click', async () => { try { await api(base() + '/parar-movimento', {}); aviso('Movimento parado.'); agendar(0); } catch (e) { aviso(e.message, true); } });
  $('aj-capturar').addEventListener('click', async () => { try { await api(base() + '/capturar', {}); aviso('Look guardada como rascunho (não muda a versão aprovada).'); } catch (e) { aviso(e.message, true); } });
  $('aj-marcar').addEventListener('click', async () => {
    const alvo = estado.alvo_id && cueDe(estado.alvo_id);
    if (!alvo || !alvo.subcue) { aviso('Marcar vale para a próxima subcue.', true); return; }
    try { await api(base() + '/marcar', {cue: alvo.id}); aviso('Ponto de ' + alvo.id + ' marcado em ' + tempo(estado.playback.pos) + ' (rascunho).'); agendar(0); } catch (e) { aviso(e.message, true); }
  });
  $('btn-recompor').addEventListener('click', async () => { try { await api(base() + '/recompor', {}); aviso('Luz da cena atual recomposta.'); agendar(0); } catch (e) { aviso(e.message, true); } });
  $('btn-seguro').addEventListener('click', async () => {
    if (!estado.sou_operador) { aviso('Assuma a operação primeiro.', true); return; }
    if (!confirm('Ambiente seguro: para movimentos e aplica a cena de serviço/circulação aprovada. Não mexe em PA, microfones nem transmissão. Continuar?')) return;
    try { const r = await api(base() + '/seguro', {}); aviso('Ambiente seguro: ' + ((r.resultado && r.resultado.luz && r.resultado.luz.detalhe) || 'ok')); agendar(0); } catch (e) { aviso(e.message, true); }
  });
  $('btn-encerrar').addEventListener('click', async () => {
    if (!confirm('Encerrar a sessão? O log fica guardado.')) return;
    try { await api(base() + '/encerrar', {}); agendar(0); } catch (e) { aviso(e.message, true); }
  });
  $('cena-ant').addEventListener('click', () => andarCena(-1));
  $('cena-seg').addEventListener('click', () => andarCena(1));
  $('abrir-roteiro').addEventListener('click', () => { $('roteiro').classList.add('aberto'); $('busca').focus(); });
  $('fechar-roteiro').addEventListener('click', () => $('roteiro').classList.remove('aberto'));
  $('busca').addEventListener('input', filtrar);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) agendar(0); });

  // O modo Editar (apresentacao-editar.js) usa estas pecas.
  window.Apres = {
    get estado() { return estado; }, set estado(v) { estado = v; },
    get projeto() { return projeto; }, get previas() { return previas; }, get pid() { return pid; },
    get cenasLuz() { return cenasLuz; },
    api, el, icone, aviso, base, tempo, recarregar: carregarProjeto, desenhar: () => estado && desenhar(), agendar,
  };
  iniciar();
})();
