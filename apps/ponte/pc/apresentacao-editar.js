/* Modo Editar da tela do GO: criar e acertar cenas com poucos toques.
   Cada mudanca vai na hora para o rascunho e a sessao (simulacao/ensaio)
   passa a segui-lo: vale do proximo GO. A luz e o unico painel com
   "Guardar": ali o palco mostra a previa e so grava quando a pessoa manda.
   Ao vivo nao se edita (o servidor recusa e o botao some). */
(function () {
  'use strict';
  const A = window.Apres;
  const $ = (id) => document.getElementById(id);
  const el = A.el, icone = A.icone;
  const ZONAS = [['palco_principal', 'Palco principal'], ['cafeteria', 'Cafeteria'], ['parte_inferior', 'Parte de baixo'],
    ['foco_anjo', 'Foco do anjo'], ['plateia', 'Plateia']];

  let ativo = sessionStorage.getItem('apresentacao.editar') === '1';
  let foco = null;
  let chaveDesenho = '';
  let painel = null;              // {tipo, ...estado do painel}
  let ouvindo = null, ouvindoId = null;   // previa de audio NESTE aparelho

  // nome de audio legivel mesmo nos projetos importados antes da limpeza do rotulo
  const nomeAudio = (x) => String((x && x.rotulo) || '').replace(/\(\d+\)/g, '').replace(/\.(mp3|wav|m4a|ogg)$/i, '').replace(/\s+/g, ' ').trim();
  const cue = () => A.projeto && A.projeto.cues.find((c) => c.id === foco);
  const podeEditar = () => { const e = A.estado; return !!(e && e.aberta && e.sou_operador && e.modo !== 'ao_vivo'); };

  // -- cores --------------------------------------------------------------------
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
    const cor = b.cor || corMaisProxima(rgbw);
    let forca = b.forca_pct;
    if (forca == null) {
      const ref = PALETA[cor] ? Math.max(...PALETA[cor].rgbw) : 255;
      forca = ref ? Math.round(Math.max(...rgbw) / ref * 100) : 0;
    }
    return {cor, forca: Math.max(0, Math.min(100, forca))};
  }

  // -- servidor -------------------------------------------------------------------
  async function editar(op, dados) {
    try {
      const r = await A.api(A.base() + '/editar', Object.assign({op, cue: foco}, dados || {}));
      A.estado = Object.assign(r.estado_sessao, {sou_operador: true, pode_comandar: true});
      if (op === 'inserir' || op === 'duplicar') foco = r.foco;
      await A.recarregar();
      chaveDesenho = '';
      A.desenhar();
      if (painel) desenharPainel();
      return r;
    } catch (e) { A.aviso(e.message, true); return null; }
  }

  // -- entrar / sair --------------------------------------------------------------
  function entrar(cueId) {
    if (!podeEditar()) { A.aviso(A.estado && A.estado.modo === 'ao_vivo' ? 'Ao vivo não se edita.' : 'Toque em Assumir para editar.', true); return; }
    ativo = true; sessionStorage.setItem('apresentacao.editar', '1');
    foco = cueId || foco || A.estado.atual_id || A.estado.alvo_id || (A.projeto.cues[0] || {}).id;
    chaveDesenho = '';
    A.desenhar();
  }
  function sair() {
    ativo = false; sessionStorage.removeItem('apresentacao.editar');
    fecharPainel();
    A.desenhar();
  }

  // -- desenho do cartao ------------------------------------------------------------
  function resumoLuz(c) {
    const look = A.projeto.looks[c.look] || {};
    if (look.painel) return {cor: 'rgb(255,214,140)', texto: 'Cena do painel: ' + look.painel, propria: false};
    const b = estadoDaBarra(look);
    const corte = ((look.cortina || {}).intensidade_pct) || 0;
    const zonas = ZONAS.filter(([z]) => ((look.zonas || {})[z] || 0) > 0).map(([z, n]) => n + ' ' + look.zonas[z] + '%');
    return {cor: cssDe((look.barras || {}).rgbw_0_255), texto: 'Fundo ' + (PALETA[b.cor] ? PALETA[b.cor].nome.toLowerCase() : '') + ' ' + b.forca + '% · cortina ' + corte + '%' + (zonas.length ? ' · ' + zonas.join(', ') : '') + (look.beam ? ' · com beam' : ''),
      propria: (c.look || '').endsWith('-luz')};
  }
  function resumoSom(c) {
    const a = c.audio || {};
    const ganho = a.ganho_db ? ' · ' + (a.ganho_db > 0 ? '+' : '') + a.ganho_db + ' dB' : '';
    const nome = (id) => { const x = A.projeto.assets[id]; return x ? nomeAudio(x) : id; };
    if (a.acao === 'start') return 'Toca: ' + nome(a.asset) + ganho;
    if (a.acao === 'hold_end') return 'Continua (deixa terminar)' + ganho;
    if (a.acao === 'stop') return 'Para na hora';
    if (a.acao === 'fade_stop') return 'Para devagar';
    return 'Continua o que está tocando';
  }
  const resumoMics = (c) => c.mics_abertos.length ? 'Aberto: MIC ' + c.mics_abertos.join(', ') : 'Todos fechados';
  const resumoTelao = (c) => (!c.projecao || c.projecao === 'manter') ? 'Manter como está' : c.projecao === 'tela_preta' ? 'Tela preta' : c.projecao === 'tirar_telao' ? 'Tirar do telão' : 'Mostrar: ' + c.projecao.replace(/_/g, ' ');

  function bloco(ic, titulo, resumo, tipo, extra) {
    const b = el('button', {class: 'bloco', type: 'button'}, el('span', {class: 'bloco-topo'}, icone(ic), el('b', {text: titulo})), extra || null, el('span', {class: 'bloco-resumo', text: resumo}));
    b.addEventListener('click', () => abrirPainel(tipo));
    return b;
  }

  function desenhar() {
    document.body.classList.toggle('editando', ativo);
    const e = A.estado;
    const bt = $('btn-editar');
    bt.hidden = !podeEditar(); bt.classList.toggle('ligado', ativo);
    if (ativo && e && e.aberta && !podeEditar()) { ativo = false; sessionStorage.removeItem('apresentacao.editar'); A.aviso('Saiu do modo Editar (ao vivo ou sem operação).', true); }
    $('faixa-editar').hidden = !ativo;
    const dica = document.querySelector('.dica-roteiro');
    if (dica) dica.textContent = ativo ? 'Toque numa cena para editá-la. Arraste ≡ para mudar a ordem.' : 'Tocar numa linha só seleciona. Quem executa é o GO.';
    $('editor').hidden = !ativo;
    marcarLista();
    if (!ativo || !A.projeto || !e || !e.aberta) return;
    if (!cue()) foco = e.atual_id || e.alvo_id || (A.projeto.cues[0] || {}).id;
    const c = cue(); if (!c) return;
    const chave = JSON.stringify([c, A.projeto.looks[c.look], e.atual_id]);
    const digitando = document.activeElement && $('editor').contains(document.activeElement) && document.activeElement.tagName === 'INPUT';
    if (chave === chaveDesenho || digitando) return;
    chaveDesenho = chave;

    const ed = $('editor'); ed.textContent = '';
    const nome = el('input', {class: 'campo-nome', value: c.nome, 'aria-label': 'Nome da cena'});
    nome.addEventListener('change', () => editar('campos', {campos: {nome: nome.value}}));
    const quando = el('input', {class: 'campo-quando', value: c.gatilho, placeholder: 'ex.: quando Maria entra pela esquerda', 'aria-label': 'Quando'});
    quando.addEventListener('change', () => editar('campos', {campos: {gatilho: quando.value}}));
    ed.append(
      el('div', {class: 'ed-topo'}, el('span', {class: 'cue-id', text: c.id}), c.id === e.atual_id ? el('span', {class: 'etiqueta no-ar', text: 'no ar'}) : null, nome),
      el('label', {class: 'ed-quando'}, el('span', {text: 'Quando'}), quando));
    const luz = resumoLuz(c);
    const grade = el('div', {class: 'blocos'},
      bloco('luz', 'Luz', luz.texto, 'luz', el('span', {class: 'amostra', style: 'background:' + luz.cor})),
      bloco('som', 'Som', resumoSom(c), 'som'),
      bloco('mic', 'Microfones', resumoMics(c), 'mics'),
      bloco('tela', 'Telão', resumoTelao(c), 'mics'));
    ed.append(grade);
    const conf = el('button', {class: 'ed-confirmar', type: 'button'}, icone('alerta'),
      c.confirmacoes.length ? 'Confirmar antes do GO: ' + c.confirmacoes.join(' · ') : 'Nada a confirmar antes do GO');
    conf.addEventListener('click', () => abrirPainel('mics'));
    ed.append(conf);
    const nova = el('button', {class: 'btn primario', type: 'button'}, icone('mais'), el('span', {text: 'Nova cena depois desta'}));
    nova.addEventListener('click', () => editar('inserir'));
    const dup = el('button', {class: 'btn', type: 'button', 'data-dica': 'Duplicar', 'aria-label': 'Duplicar'}, icone('copia'));
    dup.addEventListener('click', () => editar('duplicar'));
    const idx = A.projeto.cues.findIndex((x) => x.id === c.id);
    const sobe = el('button', {class: 'btn', type: 'button', 'aria-label': 'Subir', 'data-dica': 'Subir'}, icone('cima'));
    sobe.disabled = idx <= 0;
    sobe.addEventListener('click', () => editar('mover', {posicao: idx - 1}));
    const desce = el('button', {class: 'btn', type: 'button', 'aria-label': 'Descer', 'data-dica': 'Descer'}, icone('baixo'));
    desce.disabled = idx >= A.projeto.cues.length - 1;
    desce.addEventListener('click', () => editar('mover', {posicao: idx + 1}));
    const apagar = el('button', {class: 'btn perigo', type: 'button', 'aria-label': 'Apagar cena', 'data-dica': 'Apagar'}, icone('lixo'));
    apagar.addEventListener('click', async () => {
      if (!confirm('Apagar a cena ' + c.id + ' · ' + c.nome + '?')) return;
      const vizinha = (A.projeto.cues[idx - 1] || A.projeto.cues[idx + 1] || {}).id;
      const r = await editar('excluir');
      if (r) { foco = vizinha; chaveDesenho = ''; A.desenhar(); }
    });
    ed.append(el('div', {class: 'ed-acoes'}, nova, dup, sobe, desce, apagar));
  }

  // -- roteiro: foco e arrastar ---------------------------------------------------------
  let arrasto = null;
  function marcarLista() {
    for (const b of document.querySelectorAll('.linha')) {
      b.classList.toggle('foco', ativo && b.dataset.id === foco);
      const li = b.parentElement;
      if (ativo && !li.querySelector('.alca')) {
        const h = el('span', {class: 'alca', 'aria-label': 'Arrastar para mudar a ordem', title: 'Arraste para mudar a ordem', text: '≡'});
        h.addEventListener('pointerdown', (ev) => comecarArrasto(ev, b.dataset.id));
        li.prepend(h);
      }
    }
  }
  function comecarArrasto(ev, id) {
    ev.preventDefault();
    arrasto = {id, alvo: null};
    document.body.classList.add('arrastando');
    const mover = (e) => {
      const li = document.elementFromPoint(e.clientX, e.clientY);
      const linha = li && li.closest && li.closest('#lista li');
      for (const x of document.querySelectorAll('#lista li.alvo')) x.classList.remove('alvo');
      if (linha) { linha.classList.add('alvo'); arrasto.alvo = linha.querySelector('.linha').dataset.id; }
    };
    const soltar = () => {
      document.removeEventListener('pointermove', mover); document.removeEventListener('pointerup', soltar);
      document.body.classList.remove('arrastando');
      for (const x of document.querySelectorAll('#lista li.alvo')) x.classList.remove('alvo');
      const a = arrasto; arrasto = null;
      if (a && a.alvo && a.alvo !== a.id) {
        const pos = A.projeto.cues.findIndex((c) => c.id === a.alvo);
        foco = a.id;
        editar('mover', {cue: a.id, posicao: pos});
      }
    };
    document.addEventListener('pointermove', mover); document.addEventListener('pointerup', soltar);
  }

  // -- paineis ------------------------------------------------------------------------
  function abrirPainel(tipo) {
    const meu = painel = {tipo, mud: {}, usouPrevia: false, previaLigada: true, beam: null};
    desenharPainel();
    if (tipo === 'luz') A.api('/api/beam').then((b) => { if (painel === meu) { meu.beam = b; desenharPainel(); } }).catch(() => { /* sem beam: o bloco nao aparece */ });
    $('painel').hidden = false;
  }
  async function fecharPainel(recompor) {
    if (!painel) { $('painel').hidden = true; return; }
    const usou = painel.usouPrevia;
    painel = null;
    $('painel').hidden = true;
    if (ouvindo) { ouvindo.pause(); ouvindo = null; ouvindoId = null; }
    if ((usou || recompor) && A.estado && A.estado.atual_id) {
      try { await A.api(A.base() + '/recompor', {}); } catch (e) { /* nada executado ainda */ }
    }
    A.agendar(0);
  }

  function desenharPainel() {
    const c = cue(); if (!c || !painel) return;
    const corpo = $('painel-corpo'); corpo.textContent = '';
    if (painel.tipo === 'luz') painelLuz(c, corpo);
    else if (painel.tipo === 'som') painelSom(c, corpo);
    else painelMics(c, corpo);
  }

  function linhaForca(rotulo, valor, aoMudar) {
    const v = el('b', {text: valor + '%'});
    const r = el('input', {type: 'range', min: 0, max: 100, step: 5, value: valor});
    r.addEventListener('input', () => { v.textContent = r.value + '%'; aoMudar(Number(r.value)); });
    return el('div', {class: 'ajuste'}, el('label', {}, rotulo, v), r);
  }

  function painelLuz(c, corpo) {
    $('painel-titulo').textContent = 'Luz · cena ' + c.id;
    const mud = painel.mud;
    const base = mud.partir_de ? A.projeto.looks[mud.partir_de] : A.projeto.looks[c.look];
    const look = JSON.parse(JSON.stringify(base || {}));
    if (mud.barras) look.barras = Object.assign({}, look.barras, {rgbw_0_255: mud.barras.rgbw, cor: mud.barras.cor, forca_pct: mud.barras.forca_pct});
    if (mud.cortina != null) look.cortina = Object.assign({}, look.cortina, {intensidade_pct: mud.cortina});
    if (mud.zonas) look.zonas = Object.assign({}, look.zonas, mud.zonas);
    const itens = A.previas[c.look] || [];
    const estadoDe = (area) => { const i = itens.find((x) => x.area === area); return i ? i.estado : 'executavel'; };

    let previaTimer = null;
    const previa = () => {
      clearTimeout(previaTimer);
      if (!painel.previaLigada) return;
      previaTimer = setTimeout(async () => {
        try { await A.api(A.base() + '/previa-luz', {cue: c.id, luz: painel.mud}); painel.usouPrevia = true; }
        catch (e) { A.aviso(e.message, true); }
      }, 200);
    };
    const mudou = () => { guardar.disabled = false; previa(); };

    const liga = el('input', {type: 'checkbox'}); liga.checked = painel.previaLigada;
    liga.addEventListener('change', () => { painel.previaLigada = liga.checked; if (liga.checked) previa(); });
    corpo.append(el('label', {class: 'caixa destaque'}, liga, 'Mostrar no palco enquanto mexo' + (A.estado.modo === 'simulacao' ? ' (simulação)' : '')));

    // comecar de uma pronta
    const prontas = el('div', {class: 'prontas'});
    for (const [id, l] of Object.entries(A.projeto.looks)) {
      if (id.endsWith('-luz')) continue;
      const b = el('button', {class: 'pronta' + (mud.partir_de === id ? ' marcada' : ''), type: 'button'},
        el('span', {class: 'ponto', style: 'background:' + cssDe((l.barras || {}).rgbw_0_255)}), l.nome || id);
      b.addEventListener('click', () => { const feixe = 'beam' in mud ? mud.beam : look.beam;
        painel.mud = Object.assign({partir_de: id}, feixe ? {beam: feixe} : {}); desenharPainel(); guardar.disabled = false; previa(); });
      prontas.append(b);
    }
    corpo.append(el('div', {class: 'rotulo-ajuste', text: 'Começar de uma pronta'}), prontas);

    // Cenas do painel (19/12/2026): as criadas na Mesa de luz aparecem aqui na
    // hora. A cena entra inteira, como estiver salva no painel.
    const doPainel = el('div', {class: 'prontas'});
    for (const nome of A.cenasLuz || []) {
      if (nome === 'apagar') continue;
      const b = el('button', {class: 'pronta' + (look.painel === nome ? ' marcada' : ''), type: 'button'}, nome);
      b.addEventListener('click', async () => { await editar('cena_painel', {painel: nome}); A.aviso('Cena ' + c.id + ': luz do painel “' + nome + '”'); });
      doPainel.append(b);
    }
    if ((A.cenasLuz || []).length) corpo.append(el('div', {class: 'rotulo-ajuste', text: 'Usar uma cena do painel (entra inteira)'}), doPainel);

    // fundo (barras): cor + forca
    const eb = estadoDaBarra(look);
    const semAparelho = [];
    if (estadoDe('barras') === 'pendente') semAparelho.push('fundo (barras)');
    else {
      const cores = el('div', {class: 'cores'});
      const aplicar = (cor, forca) => {
        const ref = PALETA[cor].rgbw;
        mud.barras = {cor, forca_pct: forca, rgbw: ref.map((v) => Math.round(v * forca / 100))};
        mudou();
      };
      let forcaAtual = eb.forca || 100;
      for (const nome of ORDEM_CORES) {
        const b = el('button', {class: 'cor' + (nome === eb.cor ? ' marcada' : ''), type: 'button', title: PALETA[nome].nome, 'aria-label': PALETA[nome].nome, style: 'background:' + PALETA[nome].css});
        b.addEventListener('click', () => { for (const x of cores.children) x.classList.remove('marcada'); b.classList.add('marcada'); eb.cor = nome; aplicar(nome, forcaAtual); });
        cores.append(b);
      }
      corpo.append(el('div', {class: 'area'}, el('div', {class: 'rotulo-ajuste', text: 'Fundo (barras) · cor'}), cores,
        linhaForca('Força', eb.forca, (v) => { forcaAtual = v; aplicar(eb.cor, v); })));
    }
    // cortina
    const pc = ((look.cortina || {}).intensidade_pct) || 0;
    if (estadoDe('cortina') === 'pendente') semAparelho.push('cortina');
    else corpo.append(el('div', {class: 'area'}, linhaForca('Cortina', pc, (v) => { mud.cortina = v; mudou(); })));
    // zonas
    for (const [z, n] of ZONAS) {
      const pz = (look.zonas || {})[z] || 0;
      if (estadoDe(z) === 'pendente') semAparelho.push(n.toLowerCase());
      else corpo.append(el('div', {class: 'area'}, linhaForca(n, pz, (v) => { mud.zonas = Object.assign({}, mud.zonas, {[z]: v}); mudou(); })));
    }
    // beam (ponte/beam.py): um efeito salvo em /beam, ou apagado
    const beam = painel.beam;
    if (beam && beam.ligado) {
      const atual = 'beam' in mud ? mud.beam : look.beam;
      const bloco = el('div', {class: 'area area-beam'});
      const escolher = (b) => { mud.beam = b; desenharPainel(); mudou(); };
      const lista = el('div', {class: 'prontas quebra', role: 'group', 'aria-label': 'Beam'});
      const opcao = (nome, marcado, cor, fn) => {
        const b = el('button', {class: 'pronta' + (marcado ? ' marcada' : ''), type: 'button', 'aria-pressed': String(marcado)}, el('span', {class: 'ponto', style: 'background:' + cor}), nome);
        b.addEventListener('click', fn); lista.append(b);
      };
      opcao('Apagado', !atual, 'transparent', () => escolher(null));
      for (const x of beam.efeitos) opcao(x.nome, !!atual && atual.efeito === x.id, x.cor || '#5D677A', () => escolher({efeito: x.id, forca: x.forca}));
      const sumiu = atual && !beam.efeitos.some((x) => x.id === atual.efeito);
      bloco.append(el('div', {class: 'rotulo-ajuste'}, 'Beam', el('a', {href: '/beam#efeitos', target: '_blank', rel: 'noopener', text: 'Editar efeitos'})), lista);
      if (atual && !sumiu) bloco.append(linhaForca('Força do beam', atual.forca, (v) => { mud.beam = {efeito: atual.efeito, forca: v}; mudou(); }));
      bloco.append(el('span', {class: 'suave pequeno', text: sumiu ? 'O efeito desta cena foi apagado: escolha outro.' : !beam.area ? 'Falta marcar a área liberada em Beam.' :
        atual ? 'No GO, o beam fecha, vai para o lugar no escuro e abre.' : 'No GO, o beam fecha e fica parado.'}));
      corpo.append(bloco);
    }
    if (semAparelho.length) corpo.append(el('div', {class: 'area-off', title: 'A equipe técnica liga essas áreas no mapeamento da área técnica.',
      text: 'Sem aparelho ligado (não acendem): ' + semAparelho.join(', ') + '.'}));
    corpo.append(el('p', {class: 'suave pequeno', text: (c.look || '').endsWith('-luz') ? 'Esta luz é só desta cena.' : 'Ao guardar, esta cena ganha uma luz só dela; as outras cenas não mudam.'}));

    const guardar = el('button', {class: 'btn primario', type: 'button', text: 'Guardar nesta cena'});
    guardar.disabled = !Object.keys(mud).length;
    guardar.addEventListener('click', async () => {
      const r = await editar('luz', {luz: painel.mud});
      if (r) { A.aviso('Luz guardada na cena ' + c.id + '.'); fecharPainel(true); }
    });
    const cancelar = el('button', {class: 'btn', type: 'button', text: 'Cancelar'});
    cancelar.addEventListener('click', () => fecharPainel());
    corpo.append(el('div', {class: 'modal-botoes'}, cancelar, guardar));
  }

  function painelSom(c, corpo) {
    $('painel-titulo').textContent = 'Som · cena ' + c.id;
    const a = c.audio || {};
    const acao = a.acao === 'hold_end' ? 'manter' : a.acao;
    const opcao = (texto, valor, asset) => {
      const marcado = acao === valor && (valor !== 'start' || a.asset === asset);
      const b = el('button', {class: 'opcao' + (marcado ? ' marcada' : ''), type: 'button'}, texto);
      b.addEventListener('click', () => editar('audio', {acao: valor, asset: asset || null}));
      return b;
    };
    corpo.append(opcao('Continua o que está tocando', 'manter'));
    const lista = el('div', {class: 'audios'});
    const ids = Object.keys(A.projeto.assets).sort();
    for (const id of ids) {
      const x = A.projeto.assets[id];
      const dur = x.duracao_s ? ' · ' + A.tempo(x.duracao_s) : '';
      if (x.estado !== 'presente') {
        lista.append(el('div', {class: 'opcao off'}, el('span', {text: nomeAudio(x)}), el('small', {text: 'falta o arquivo'})));
        continue;
      }
      const ouvir = el('button', {class: 'btn pequeno', type: 'button', text: 'Ouvir aqui', title: 'Toca só neste aparelho, não no som da igreja'});
      ouvir.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (ouvindo) { ouvindo.pause(); const era = ouvindoId; ouvindo = null; ouvindoId = null; if (era === id) { ouvir.textContent = 'Ouvir aqui'; return; } }
        ouvindo = new Audio(A.base() + '/arquivo/' + encodeURIComponent(id)); ouvindoId = id; ouvindo.play().catch(() => {});
        ouvir.textContent = 'Parar';
      });
      const linha = el('div', {class: 'linha-audio'}, opcao(nomeAudio(x) + dur, 'start', id), ouvir);
      lista.append(linha);
    }
    corpo.append(el('div', {class: 'rotulo-ajuste', text: 'Toca um áudio (começa do início)'}), lista);
    corpo.append(opcao('Para devagar (3 s)', 'fade_stop'), opcao('Para na hora', 'stop'));
    if (acao === 'start' || acao === 'manter') {
      const g = Number(a.ganho_db || 0);
      const v = el('b', {text: (g > 0 ? '+' : '') + g + ' dB'});
      const r = el('input', {type: 'range', min: -12, max: 6, step: 1, value: g});
      r.addEventListener('input', () => { v.textContent = (r.value > 0 ? '+' : '') + r.value + ' dB'; });
      r.addEventListener('change', () => editar('audio', {acao, asset: a.asset || null, ganho_db: Number(r.value)}));
      corpo.append(el('div', {class: 'ajuste'}, el('label', {}, 'Volume desta cena', v), r));
    }
    const ok = el('button', {class: 'btn primario', type: 'button', text: 'Pronto'});
    ok.addEventListener('click', () => fecharPainel());
    corpo.append(ok);
  }

  function painelMics(c, corpo) {
    $('painel-titulo').textContent = 'Microfones, telão e confirmações · cena ' + c.id;
    const mics = el('div', {class: 'mics'});
    for (const m of A.projeto.mics || []) {
      const aberto = c.mics_abertos.includes(m.id);
      const b = el('button', {class: 'btn' + (aberto ? ' aberto' : ''), type: 'button'}, 'MIC ' + m.id,
        el('small', {text: (m.usuarios || []).join(' / ')}), el('small', {text: aberto ? 'aberto' : 'fechado'}));
      b.addEventListener('click', () => {
        const novos = aberto ? c.mics_abertos.filter((x) => x !== m.id) : c.mics_abertos.concat([m.id]);
        editar('campos', {campos: {mics_abertos: novos}});
      });
      mics.append(b);
    }
    corpo.append(el('div', {class: 'rotulo-ajuste', text: 'Microfones do teatro (tocar abre ou fecha)'}), mics);

    const telas = el('div', {class: 'linha-botoes'});
    const opcoes = ['manter', 'tela_preta', 'tirar_telao'].concat(Object.keys(((A.projeto.mapeamento || {}).projecao) || {}).filter((p) => !['tela_preta', 'tirar_telao'].includes(p)));
    for (const p of opcoes) {
      const b = el('button', {class: 'opcao' + ((c.projecao || 'manter') === p ? ' marcada' : ''), type: 'button', text: p === 'manter' ? 'Manter como está' : p === 'tirar_telao' ? 'Tirar do telão' : (p.charAt(0).toUpperCase() + p.slice(1)).replace(/_/g, ' ')});
      b.addEventListener('click', () => editar('campos', {campos: {projecao: p}}));
      telas.append(b);
    }
    corpo.append(el('div', {class: 'rotulo-ajuste', text: 'Telão'}), telas);

    const etiquetas = el('div', {class: 'etiquetas'});
    for (const conf of c.confirmacoes) {
      const x = el('button', {class: 'etiqueta alerta', type: 'button', 'aria-label': 'Tirar ' + conf}, conf + ' ×');
      x.addEventListener('click', () => editar('campos', {campos: {confirmacoes: c.confirmacoes.filter((y) => y !== conf)}}));
      etiquetas.append(x);
    }
    const nova = el('input', {placeholder: 'ex.: cama pronta', 'aria-label': 'Nova confirmação'});
    const add = el('button', {class: 'btn', type: 'button', text: 'Adicionar'});
    const adicionar = () => { const t = nova.value.trim(); if (t) editar('campos', {campos: {confirmacoes: c.confirmacoes.concat([t])}}); };
    add.addEventListener('click', adicionar);
    nova.addEventListener('keydown', (e) => { if (e.key === 'Enter') adicionar(); });
    corpo.append(el('div', {class: 'rotulo-ajuste', text: 'Confirmar antes do GO'}), etiquetas, el('div', {class: 'nova-conf'}, nova, add));
    const ok = el('button', {class: 'btn primario', type: 'button', text: 'Pronto'});
    ok.addEventListener('click', () => fecharPainel());
    corpo.append(ok);
  }

  // -- eventos ------------------------------------------------------------------------
  $('btn-editar').addEventListener('click', () => (ativo ? sair() : entrar()));
  $('ed-sair').addEventListener('click', sair);
  $('ed-salvar').addEventListener('click', async () => {
    try {
      const r = await A.api(A.base() + '/concluir', {});
      A.aviso(r.versao ? 'Versão ' + r.versao + ' salva (' + r.nota + ').' : 'Nada mudou desde a última versão.');
      await A.recarregar(); A.agendar(0);
    } catch (e) { A.aviso(e.message, true); }
  });
  $('btn-acertar').addEventListener('click', () => { entrar(A.estado.atual_id); abrirPainel('luz'); });
  $('painel-fechar').addEventListener('click', () => fecharPainel());
  $('painel').addEventListener('click', (e) => { if (e.target === $('painel')) fecharPainel(); });

  window.Editor = {ativo: () => ativo, desenhar, focar: (id) => { foco = id; chaveDesenho = ''; desenhar(); }, entrar};
})();
