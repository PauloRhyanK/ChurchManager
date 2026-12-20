/* Etapas do culto (/etapas): o que cada momento da ordem faz quando o operador
   toca nele. Substitui o editor "Ações de cada momento" das Configurações, com
   os mesmos dados (operador.acoes_dos_momentos, validado em ponte/ajustes.py).
   Le e salva por /api/configuracoes; "Testar" vai por /api/operador/acao
   (momento_aplicar: roda as acoes sem mudar o momento do culto).

   Dois modos (20/12/2026): "Etapas padrão" (acima) e "Culto de hoje", os
   itens do culto montado no ChurchManager (docs/api/ponte-acoes.md), com o
   mesmo editor. Le por /api/culto-montado (de 5 em 5 s) e salva por
   /api/culto-montado/salvar: vale na hora e volta ao ChurchManager.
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
    arquivo: svg('<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"/><path d="M14 3v5h5"/><path d="M9 14h6"/>'),
    nuvem: svg('<path d="M7 18a4 4 0 0 1-.6-7.96A6 6 0 0 1 18 9a4.5 4.5 0 0 1-.5 9z"/>'),
    lista: svg('<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>'),
    hoje: svg('<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/>')};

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
    movimento: {sigla: 'MOV', nome: 'Movimento de luz', dica: 'Um movimento salvo da luz, ou parar', cor: 'c-am'},
    templo: {sigla: 'TPL', nome: 'Luzes do templo', dica: 'Uma cena das luzes do Smart Life, ou luz por luz', cor: 'c-am'},
    camera: {sigla: 'CAM', nome: 'Câmera', dica: 'Cena do OBS na prévia ou no ar', cor: 'c-az'},
    ptz: {sigla: 'PTZ', nome: 'Câmera do teto', dica: 'Seguir o pastor, parar ou ir a uma posição salva', cor: 'c-az'},
    telao: {sigla: 'TEL', nome: 'Telão', dica: 'Mostra, tela preta ou fecha', cor: 'c-vd'},
    midia: {sigla: 'MID', nome: 'Vídeo, imagem ou áudio', dica: 'Vídeo ou imagem no telão, ou um áudio por cima, da pasta ou de um link', cor: 'c-vd'},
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

  let modo = 'padrao';       // 'padrao' (etapas da ordem) | 'culto' (culto montado de hoje)
  let C = null;              // GET /api/configuracoes
  let salvo = {};            // o valor salvo de operador.acoes_dos_momentos
  let edit = {};             // copia em edicao (so os momentos feitos pela tela)
  let CM = null;             // GET /api/culto-montado
  let cSalvo = {};           // item -> acoes que valem (null = momento padrao)
  let cEdit = {};            // copia em edicao
  let baseDe = {};           // item -> acoesVersao de quando o operador comecou a mudar
  let OP = {videos: [], imagens: [], audios: [], movimentos: [], midia_pasta: false};
  const LISTA_DE = {video: 'videos', imagem: 'imagens', audio: 'audios'};
  const listaDe = (de) => OP[LISTA_DE[de] || 'videos'] || [];
  let cores = {};            // momento -> cor (GET /api/cues)
  let SOM = {acoes: [], motivo: ''};
  let TEMPLO = {luzes: [], grupos: [], cenas: [], motivo: ''};
  const abertaDe = {padrao: null, culto: null};
  let aberta = null;         // id do momento (ou item) aberto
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

  // -- o valor em edicao, nos dois modos ----------------------------------------------
  const emCulto = () => modo === 'culto';
  const itensCulto = () => (CM && CM.ligado && Array.isArray(CM.itens) ? CM.itens : []);
  const itemCulto = (id) => itensCulto().find((i) => i.id === id) || null;
  const podeMudar = () => (emCulto() ? !!(CM && CM.ligado && CM.pode_mudar) : !!(C && C.pode_mudar));
  const momentos = () => (emCulto() ? itensCulto() : (C && Array.isArray(C.momentos) ? C.momentos : []));
  const nomeDe = (id) => (momentos().find((m) => m.id === id) || {}).nome || id;
  const atuais = (id) => ((C && C.acoes_atuais) || {})[id] || {};
  const pelaTela = (id) => tem(edit, id);
  const montado = (id) => Array.isArray(cEdit[id]);           // o item tem acoes proprias
  const padraoDe = (id) => (itemCulto(id) || {}).padrao || {passos_tela: []};
  function passosDe(id) {
    if (emCulto()) return montado(id) ? cEdit[id] : (padraoDe(id).passos_tela || []);
    if (!pelaTela(id)) return atuais(id).passos_tela || [];
    const v = edit[id];
    return Array.isArray(v) ? v : (v && v.passos) || [];
  }
  function antesDe(id) {
    if (emCulto()) return null;
    const v = pelaTela(id) ? edit[id] : null;
    return v && !Array.isArray(v) ? Number(v.antes_min) || null : null;
  }
  function guardarBase(id) {
    if (!tem(baseDe, id)) baseDe[id] = (itemCulto(id) || {}).acoes_versao || null;
  }
  // Mexer num momento que vem do config.yaml (ou do padrao, no culto) comeca do que ele ja faz.
  function materializar(id) {
    if (emCulto()) {
      guardarBase(id);
      if (!montado(id)) cEdit[id] = copia(padraoDe(id).passos_tela || []);
      return cEdit[id];
    }
    if (!pelaTela(id)) edit[id] = copia(atuais(id).passos_tela || []);
    return passosDe(id);
  }
  function definirAntes(id, n) {
    const passos = materializar(id);
    edit[id] = n ? {antes_min: n, passos} : passos;
  }
  // O servidor devolve as chaves em ordem alfabetica: comparar sem depender da ordem.
  const estavel = (v) => JSON.stringify(v === undefined ? null : v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x)
    ? Object.keys(x).sort().reduce((o, c) => { o[c] = x[c]; return o; }, {}) : x));
  const mudouPadrao = (id) => estavel(edit[id]) !== estavel(salvo[id]);
  const mudouCulto = (id) => estavel(cEdit[id]) !== estavel(cSalvo[id]);
  const mudou = (id) => (emCulto() ? mudouCulto(id) : mudouPadrao(id));
  const mudadosPadrao = () => [...new Set([...Object.keys(edit), ...Object.keys(salvo)])].filter(mudouPadrao);
  const mudadosCulto = () => Object.keys(cEdit).filter((id) => itemCulto(id) && mudouCulto(id));
  const mudados = () => (emCulto() ? mudadosCulto() : mudadosPadrao());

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
  const nomeDoMovimento = (id) => (OP.movimentos.find((m) => m.id === id) || {}).nome || id;
  const doLink = (l) => { try { return new URL(l).hostname; } catch (e) { return 'link'; } };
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
    else if (p.tipo === 'movimento') t = p.id ? 'Toca “' + nomeDoMovimento(p.id) + '”' : 'Para o movimento';
    else if (p.tipo === 'midia') {
      t = ({imagem: 'Imagem', audio: 'Áudio'}[p.de] || 'Vídeo') + ' ' + (p.link ? 'do link (' + doLink(p.link) + ')' : '“' + String(p.ref || '?').split('/').pop() + '”');
      if (p.de !== 'imagem' && p.loop) t += ' · em loop';
      if (p.de !== 'imagem' && p.som === false) t += ' · mudo';
      else if (p.de !== 'imagem' && p.volume != null && p.volume !== 100) t += ' · volume ' + p.volume;
    } else if (p.tipo === 'abrir') {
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
    if (tipo === 'midia') return {tipo, de: 'video', ref: (OP.videos[0] || {}).ref || '', loop: false, som: true, volume: 100};
    if (tipo === 'movimento') return {tipo, id: (OP.movimentos[0] || {}).id || null};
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
    if (p.tipo === 'midia' && tem(p, 'link') && !/^https:\/\/[^\s"'<>]{1,292}$/.test(String(p.link || '').trim())) return 'Cole um link https:// direto para o arquivo.';
    if (p.tipo === 'midia' && !tem(p, 'link') && vazio(p.ref)) return 'Escolha o arquivo.';
    if (p.tipo === 'movimento' && p.id != null && !/^[\w-]{1,60}$/.test(String(p.id))) return 'Escolha o movimento.';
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
    $('titulo').textContent = emCulto() ? 'Culto de hoje' : 'Etapas do culto';
    $('subtitulo').textContent = emCulto()
      ? (CM && CM.servico ? [CM.servico.nome, CM.servico.inicio].filter(Boolean).join(' · ') : 'O culto montado no ChurchManager')
      : 'Cada etapa faz tudo de uma vez quando o operador toca nela';
    document.querySelectorAll('#modos [data-modo]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.modo === modo ? 'true' : 'false'));
    desenharCatalogo();
    if (emCulto()) {
      if (!CM) faixa('');
      else if (!CM.ligado) faixa(CM.texto || 'Sem culto do ChurchManager neste PC.');
      else if (!CM.pode_mudar) faixa('Só o PC da projeção muda o culto. Aqui você só vê.');
      else if (CM.congelado) faixa('Culto em andamento: o que mudar no painel espera; o que você mudar aqui vale na hora.');
      else faixa('');
    } else faixa(C && !C.pode_mudar ? 'Só o PC da projeção muda as etapas. Aqui você só vê.' : '');
  }

  // O ultimo envio do catalogo ao ChurchManager: so um icone com a dica.
  function desenharCatalogo() {
    const c = CM && CM.catalogo, b = $('catalogo');
    if (!c) { b.hidden = true; return; }
    const hora = (s) => new Date(s * 1000).toLocaleTimeString('pt-BR', {hour: '2-digit', minute: '2-digit'});
    const t = c.estado === 'enviado' ? 'Catálogo enviado ao ChurchManager às ' + hora(c.em)
      : c.estado === 'erro' ? 'Catálogo não foi: ' + (c.erro || 'erro') : 'Catálogo ainda não enviado ao ChurchManager';
    b.title = t; b.setAttribute('aria-label', t);
    b.className = 'e-cat ' + (c.estado === 'enviado' ? 'ok' : c.estado === 'erro' ? 'erro' : '');
    b.hidden = false;
  }

  // O estado do envio de um item do culto: {texto, classe} ou null.
  function envioDe(id) {
    const it = itemCulto(id), e = it && it.envio;
    if (!e) return it && Array.isArray(it.acoes) ? {texto: 'Montado no ChurchManager', classe: ''} : null;
    if (e.estado === 'conflito') return {texto: 'Mudado no painel também: escolha abaixo', classe: 'erro'};
    if (e.estado === 'enviado') return {texto: 'Mudada aqui e enviada ao ChurchManager', classe: 'ok'};
    if (!CM.envia) return {texto: 'Mudada aqui; guardada só neste PC', classe: ''};
    return {texto: e.erro ? 'Mudada aqui; ainda não foi: ' + e.erro : 'Mudada aqui; enviando ao ChurchManager', classe: 'espera'};
  }

  function desenharLista() {
    const lista = $('lista');
    if (!momentos().length) {
      const vazio = emCulto() ? (CM && CM.ligado ? 'O culto não tem itens.' : (CM && CM.texto) || 'Carregando…')
        : 'Nenhuma ordem de culto carregada: as etapas aparecem quando houver uma.';
      lista.replaceChildren(el('p', {class: 'e-vazio', texto: vazio}));
      return;
    }
    lista.replaceChildren(...momentos().map((m) => {
      const passos = passosDe(m.id), antes = antesDe(m.id);
      const it = emCulto() ? itemCulto(m.id) : null;
      const cor = emCulto() ? (montado(m.id) ? '#4C7DFF' : cores[(it.padrao || {}).cue] || '#334155') : cores[m.id] || '#334155';
      const envio = it && it.envio;
      const sub = (resumo(passos) || 'sem ações') + (it && !montado(m.id) && passos.length ? ' (padrão)' : '');
      return el('button', {type: 'button', class: 'e-item', 'aria-current': m.id === aberta ? 'true' : 'false', 'data-foco': 'item:' + m.id,
        onclick: () => abrir(m.id, true)},
        el('span', {class: 'e-bola', style: 'background:' + cor, 'aria-hidden': 'true'}),
        el('span', {class: 'e-txt'},
          el('b', {texto: (it && it.hora ? it.hora + ' · ' : '') + m.nome + (it && it.tipo === 'musica' ? ' ♪' : '')}),
          el('span', {texto: sub})),
        el('span', {class: 'e-qtd'},
          it && it.atual ? el('span', {class: 'e-agora', texto: 'agora'}) : null,
          antes ? el('span', {icone: I.relogio, style: 'display:inline-flex', title: 'Roda sozinha ' + antes + ' min antes do culto', 'aria-label': 'Roda sozinha ' + antes + ' min antes'}) : null,
          passos.length === 1 ? '1 ação' : passos.length + ' ações',
          envio && envio.estado === 'conflito' ? el('span', {class: 'e-mudou erro', title: 'Mudado no painel também', 'aria-label': 'Mudado no painel também'}) : null,
          envio && envio.estado === 'pendente' ? el('span', {class: 'e-mudou espera', title: 'Esperando para enviar ao ChurchManager', 'aria-label': 'Esperando para enviar'}) : null,
          mudou(m.id) ? el('span', {class: 'e-mudou', title: 'Mudada, falta salvar', 'aria-label': 'Mudada, falta salvar'}) : null));
    }));
  }

  function botaoIc(icone, rotulo, onclick, extra) {
    return el('button', Object.assign({type: 'button', class: 'e-bt e-ic', title: rotulo, 'aria-label': rotulo, icone, onclick}, extra || {}));
  }

  function cabecalho(id, muda) {
    if (!emCulto()) {
      return el('div', {class: 'e-cab'},
        el('span', {class: 'e-bola', style: 'background:' + (cores[id] || '#334155'), 'aria-hidden': 'true'}),
        el('h2', {texto: nomeDe(id)}),
        el('span', {class: 'e-origem' + (pelaTela(id) ? ' tela' : ''), texto: pelaTela(id) ? 'Feita aqui' : 'Do config.yaml',
          title: pelaTela(id) ? 'As ações desta etapa vêm desta tela' : 'As ações desta etapa vêm do config.yaml'}),
        muda && mudou(id) ? botaoIc(I.desfazer, 'Desfazer as mudanças desta etapa', () => descartar(id), {'data-foco': 'descartar'}) : null,
        muda && pelaTela(id) ? botaoIc(I.arquivo, 'Voltar ao que está no config.yaml', () => voltarAoYaml(id), {'data-foco': 'yaml'}) : null);
    }
    const it = itemCulto(id), pad = padraoDe(id);
    const origem = montado(id)
      ? ((it.envio || mudou(id)) ? ['Mudado na Ponte', 'tela', 'As ações deste momento foram mudadas nesta Ponte'] : ['Do ChurchManager', 'cm', 'As ações deste momento vêm do culto montado no ChurchManager'])
      : (pad.cue ? ['Padrão: ' + (pad.nome || pad.cue), '', 'Sem ações próprias: roda a etapa padrão da Ponte'] : ['Sem ações', '', 'Sem ações próprias e sem etapa padrão: tocar só muda o momento']);
    return el('div', {class: 'e-cab'},
      el('span', {class: 'e-bola', style: 'background:' + (montado(id) ? '#4C7DFF' : cores[pad.cue] || '#334155'), 'aria-hidden': 'true'}),
      el('h2', {texto: (it.hora ? it.hora + ' · ' : '') + it.nome}),
      el('span', {class: 'e-origem ' + origem[1], texto: origem[0], title: origem[2]}),
      muda && mudou(id) ? botaoIc(I.desfazer, 'Desfazer as mudanças deste momento', () => descartar(id), {'data-foco': 'descartar'}) : null,
      muda && montado(id) ? botaoIc(I.arquivo, 'Voltar à etapa padrão da Ponte', () => voltarAoPadrao(id), {'data-foco': 'padrao'}) : null);
  }

  // O 409 do ChurchManager: o mesmo momento foi mudado no painel.
  function conflito(id, muda) {
    const it = itemCulto(id), e = it && it.envio;
    if (!e || e.estado !== 'conflito') return null;
    const doPainel = (e.conflito || {}).acoes;
    return el('div', {class: 'e-conflito', role: 'alert'},
      el('b', {texto: 'Este momento também foi mudado no painel do ChurchManager'}),
      el('span', {texto: 'No painel: ' + (Array.isArray(doPainel) ? (resumo(doPainel) || 'sem ações') : 'volta à etapa padrão')}),
      muda ? el('div', {class: 'e-seg'},
        el('button', {type: 'button', class: 'e-bt', 'data-foco': 'ficar', title: 'Usa o que está no painel e descarta a mudança desta Ponte', onclick: () => resolver(id, 'ficar')}, 'Ficar com o do painel'),
        el('button', {type: 'button', class: 'e-bt', 'data-foco': 'mandar', title: 'Manda de novo o que está nesta Ponte, por cima do painel', onclick: () => resolver(id, 'mandar')}, 'Mandar o da Ponte')) : null);
  }

  function desenharEtapa() {
    const caixa = $('etapa');
    document.body.classList.toggle('e-com-editor', !!rascunho);
    if (!aberta || (emCulto() && !itemCulto(aberta))) { caixa.hidden = true; return; }
    caixa.hidden = false;
    const id = aberta, passos = passosDe(id), antes = antesDe(id), muda = podeMudar();
    const at = atuais(id);
    const blocos = [cabecalho(id, muda)];

    if (emCulto()) {
      const env = envioDe(id);
      if (env) blocos.push(el('p', {class: 'e-envio ' + env.classe, icone: I.nuvem}, el('span', {texto: env.texto})));
      const c = conflito(id, muda);
      if (c) blocos.push(c);
    } else {
      blocos.push(el('div', {class: 'e-auto'},
        el('label', {}, el('input', {type: 'checkbox', 'data-foco': 'auto', checked: !!antes, disabled: !muda,
          onchange: (ev) => { definirAntes(id, ev.target.checked ? (antes || 20) : null); desenhar(); }}), 'Rodar sozinha'),
        antes ? el('span', {class: 'e-antes'}, el('input', {type: 'number', class: 'e-num', min: '1', max: '240', inputmode: 'numeric', valor: String(antes), 'aria-label': 'Minutos antes do culto',
          'data-foco': 'antes', disabled: !muda,
          onchange: (ev) => { definirAntes(id, Math.max(1, Math.min(240, parseInt(ev.target.value, 10) || 1))); desenhar(); }}), 'min antes do culto')
          : el('span', {class: 'e-nota', texto: 'Só quando o operador toca na etapa'})));
    }

    const sec = el('div', {class: 'e-sec'}, el('h3', {texto: 'O que acontece, nesta ordem'}));
    const naoTrad = emCulto() ? (montado(id) ? 0 : padraoDe(id).nao_traduzidos) : (!pelaTela(id) && at.nao_traduzidos);
    if (naoTrad) {
      sec.append(el('p', {class: 'e-aviso-linha', texto: (naoTrad === 1 ? '1 ação do config.yaml não aparece aqui e sai' : naoTrad + ' ações do config.yaml não aparecem aqui e saem') + (emCulto() ? ' se você mudar este momento.' : ' se você mudar esta etapa.')}));
    }
    if (!passos.length) sec.append(el('p', {class: 'e-nota', texto: emCulto() && montado(id) ? 'Nenhuma ação: tocar neste momento não aciona nada.' : 'Nenhuma ação ainda.'}));
    const erros = emCulto() && montado(id) && !mudou(id) ? ((itemCulto(id) || {}).erros || []) : [];
    passos.forEach((p, n) => {
      const t = TIPOS[p.tipo] || {sigla: '?', nome: p.tipo || 'ação', cor: 'c-az'};
      sec.append(el('div', {class: 'e-acao' + (rascunho && rascunho.n === n ? ' editando' : '') + (erros[n] ? ' invalida' : '')},
        muda ? el('div', {class: 'e-ord'},
          botaoIc(I.cima, 'Subir', () => mover(id, n, -1), {disabled: n === 0, 'data-foco': 'cima:' + n}),
          botaoIc(I.baixo, 'Descer', () => mover(id, n, 1), {disabled: n === passos.length - 1, 'data-foco': 'baixo:' + n})) : null,
        el('span', {class: 'e-sigla ' + t.cor, texto: t.sigla, 'aria-hidden': 'true'}),
        el('span', {class: 'e-txt'}, el('b', {texto: t.nome}), el('span', {texto: erros[n] ? 'Não vale nesta Ponte: ' + erros[n] : detalhe(p)})),
        muda && TIPOS[p.tipo] ? botaoIc(I.lapis, 'Editar ação', () => abrirEditor(n), {'data-foco': 'editar:' + n}) : null,
        muda ? botaoIc(I.tirar, 'Tirar ação', () => tirar(id, n), {'data-foco': 'tirar:' + n}) : null));
    });
    if (rascunho) sec.append(editor());
    else if (muda) {
      sec.append(el('button', {type: 'button', class: 'e-bt e-tracejado', 'data-foco': 'adicionar', icone: I.mais, disabled: passos.length >= MAX_ACOES,
        title: passos.length >= MAX_ACOES ? 'Até 12 ações por etapa' : 'Adicionar uma ação', onclick: () => abrirEditor(null)}, 'Adicionar ação'));
    }
    blocos.push(sec);

    const alvo = alvoDoTeste(id);
    const res = resultados[modo + ':' + id];
    blocos.push(el('div', {class: 'e-rodape'},
      el('button', {type: 'button', class: 'e-bt e-alerta', icone: I.play, 'data-foco': 'testar', disabled: mudou(id) || testando || !passos.length || !alvo,
        title: mudou(id) ? 'Salve antes de testar' : 'Roda as ações agora, sem mudar o momento do culto', onclick: () => testar(id)},
        testando ? 'Testando…' : 'Testar agora'),
      el('span', {class: 'e-nota', texto: mudou(id) ? 'Salve antes de testar.' : 'Roda de verdade nos equipamentos.'})));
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
        onclick: () => { escolher(v); if (rascunho) rascunho.erro = ''; desenhar(); }}, t)));
  }
  function campo(rotulo, controle, nota) {
    return el('label', {class: 'e-campo'}, rotulo, controle, nota ? el('span', {class: 'e-nota', texto: nota}) : null);
  }
  function seletor(opcoes, atual, escolher, chave) {
    return el('select', {'data-foco': chave, onchange: (ev) => { escolher(ev.target.value); if (rascunho) rascunho.erro = ''; desenhar(); }},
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
  // Video ou imagem no telao, ou audio por cima: da pasta (Holyrics para o
  // telao, a do tocador para audio) ou de um link que a Ponte baixa antes.
  // A acao vai sempre com os cinco campos (de, ref|link, loop, som, volume).
  function camposMidia(p) {
    const porLink = tem(p, 'link');
    const audio = p.de === 'audio';
    const lista = listaDe(p.de).slice();
    if (!porLink && p.ref && !lista.some((m) => m.ref === p.ref)) lista.unshift({ref: p.ref, nome: p.ref + ' (não achado agora)'});
    if (p.volume == null) p.volume = 100;
    const saida = [
      seg([['video', 'Vídeo'], ['imagem', 'Imagem'], ['audio', 'Áudio']], LISTA_DE[p.de] ? p.de : 'video', (v) => {
        if (v === p.de) return;
        p.de = v;
        if (!tem(p, 'link')) p.ref = (listaDe(v)[0] || {}).ref || '';
      }, 'midiade'),
      seg([['ref', audio ? 'Da pasta de áudio' : 'Da pasta do Holyrics'], ['link', 'De um link']], porLink ? 'link' : 'ref', (v) => {
        if (v === 'link' && !tem(p, 'link')) { delete p.ref; p.link = ''; }
        if (v === 'ref' && tem(p, 'link')) { delete p.link; p.ref = (listaDe(p.de)[0] || {}).ref || ''; }
      }, 'midiaorigem')];
    if (porLink) {
      saida.push(campo('Link do arquivo', texto(p.link, (v) => { p.link = v.trim(); }, 'midialink', {inputmode: 'url', placeholder: 'https://…'}),
        'A Ponte baixa antes do culto. Veja no Plano do dia se ficou pronto.'));
    } else if (lista.length) {
      saida.push(campo({imagem: 'Imagem', audio: 'Áudio'}[p.de] || 'Vídeo', seletor(lista.map((m) => [m.ref, m.nome]), p.ref, (v) => { p.ref = v; }, 'midiaref')));
    } else {
      saida.push(el('p', {class: 'e-nota', texto: audio ? 'Nenhum áudio na pasta do tocador. Use um link.'
        : OP.midia_pasta ? 'Nada desse tipo na pasta do Holyrics. Use um link ou ponha o arquivo lá.' : 'Não achei a pasta de mídia do Holyrics neste PC.'}));
    }
    if (audio && OP.tocador_audio === false) saida.push(el('p', {class: 'e-nota', texto: 'O tocador de áudio ainda não está neste PC: o passo vai dar erro até ele chegar.'}));
    if (p.de !== 'imagem') {
      const mudo = p.som === false;
      const numero = el('span', {class: 'e-vol-n', texto: mudo ? 'mudo' : p.volume + '%'});
      const barra = el('input', {type: 'range', min: '0', max: '100', step: '5', valor: String(p.volume), 'data-foco': 'volume',
        'aria-label': 'Volume', title: 'Volume desta mídia (0 a 100)', disabled: mudo || null,
        oninput: (ev) => { p.volume = parseInt(ev.target.value, 10) || 0; numero.textContent = p.volume + '%'; if (rascunho) rascunho.erro = ''; }});
      const botaoMudo = el('button', {type: 'button', class: 'e-bt e-mudo', 'aria-pressed': mudo ? 'true' : 'false', 'data-foco': 'mudo',
        title: mudo ? 'Ligar o som (volta ao volume escolhido)' : 'Tirar o som sem perder o volume', 'aria-label': mudo ? 'Ligar o som' : 'Mudo',
        onclick: () => { p.som = mudo; if (rascunho) rascunho.erro = ''; desenhar(); }}, mudo ? '🔇' : '🔊');
      saida.push(seg([['0', 'Uma vez'], ['1', 'Em loop']], p.loop ? '1' : '0', (v) => { p.loop = v === '1'; }, 'loop'),
        campo('Volume', el('div', {class: 'e-vol'}, botaoMudo, barra, numero)));
    }
    return saida;
  }
  function camposMovimento(p) {
    const lista = OP.movimentos.slice();
    if (p.id && !lista.some((m) => m.id === p.id)) lista.unshift({id: p.id, nome: p.id + ' (não achado agora)'});
    return [campo('Movimento', seletor([['', 'Parar o movimento'], ...lista.map((m) => [m.id, m.nome])], p.id || '', (v) => { p.id = v || null; }, 'movimento'),
      lista.length ? 'Os movimentos se criam na tela de movimentos da luz.' : 'Nenhum movimento salvo: só dá para parar.')];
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
    } else if (p.tipo === 'midia') {
      add(...camposMidia(p));
    } else if (p.tipo === 'movimento') {
      add(...camposMovimento(p));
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
    const modoT = seg([['cena', 'Uma cena'], ['luzes', 'Luz por luz']], porCena ? 'cena' : 'luzes', (v) => {
      if (v === 'cena' && !tem(p, 'cena')) { delete p.luzes; p.cena = (TEMPLO.cenas[0] || {}).id || ''; }
      if (v === 'luzes' && tem(p, 'cena')) { delete p.cena; p.luzes = 'todas_ligadas'; }
    }, 'templomodo');
    return [modoT, ...(porCena ? camposTemploCena(p) : camposTemploLuzes(p))];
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
      seg([['todas_ligadas', 'Todas acesas'], ['todas_desligadas', 'Todas apagadas']], typeof p.luzes === 'string' ? p.luzes : '', (v) => { p.luzes = v; }, 'todas'),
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
        el('div', {}, el('b', {texto: nova ? 'Adicionar ação' : 'Editar ação'}), el('span', {texto: (emCulto() ? 'no momento ' : 'na etapa ') + nomeDe(aberta)}))),
      corpo,
      el('div', {class: 'e-ed-pe'}, el('button', {type: 'button', class: 'e-bt e-forte', 'data-foco': 'por', disabled: !p, onclick: confirmarRascunho}, nova ? 'Pôr no momento' : 'Pronto')));
  }

  // -- mudancas ----------------------------------------------------------------------
  function ancora(id) { return (emCulto() ? '#culto/' : '#') + encodeURIComponent(id); }
  function abrir(id, rolar) {
    if (rascunho && id !== aberta) rascunho = null;
    aberta = abertaDe[modo] = id;
    history.replaceState(null, '', ancora(id));
    desenhar();
    if (rolar && window.matchMedia('(max-width: 899px)').matches) $('etapa').scrollIntoView({behavior: 'smooth', block: 'start'});
  }
  function trocarModo(novo) {
    if (novo === modo) return;
    rascunho = null;
    modo = novo;
    const ids = momentos().map((m) => m.id);
    aberta = abertaDe[modo] = ids.includes(abertaDe[modo]) ? abertaDe[modo] : (emCulto() ? (itensCulto().find((i) => i.atual) || {}).id || ids[0] : ids[0]) || null;
    history.replaceState(null, '', aberta ? ancora(aberta) : (emCulto() ? '#culto' : '#'));
    desenhar();
    if (emCulto()) carregarCulto(true);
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
      if (lista.length >= MAX_ACOES) { rascunho.erro = 'Até 12 ações por momento.'; desenhar(); return; }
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
    if (emCulto()) { cEdit[id] = copia(cSalvo[id]); delete baseDe[id]; }
    else if (tem(salvo, id)) edit[id] = copia(salvo[id]); else delete edit[id];
    rascunho = null;
    desenhar();
  }
  function voltarAoYaml(id) {
    if (!confirm('Voltar ao que está no config.yaml?\n\nAs ações feitas aqui para “' + nomeDe(id) + '” saem quando você salvar.')) return;
    delete edit[id];
    rascunho = null;
    desenhar();
  }
  function voltarAoPadrao(id) {
    const pad = padraoDe(id);
    if (!confirm('Voltar à etapa padrão da Ponte?\n\n“' + nomeDe(id) + '” deixa de ter ações próprias' + (pad.cue ? ' e roda “' + (pad.nome || pad.cue) + '”' : '') + ' quando você salvar.')) return;
    guardarBase(id);
    cEdit[id] = null;
    rascunho = null;
    desenhar();
  }

  async function salvar(confirmado, duranteCulto) {
    if (emCulto()) return salvarCulto(confirmado);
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

  async function salvarCulto(confirmado) {
    const ids = mudadosCulto();
    if (!ids.length) return;
    $('salvar').disabled = true;
    const itens = {}, bases = {};
    ids.forEach((id) => { itens[id] = Array.isArray(cEdit[id]) ? cEdit[id] : null; bases[id] = tem(baseDe, id) ? baseDe[id] : (itemCulto(id) || {}).acoes_versao || null; });
    const r = await pedir('/api/culto-montado/salvar', {itens, bases, confirmado: !!confirmado});
    if (r.status === 409 && r.j.confirmar) {
      if (!confirm((r.j.erro || 'Confirmar?') + '\n\nSalvar mesmo assim?')) { desenharTopo(); return; }
      return salvarCulto(true);
    }
    if (!r.ok) {
      const nome = r.j && r.j.item ? nomeDe(r.j.item) + ': ' : '';
      avisar('Não salvou: ' + nome + r.erro, true);
      desenharTopo();
      return;
    }
    ids.forEach((id) => { cSalvo[id] = copia(itens[id]); delete baseDe[id]; });
    rascunho = null;
    await carregarCulto(true);
    avisar(r.j.envia ? 'Salvo. Vale agora e vai ao ChurchManager.' : 'Salvo neste PC. Vale agora.');
  }

  async function resolver(id, escolha) {
    const r = await pedir('/api/culto-montado/conflito', {item: id, escolha});
    if (!r.ok) { avisar(r.erro, true); return; }
    avisar(r.j.titulo || 'Pronto.');
    if (escolha === 'ficar') { delete cSalvo[id]; delete cEdit[id]; }
    await carregarCulto(true);
  }

  // O que o Testar roda: o momento padrao, ou as acoes do item ("item:<id>", ja salvas).
  function alvoDoTeste(id) {
    if (!emCulto()) return id;
    if (montado(id)) return 'item:' + id;
    return padraoDe(id).cue || null;
  }
  let seqComando = 0;
  async function testar(id) {
    const alvo = alvoDoTeste(id);
    if (mudou(id) || testando || !alvo) return;
    if (!confirm('Testar “' + nomeDe(id) + '” agora?\n\nRoda de verdade nos equipamentos.')) return;
    testando = true; desenhar();
    // Um id por toque: se o pedido chegar duas vezes, a Ponte executa uma so.
    const corpo = {tipo: 'momento_aplicar', momento: alvo, id_comando: Date.now().toString(36) + '-e' + (++seqComando) + '-' + Math.random().toString(36).slice(2, 6)};
    let r = await pedir('/api/operador/acao', corpo);
    if (r.status === 409 && r.j.confirmar) {
      if (confirm((r.j.erro || 'Confirmar?') + '\n\nRodar mesmo assim?')) r = await pedir('/api/operador/acao', Object.assign({}, corpo, {confirmado: true}));
      else { testando = false; desenhar(); return; }
    }
    testando = false;
    const chave = modo + ':' + id;
    if (!r.ok) resultados[chave] = {ok: false, titulo: r.erro, passos: []};
    else resultados[chave] = {ok: r.j.ok !== false, titulo: r.j.ok === false ? 'Algo falhou: ' + (r.j.detalhe || '') : 'Rodou.', passos: r.j.passos || []};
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
    const ids = (C.momentos || []).map((m) => m.id);
    if (!ids.includes(abertaDe.padrao)) {
      const h = decodeURIComponent(location.hash.slice(1));
      abertaDe.padrao = ids.includes(h) ? h : (ids[0] || null);
    }
    if (!emCulto()) { aberta = abertaDe.padrao; desenhar(); }
  }
  // O culto montado: de 5 em 5 s no modo "Culto de hoje". O que o operador
  // esta mudando (e ainda nao salvou) fica como esta.
  async function carregarCulto(fundo) {
    const r = await pedir('/api/culto-montado');
    if (!r.ok) {
      if (!fundo && emCulto()) faixa(r.naoPareado ? 'Este aparelho não está pareado.' : r.erro);
      return;
    }
    CM = r.j;
    OP = Object.assign({videos: [], imagens: [], audios: [], movimentos: [], midia_pasta: false}, CM.opcoes || {});
    const novo = {}, ed = {};
    itensCulto().forEach((i) => { novo[i.id] = Array.isArray(i.acoes) ? copia(i.acoes) : null; });
    Object.keys(novo).forEach((id) => { ed[id] = tem(cEdit, id) && mudouCulto(id) ? cEdit[id] : copia(novo[id]); });
    cSalvo = novo; cEdit = ed;
    const ids = itensCulto().map((i) => i.id);
    if (!ids.includes(abertaDe.culto)) {
      const h = decodeURIComponent(location.hash.replace(/^#culto\/?/, ''));
      abertaDe.culto = ids.includes(h) ? h : ((itensCulto().find((i) => i.atual) || {}).id || ids[0] || null);
    }
    if (emCulto()) {
      aberta = abertaDe.culto;
      if (!(fundo && rascunho)) desenhar(); else { desenharTopo(); desenharLista(); }
    } else desenharCatalogo();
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
    if (C || CM) desenhar();
  }

  $('voltar').insertAdjacentHTML('afterbegin', I.voltar);
  $('catalogo').insertAdjacentHTML('afterbegin', I.nuvem);
  document.querySelector('[data-modo="padrao"]').insertAdjacentHTML('afterbegin', I.lista);
  document.querySelector('[data-modo="culto"]').insertAdjacentHTML('afterbegin', I.hoje);
  document.querySelectorAll('#modos [data-modo]').forEach((b) => b.addEventListener('click', () => trocarModo(b.dataset.modo)));
  $('salvar').addEventListener('click', () => salvar(false, false));
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && rascunho) fecharEditor(); });
  window.addEventListener('beforeunload', (ev) => { if (mudadosPadrao().length || mudadosCulto().length) { ev.preventDefault(); ev.returnValue = ''; } });
  if (/^#culto/.test(location.hash) || new URLSearchParams(location.search).get('modo') === 'culto') modo = 'culto';
  setInterval(() => { if (emCulto() && !document.hidden) carregarCulto(true); }, 5000);
  carregar();
  carregarCulto(false);
  carregarApoio();
})();
