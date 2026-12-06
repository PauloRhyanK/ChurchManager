// Editor de letra do painel do operador: criar uma letra nova ou editar uma
// do acervo do Holyrics, no jeito do editor do ChurchManager (partes
// coloridas a esquerda, os slides do telao a direita).
//
// De onde a letra vem: colada, do Holyrics, de um PDF ou de um link do Drive.
// A Ponte organiza (partes, repeticoes, slides) em /api/conteudo/mapa, que so
// calcula. Nada vai ao Holyrics sem um botao de gravar e a confirmacao.
// Depende de operador.js: $, esc, perguntar, mostrarUltima.
'use strict';

const LETRA_TIPOS = [['intro', 'Intro'], ['verso', 'Verso'], ['pre_refrao', 'Pré-refrão'], ['refrao', 'Refrão'], ['ponte', 'Ponte'],
  ['instrumental', 'Instrumental'], ['final', 'Final'], ['tag', 'Tag'], ['outro', 'Outra']];

const L = {
  fonte: 'colar',     // colar | holyrics | arquivo (tela de inicio)
  mapa: null,         // o mapa em edicao (null = ainda na tela de inicio)
  analise: null,      // a ultima resposta de /api/conteudo/mapa
  alvo: null,         // {id, titulo}: a musica do Holyrics que esta sendo editada
  rascunho: '',       // o texto colado
  titulo: '',         // titulo sugerido (ex.: a busca ou a musica do dia)
  comparacao: null,
  pronto: null,       // {texto, motivo}: quando o Holyrics nao deixou gravar
  seq: 0,
  fila: [],           // arquivos que ainda vao abrir (varios PDF/DOCX/TXT de uma vez)
  filaTotal: 0,
  filaNome: '',
};

async function letraApi(caminho, corpo) {
  const r = await fetch(caminho, corpo === undefined ? {cache: 'no-store'} : {method: 'POST', cache: 'no-store',
    headers: {'Content-Type': 'application/json', 'X-Ponte-Operador': '1'}, body: JSON.stringify(corpo)});
  let j = {};
  try { j = await r.json(); } catch (e) { j = {erro: 'resposta estranha da Ponte (' + r.status + ')'}; }
  return {status: r.status, j};
}

// -- abrir -------------------------------------------------------------------------

function abrirLetraNova(titulo) {
  Object.assign(L, {fonte: 'colar', mapa: null, analise: null, alvo: null, rascunho: '', titulo: titulo || '', comparacao: null, pronto: null, fila: [], filaTotal: 0, filaNome: ''});
  $('dlg-letra').showModal();
  desenharLetra();
  setTimeout(() => { const t = $('letra-colar'); if (t) t.focus(); }, 30);
}

async function abrirLetraDoHolyrics(id, titulo) {
  Object.assign(L, {fonte: 'holyrics', mapa: null, analise: null, alvo: {id: String(id), titulo: titulo || ''}, rascunho: '', titulo: titulo || '', comparacao: null, pronto: null});
  if (!$('dlg-letra').open) $('dlg-letra').showModal();
  $('letra-esq').innerHTML = '<p class="vazio-ctx">Lendo “' + esc(titulo || id) + '” no Holyrics…</p>';
  $('letra-dir').innerHTML = '';
  const r = await letraApi('/api/conteudo/musica/' + encodeURIComponent(id));
  if (r.status !== 200) { L.alvo = null; desenharLetra(); mostrarUltima(r.j.erro || 'o Holyrics não entregou a letra', false); return; }
  L.alvo.titulo = titulo || r.j.titulo || '';
  // Os slides do Holyrics viram texto com o nome da parte em cima de cada
  // bloco; a Ponte reconhece "Refrão", "Verso 2"... e remonta as partes.
  let texto = '', parteAntes = null;
  (r.j.slides || []).forEach(s => {
    const parte = String(s.parte || '').trim();
    if (parte && parte !== parteAntes) texto += (texto ? '\n' : '') + parte + '\n';
    else if (texto) texto += '\n';
    texto += String(s.texto || '').trim() + '\n';
    parteAntes = parte || parteAntes;
  });
  await organizarLetra({texto, titulo: L.alvo.titulo}, {artista: r.j.artista, tom: r.j.tom});
}

// -- desenho -----------------------------------------------------------------------

function desenharLetra() {
  $('letra-titulo').textContent = L.alvo ? 'Editar letra' : 'Nova letra';
  $('letra-sub').textContent = L.alvo ? '“' + L.alvo.titulo + '” do acervo do Holyrics' : 'Cole, traga do Holyrics ou de um PDF';
  if (!L.mapa) { desenharInicioDaLetra(); return; }
  desenharEditorDaLetra();
  desenharSlidesDaLetra();
}

function desenharInicioDaLetra() {
  const abas = [['colar', 'Colar letra'], ['holyrics', 'Do Holyrics'], ['arquivo', 'Arquivos ou link']];
  let h = '<div class="alternar letra-fontes" role="tablist">' + abas.map(([id, nome]) =>
    '<button type="button" role="tab" data-letra-fonte="' + id + '" aria-checked="' + (L.fonte === id) + '">' + nome + '</button>').join('') + '</div>';
  if (L.fonte === 'colar') {
    h += '<label class="rot" for="letra-colar">Cole a letra como veio: com ou sem “Verso”, “Refrão”, “2x”. Linha em branco separa blocos.</label>' +
      '<textarea id="letra-colar" class="letra-colar" spellcheck="false" placeholder="' + esc((L.titulo || 'Bondade de Deus') + '\n\nVerso 1\nTe amo, Deus\nTua bondade não tem fim\n\nRefrão\n…\n\nRefrão 2x') + '">' + esc(L.rascunho) + '</textarea>' +
      '<div class="linha-botoes"><button type="button" class="bt forte" id="letra-organizar">Organizar em partes e slides</button></div>';
  } else if (L.fonte === 'holyrics') {
    h += '<label class="rot" for="letra-busca">Música do acervo para editar</label>' +
      '<input id="letra-busca" class="letra-campo" type="search" autocomplete="off" placeholder="Título ou artista" value="' + esc(L.titulo) + '">' +
      '<ul class="lista" id="letra-acervo"><li class="nota">Digite para procurar.</li></ul>';
  } else {
    h += '<p class="nota">Um ou VÁRIOS arquivos de letra: PDF (com texto, não foto), Word (.docx) ou .txt. Pode arrastar todos para esta janela: ' +
      'cada um abre organizado (na ordem do nome do arquivo), você confere, grava e toca em Próximo arquivo. Ou um link do Google Drive/Docs aberto para “qualquer pessoa com o link”.</p>' +
      '<div class="linha-botoes"><label class="bt forte" style="display:inline-flex;align-items:center">Escolher arquivos…<input type="file" id="letra-pdf" multiple ' +
      'accept=".pdf,.docx,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain" hidden></label></div>' +
      '<label class="rot" for="letra-link" style="margin-top:12px">Link do Drive ou Docs</label>' +
      '<div class="linha-botoes"><input id="letra-link" class="letra-campo" style="flex:1" placeholder="https://drive.google.com/…"><button type="button" class="bt" id="letra-baixar">Trazer</button></div>';
  }
  $('letra-esq').innerHTML = h;
  $('letra-dir').innerHTML = '<div class="letra-vazio"><div class="mini-telao"><span>Os slides aparecem aqui</span></div>' +
    '<p class="nota">A Ponte separa as partes, as repetições e monta os slides do telão. Você revisa antes de gravar. Nada vai ao Holyrics sem confirmar.</p></div>';
  if (L.fonte === 'holyrics') { buscarNoAcervoDaLetra(); setTimeout(() => $('letra-busca') && $('letra-busca').focus(), 30); }
}

const corDaParte = tipo => 'parte-' + (LETRA_TIPOS.some(([t]) => t === tipo) ? tipo : 'outro');

function desenharEditorDaLetra() {
  const m = L.mapa;
  let h = '<div class="letra-campos">' +
    '<label><span class="rot">Título</span><input class="letra-campo" data-campo="titulo" value="' + esc(m.titulo) + '"></label>' +
    '<label><span class="rot">Artista</span><input class="letra-campo" data-campo="artista" value="' + esc(m.artista) + '"></label>' +
    '<label class="curto"><span class="rot">Tom</span><input class="letra-campo" data-campo="tom" value="' + esc(m.tom) + '"></label></div>' +
    '<div class="rot">Ordem no culto <span class="nota">— toque numa parte abaixo para repetir; × tira</span></div><div class="letra-ordem" id="letra-ordem"></div>';
  (m.avisos || []).forEach(a => { h += '<p class="letra-aviso">' + esc(a) + '</p>'; });
  h += '<div class="letra-partes">' + m.partes.map((p, n) => '<section class="letra-parte ' + corDaParte(p.tipo) + '" data-n="' + n + '">' +
    '<div class="letra-parte-cab"><select data-ptipo="' + n + '" aria-label="Tipo da parte">' +
    LETRA_TIPOS.map(([v, r]) => '<option value="' + v + '"' + (v === p.tipo ? ' selected' : '') + '>' + r + '</option>').join('') + '</select>' +
    '<input data-pnome="' + n + '" value="' + esc(p.nome) + '" aria-label="Nome da parte">' +
    '<button type="button" class="bt peq" data-ordem-add="' + esc(p.id) + '" title="Pôr no fim da ordem">+ Ordem</button>' +
    '<button type="button" class="bt peq x" data-prem="' + n + '" title="Apagar esta parte" aria-label="Apagar ' + esc(p.nome) + '">×</button></div>' +
    '<textarea data-plinhas="' + n + '" rows="' + Math.max(2, p.linhas.length) + '" spellcheck="false">' + esc(p.linhas.join('\n')) + '</textarea></section>').join('') + '</div>' +
    '<div class="linha-botoes"><button type="button" class="bt peq" id="letra-add-parte">+ Parte</button><span style="flex:1"></span>' +
    '<button type="button" class="bt peq" id="letra-recomecar">Começar de novo</button></div>';
  $('letra-esq').innerHTML = h;
  desenharOrdemDaLetra();
}

function desenharOrdemDaLetra() {
  const m = L.mapa, porId = {};
  m.partes.forEach(p => { porId[p.id] = p; });
  $('letra-ordem').innerHTML = m.ordem.map((id, n) => {
    const p = porId[id];
    return '<span class="chip-ordem ' + (p ? corDaParte(p.tipo) : 'parte-erro') + '" title="' + esc(p ? p.nome : 'parte que não existe') + '">' +
      esc(p ? p.nome : id) + '<button type="button" data-ordem-rem="' + n + '" aria-label="Tirar da ordem">×</button></span>';
  }).join('') || '<span class="nota">Vazia: os slides seguem as partes na ordem escrita.</span>';
}

function desenharSlidesDaLetra() {
  const a = L.analise;
  if (!a) return;
  const porId = {};
  L.mapa.partes.forEach(p => { porId[p.nome] = p; });
  const editando = !!L.alvo;
  let h = '<div class="cab"><span class="titulo-area">No telão · ' + a.slides.length + ' slides</span></div>';
  a.problemas.forEach(p => { h += '<p class="letra-aviso falha">' + esc(p) + '</p>'; });
  h += '<div class="letra-slides">' + a.slides.map((s, n) => '<div class="mini-telao ' + corDaParte((porId[s.nome] || {}).tipo) + '"><b>' + (n + 1) + ' · ' + esc(s.nome) + '</b>' +
    '<span>' + esc(s.linhas.join('\n')) + '</span></div>').join('') + '</div>';
  const parecidas = (a.parecidas || []).filter(p => !L.alvo || p.id !== L.alvo.id);
  if (!editando && parecidas.length) {
    h += '<div class="rot" style="margin-top:10px">Já existe parecida no acervo?</div><ul class="lista">' + parecidas.slice(0, 4).map(p =>
      '<li class="item"><span class="nome">' + esc(p.titulo) + '</span><span class="det">' + Math.round(p.nota * 100) + '%</span>' +
      '<button type="button" class="bt peq" data-letra-usar="' + esc(p.id) + '" data-tit="' + esc(p.titulo) + '">Editar essa</button></li>').join('') + '</ul>';
  }
  if (L.comparacao) {
    const c = L.comparacao;
    h += '<div class="rot" style="margin-top:10px">Diferença para o Holyrics: ' + esc(c.resumo || '') + '</div>' +
      (c.mudancas || []).filter(x => x.tipo !== 'igual').slice(0, 20).map(x => '<div class="letra-dif ' + esc(x.tipo) + '">' +
        (x.tipo === 'mudou' ? esc(x.antes) + '\n→ ' + esc(x.depois) : esc(x.depois || x.antes)) + '</div>').join('');
  }
  if (L.pronto) {
    h += '<div class="letra-pronto"><div class="rot">Pronto para colar no Holyrics</div><p class="nota">' + esc(L.pronto.motivo) + '</p>' +
      '<textarea readonly id="letra-pronto-texto">' + esc(L.pronto.texto) + '</textarea><button type="button" class="bt peq" id="letra-copiar">Copiar texto</button></div>';
  }
  const pode = !a.problemas.length;
  // Ja existe no acervo com o mesmo titulo: o normal e SUBSTITUIR (a letra
  // colada traz a ordem e os comentarios preparados para hoje).
  const mesma = editando ? null : (a.parecidas || []).find(p => p.motivo === 'mesmo título');
  const dis = pode ? '' : ' disabled';
  h += '<div class="letra-gravar">' +
    (editando ? '<button type="button" class="bt forte" data-letra-salvar="atualizar"' + dis + '>Atualizar no Holyrics</button>' +
      '<button type="button" class="bt" data-letra-comparar' + dis + '>Ver diferença</button>' +
      '<button type="button" class="bt" data-letra-salvar="versao"' + dis + '>Salvar como versão</button>'
      : (mesma ? '<button type="button" class="bt forte" data-letra-substituir="' + esc(mesma.id) + '" data-tit="' + esc(mesma.titulo) + '"' + dis +
          ' title="Troca a letra da música que já está no acervo (ordem e comentários de hoje)">Substituir “' + esc(mesma.titulo) + '” no acervo</button>' +
          '<button type="button" class="bt" data-letra-salvar="nova"' + dis + '>Salvar como nova</button>'
        : '<button type="button" class="bt forte" data-letra-salvar="nova"' + dis + '>Salvar no Holyrics</button>')) +
    '<button type="button" class="bt" data-letra-salvar="guardar"' + dis + ' title="Fica em Conteúdo › Preparadas">Guardar para depois</button>' +
    '<button type="button" class="bt" id="letra-so-copiar">Só copiar</button></div>';
  if (L.filaTotal > 1) {
    const n = L.filaTotal - L.fila.length;
    h = '<div class="letra-fila"><span><b>Arquivo ' + n + ' de ' + L.filaTotal + '</b> · ' + esc(L.filaNome) + '</span>' +
      (L.fila.length ? '<button type="button" class="bt peq forte" id="letra-proximo">Próximo arquivo →</button>' : '<span class="nota">último</span>') + '</div>' + h;
  }
  $('letra-dir').innerHTML = h;
}

// -- organizar e reorganizar ---------------------------------------------------------

async function organizarLetra(corpo, extra) {
  const seq = ++L.seq;
  const r = await letraApi('/api/conteudo/mapa', corpo);
  if (seq !== L.seq) return;
  if (r.status !== 200) { mostrarUltima(r.j.erro || 'não consegui organizar a letra', false); return; }
  receberLetra(r.j, extra);
}

function receberLetra(j, extra) {
  L.analise = j; L.mapa = j.mapa; L.comparacao = null; L.pronto = null;
  if (extra) { if (extra.artista && !L.mapa.artista) L.mapa.artista = extra.artista; if (extra.tom && !L.mapa.tom) L.mapa.tom = extra.tom; }
  if (!L.mapa.titulo && L.titulo) L.mapa.titulo = L.titulo;
  if (L.alvo && L.alvo.titulo) L.mapa.titulo = L.mapa.titulo || L.alvo.titulo;
  desenharLetra();
  if (j.aviso) mostrarUltima(j.aviso, false);
}

function lerEditorDaLetra() {
  const esq = $('letra-esq'), m = L.mapa;
  if (!m || !esq.querySelector('[data-campo]')) return;
  esq.querySelectorAll('[data-campo]').forEach(i => { m[i.dataset.campo] = i.value.trim(); });
  m.partes = m.partes.map((p, n) => ({
    id: p.id,
    tipo: (esq.querySelector('[data-ptipo="' + n + '"]') || {}).value || p.tipo,
    nome: ((esq.querySelector('[data-pnome="' + n + '"]') || {}).value || p.nome).trim() || p.nome,
    linhas: ((esq.querySelector('[data-plinhas="' + n + '"]') || {}).value || '').split('\n').map(x => x.trimEnd()),
  }));
}

let letraTimer = null;
function reorganizarLetraDepois() { clearTimeout(letraTimer); letraTimer = setTimeout(reorganizarLetra, 450); }
async function reorganizarLetra() {
  lerEditorDaLetra();
  const seq = ++L.seq;
  const r = await letraApi('/api/conteudo/mapa', {mapa: L.mapa});
  if (seq !== L.seq || r.status !== 200) return;
  // O editor fica como esta (o foco e o cursor nao pulam); so os slides mudam.
  L.analise = r.j; L.comparacao = null;
  desenharSlidesDaLetra();
}

function proximoIdDeParte(tipo) {
  const sigla = {intro: 'i', verso: 'v', pre_refrao: 'pr', refrao: 'r', ponte: 'p', instrumental: 'in', final: 'f', tag: 't'}[tipo] || 'x';
  let n = 1;
  while (L.mapa.partes.some(p => p.id === sigla + n)) n++;
  return sigla + n;
}

// -- acervo do Holyrics -------------------------------------------------------------

let letraBuscaTimer = null;
async function buscarNoAcervoDaLetra() {
  const q = ($('letra-busca') || {}).value || '';
  const seq = ++L.seq;
  const r = await letraApi('/api/conteudo/acervo?q=' + encodeURIComponent(q.trim()));
  if (seq !== L.seq || !$('letra-acervo')) return;
  if (r.status !== 200) { $('letra-acervo').innerHTML = '<li class="letra-aviso falha">' + esc(r.j.erro || 'o Holyrics não respondeu') + '</li>'; return; }
  const ms = (r.j.musicas || []).slice(0, 40);
  $('letra-acervo').innerHTML = ms.map(m => '<li class="item"><span class="nome">' + esc(m.titulo) + (m.artista ? ' <small class="nota">' + esc(m.artista) + '</small>' : '') + '</span>' +
    '<button type="button" class="bt peq forte" data-letra-usar="' + esc(m.id) + '" data-tit="' + esc(m.titulo) + '">Editar</button></li>').join('') ||
    '<li class="nota">Nada no acervo com isso. <button type="button" class="bt peq" data-letra-fonte="colar">Criar nova</button></li>';
}

// -- gravar -------------------------------------------------------------------------

async function salvarLetra(modo, botao) {
  lerEditorDaLetra();
  const m = L.mapa;
  if (modo !== 'guardar') {
    const alvo = (L.alvo && L.alvo.titulo) || m.titulo;
    const textos = {
      nova: ['Gravar música nova?', '“' + m.titulo + '” entra no acervo do Holyrics.'],
      atualizar: ['Atualizar a música do acervo?', 'A letra de “' + alvo + '” será trocada pela revisada. Veja a diferença antes, se tiver dúvida.'],
      versao: ['Salvar como versão?', 'Uma música nova “' + m.titulo + ' (versão …)”. A original fica como está.'],
    };
    if (!(await perguntar({titulo: textos[modo][0], texto: textos[modo][1], sim: 'Gravar'}))) return;
  }
  if (botao) botao.disabled = true;
  try {
    const r = await letraApi('/api/conteudo/salvar', {mapa: m, modo, holyrics_id: L.alvo ? L.alvo.id : null, confirmado: modo !== 'guardar'});
    if (r.status !== 200) { mostrarUltima(r.j.erro || 'não deu certo', false); return; }
    if (modo === 'guardar') { mostrarUltima('Guardada em Conteúdo › Preparadas: ' + r.j.titulo, true); return; }
    const cm = r.j.churchmanager;
    const noCM = cm ? ' · ' + cm.texto : '';
    if (cm && !cm.ok) setTimeout(() => mostrarUltima(r.j.titulo + ': ' + cm.texto, false), 2500);
    if (r.j.assistido || r.j.editor) {
      L.pronto = {texto: r.j.texto, motivo: [r.j.motivo, r.j.instrucao].filter(Boolean).join('. ')};
      mostrarUltima((r.j.editor ? 'O Holyrics abriu o editor preenchido: salve lá' : 'O Holyrics não deixou gravar: o texto está pronto para colar') + noCM, !!r.j.editor);
      desenharSlidesDaLetra();
      return;
    }
    mostrarUltima('Gravada no Holyrics: ' + r.j.titulo + noCM, true);
    if (r.j.holyrics_id) L.alvo = {id: String(r.j.holyrics_id), titulo: r.j.titulo};
    desenharLetra();
  } finally {
    if (botao && document.body.contains(botao)) botao.disabled = false;
  }
}

// -- eventos ------------------------------------------------------------------------

$('letra-fechar').addEventListener('click', async () => {
  if (L.mapa && !(await perguntar({titulo: 'Fechar o editor?', texto: 'O que não foi gravado ou guardado se perde.', sim: 'Fechar'}))) return;
  $('dlg-letra').close();
});
$('dlg-letra').addEventListener('cancel', ev => { if (L.mapa) { ev.preventDefault(); $('letra-fechar').click(); } });

$('dlg-letra').addEventListener('click', async ev => {
  const t = ev.target;
  const fonte = t.closest('[data-letra-fonte]');
  if (fonte) { L.fonte = fonte.dataset.letraFonte; L.mapa = null; desenharLetra(); return; }
  const usar = t.closest('[data-letra-usar]');
  if (usar) { abrirLetraDoHolyrics(usar.dataset.letraUsar, usar.dataset.tit); return; }
  if (t.id === 'letra-organizar') {
    L.rascunho = $('letra-colar').value;
    if (!L.rascunho.trim()) { mostrarUltima('Cole a letra antes', false); return; }
    organizarLetra({texto: L.rascunho, titulo: L.titulo});
    return;
  }
  if (t.id === 'letra-baixar') {
    const url = $('letra-link').value.trim();
    if (!url) return;
    t.disabled = true;
    const r = await letraApi('/api/conteudo/link', {url});
    t.disabled = false;
    if (r.status !== 200) { mostrarUltima(r.j.erro || 'não consegui baixar', false); return; }
    receberLetra(r.j);
    return;
  }
  if (t.id === 'letra-recomecar') {
    if (await perguntar({titulo: 'Começar de novo?', texto: 'As mudanças feitas aqui se perdem.', sim: 'Começar de novo'})) {
      Object.assign(L, {mapa: null, analise: null, alvo: null, comparacao: null, pronto: null, fonte: 'colar'}); desenharLetra();
    }
    return;
  }
  if (t.id === 'letra-add-parte') {
    lerEditorDaLetra();
    const id = proximoIdDeParte('verso');
    L.mapa.partes.push({id, tipo: 'verso', nome: 'Verso ' + id.slice(1), linhas: []});
    L.mapa.ordem.push(id);
    desenharEditorDaLetra(); reorganizarLetra();
    const ult = $('letra-esq').querySelector('.letra-parte:last-of-type textarea'); if (ult) ult.focus();
    return;
  }
  const rem = t.closest('[data-prem]');
  if (rem) {
    lerEditorDaLetra();
    const p = L.mapa.partes[Number(rem.dataset.prem)];
    if (p.linhas.some(x => x.trim()) && !(await perguntar({titulo: 'Apagar “' + p.nome + '”?', texto: 'A parte sai da letra e da ordem.', sim: 'Apagar'}))) return;
    L.mapa.partes.splice(Number(rem.dataset.prem), 1);
    L.mapa.ordem = L.mapa.ordem.filter(id => id !== p.id);
    desenharEditorDaLetra(); reorganizarLetra();
    return;
  }
  const add = t.closest('[data-ordem-add]');
  if (add) { lerEditorDaLetra(); L.mapa.ordem.push(add.dataset.ordemAdd); desenharOrdemDaLetra(); reorganizarLetra(); return; }
  const remO = t.closest('[data-ordem-rem]');
  if (remO) { lerEditorDaLetra(); L.mapa.ordem.splice(Number(remO.dataset.ordemRem), 1); desenharOrdemDaLetra(); reorganizarLetra(); return; }
  if (t.closest('#letra-proximo')) { abrirProximoDaFila(); return; }
  const subs = t.closest('[data-letra-substituir]');
  if (subs) {
    // Vira a edicao da musica do acervo e grava por cima (com a confirmacao de sempre).
    L.alvo = {id: subs.dataset.letraSubstituir, titulo: subs.dataset.tit};
    salvarLetra('atualizar', subs).then(desenharLetra);
    return;
  }
  const sal = t.closest('[data-letra-salvar]');
  if (sal) { salvarLetra(sal.dataset.letraSalvar, sal); return; }
  if (t.closest('[data-letra-comparar]')) {
    lerEditorDaLetra();
    const r = await letraApi('/api/conteudo/comparar', {holyrics_id: L.alvo.id, mapa: L.mapa});
    if (r.status !== 200) { mostrarUltima(r.j.erro || 'não consegui comparar', false); return; }
    L.comparacao = r.j; desenharSlidesDaLetra();
    return;
  }
  if (t.id === 'letra-so-copiar' || t.id === 'letra-copiar') {
    const texto = t.id === 'letra-copiar' ? L.pronto.texto : (L.analise && L.analise.texto) || '';
    try { await navigator.clipboard.writeText(texto); mostrarUltima('Letra copiada: cole numa música do Holyrics', true); }
    catch (e) { mostrarUltima('Não deu para copiar daqui: selecione o texto e use Ctrl+C', false); }
  }
});

$('dlg-letra').addEventListener('input', ev => {
  const t = ev.target;
  if (t.id === 'letra-colar') { L.rascunho = t.value; return; }
  if (t.id === 'letra-busca') { clearTimeout(letraBuscaTimer); letraBuscaTimer = setTimeout(buscarNoAcervoDaLetra, 200); return; }
  if (!L.mapa) return;
  if (t.dataset.plinhas !== undefined) t.rows = Math.max(2, t.value.split('\n').length);
  if (t.closest('.letra-campos,.letra-partes')) reorganizarLetraDepois();
});
$('dlg-letra').addEventListener('change', ev => {
  const sel = ev.target.closest('[data-ptipo]');
  if (!sel) return;
  const sec = sel.closest('.letra-parte');
  sec.className = 'letra-parte ' + corDaParte(sel.value);
  reorganizarLetra().then(desenharOrdemDaLetra);
});
// -- varios arquivos: uma fila, um de cada vez no editor ---------------------------
function entrarNaFila(arquivos) {
  const validos = [...arquivos].filter(f => /\.(pdf|docx|txt)$/i.test(f.name));
  if (!validos.length) { mostrarUltima('Use PDF, .docx ou .txt', false); return; }
  // Na ordem do nome (01-..., 02-...): e a ordem em que costumam vir do culto.
  validos.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', {numeric: true}));
  L.fila = validos; L.filaTotal = validos.length;
  abrirProximoDaFila();
}

async function abrirProximoDaFila() {
  const f = L.fila.shift();
  if (!f) { L.filaTotal = 0; L.filaNome = ''; return false; }
  Object.assign(L, {mapa: null, analise: null, alvo: null, comparacao: null, pronto: null, filaNome: f.name});
  const fd = new FormData(); fd.append('arquivo', f);
  try {
    const r = await fetch('/api/conteudo/pdf', {method: 'POST', headers: {'X-Ponte-Operador': '1'}, body: fd});
    const j = await r.json();
    if (r.status !== 200) {
      mostrarUltima(f.name + ': ' + (j.erro || 'não consegui ler'), false);
      return L.fila.length ? abrirProximoDaFila() : false;
    }
    receberLetra(j);
  } catch (e) { mostrarUltima('Sem resposta da Ponte', false); }
  return true;
}

$('dlg-letra').addEventListener('change', ev => {
  if (ev.target.id !== 'letra-pdf' || !ev.target.files.length) return;
  entrarNaFila(ev.target.files);
});
$('dlg-letra').addEventListener('dragover', ev => { if (ev.dataTransfer && [...ev.dataTransfer.types].includes('Files')) { ev.preventDefault(); $('dlg-letra').classList.add('soltando'); } });
$('dlg-letra').addEventListener('dragleave', ev => { if (ev.target === $('dlg-letra')) $('dlg-letra').classList.remove('soltando'); });
$('dlg-letra').addEventListener('drop', ev => {
  if (!ev.dataTransfer || !ev.dataTransfer.files.length) return;
  ev.preventDefault();
  $('dlg-letra').classList.remove('soltando');
  entrarNaFila(ev.dataTransfer.files);
});
