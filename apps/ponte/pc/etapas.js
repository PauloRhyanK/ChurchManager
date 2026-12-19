/* Etapas do culto (/etapas): o que cada momento da ordem faz quando o operador
   toca nele. Substitui o editor "Ações de cada momento" das Configurações, com
   os mesmos dados (operador.acoes_dos_momentos, validado em ponte/ajustes.py).
   Le e salva por /api/configuracoes; "Testar" vai por /api/operador/acao
   (momento_aplicar: roda as acoes sem mudar o momento do culto).
   Texto que vem do servidor entra sempre por textContent. */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const svg = (p) => '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + p + '</svg>';
  const I = {   // so desenhos fixos, escritos aqui
    voltar: svg('<path d="M15 18l-6-6 6-6"/>'),
    mais: svg('<path d="M12 5v14M5 12h14"/>'),
    lapis: svg('<path d="M4 20h4L19 9l-4-4L4 16z"/>'),
    tirar: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
    cima: svg('<path d="M6 15l6-6 6 6"/>'),
    baixo: svg('<path d="M6 9l6 6 6-6"/>'),
    play: svg('<path d="M7 5l12 7-12 7z"/>'),
    relogio: svg('<circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/>'),
    desfazer: svg('<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>'),
    arquivo: svg('<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"/><path d="M14 3v5h5"/><path d="M9 14h6"/>')};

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
  const copia = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const tem = (o, k) => Object.prototype.hasOwnProperty.call(o || {}, k);

  // -- tipos de acao: so os que ponte/ajustes.py aceita (TIPOS_DE_PASSO) ---------------
  const TIPOS = {
    luz: {sigla: 'LUZ', nome: 'Luz do palco', dica: 'Uma cena de luz salva', cor: 'c-am'},
    templo: {sigla: 'TPL', nome: 'Luzes do templo', dica: 'Uma cena das luzes do Smart Life, ou luz por luz', cor: 'c-am'},
    camera: {sigla: 'CAM', nome: 'Câmera', dica: 'Cena do OBS na prévia ou no ar', cor: 'c-az'},
    ptz: {sigla: 'PTZ', nome: 'Câmera do teto', dica: 'Seguir o pastor, parar ou ir a uma posição salva', cor: 'c-az'},
    telao: {sigla: 'TEL', nome: 'Telão', dica: 'Mostra, tela preta ou fecha', cor: 'c-vd'},
    letras: {sigla: 'LET', nome: 'Letras', dica: 'Letras na transmissão (fonte do OBS)', cor: 'c-vd'},
    cronometro: {sigla: 'REL', nome: 'Contagem', dica: 'Contagem do Holyrics até uma hora', cor: 'c-vd'},
    agenda: {sigla: 'AGE', nome: 'Agenda', dica: 'Agenda no projetor', cor: 'c-vd'},
    abrir: {sigla: 'MUS', nome: 'Música no PC', dica: 'Playlist do Spotify ou página', cor: 'c-rx'},
    som: {sigla: 'MSA', nome: 'Mesa de som', dica: 'Ação liberada da mesa', cor: 'c-rx'},
    pix: {sigla: 'PIX', nome: 'Pix', dica: 'Mostra ou tira o Pix do telão', cor: 'c-rx'}};
  const DESFAZ = ['pix', 'camera', 'agenda', 'telao', 'letras'];   // ajustes.DESFAZ
  const MAX_ACOES = 12;
  // A playlist que a igreja toca na abertura (a mesma das Configurações).
  const SPOTIFY_DA_IGREJA = 'https://open.spotify.com/playlist/5QCrPwy3yw4zbJk5fOUeKq';
  const CAMPO = 'operador.acoes_dos_momentos';

  let C = null;              // GET /api/configuracoes
  let salvo = {};            // o valor salvo de operador.acoes_dos_momentos
  let edit = {};             // copia em edicao (so os momentos feitos pela tela)
  let cores = {};            // momento -> cor (GET /api/cues)
  let SOM = {acoes: [], motivo: ''};
  let TEMPLO = {luzes: [], grupos: [], cenas: [], motivo: ''};
  let aberta = null;         // id do momento aberto
  let rascunho = null;       // {n: indice ou null (nova), passo, erro}
  const resultados = {};     // momento -> resultado do ultimo teste
  let testando = false;

  // -- avisos ----------------------------------------------------------------------
  let avisoTimer = null;
  function avisar(texto, erro) {
    const a = $('aviso'); a.textContent = texto; a.className = 'e-aviso' + (erro ? ' erro' : ''); a.hidden = false;
    clearTimeout(avisoTimer); avisoTimer = setTimeout(() => { a.hidden = true; }, erro ? 6000 : 2400);
  }
  function faixa(texto, link) {
    const f = $('faixa');
    if (!texto) { f.hidden = true; f.replaceChildren(); return; }
    f.replaceChildren(texto);
    if (link) f.append(' ', el('a', {href: link[0], texto: link[1]}));
    f.hidden = false;
  }
  // Devolve {ok, status, j, erro}; nunca levanta.
  async function pedir(url, corpo) {
    try {
      const r = await fetch(url, corpo === undefined ? {cache: 'no-store'}
        : {method: 'POST', cache: 'no-store', headers: {'Content-Type': 'application/json', 'X-Ponte-Operador': '1'}, body: JSON.stringify(corpo)});
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        const erro = (j && typeof j.erro === 'string' && j.erro) || (r.status === 403 ? 'Este aparelho não pode fazer isto.' : 'Não deu certo (erro ' + r.status + ').');
        return {ok: false, status: r.status, j, erro, naoPareado: !!(j && j.nao_autorizado)};
      }
      return {ok: true, status: r.status, j};
    } catch (e) { return {ok: false, status: 0, j: {}, erro: 'Sem contato com a Ponte.'}; }
  }

  // -- o valor em edicao, nos dois formatos (lista ou {antes_min, passos}) -------------
  const podeMudar = () => !!(C && C.pode_mudar);
  const momentos = () => (C && Array.isArray(C.momentos) ? C.momentos : []);
  const nomeDe = (id) => (momentos().find((m) => m.id === id) || {}).nome || id;
  const atuais = (id) => ((C && C.acoes_atuais) || {})[id] || {};
  const pelaTela = (id) => tem(edit, id);
  function passosDe(id) {
    if (!pelaTela(id)) return atuais(id).passos_tela || [];
    const v = edit[id];
    return Array.isArray(v) ? v : (v && v.passos) || [];
  }
  function antesDe(id) {
    const v = pelaTela(id) ? edit[id] : null;
    return v && !Array.isArray(v) ? Number(v.antes_min) || null : null;
  }
  // Mexer num momento que vem do config.yaml comeca do que ele ja faz (como nas Configurações).
  function materializar(id) {
    if (!pelaTela(id)) edit[id] = copia(atuais(id).passos_tela || []);
    return passosDe(id);
  }
  function definirAntes(id, n) {
    const passos = materializar(id);
    edit[id] = n ? {antes_min: n, passos} : passos;
  }
  // O servidor devolve as chaves em ordem alfabetica: comparar sem depender da ordem.
  const estavel = (v) => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x)
    ? Object.keys(x).sort().reduce((o, c) => { o[c] = x[c]; return o; }, {}) : x));
  const mudou = (id) => estavel(edit[id]) !== estavel(salvo[id]);
  const mudados = () => [...new Set([...Object.keys(edit), ...Object.keys(salvo)])].filter(mudou);

  // -- textos de cada acao -----------------------------------------------------------
  const nomeDaLuz = (id) => (TEMPLO.luzes.find((l) => l.id === id) || {}).nome || id;
  const cenaDoTemplo = (id) => TEMPLO.cenas.find((c) => c.id === id);
  // "Amarelas acendem · Altar apaga": o que a cena faz, grupo por grupo.
  function descreverCenaTemplo(c) {
    const nomes = {};
    TEMPLO.grupos.forEach((g) => { nomes[g.id] = g.nome; });
    const m = (c && c.grupos) || {};
    return Object.keys(m).map((k) => {
      const nome = nomes[k] || k, plural = /s$/i.test(String(nome).trim());
      return nome + ' ' + (m[k] ? (plural ? 'acendem' : 'acende') : (plural ? 'apagam' : 'apaga'));
    }).join(' · ');
  }
  const nomeDoSom = (id) => (SOM.acoes.find((a) => a.id === id) || {}).nome || id;
  function detalhe(p) {
    let t = '';
    if (p.tipo === 'luz') t = 'Cena “' + (p.cena || '?') + '”';
    else if (p.tipo === 'camera') t = '“' + (p.cena || '?') + '” ' + (p.destino === 'ar' ? 'direto no ar' : 'na prévia');
    else if (p.tipo === 'telao') t = {visivel: 'Mostra o telão', preto: 'Tela preta', fechar: 'Fecha o que está aberto'}[p.estado] || '?';
    else if (p.tipo === 'letras') t = (p.visivel === false ? 'Esconde' : 'Mostra') + ' “' + (p.fonte || '?') + '” em “' + (p.cena || '?') + '”';
    else if (p.tipo === 'agenda') t = p.estado === 'fechar' ? 'Fecha a agenda' : 'Abre a agenda no projetor';
    else if (p.tipo === 'cronometro') t = p.ate === 'culto' ? 'Até a hora do culto' : 'Até ' + (p.ate || '?');
    else if (p.tipo === 'pix') t = p.ligar === false ? 'Tira o Pix' : 'Mostra o Pix';
    else if (p.tipo === 'som') t = nomeDoSom(p.acao || '?');
    else if (p.tipo === 'abrir') {
      const e = String(p.endereco || '');
      const sp = /spotify/.test(e);
      t = (p.tocar ? 'Abre e toca ' : 'Abre ') + (e === SPOTIFY_DA_IGREJA || e === 'spotify:playlist:5QCrPwy3yw4zbJk5fOUeKq' ? 'a playlist da igreja' : sp ? 'no Spotify' : e.replace(/^https:\/\//, ''));
    } else if (p.tipo === 'ptz') {
      t = {seguir: 'Segue o pastor', parar: 'Para de seguir', preset: 'Vai à posição ' + (p.preset || '?'),
        preset_seguir: 'Vai à posição ' + (p.preset || '?') + ' e segue'}[p.acao] || '?';
    } else if (p.tipo === 'templo') {
      if (tem(p, 'cena')) t = 'Cena “' + ((cenaDoTemplo(p.cena) || {}).nome || p.cena || '?') + '”';
      else if (p.luzes === 'todas_ligadas') t = 'Todas acesas';
      else if (p.luzes === 'todas_desligadas') t = 'Todas apagadas';
      else {
        const m = p.luzes && typeof p.luzes === 'object' ? p.luzes : {};
        const ac = Object.keys(m).filter((k) => m[k] === true).map(nomeDaLuz);
        const ap = Object.keys(m).filter((k) => m[k] === false).map(nomeDaLuz);
        t = [ac.length ? ac.join(', ') + (ac.length > 1 ? ' acesas' : ' acesa') : '', ap.length ? ap.join(', ') + (ap.length > 1 ? ' apagadas' : ' apagada') : ''].filter(Boolean).join(' · ') || 'nenhuma luz escolhida';
      }
    }
    if (p.desfazer_min) t += ' · desfaz em ' + p.desfazer_min + ' min';
    return t;
  }
  const resumo = (passos) => passos.map((p) => (TIPOS[p.tipo] || {}).nome || p.tipo).join(' · ');

  // -- acao nova: os mesmos padroes das Configurações ---------------------------------
  function cenasObs() { return (C && C.cenas_obs) || []; }
  function cenasLuz() { return ((C && C.cenas_luz) || []).filter((c) => !/estrob/i.test(c)); }
  function passoPadrao(tipo) {
    if (tipo === 'camera') return {tipo, cena: cenasObs()[0] || '', destino: 'previa'};
    if (tipo === 'luz') return {tipo, cena: cenasLuz()[0] || ''};
    if (tipo === 'telao') return {tipo, estado: 'visivel'};
    if (tipo === 'pix') return {tipo, ligar: true};
    if (tipo === 'agenda') return {tipo, estado: 'abrir'};
    if (tipo === 'abrir') return {tipo, endereco: '', tocar: false};
    if (tipo === 'cronometro') return {tipo, ate: 'culto'};
    if (tipo === 'som') return {tipo, acao: (SOM.acoes[0] || {}).id || ''};
    if (tipo === 'templo') return TEMPLO.cenas.length ? {tipo, cena: TEMPLO.cenas[0].id} : {tipo, luzes: 'todas_ligadas'};
    if (tipo === 'ptz') return {tipo, acao: 'seguir'};
    return {tipo: 'letras', cena: cenasObs()[0] || '', fonte: 'Letras - Holyrics', visivel: true};
  }
  // As mesmas regras de ajustes._acoes_dos_momentos, para avisar antes de salvar.
  function erroDoPasso(p) {
    const vazio = (v) => !String(v || '').trim();
    if (p.tipo === 'camera' && vazio(p.cena)) return 'Escolha a cena da câmera.';
    if (p.tipo === 'luz' && (vazio(p.cena) || /estrob/i.test(p.cena))) return 'Escolha a cena de luz.';
    if (p.tipo === 'letras' && (vazio(p.cena) || vazio(p.fonte))) return 'Letras precisam da cena e da fonte do OBS.';
    if (p.tipo === 'abrir' && !/^(spotify:[A-Za-z0-9:]{1,120}|https:\/\/[^\s"'<>]{1,300})$/.test(String(p.endereco || '').trim())) return 'Cole um link do Spotify ou uma página https://';
    if (p.tipo === 'cronometro' && p.ate !== 'culto' && !/^([01]?\d|2[0-3]):[0-5]\d$/.test(String(p.ate || ''))) return 'Escolha a hora da contagem.';
    if (p.tipo === 'som' && !/^[a-z0-9]{1,32}$/.test(String(p.acao || ''))) return 'Escolha a ação da mesa.';
    if (p.tipo === 'templo' && tem(p, 'cena') && !/^[a-z0-9_-]{1,24}$/.test(String(p.cena || ''))) return 'Escolha a cena.';
    if (p.tipo === 'templo' && !tem(p, 'cena') && typeof p.luzes !== 'string' && !Object.keys(p.luzes || {}).length) return 'Escolha ao menos uma luz.';
    if (p.tipo === 'ptz' && String(p.acao || '').startsWith('preset') && !(p.preset >= 1 && p.preset <= 128)) return 'Posição da câmera: de 1 a 128.';
    if (p.desfazer_min && !(p.desfazer_min >= 1 && p.desfazer_min <= 120)) return 'Desfazer: de 1 a 120 minutos.';
    return '';
  }

  // -- desenho -----------------------------------------------------------------------
  function desenhar() {
    const ativo = document.activeElement;
    const foco = ativo && ativo.dataset ? ativo.dataset.foco : null;
    desenharLista();
    desenharEtapa();
    desenharTopo();
    if (foco) { const alvo = document.querySelector('[data-foco="' + CSS.escape(foco) + '"]'); if (alvo) alvo.focus(); }
  }

  function desenharTopo() {
    const n = mudados().length;
    $('salvar').disabled = !n || !podeMudar();
    $('salvar').hidden = !podeMudar();
    $('msg').textContent = n ? (n === 1 ? '1 etapa mudada' : n + ' etapas mudadas') : '';
  }

  function desenharLista() {
    const lista = $('lista');
    if (!momentos().length) { lista.replaceChildren(el('p', {class: 'e-vazio', texto: 'Nenhuma ordem de culto carregada: as etapas aparecem quando houver uma.'})); return; }
    lista.replaceChildren(...momentos().map((m) => {
      const passos = passosDe(m.id), antes = antesDe(m.id);
      return el('button', {type: 'button', class: 'e-item', 'aria-current': m.id === aberta ? 'true' : 'false', 'data-foco': 'item:' + m.id,
        onclick: () => abrir(m.id, true)},
        el('span', {class: 'e-bola', style: 'background:' + (cores[m.id] || '#334155'), 'aria-hidden': 'true'}),
        el('span', {class: 'e-txt'}, el('b', {texto: m.nome}), el('span', {texto: resumo(passos) || 'sem ações'})),
        el('span', {class: 'e-qtd'},
          antes ? el('span', {icone: I.relogio, style: 'display:inline-flex', title: 'Roda sozinha ' + antes + ' min antes do culto', 'aria-label': 'Roda sozinha ' + antes + ' min antes'}) : null,
          passos.length === 1 ? '1 ação' : passos.length + ' ações',
          mudou(m.id) ? el('span', {class: 'e-mudou', title: 'Mudada, falta salvar', 'aria-label': 'Mudada, falta salvar'}) : null));
    }));
  }

  function botaoIc(icone, rotulo, onclick, extra) {
    return el('button', Object.assign({type: 'button', class: 'e-bt e-ic', title: rotulo, 'aria-label': rotulo, icone, onclick}, extra || {}));
  }

  function desenharEtapa() {
    const caixa = $('etapa');
    document.body.classList.toggle('e-com-editor', !!rascunho);
    if (!aberta) { caixa.hidden = true; return; }
    caixa.hidden = false;
    const id = aberta, passos = passosDe(id), antes = antesDe(id), muda = podeMudar();
    const at = atuais(id);

    const cab = el('div', {class: 'e-cab'},
      el('span', {class: 'e-bola', style: 'background:' + (cores[id] || '#334155'), 'aria-hidden': 'true'}),
      el('h2', {texto: nomeDe(id)}),
      el('span', {class: 'e-origem' + (pelaTela(id) ? ' tela' : ''), texto: pelaTela(id) ? 'Feita aqui' : 'Do config.yaml',
        title: pelaTela(id) ? 'As ações desta etapa vêm desta tela' : 'As ações desta etapa vêm do config.yaml'}),
      muda && mudou(id) ? botaoIc(I.desfazer, 'Desfazer as mudanças desta etapa', () => descartar(id), {'data-foco': 'descartar'}) : null,
      muda && pelaTela(id) ? botaoIc(I.arquivo, 'Voltar ao que está no config.yaml', () => voltarAoYaml(id), {'data-foco': 'yaml'}) : null);

    const auto = el('div', {class: 'e-auto'},
      el('label', {}, el('input', {type: 'checkbox', 'data-foco': 'auto', checked: !!antes, disabled: !muda,
        onchange: (ev) => { definirAntes(id, ev.target.checked ? (antes || 20) : null); desenhar(); }}), 'Rodar sozinha'),
      antes ? el('span', {class: 'e-antes'}, el('input', {type: 'number', class: 'e-num', min: '1', max: '240', inputmode: 'numeric', valor: String(antes), 'aria-label': 'Minutos antes do culto',
        'data-foco': 'antes', disabled: !muda,
        onchange: (ev) => { definirAntes(id, Math.max(1, Math.min(240, parseInt(ev.target.value, 10) || 1))); desenhar(); }}), 'min antes do culto')
        : el('span', {class: 'e-nota', texto: 'Só quando o operador toca na etapa'}));

    const sec = el('div', {class: 'e-sec'}, el('h3', {texto: 'O que acontece, nesta ordem'}));
    if (!pelaTela(id) && at.nao_traduzidos) {
      sec.append(el('p', {class: 'e-aviso-linha', texto: (at.nao_traduzidos === 1 ? '1 ação do config.yaml não aparece aqui e sai' : at.nao_traduzidos + ' ações do config.yaml não aparecem aqui e saem') + ' se você mudar esta etapa.'}));
    }
    if (!passos.length) sec.append(el('p', {class: 'e-nota', texto: 'Nenhuma ação ainda.'}));
    passos.forEach((p, n) => {
      const t = TIPOS[p.tipo] || {sigla: '?', nome: p.tipo, cor: 'c-az'};
      sec.append(el('div', {class: 'e-acao' + (rascunho && rascunho.n === n ? ' editando' : '')},
        muda ? el('div', {class: 'e-ord'},
          botaoIc(I.cima, 'Subir', () => mover(id, n, -1), {disabled: n === 0, 'data-foco': 'cima:' + n}),
          botaoIc(I.baixo, 'Descer', () => mover(id, n, 1), {disabled: n === passos.length - 1, 'data-foco': 'baixo:' + n})) : null,
        el('span', {class: 'e-sigla ' + t.cor, texto: t.sigla, 'aria-hidden': 'true'}),
        el('span', {class: 'e-txt'}, el('b', {texto: t.nome}), el('span', {texto: detalhe(p)})),
        muda ? botaoIc(I.lapis, 'Editar ação', () => abrirEditor(n), {'data-foco': 'editar:' + n}) : null,
        muda ? botaoIc(I.tirar, 'Tirar ação', () => tirar(id, n), {'data-foco': 'tirar:' + n}) : null));
    });
    if (rascunho) sec.append(editor());
    else if (muda) {
      sec.append(el('button', {type: 'button', class: 'e-bt e-tracejado', 'data-foco': 'adicionar', icone: I.mais, disabled: passos.length >= MAX_ACOES,
        title: passos.length >= MAX_ACOES ? 'Até 12 ações por etapa' : 'Adicionar uma ação a esta etapa', onclick: () => abrirEditor(null)}, 'Adicionar ação'));
    }

    const res = resultados[id];
    const rodape = el('div', {class: 'e-rodape'},
      el('button', {type: 'button', class: 'e-bt e-alerta', icone: I.play, 'data-foco': 'testar', disabled: mudou(id) || testando || !passos.length,
        title: mudou(id) ? 'Salve antes de testar' : 'Roda as ações desta etapa agora, sem mudar o momento do culto', onclick: () => testar(id)},
        testando ? 'Testando…' : 'Testar esta etapa agora'),
      el('span', {class: 'e-nota', texto: mudou(id) ? 'Salve antes de testar.' : 'Roda de verdade nos equipamentos.'}));
    const blocos = [cab, auto, sec, rodape];
    if (res) {
      blocos.push(el('div', {class: 'e-resultado', role: 'status'},
        el('b', {class: res.ok ? 'ok' : 'erro', texto: res.titulo}),
        ...(res.passos || []).map((p) => el('span', {class: p.estado === 'erro' ? 'erro' : p.estado === 'ok' ? 'ok' : 'e-nota',
          texto: (p.estado === 'erro' ? '✕ ' : p.estado === 'ok' ? '✓ ' : '– ') + [p.rotulo, p.detalhe].filter(Boolean).join(' — ')}))));
    }
    caixa.replaceChildren(...blocos);
  }

  // -- o editor de uma acao (adicionar ou mudar) --------------------------------------
  function seg(opcoes, atual, escolher, chave) {
    return el('div', {class: 'e-seg', role: 'group'}, ...opcoes.map(([v, t]) =>
      el('button', {type: 'button', class: 'e-bt', 'aria-pressed': v === atual ? 'true' : 'false', 'data-foco': chave + ':' + v,
        onclick: () => { escolher(v); desenhar(); }}, t)));
  }
  function campo(rotulo, controle, nota) {
    return el('label', {class: 'e-campo'}, rotulo, controle, nota ? el('span', {class: 'e-nota', texto: nota}) : null);
  }
  function seletor(opcoes, atual, escolher, chave) {
    return el('select', {'data-foco': chave, onchange: (ev) => { escolher(ev.target.value); desenhar(); }},
      ...opcoes.map(([v, t]) => el('option', {value: v, selected: v === atual, texto: t})));
  }
  function texto(valor, escrever, chave, extra) {
    return el('input', Object.assign({type: 'text', valor: valor || '', 'data-foco': chave, autocomplete: 'off', spellcheck: 'false',
      oninput: (ev) => { escrever(ev.target.value); if (rascunho) rascunho.erro = ''; }}, extra || {}));
  }
  // A cena do OBS: lista quando o OBS respondeu; senao, digitar o nome.
  function campoCena(p) {
    const cenas = cenasObs().slice();
    if (!cenas.length) return campo('Cena do OBS', texto(p.cena, (v) => { p.cena = v; }, 'cena', {placeholder: 'nome da cena'}), 'O OBS não respondeu: digite o nome da cena.');
    if (p.cena && !cenas.includes(p.cena)) cenas.unshift(p.cena);
    return campo('Cena do OBS', seletor(cenas.map((c) => [c, c]), p.cena, (v) => { p.cena = v; }, 'cena'));
  }
  function camposDoPasso(p) {
    const caixa = el('div', {class: 'e-conf'}, el('h4', {texto: (TIPOS[p.tipo] || {}).nome || p.tipo}));
    const add = (...x) => caixa.append(...x);
    if (p.tipo === 'camera') {
      add(campoCena(p), seg([['previa', 'Na prévia'], ['ar', 'Direto no ar']], p.destino === 'ar' ? 'ar' : 'previa', (v) => { p.destino = v; }, 'destino'));
    } else if (p.tipo === 'luz') {
      const cenas = cenasLuz().slice();
      if (p.cena && !cenas.includes(p.cena)) cenas.unshift(p.cena);
      add(cenas.length ? campo('Cena de luz', seletor(cenas.map((c) => [c, c]), p.cena, (v) => { p.cena = v; }, 'luzcena'))
        : el('p', {class: 'e-nota', texto: 'Nenhuma cena de luz salva ainda.'}));
    } else if (p.tipo === 'telao') {
      add(seg([['visivel', 'Mostrar'], ['preto', 'Tela preta'], ['fechar', 'Fechar o que está aberto']], p.estado, (v) => { p.estado = v; }, 'telao'));
    } else if (p.tipo === 'letras') {
      add(campoCena(p), campo('Fonte do OBS', texto(p.fonte, (v) => { p.fonte = v; }, 'fonte', {placeholder: 'Letras - Holyrics'})),
        seg([['1', 'Mostrar'], ['0', 'Esconder']], p.visivel === false ? '0' : '1', (v) => { p.visivel = v === '1'; }, 'visivel'));
    } else if (p.tipo === 'agenda') {
      add(seg([['abrir', 'Abrir no projetor'], ['fechar', 'Fechar']], p.estado === 'fechar' ? 'fechar' : 'abrir', (v) => { p.estado = v; }, 'agenda'));
    } else if (p.tipo === 'abrir') {
      add(campo('Link', texto(p.endereco, (v) => { p.endereco = v; }, 'endereco', {inputmode: 'url', placeholder: 'link do Spotify ou https://…'})),
        el('div', {class: 'e-seg'}, el('button', {type: 'button', class: 'e-bt', 'data-foco': 'playlist', onclick: () => { p.endereco = SPOTIFY_DA_IGREJA; p.tocar = true; desenhar(); }}, 'Playlist da igreja')),
        seg([['0', 'Só abrir'], ['1', 'Abrir e tocar']], p.tocar ? '1' : '0', (v) => { p.tocar = v === '1'; }, 'tocar'));
    } else if (p.tipo === 'cronometro') {
      const culto = p.ate === 'culto';
      add(seg([['culto', 'Até a hora do culto'], ['hora', 'Até uma hora certa']], culto ? 'culto' : 'hora', (v) => { p.ate = v === 'culto' ? 'culto' : ''; }, 'crono'));
      if (!culto) add(campo('Hora', el('input', {type: 'time', valor: p.ate || '', 'data-foco': 'hora', oninput: (ev) => { p.ate = ev.target.value; if (rascunho) rascunho.erro = ''; }})));
    } else if (p.tipo === 'pix') {
      add(seg([['1', 'Mostrar o Pix'], ['0', 'Tirar o Pix']], p.ligar === false ? '0' : '1', (v) => { p.ligar = v === '1'; }, 'pix'));
    } else if (p.tipo === 'som') {
      // Sem estudio, a escolhida continua na lista para nao se perder ao salvar.
      const lista = SOM.acoes.slice();
      if (p.acao && !lista.some((a) => a.id === p.acao)) lista.unshift({id: p.acao, nome: p.acao + ' (não achada agora)'});
      add(lista.length ? campo('Ação da mesa', seletor(lista.map((a) => [a.id, a.nome]), p.acao, (v) => { p.acao = v; }, 'som'), 'A guarda da mesa decide o que pode.')
        : el('p', {class: 'e-nota', texto: SOM.motivo || 'Sem estúdio de som: nenhuma ação de mesa liberada.'}));
    } else if (p.tipo === 'templo') {
      add(...camposTemplo(p));
    } else if (p.tipo === 'ptz') {
      add(seg([['seguir', 'Seguir o pastor'], ['parar', 'Parar'], ['preset', 'Ir à posição'], ['preset_seguir', 'Posição e seguir']], p.acao,
        (v) => { p.acao = v; if (v.startsWith('preset')) p.preset = p.preset || 1; else delete p.preset; }, 'ptz'));
      if (String(p.acao || '').startsWith('preset')) {
        add(campo('Posição salva (1 a 128)', el('input', {type: 'number', min: '1', max: '128', inputmode: 'numeric', valor: String(p.preset || 1), 'data-foco': 'preset',
          oninput: (ev) => { p.preset = parseInt(ev.target.value, 10) || 0; if (rascunho) rascunho.erro = ''; }}), 'As posições se salvam na tela da câmera.'));
      }
    }
    if (DESFAZ.includes(p.tipo)) {
      add(campo('Desfazer depois de (min)', el('input', {type: 'number', min: '0', max: '120', inputmode: 'numeric', valor: p.desfazer_min ? String(p.desfazer_min) : '', placeholder: 'não desfaz',
        'data-foco': 'desfazer', oninput: (ev) => { const n = parseInt(ev.target.value, 10); if (n > 0) p.desfazer_min = n; else delete p.desfazer_min; if (rascunho) rascunho.erro = ''; }}),
      'Vazio: fica como está.'));
    }
    return caixa;
  }
  // Luz por luz: acende, apaga ou nao mexe. Ou todas acesas / todas apagadas.
  function estadoDaLuz(p, id) {
    if (p.luzes === 'todas_ligadas') return 'acende';
    if (p.luzes === 'todas_desligadas') return 'apaga';
    const m = p.luzes && typeof p.luzes === 'object' ? p.luzes : {};
    return m[id] === true ? 'acende' : m[id] === false ? 'apaga' : 'nao';
  }
  function camposTemplo(p) {
    const porCena = tem(p, 'cena');
    const modo = seg([['cena', 'Uma cena'], ['luzes', 'Luz por luz']], porCena ? 'cena' : 'luzes', (v) => {
      if (v === 'cena' && !tem(p, 'cena')) { delete p.luzes; p.cena = (TEMPLO.cenas[0] || {}).id || ''; }
      if (v === 'luzes' && tem(p, 'cena')) { delete p.cena; p.luzes = 'todas_ligadas'; }
      if (rascunho) rascunho.erro = '';
    }, 'templomodo');
    return [modo, ...(porCena ? camposTemploCena(p) : camposTemploLuzes(p))];
  }
  // Uma cena salva em /luzes-templo/configurar.
  function camposTemploCena(p) {
    const cenas = TEMPLO.cenas.slice();
    if (p.cena && !cenas.some((c) => c.id === p.cena)) cenas.unshift({id: p.cena, nome: p.cena + ' (não achada agora)', grupos: {}});
    if (!cenas.length) {
      return [el('p', {class: 'e-nota'}, TEMPLO.motivo || 'Nenhuma cena salva. ', el('a', {href: '/luzes-templo/configurar#cenas', texto: 'Criar cenas'}))];
    }
    return [el('div', {class: 'e-cenas', role: 'group', 'aria-label': 'Cenas das luzes do templo'}, ...cenas.map((c) =>
      el('button', {type: 'button', class: 'e-cena', 'aria-pressed': c.id === p.cena ? 'true' : 'false', 'data-foco': 'tcena:' + c.id,
        onclick: () => { p.cena = c.id; if (rascunho) rascunho.erro = ''; desenhar(); }},
      el('b', {texto: c.nome || c.id}), el('small', {texto: descreverCenaTemplo(c) || ' '}))))];
  }
  function camposTemploLuzes(p) {
    const mapa = p.luzes && typeof p.luzes === 'object' ? p.luzes : {};
    const luzes = TEMPLO.luzes.slice();
    Object.keys(mapa).forEach((i) => { if (!luzes.some((l) => l.id === i)) luzes.push({id: i, nome: i + ' (não achada agora)'}); });
    const trocar = (id) => {
      if (typeof p.luzes === 'string' || !p.luzes) {
        const todas = p.luzes === 'todas_ligadas' ? true : p.luzes === 'todas_desligadas' ? false : null;
        p.luzes = {};
        if (todas !== null) luzes.forEach((l) => { p.luzes[l.id] = todas; });
      }
      const e = estadoDaLuz(p, id);
      if (e === 'nao') p.luzes[id] = true; else if (e === 'acende') p.luzes[id] = false; else delete p.luzes[id];
      if (rascunho) rascunho.erro = '';
      desenhar();
    };
    const rot = {acende: 'acende', apaga: 'apaga', nao: 'não mexe'};
    return [
      luzes.length ? el('div', {class: 'e-luzes', role: 'group', 'aria-label': 'Luzes do templo'}, ...luzes.map((l) => {
        const e = estadoDaLuz(p, l.id);
        return el('button', {type: 'button', class: 'e-luz ' + e, 'data-foco': 'luz:' + l.id, title: (l.nome || l.id) + ': ' + rot[e] + ' (toque para trocar)',
          'aria-label': (l.nome || l.id) + ': ' + rot[e], onclick: () => trocar(l.id)},
        l.id, el('small', {texto: l.nome && l.nome !== l.id ? l.nome : ''}), el('span', {texto: rot[e]}));
      })) : el('p', {class: 'e-nota', texto: TEMPLO.motivo || 'Nenhuma luz do templo cadastrada.'}),
      seg([['todas_ligadas', 'Todas acesas'], ['todas_desligadas', 'Todas apagadas']], typeof p.luzes === 'string' ? p.luzes : '', (v) => { p.luzes = v; if (rascunho) rascunho.erro = ''; }, 'todas'),
      luzes.length ? el('span', {class: 'e-nota', texto: 'Toque na luz para trocar: acende, apaga ou não mexe.'}) : null];
  }
  function editor() {
    const nova = rascunho.n === null, p = rascunho.passo;
    const corpo = el('div', {class: 'e-ed-corpo'});
    if (nova) {
      corpo.append(el('div', {class: 'e-tipos', role: 'group', 'aria-label': 'Tipo de ação'}, ...Object.entries(TIPOS).map(([k, t]) =>
        el('button', {type: 'button', class: 'e-tipo', title: t.dica, 'aria-pressed': p && p.tipo === k ? 'true' : 'false', 'data-foco': 'tipo:' + k,
          onclick: () => { if (!p || p.tipo !== k) { rascunho.passo = passoPadrao(k); rascunho.erro = ''; } desenhar(); }},
        el('span', {class: 'e-sigla ' + t.cor, texto: t.sigla, 'aria-hidden': 'true'}), t.nome))));
    }
    if (p) corpo.append(camposDoPasso(p));
    if (rascunho.erro) corpo.append(el('p', {class: 'e-erro', role: 'alert', texto: rascunho.erro}));
    return el('section', {class: 'e-editor', 'aria-label': nova ? 'Adicionar ação' : 'Editar ação'},
      el('div', {class: 'e-ed-cab'},
        botaoIc(I.voltar, 'Fechar sem mudar', fecharEditor, {'data-foco': 'fechar'}),
        el('div', {}, el('b', {texto: nova ? 'Adicionar ação' : 'Editar ação'}), el('span', {texto: 'na etapa ' + nomeDe(aberta)}))),
      corpo,
      el('div', {class: 'e-ed-pe'}, el('button', {type: 'button', class: 'e-bt e-forte', 'data-foco': 'por', disabled: !p, onclick: confirmarRascunho}, nova ? 'Pôr na etapa' : 'Pronto')));
  }

  // -- mudancas ----------------------------------------------------------------------
  function abrir(id, rolar) {
    if (rascunho && id !== aberta) rascunho = null;
    aberta = id;
    history.replaceState(null, '', '#' + encodeURIComponent(id));
    desenhar();
    if (rolar && window.matchMedia('(max-width: 899px)').matches) $('etapa').scrollIntoView({behavior: 'smooth', block: 'start'});
  }
  function abrirEditor(n) {
    rascunho = {n, passo: n === null ? null : copia(passosDe(aberta)[n]), erro: ''};
    desenhar();
    const alvo = document.querySelector('.e-editor [data-foco]');
    if (alvo && n === null) alvo.focus();
  }
  function fecharEditor() { rascunho = null; desenhar(); const b = document.querySelector('[data-foco="adicionar"]'); if (b) b.focus(); }
  function confirmarRascunho() {
    const p = rascunho && rascunho.passo;
    if (!p) return;
    if (typeof p.endereco === 'string') p.endereco = p.endereco.trim();
    const erro = erroDoPasso(p);
    if (erro) { rascunho.erro = erro; desenhar(); return; }
    const lista = materializar(aberta);
    if (rascunho.n === null) {
      if (lista.length >= MAX_ACOES) { rascunho.erro = 'Até 12 ações por etapa.'; desenhar(); return; }
      lista.push(p);
    } else lista[rascunho.n] = p;
    rascunho = null;
    desenhar();
    avisar('Pronto. Salve para valer.');
  }
  function mover(id, n, d) {
    const lista = materializar(id);
    const m = n + d;
    if (m < 0 || m >= lista.length) return;
    [lista[n], lista[m]] = [lista[m], lista[n]];
    if (rascunho) rascunho = null;
    desenhar();
    const alvo = document.querySelector('[data-foco="' + (d < 0 ? 'cima:' : 'baixo:') + m + '"]');
    if (alvo && !alvo.disabled) alvo.focus();
  }
  function tirar(id, n) {
    materializar(id).splice(n, 1);
    rascunho = null;
    desenhar();
  }
  function descartar(id) {
    if (tem(salvo, id)) edit[id] = copia(salvo[id]); else delete edit[id];
    rascunho = null;
    desenhar();
  }
  function voltarAoYaml(id) {
    if (!confirm('Voltar ao que está no config.yaml?\n\nAs ações feitas aqui para “' + nomeDe(id) + '” saem quando você salvar.')) return;
    delete edit[id];
    rascunho = null;
    desenhar();
  }

  async function salvar(confirmado, duranteCulto) {
    const b = $('salvar');
    b.disabled = true;
    let r = await pedir('/api/configuracoes', {mudancas: {[CAMPO]: edit}, confirmado: !!confirmado, durante_culto: !!duranteCulto});
    if (r.status === 409 && r.j.confirmar) {
      if (!confirm((r.j.erro || 'Confirmar?') + '\n\nSalvar mesmo assim?')) { desenharTopo(); return; }
      return salvar(true, duranteCulto || !!r.j.durante_culto);
    }
    if (!r.ok) {
      const erro = (r.j && r.j.campos && r.j.campos[CAMPO]) || r.erro;
      avisar('Não salvou: ' + erro, true);
      desenharTopo();
      return;
    }
    rascunho = null;
    await carregar();
    avisar('Salvo.');
  }

  let seqComando = 0;
  async function testar(id) {
    if (mudou(id) || testando) return;
    if (!confirm('Testar “' + nomeDe(id) + '” agora?\n\nRoda de verdade nos equipamentos.')) return;
    testando = true; desenhar();
    // Um id por toque: se o pedido chegar duas vezes, a Ponte executa uma so.
    const corpo = {tipo: 'momento_aplicar', momento: id, id_comando: Date.now().toString(36) + '-e' + (++seqComando) + '-' + Math.random().toString(36).slice(2, 6)};
    let r = await pedir('/api/operador/acao', corpo);
    if (r.status === 409 && r.j.confirmar) {
      if (confirm((r.j.erro || 'Confirmar?') + '\n\nRodar mesmo assim?')) r = await pedir('/api/operador/acao', Object.assign({}, corpo, {confirmado: true}));
      else { testando = false; desenhar(); return; }
    }
    testando = false;
    if (!r.ok) resultados[id] = {ok: false, titulo: r.erro, passos: []};
    else resultados[id] = {ok: r.j.ok !== false, titulo: r.j.ok === false ? 'Algo falhou: ' + (r.j.detalhe || '') : 'Rodou.', passos: r.j.passos || []};
    desenhar();
  }

  // -- leitura -----------------------------------------------------------------------
  async function carregar() {
    const r = await pedir('/api/configuracoes');
    if (!r.ok) {
      if (r.naoPareado) faixa('Este aparelho não está pareado.', ['/parear', 'Parear']); else faixa(r.erro);
      $('lista').replaceChildren();
      return;
    }
    C = r.j;
    const c = (C.campos || []).find((x) => x.caminho === CAMPO);
    salvo = copia((c && c.valor) || {});
    edit = copia(salvo);
    faixa(C.pode_mudar ? '' : 'Só o PC da projeção muda as etapas. Aqui você só vê.');
    const ids = momentos().map((m) => m.id);
    if (!ids.includes(aberta)) {
      const h = decodeURIComponent(location.hash.slice(1));
      aberta = ids.includes(h) ? h : (ids[0] || null);
    }
    desenhar();
  }
  async function carregarApoio() {
    const [cues, som, templo] = await Promise.all([pedir('/api/cues'), pedir('/api/operador/som'), pedir('/api/luzes-templo')]);
    if (cues.ok && Array.isArray(cues.j)) cues.j.forEach((c) => { cores[c.id] = /^#[0-9a-fA-F]{3,8}$/.test(String(c.cor)) ? c.cor : '#334155'; });
    SOM = som.ok ? {acoes: (som.j.acoes || []).map((a) => ({id: a.id, nome: a.nome || a.id})), motivo: som.j.disponivel ? '' : (som.j.motivo || '')}
      : {acoes: [], motivo: 'Estúdio de som sem resposta'};
    const tj = templo.j || {};
    TEMPLO = {luzes: (tj.luzes || []).map((l) => ({id: String(l.id), nome: l.nome || String(l.id)})),
      grupos: (tj.grupos || []).map((g) => ({id: String(g.id), nome: g.nome || String(g.id)})),
      cenas: (tj.cenas || []).map((c) => ({id: String(c.id), nome: c.nome || String(c.id), grupos: c.grupos || {}})),
      motivo: templo.ok ? '' : (templo.erro || '')};
    if (C) desenhar();
  }

  $('voltar').insertAdjacentHTML('afterbegin', I.voltar);
  $('salvar').addEventListener('click', () => salvar(false, false));
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && rascunho) fecharEditor(); });
  window.addEventListener('beforeunload', (ev) => { if (mudados().length) { ev.preventDefault(); ev.returnValue = ''; } });
  carregar();
  carregarApoio();
})();
