// Conteudo de projecao: lista do culto, acervo, musica nova pelo mapa, midia.
// Nada aqui projeta sem um botao "Projetar"; nada grava no Holyrics sem
// confirmar; o que o Holyrics nao deixa gravar sai como texto para colar.
'use strict';

const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const H = {'Content-Type': 'application/json', 'X-Ponte-Operador': '1'};

// #nova, #acervo... na URL abre direto nessa aba (o painel do operador usa).
let aba = ['lista', 'acervo', 'nova', 'preparadas', 'midia'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'lista';
let LISTA = null;
let mapa = null, analise = null, alvoAtualizar = null;
let acervoSel = null;

function ultima(texto, ok) { const el = $('ultima'); el.textContent = texto; el.className = 'ultima ' + (ok ? 'ok' : 'falha'); }

function perguntar(titulo, texto, sim) {
  return new Promise(resolve => {
    const d = $('dlg-confirmar');
    $('conf-titulo').textContent = titulo; $('conf-texto').textContent = texto || ''; $('conf-sim').textContent = sim || 'Confirmar';
    d.returnValue = ''; d.onclose = () => resolve(d.returnValue === 'sim'); d.showModal();
  });
}

async function api(caminho, corpo, metodo) {
  const r = await fetch(caminho, corpo === undefined ? {cache: 'no-store'} :
    {method: metodo || 'POST', headers: H, body: JSON.stringify(corpo), cache: 'no-store'});
  let j = {};
  try { j = await r.json(); } catch (e) { j = {erro: 'resposta estranha (' + r.status + ')'}; }
  if (r.status === 403 && j.nao_autorizado) { $('faixa-negado').textContent = j.erro; $('faixa-negado').hidden = false; }
  return {status: r.status, j};
}

async function agir(corpo) {
  let r = await api('/api/operador/acao', corpo);
  if (r.status === 409 && r.j.confirmar) {
    if (!(await perguntar('Confirmar?', r.j.erro, 'Confirmar'))) return null;
    r = await api('/api/operador/acao', Object.assign({}, corpo, {confirmado: true}));
  }
  if (r.status >= 400) { ultima(r.j.erro || 'não deu certo', false); return null; }
  ultima(r.j.titulo + (r.j.detalhe ? ' — ' + r.j.detalhe : ''), r.j.ok !== false);
  await carregarLista();
  return r.j;
}

// -- abas -------------------------------------------------------------------
$('abas-c').addEventListener('click', ev => {
  const b = ev.target.closest('[data-aba]'); if (!b) return;
  aba = b.dataset.aba;
  document.querySelectorAll('#abas-c .aba').forEach(x => x.setAttribute('aria-selected', x === b));
  desenhar();
});

document.querySelectorAll('#abas-c .aba').forEach(x => x.setAttribute('aria-selected', x.dataset.aba === aba));

function desenhar() {
  if (aba === 'lista') desenharLista();
  else if (aba === 'acervo') desenharAcervo();
  else if (aba === 'nova') desenharNova();
  else if (aba === 'preparadas') desenharPreparadas();
  else desenharMidia();
}

// -- capacidades ------------------------------------------------------------
async function capacidades() {
  const r = await api('/api/conteudo/capacidades');
  if (r.status !== 200) return;
  $('faixa-sim').hidden = !r.j.simulacao;
  const p = r.j.projecao, c = r.j.conversores;
  const sim = v => v === true ? '<b>sim</b>' : (v === false ? 'não' : 'a confirmar');
  const criar = p.criar_musica.disponivel ? 'pela API' : (p.abrir_editor.disponivel ? 'abrindo o editor do Holyrics' : 'copiar e colar');
  $('capacidades').innerHTML = esc(r.j.adaptador) + ' · criar música: <b>' + criar + '</b>' +
    ' · PowerPoint: ' + sim(c.powerpoint || c.libreoffice) + ' · PDF→imagem: ' + sim(c.pymupdf || c.pdftoppm || c.ghostscript) +
    ' · pasta de imagens: ' + sim(r.j.pasta_imagens);
  window.CAP = r.j;
}

// -- lista do culto ---------------------------------------------------------
async function carregarLista() {
  const r = await api('/api/conteudo/lista');
  if (r.status === 200) { LISTA = r.j; if (aba === 'lista') desenharLista(); }
}

const ROTULO = {musica: 'Música', versiculo: 'Versículo', imagem: 'Imagem', apresentacao: 'Apresentação', video: 'Vídeo', texto: 'Texto'};

let CM = null;
async function carregarCM() {
  const r = await api('/api/conteudo/churchmanager');
  CM = r.status === 200 ? r.j : null;
  if (aba === 'lista') desenharLista();
}
function htmlCM() {
  if (!CM) return '';
  if (!CM.ligado) return '<p class="nota" style="margin-bottom:10px">' + esc(CM.texto) + '</p>';
  const c = CM.culto;
  let h = '<div class="chamada" style="margin:0 0 12px;flex-wrap:wrap"><div><div style="font-weight:700">ChurchManager: ' +
    (c ? esc(c.nome || 'culto') + ' · ' + esc((c.data || '').split('-').reverse().join('/')) + (c.inicio ? ' ' + esc(c.inicio) : '') : (CM.sem_culto ? 'nenhum culto marcado' : 'sem dados')) +
    '</div><div class="nota">' + (CM.fixo ? 'culto escolhido (id ' + esc(CM.fixo) + ')' : 'próximo culto') + ' · ' + CM.musicas + ' músicas' +
    (CM.erro ? ' · <span style="color:var(--ambar)">' + esc(CM.erro) + '</span>' : '') + '</div>' +
    (CM.pendente ? '<div class="aviso">Há uma atualização do ChurchManager esperando (o culto está em andamento).</div>' : '') + '</div>' +
    '<div class="linha-botoes">' + (CM.pendente ? '<button class="bt peq forte" data-cm="aplicar">Aplicar atualização</button>' : '') +
    '<button class="bt peq" data-cm="atualizar">Buscar agora</button><button class="bt peq" data-cm="escolher">Outro culto…</button>' +
    (CM.fixo ? '<button class="bt peq" data-cm="proximo">Voltar ao próximo</button>' : '') +
    '<button class="bt peq forte" data-cm="importar">Músicas para a lista</button></div></div>';
  return h;
}
document.addEventListener('click', async ev => {
  const b = ev.target.closest('[data-cm]'); if (!b) return;
  const corpo = {acao: b.dataset.cm};
  if (corpo.acao === 'escolher') {
    const lista = await api('/api/conteudo/churchmanager/cultos');
    const cultos = (lista.j && lista.j.cultos) || [];
    let id = null;
    if (cultos.length) {
      const texto = cultos.map((c, n) => (n + 1) + '. ' + c.date.split('-').reverse().join('/') + ' ' + (c.startTime || '') + ' · ' + c.name).join('\n');
      const n = prompt('Qual culto? (número)\n\n' + texto, '1');
      if (!n) return;
      id = (cultos[Number(n) - 1] || {}).id;
      if (!id) { ultima('Número fora da lista', false); return; }
    } else {
      id = prompt((lista.j && lista.j.erro ? lista.j.erro + '\n\n' : '') + 'Id do culto no ChurchManager (aparece no endereço do culto no painel do ChurchManager):');
      if (!id) return;
    }
    corpo.id = id.trim();
  }
  if (corpo.acao === 'importar') corpo.modo = (LISTA && LISTA.itens.length && confirm('Substituir a lista atual pelas músicas do culto?\n\nOK = substituir · Cancelar = acrescentar no fim')) ? 'substituir' : 'acrescentar';
  let r = await api('/api/conteudo/churchmanager', corpo);
  if (r.status === 409 && r.j.confirmar) {
    if (!(await perguntar('Confirmar?', r.j.erro, 'Confirmar'))) return;
    r = await api('/api/conteudo/churchmanager', Object.assign(corpo, {confirmado: true}));
  }
  if (r.status !== 200) { ultima(r.j.erro || 'não deu certo', false); return; }
  ultima(corpo.acao === 'importar' ? r.j.importadas + ' músicas na lista' + (r.j.faltam.length ? ' (sem letra no Holyrics: ' + r.j.faltam.join(', ') + ')' : '') : 'ChurchManager atualizado', true);
  carregarCM(); carregarLista();
});

function desenharLista() {
  const L = LISTA || {itens: []};
  let h = htmlCM() + '<div class="cab"><h2 class="titulo-area">Lista do culto · ' + L.itens.length + ' itens</h2>' +
    (L.itens.length ? '<button class="bt peq" id="limpar">Limpar lista</button>' : '') + '</div>';
  if (L.anterior) h += '<p class="nota">Antes da última projeção estava: <b>' + esc(L.anterior.titulo) + '</b> (o painel do operador tem "Voltar ao anterior").</p>';
  if (!L.itens.length) h += '<p class="vazio-ctx">A lista está vazia. Adicione pela busca ao lado, pelo Acervo ou importe imagens.</p>';
  h += '<ul class="lista">' + L.itens.map((it, n) => '<li class="item' + (L.atual === it.uid ? ' atual' : '') + '">' +
    '<span class="ord">' + (n + 1) + '</span><span class="det" style="width:84px">' + ROTULO[it.tipo] + '</span>' +
    '<span class="nome">' + esc(it.titulo) + (it.detalhe ? ' <small class="nota">' + esc(it.detalhe) + '</small>' : '') + '</span>' +
    '<button class="bt peq" data-mover="' + it.uid + '" data-para="' + (n - 1) + '"' + (n === 0 ? ' disabled' : '') + ' title="Subir">↑</button>' +
    '<button class="bt peq" data-mover="' + it.uid + '" data-para="' + (n + 1) + '"' + (n === L.itens.length - 1 ? ' disabled' : '') + ' title="Descer">↓</button>' +
    '<button class="bt peq" data-remover="' + it.uid + '" title="Tirar da lista">✕</button>' +
    '<button class="bt peq forte" data-projetar="' + it.uid + '">Projetar</button></li>').join('') + '</ul>';
  $('esq').innerHTML = h;
  if ($('limpar')) $('limpar').onclick = () => agir({tipo: 'lista_limpar', versao: L.versao});
  if (!$('dir').dataset.busca) desenharBuscaLateral();
}

$('esq').addEventListener('click', ev => {
  const b = ev.target.closest('button'); if (!b || !LISTA) return;
  if (b.dataset.mover) agir({tipo: 'lista_mover', uid: b.dataset.mover, para: Number(b.dataset.para), versao: LISTA.versao});
  else if (b.dataset.remover) agir({tipo: 'lista_remover', uid: b.dataset.remover, versao: LISTA.versao});
  else if (b.dataset.projetar) agir({tipo: 'lista_projetar', uid: b.dataset.projetar});
});

function desenharBuscaLateral() {
  $('dir').dataset.busca = '1';
  $('dir').innerHTML = '<h2 class="titulo-area">Adicionar à lista</h2>' +
    '<input class="campo" id="busca-l" placeholder="Música do acervo ou versículo (Jo 3:16)" autocomplete="off">' +
    '<div id="res-l" style="margin-top:8px"></div>';
  let t = null;
  $('busca-l').oninput = () => { clearTimeout(t); t = setTimeout(buscarLateral, 200); };
}

async function buscarLateral() {
  const q = $('busca-l').value.trim();
  if (q.length < 2) { $('res-l').innerHTML = ''; return; }
  const r = await api('/api/operador/busca?q=' + encodeURIComponent(q));
  if (r.status !== 200) return;
  let h = '<ul class="lista">';
  if (r.j.versiculo) h += '<li class="item"><span class="det" style="width:84px">Versículo</span><span class="nome">' + esc(r.j.versiculo.texto) +
    '</span><button class="bt peq forte" data-add="' + esc(JSON.stringify({tipo: 'versiculo', ref: r.j.versiculo.referencia, titulo: r.j.versiculo.texto})) + '">+ Lista</button></li>';
  h += (r.j.musicas || []).filter(m => m.holyrics_id).map(m => '<li class="item"><span class="det" style="width:84px">Música</span><span class="nome">' +
    esc(m.titulo) + (m.artista ? ' <small class="nota">' + esc(m.artista) + '</small>' : '') + '</span>' +
    '<button class="bt peq forte" data-add="' + esc(JSON.stringify({tipo: 'musica', ref: m.holyrics_id, titulo: m.titulo, origem: m.do_dia ? 'dia' : 'acervo'})) + '">+ Lista</button></li>').join('');
  $('res-l').innerHTML = h + '</ul>' + (r.j.aviso ? '<p class="aviso">' + esc(r.j.aviso) + '</p>' : '');
}

document.addEventListener('click', ev => {
  const b = ev.target.closest('[data-add]'); if (!b) return;
  agir({tipo: 'lista_adicionar', item: JSON.parse(b.dataset.add), versao: LISTA ? LISTA.versao : null});
});

// -- acervo -------------------------------------------------------------------
function desenharAcervo() {
  $('dir').dataset.busca = '';
  $('esq').innerHTML = '<div class="cab"><h2 class="titulo-area">Acervo do Holyrics</h2><button class="bt peq" id="recarregar">Recarregar</button></div>' +
    '<input class="campo" id="busca-a" placeholder="Título ou artista" autocomplete="off"><div id="res-a" style="margin-top:8px"></div>';
  $('dir').innerHTML = '<p class="vazio-ctx">Escolha uma música para ver a letra e os slides.</p>';
  let t = null;
  $('busca-a').oninput = () => { clearTimeout(t); t = setTimeout(() => buscarAcervo(false), 200); };
  $('recarregar').onclick = () => buscarAcervo(true);
  buscarAcervo(false);
}

async function buscarAcervo(recarregar) {
  const q = ($('busca-a') || {}).value || '';
  const r = await api('/api/conteudo/acervo?q=' + encodeURIComponent(q) + (recarregar ? '&recarregar=1' : ''));
  if (r.status !== 200) { $('res-a').innerHTML = '<p class="aviso falha">' + esc(r.j.erro) + '</p>'; return; }
  $('res-a').innerHTML = '<p class="nota">' + r.j.total + ' músicas' + (q ? ' encontradas' : ' no acervo') + '</p><ul class="lista">' +
    r.j.musicas.map(m => '<li class="item" style="cursor:pointer" data-ver="' + esc(m.id) + '"><span class="nome">' + esc(m.titulo) +
      (m.artista ? ' <small class="nota">' + esc(m.artista) + '</small>' : '') + '</span></li>').join('') + '</ul>';
}

$('esq').addEventListener('click', async ev => {
  const li = ev.target.closest('[data-ver]'); if (!li) return;
  const r = await api('/api/conteudo/musica/' + encodeURIComponent(li.dataset.ver));
  if (r.status !== 200) { ultima(r.j.erro, false); return; }
  acervoSel = r.j;
  const m = r.j;
  $('dir').innerHTML = '<div class="cab"><div><h2 style="font-size:18px">' + esc(m.titulo) + '</h2><span class="nota">' + esc(m.artista) + ' · ' + m.slides.length + ' slides</span></div>' +
    '<div class="linha-botoes"><button class="bt peq" data-add="' + esc(JSON.stringify({tipo: 'musica', ref: m.id, titulo: m.titulo, origem: 'acervo'})) + '">+ Lista</button>' +
    '<button class="bt peq" id="comparar-esta">Comparar com mapa novo</button></div></div>' +
    '<div class="slides-prev" style="margin-top:10px">' + m.slides.map(s => '<div class="slide-prev"><span class="pp">' + (s.indice + 1) + (s.parte ? ' · ' + esc(s.parte) : '') + '</span>' + esc(s.texto) + '</div>').join('') + '</div>';
  $('comparar-esta').onclick = () => { alvoAtualizar = {id: m.id, titulo: m.titulo}; aba = 'nova';
    document.querySelectorAll('#abas-c .aba').forEach(x => x.setAttribute('aria-selected', x.dataset.aba === 'nova')); desenhar(); };
});

// -- nova musica / mapa ---------------------------------------------------------
const TIPOS = [['intro', 'Intro'], ['verso', 'Verso'], ['pre_refrao', 'Pré-refrão'], ['refrao', 'Refrão'], ['ponte', 'Ponte'],
  ['instrumental', 'Instrumental'], ['final', 'Final'], ['tag', 'Tag'], ['outro', 'Outra']];

function desenharNova() {
  $('dir').dataset.busca = '';
  if (!mapa) {
    $('esq').innerHTML = '<h2 class="titulo-area">Mapa da música</h2>' +
      (alvoAtualizar ? '<p class="nota">Comparando com <b>' + esc(alvoAtualizar.titulo) + '</b> do acervo.</p>' : '') +
      '<label class="rot">Cole a letra ou o mapa (com Verso, Refrão, Ponte, 2x…)</label><textarea id="texto-mapa" class="grande" placeholder="Bondade de Deus - Isaias Saad\n\nVerso 1\nTe amo, Deus…\n\nRefrão\n…\n\nRefrão 2x"></textarea>' +
      '<div class="linha-botoes" style="margin-top:8px"><button class="bt forte" id="analisar">Organizar</button>' +
      '<label class="bt" style="display:inline-flex;align-items:center">PDF do mapa…<input type="file" id="pdf" accept="application/pdf" hidden></label>' +
      '<button class="bt" id="por-link">Link do Drive/Docs…</button></div>';
    $('dir').innerHTML = '<p class="vazio-ctx">A Ponte separa as partes, as repetições e sugere os slides. Você revisa antes de gravar. Nada vai ao Holyrics sem confirmar.</p>';
    $('analisar').onclick = async () => analisar({texto: $('texto-mapa').value});
    $('por-link').onclick = async () => {
      const url = prompt('Link do mapa no Google Drive (PDF) ou Google Docs, compartilhado com "qualquer pessoa com o link":');
      if (!url) return;
      const r = await api('/api/conteudo/link', {url: url.trim()});
      if (r.status !== 200) { ultima(r.j.erro, false); return; }
      if (r.j.aviso) ultima(r.j.aviso, false);
      receberAnalise(r.j);
    };
    $('pdf').onchange = async () => {
      const f = $('pdf').files[0]; if (!f) return;
      const fd = new FormData(); fd.append('arquivo', f);
      const r = await fetch('/api/conteudo/pdf', {method: 'POST', headers: {'X-Ponte-Operador': '1'}, body: fd});
      const j = await r.json();
      if (r.status !== 200) { ultima(j.erro, false); return; }
      if (j.aviso) ultima(j.aviso, false);
      receberAnalise(j);
    };
    return;
  }
  desenharEditor();
}

async function analisar(corpo) {
  const r = await api('/api/conteudo/mapa', corpo);
  if (r.status !== 200) { ultima(r.j.erro, false); return; }
  receberAnalise(r.j);
}

function receberAnalise(j) { analise = j; mapa = j.mapa; desenharEditor(); if (alvoAtualizar) comparar(alvoAtualizar.id); }

function desenharEditor() {
  const m = mapa;
  let h = '<div class="cab"><h2 class="titulo-area">Revisar</h2><button class="bt peq" id="recomecar">Começar de novo</button></div>' +
    '<div class="linha-campos"><div><label class="rot">Título</label><input class="campo" id="m-titulo" value="' + esc(m.titulo) + '"></div>' +
    '<div><label class="rot">Artista</label><input class="campo" id="m-artista" value="' + esc(m.artista) + '"></div>' +
    '<div><label class="rot">Tom</label><input class="campo" id="m-tom" value="' + esc(m.tom) + '"></div></div>' +
    '<label class="rot">Ordem (ids separados por espaço — repita para repetir)</label><input class="campo" id="m-ordem" value="' + esc(m.ordem.join(' ')) + '">';
  (m.avisos || []).forEach(a => { h += '<p class="aviso">' + esc(a) + '</p>'; });
  h += '<label class="rot">Partes</label>' + m.partes.map((p, n) => '<div class="parte"><div class="parte-cab">' +
    '<input value="' + esc(p.id) + '" data-pid="' + n + '" style="width:60px" title="id">' +
    '<select data-ptipo="' + n + '">' + TIPOS.map(([v, r]) => '<option value="' + v + '"' + (v === p.tipo ? ' selected' : '') + '>' + r + '</option>').join('') + '</select>' +
    '<input value="' + esc(p.nome) + '" data-pnome="' + n + '" style="flex:1"><button class="bt peq" data-prem="' + n + '">✕</button></div>' +
    '<textarea data-plinhas="' + n + '" rows="' + Math.max(3, p.linhas.length + 1) + '">' + esc(p.linhas.join('\n')) + '</textarea></div>').join('') +
    '<button class="bt peq" id="add-parte">+ Parte</button>';
  $('esq').innerHTML = h;
  $('recomecar').onclick = () => { mapa = analise = null; alvoAtualizar = null; desenharNova(); };
  $('add-parte').onclick = () => { lerEditor(); mapa.partes.push({id: 'x' + (mapa.partes.length + 1), tipo: 'outro', nome: 'Parte', linhas: []}); desenharEditor(); };
  $('esq').oninput = () => { clearTimeout(window._t); window._t = setTimeout(reanalisar, 500); };
  $('esq').onclick = ev => { const b = ev.target.closest('[data-prem]'); if (b) { lerEditor(); mapa.partes.splice(Number(b.dataset.prem), 1); reanalisar(); } };
  desenharLado();
}

function lerEditor() {
  if (!$('m-titulo')) return;
  mapa.titulo = $('m-titulo').value.trim(); mapa.artista = $('m-artista').value.trim(); mapa.tom = $('m-tom').value.trim();
  mapa.ordem = $('m-ordem').value.split(/[\s,]+/).filter(Boolean);
  mapa.partes = mapa.partes.map((p, n) => ({
    id: ($('esq').querySelector('[data-pid="' + n + '"]') || {}).value || p.id,
    tipo: ($('esq').querySelector('[data-ptipo="' + n + '"]') || {}).value || p.tipo,
    nome: ($('esq').querySelector('[data-pnome="' + n + '"]') || {}).value || p.nome,
    linhas: (($('esq').querySelector('[data-plinhas="' + n + '"]') || {}).value || '').split('\n').map(x => x.trimEnd()),
  }));
}

async function reanalisar() {
  lerEditor();
  const foco = document.activeElement && document.activeElement.dataset;
  const r = await api('/api/conteudo/mapa', {mapa});
  if (r.status !== 200) return;
  analise = r.j; mapa = r.j.mapa;
  desenharLado();
  if (foco && foco.prem !== undefined) desenharEditor();
}

function desenharLado() {
  const a = analise;
  let h = '<div class="cab"><h2 class="titulo-area">Slides sugeridos · ' + a.slides.length + '</h2></div>';
  a.problemas.forEach(p => { h += '<p class="aviso falha">' + esc(p) + '</p>'; });
  if (a.parecidas.length) {
    h += '<label class="rot">Já existe parecida no acervo?</label><ul class="lista">' + a.parecidas.map(p => '<li class="item' +
      (alvoAtualizar && alvoAtualizar.id === p.id ? ' atual' : '') + '"><span class="nome">' + esc(p.titulo) + '</span><span class="det">' + esc(p.motivo) + ' · ' +
      Math.round(p.nota * 100) + '%</span><button class="bt peq" data-comp="' + esc(p.id) + '" data-tit="' + esc(p.titulo) + '">Comparar</button></li>').join('') + '</ul>';
  }
  h += '<div id="comparacao"></div>';
  h += '<div class="slides-prev" style="margin-top:10px">' + a.slides.map((s, n) => '<div class="slide-prev"><span class="pp">' + (n + 1) + ' · ' + esc(s.nome) + '</span>' + esc(s.linhas.join('\n')) + '</div>').join('') + '</div>';
  const pode = !a.problemas.length;
  h += '<div class="chamada"><div class="nota">Gravar no acervo do Holyrics. Se o Holyrics não deixar, a Ponte entrega o texto pronto para colar.</div><div class="linha-botoes">' +
    '<button class="bt" id="copiar"' + '>Só copiar</button>' +
    '<button class="bt" id="guardar"' + (pode ? '' : ' disabled') + ' title="Fica em Preparadas para entrar no Holyrics depois">Guardar para depois</button>' +
    (alvoAtualizar ? '<button class="bt" id="atualizar"' + (pode ? '' : ' disabled') + '>Atualizar "' + esc(alvoAtualizar.titulo) + '"</button>' +
      '<button class="bt" id="versao"' + (pode ? '' : ' disabled') + '>Criar versão</button>' : '') +
    '<button class="bt forte" id="salvar-nova"' + (pode ? '' : ' disabled') + '>Salvar como nova</button></div></div>';
  $('dir').innerHTML = h;
  $('dir').onclick = ev => { const b = ev.target.closest('[data-comp]'); if (b) { alvoAtualizar = {id: b.dataset.comp, titulo: b.dataset.tit}; desenharLado(); comparar(b.dataset.comp); } };
  $('copiar').onclick = () => mostrarTexto({texto: a.texto, titulo: mapa.titulo, motivo: 'Cole numa música nova do Holyrics. Uma linha em branco separa os slides.'});
  if ($('salvar-nova')) $('salvar-nova').onclick = () => salvar('nova');
  if ($('guardar')) $('guardar').onclick = async () => {
    lerEditor();
    const r = await api('/api/conteudo/salvar', {mapa, modo: 'guardar', holyrics_id: alvoAtualizar ? alvoAtualizar.id : null});
    ultima(r.status === 200 ? 'Guardada em Preparadas: ' + r.j.titulo : (r.j.erro || 'não deu certo'), r.status === 200);
  };
  if ($('atualizar')) $('atualizar').onclick = () => salvar('atualizar');
  if ($('versao')) $('versao').onclick = () => salvar('versao');
}

async function comparar(id) {
  lerEditor();
  const r = await api('/api/conteudo/comparar', {holyrics_id: id, mapa});
  const el = $('comparacao'); if (!el) return;
  if (r.status !== 200) { el.innerHTML = '<p class="aviso falha">' + esc(r.j.erro) + '</p>'; return; }
  el.innerHTML = '<label class="rot">Comparado com o acervo: ' + esc(r.j.resumo) + '</label>' +
    r.j.mudancas.filter(m => m.tipo !== 'igual').slice(0, 40).map(m => '<div class="dif ' + m.tipo + '">' +
      (m.tipo === 'mudou' ? esc(m.antes) + '\n→ ' + esc(m.depois) : esc(m.depois || m.antes)) + '</div>').join('');
}

async function salvar(modo) {
  lerEditor();
  const textos = {nova: ['Gravar música nova?', '"' + mapa.titulo + '" entra no acervo do Holyrics.'],
    atualizar: ['Atualizar a música do acervo?', 'A letra de "' + (alvoAtualizar || {}).titulo + '" será trocada pela revisada. Confira a comparação antes.'],
    versao: ['Criar versão alternativa?', 'Uma música nova com o nome "' + mapa.titulo + ' (versão …)". A original fica como está.']};
  if (!(await perguntar(textos[modo][0], textos[modo][1], 'Gravar'))) return;
  const r = await api('/api/conteudo/salvar', {mapa, modo, holyrics_id: alvoAtualizar ? alvoAtualizar.id : null, confirmado: true});
  if (r.status !== 200) { ultima(r.j.erro, false); return; }
  if (r.j.assistido) mostrarTexto({texto: r.j.texto, titulo: r.j.titulo, motivo: r.j.motivo + '. ' + r.j.instrucao});
  else ultima('Gravada no Holyrics: ' + r.j.titulo, true);
}

function mostrarTexto(o) {
  $('txt-titulo').textContent = o.titulo || 'Pronto para o Holyrics';
  $('txt-motivo').textContent = o.motivo || '';
  $('txt-corpo').value = o.texto || '';
  $('dlg-texto').showModal();
}
$('txt-copiar').onclick = async () => {
  try { await navigator.clipboard.writeText($('txt-corpo').value); ultima('Texto copiado', true); }
  catch (e) { $('txt-corpo').select(); document.execCommand('copy'); ultima('Texto copiado', true); }
};

// -- preparadas: o caminho oficial ate o acervo sem Holyrics Plan --------------------
async function desenharPreparadas() {
  $('dir').dataset.busca = '';
  const r = await api('/api/conteudo/preparadas');
  const itens = r.status === 200 ? r.j.itens : [];
  const aguardando = itens.filter(i => i.estado === 'aguardando');
  $('esq').innerHTML = '<div class="cab"><h2 class="titulo-area">Preparadas · ' + aguardando.length + ' esperando o Holyrics</h2></div>' +
    (itens.length ? '<ul class="lista">' + itens.map(i => '<li class="item' + (i.estado === 'aguardando' ? '' : '" style="opacity:.55') + '"><span class="nome">' + esc(i.titulo) +
      (i.artista ? ' <small class="nota">' + esc(i.artista) + '</small>' : '') + ' <small class="nota">' + i.slides.length + ' slides · ' + esc(i.estado) + (i.substitui ? ' · atualiza uma existente' : '') + '</small></span>' +
      (i.estado === 'aguardando' ? '<button class="bt peq forte" data-prep-editor="' + i.id + '">Abrir no Holyrics</button><button class="bt peq" data-prep-copiar="' + i.id + '">Copiar</button>' +
        '<button class="bt peq" data-prep-estado="importada" data-id="' + i.id + '">Já entrou</button><button class="bt peq" data-prep-estado="descartada" data-id="' + i.id + '">Descartar</button>' : '') + '</li>').join('') + '</ul>'
      : '<p class="vazio-ctx">Nada preparado. Em "Nova / mapa", revise uma música e use "Guardar para depois".</p>');
  $('dir').innerHTML = '<h2 class="titulo-area">Três jeitos de pôr no Holyrics (sem assinatura)</h2>' +
    '<div class="grupo-checa" style="margin-top:8px">' +
    '<div class="checa neutro"><span class="ic"></span><div><div class="t">1. Abrir no editor do Holyrics</div><div class="d">O Holyrics abre a música preenchida; confira e salve lá. Precisa estar no PC da projeção.</div></div></div>' +
    '<div class="checa neutro"><span class="ic"></span><div><div class="t">2. Pesquisa do próprio Holyrics</div><div class="d">Instale uma vez o script de pesquisa web e procure as músicas preparadas pela pesquisa do Holyrics.</div></div><div><a class="bt peq" href="/holyrics/script.js">Baixar script</a></div></div>' +
    '<div class="checa neutro"><span class="ic"></span><div><div class="t">3. Arquivo de importação</div><div class="d">Um arquivo com todas as que estão esperando, para Músicas › Importar no Holyrics.</div></div><div><a class="bt peq" href="/api/conteudo/exportar-holyrics">Baixar arquivo</a></div></div>' +
    '</div><h2 class="titulo-area" style="margin-top:16px">Lista de músicas do Holyrics</h2>' +
    '<p class="nota">Deixa a lista de músicas aberta no Holyrics na mesma ordem das músicas da lista do culto.</p>' +
    '<button class="bt" id="sincronizar">Organizar a lista do Holyrics</button>' +
    '<p class="nota" style="margin-top:12px">Nada disto escreve no banco do Holyrics por fora: os termos de uso proíbem, e o formato não é documentado.</p>';
  $('sincronizar').onclick = async () => {
    let r2 = await api('/api/conteudo/sincronizar-holyrics', {});
    if (r2.status === 409 && r2.j.confirmar) {
      if (!(await perguntar('Organizar a lista do Holyrics?', r2.j.erro, 'Organizar'))) return;
      r2 = await api('/api/conteudo/sincronizar-holyrics', {confirmado: true});
    }
    ultima(r2.status === 200 ? r2.j.musicas + ' músicas na lista do Holyrics' : (r2.j.erro || 'não deu certo'), r2.status === 200);
  };
  window._PREP = itens;
}
document.addEventListener('click', async ev => {
  const ed = ev.target.closest('[data-prep-editor]');
  if (ed) { const r = await api('/api/conteudo/preparadas/editor', {id: ed.dataset.prepEditor}); ultima(r.status === 200 ? 'O Holyrics abriu o editor: confira e salve lá' : r.j.erro, r.status === 200); return; }
  const cp = ev.target.closest('[data-prep-copiar]');
  if (cp) { const i = (window._PREP || []).find(x => x.id === cp.dataset.prepCopiar); if (i) mostrarTexto({texto: i.texto, titulo: i.titulo, motivo: 'Cole numa música nova do Holyrics.'}); return; }
  const est = ev.target.closest('[data-prep-estado]');
  if (est) { await api('/api/conteudo/preparadas', {id: est.dataset.id, estado: est.dataset.prepEstado}); desenharPreparadas(); }
});

// -- midia ------------------------------------------------------------------------
function desenharMidia() {
  $('dir').dataset.busca = '';
  const c = (window.CAP || {}).conversores || {};
  $('esq').innerHTML = '<h2 class="titulo-area">Imagens e apresentações</h2>' +
    '<div class="soltar" id="soltar">Arraste aqui imagens, vídeos, áudios (MP3, WAV), PowerPoint (PPTX) ou PDF de apresentação<br><br>' +
    '<label class="bt forte" style="display:inline-flex;align-items:center">Escolher arquivos…<input type="file" id="arquivos" multiple hidden accept="image/*,video/*,audio/*,.pptx,.ppt,.odp,.pdf"></label></div>' +
    '<p class="nota" style="margin-top:10px">PowerPoint nunca é aberto no Holyrics: a Ponte converte em imagens antes e põe na lista do culto.</p>' +
    '<div id="enviando"></div><h2 class="titulo-area" style="margin-top:16px">Já importados</h2><div id="biblioteca"><p class="nota">Carregando…</p></div>';
  carregarBiblioteca();
  $('dir').innerHTML = '<h2 class="titulo-area">Conversores neste PC</h2><div class="grupo-checa" style="margin-top:8px">' +
    [['powerpoint', 'PowerPoint (Windows)'], ['libreoffice', 'LibreOffice'], ['pymupdf', 'PyMuPDF (PDF)'], ['pdftoppm', 'Poppler (PDF)'], ['ghostscript', 'Ghostscript (PDF)']]
      .map(([k, n]) => '<div class="checa ' + (c[k] ? 'ok' : 'neutro') + '"><span class="ic"></span><div class="t">' + n + '</div><div class="d">' + (c[k] ? 'disponível' : 'não encontrado') + '</div></div>').join('') + '</div>' +
    '<p class="nota" style="margin-top:8px">PowerPoint "disponível" só quer dizer que o Windows pode tentar; a conversão real ainda não foi testada no PC da igreja.</p>';
  const zona = $('soltar');
  zona.ondragover = ev => { ev.preventDefault(); zona.classList.add('sobre'); };
  zona.ondragleave = () => zona.classList.remove('sobre');
  zona.ondrop = ev => { ev.preventDefault(); zona.classList.remove('sobre'); enviar([...ev.dataTransfer.files]); };
  $('arquivos').onchange = () => enviar([...$('arquivos').files]);
}

async function carregarBiblioteca() {
  const r = await api('/api/conteudo/biblioteca');
  const el = $('biblioteca'); if (!el) return;
  if (r.status !== 200) { el.innerHTML = '<p class="aviso falha">' + esc(r.j.erro) + '</p>'; return; }
  el.innerHTML = r.j.itens.length ? '<ul class="lista">' + r.j.itens.map(it => '<li class="item"><span class="det" style="width:90px">' + (ROTULO[it.tipo] || it.tipo) +
    '</span><span class="nome">' + esc(it.titulo) + ' <small class="nota">' + esc(it.dia.split('-').reverse().join('/')) + (it.detalhe ? ' · ' + esc(it.detalhe) : '') + '</small></span>' +
    '<button class="bt peq forte" data-add="' + esc(JSON.stringify({tipo: it.tipo, ref: it.ref, titulo: it.titulo, detalhe: it.detalhe, origem: 'importado'})) + '">+ Lista</button></li>').join('') + '</ul>'
    : '<p class="vazio-ctx">Nada importado nos últimos dias.</p>';
}

async function enviar(arquivos) {
  for (const f of arquivos) {
    $('enviando').innerHTML = '<p class="nota">Importando ' + esc(f.name) + '…</p>';
    const fd = new FormData(); fd.append('arquivo', f);
    const r = await fetch('/api/conteudo/midia', {method: 'POST', headers: {'X-Ponte-Operador': '1'}, body: fd});
    const j = await r.json();
    if (r.status !== 200) ultima(f.name + ': ' + j.erro, false);
    else if (j.audio) ultima('Nos áudios (toca pela aba Mídia do operador): ' + j.item.titulo, true);
    else ultima('Na lista: ' + j.item.titulo, true);
  }
  $('enviando').innerHTML = '';
  carregarLista(); carregarBiblioteca();
}

capacidades();
carregarCM();
setInterval(carregarCM, 30000);
carregarLista();
desenhar();
setInterval(carregarLista, 4000);
