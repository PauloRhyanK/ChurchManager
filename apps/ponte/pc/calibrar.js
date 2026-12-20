// Calibracao assistida das cabecas moveis (/calibrar). Uma tarefa por tela.
//
// A tela so PEDE; quem mexe na luz e guarda o quadro de antes e o servidor
// (ponte/calibracao.py). Se esta aba fechar, travar ou perder a rede, o
// servidor devolve a cena sozinho em ~20 s. Nada de endereco DMX na frente:
// ele aparece so em "Avancado".
'use strict';

const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const HJ = {'Content-Type': 'application/json', 'X-Ponte-Operador': '1'};
const CORES_PAR = ['#5B8CFF', '#FF6B9A', '#2FD180', '#FFB224', '#A78BFA', '#38BDF8'];
const PASSOS = [['inicio', 'Antes de começar'], ['pares', '1 · Cabeças'], ['eixos', '2 · Sentido e faixa'], ['mira', '3 · Mirar nas marcas'],
  ['validar', '4 · Conferir'], ['guardar', '5 · Guardar']];

let C = null;                 // /api/calibracao
let passo = 'inicio';
let endSel = null;            // endereco em uso nos passos 1 e 2
let cabSel = null;            // cabeca em uso nos passos 3 e 4
let marcaSel = null;
let marcadas = new Set();     // cabecas tocadas no passo 1
let mesmoLado = true;
let passoMira = 2;
let avancado = false;
let seq = 0;

async function post(acao, corpo) {
  const r = await fetch('/api/calibracao/' + acao, {method: 'POST', headers: HJ, body: JSON.stringify(corpo || {})});
  let j = {}; try { j = await r.json(); } catch (e) { /* vazio */ }
  if (r.status >= 400) ultima(j.erro || 'não deu certo', false);
  return {status: r.status, j};
}
const idc = () => 't' + Date.now().toString(36) + (++seq);
function ultima(t, ok) { const el = $('ultima'); el.textContent = t || ''; el.className = 'ultima ' + (ok ? 'ok' : 'falha'); }
function perguntar(titulo, texto, sim) {
  return new Promise(resolve => {
    const d = $('dlg-confirmar');
    $('conf-titulo').textContent = titulo; $('conf-texto').textContent = texto || ''; $('conf-sim').textContent = sim || 'Confirmar';
    d.returnValue = ''; d.onclose = () => resolve(d.returnValue === 'sim'); d.showModal();
  });
}

const render = TemploRender.criar($('tela'), {vista: 'palco', rotulos: true, cadeiras: false,
  aoClicar(h) {
    if (!h || h.tipo !== 'aparelho') return;
    const e = (C.cabecas || []).find(c => c.id === h.id); if (!e) return;
    if (passo === 'pares') { alternarCabeca(h.id); return; }
    if (passo === 'mira' || passo === 'validar') { cabSel = h.id; desenhar(); }
  }});

async function carregar() {
  const r = await fetch('/api/calibracao', {cache: 'no-store'});
  C = await r.json();
  if (!r.ok) { $('faixa').textContent = C.erro || 'sem acesso'; $('faixa').hidden = false; return; }
  desenhar();
}

const ativa = () => C && C.sessao && C.sessao.ativa;
function parDe(cabeca) { return Object.entries(C.medicoes.pares || {}).find(([, p]) => (p.cabecas || []).includes(cabeca)); }
function enderecoDe(cabeca) { const p = parDe(cabeca); return p ? Number(p[0]) : null; }
function nomeCab(id) { return ((C.cabecas || []).find(c => c.id === id) || {}).nome || id; }
function letraDoEndereco(end) { const i = (C.enderecos || []).findIndex(e => e.endereco === Number(end)); return 'controle ' + String.fromCharCode(65 + Math.max(0, i)); }

// -- desenho do teto ------------------------------------------------------------------
function desenharTeto() {
  if (!C.modelo || !C.modelo.dimensoes) return;
  const E = {};
  const pares = Object.entries(C.medicoes.pares || {});
  pares.forEach(([end, p], i) => (p.cabecas || []).forEach(c => { E[c] = {cor: CORES_PAR[i % CORES_PAR.length], intensidade: 35}; }));
  if (ativa() && endSel != null && (passo === 'pares' || passo === 'eixos')) {
    const pos = C.sessao.posicoes[String(endSel)];
    (C.medicoes.pares[String(endSel)] || {cabecas: []}).cabecas.forEach(c => { E[c] = Object.assign({}, E[c], {pan: pos.pan, tilt: pos.tilt, intensidade: 60}); });
  }
  if (ativa() && cabSel && (passo === 'mira' || passo === 'validar')) {
    const end = enderecoDe(cabSel);
    if (end != null) {
      const pos = C.sessao.posicoes[String(end)];
      C.medicoes.pares[String(end)].cabecas.forEach(c => { E[c] = {cor: c === cabSel ? '#ffffff' : '#8C97AB', intensidade: c === cabSel ? 80 : 30, pan: pos.pan, tilt: pos.tilt}; });
    }
  }
  const sel = passo === 'pares' ? [...marcadas] : (cabSel ? [cabSel] : []);
  render.modelo(C.modelo).estado(E).selecao(sel).marcas(C.medicoes.marcas || []).desenhar();
  $('legenda-pares').innerHTML = pares.map(([end, p], i) => '<span style="color:' + CORES_PAR[i % CORES_PAR.length] + '">● ' + p.cabecas.map(nomeCab).join(' + ') + '</span>').join(' &nbsp; ');
}

// -- passos ----------------------------------------------------------------------------
function feito(id) {
  const m = C.medicoes;
  if (id === 'pares') return Object.keys(m.pares || {}).length >= (C.enderecos || []).length && (C.enderecos || []).length > 0;
  if (id === 'eixos') return Object.keys(m.voltas || {}).length > 0 || Object.keys(m.faixas || {}).length > 0;
  if (id === 'mira') return Object.values(m.pontos || {}).some(l => l.length >= 2);
  if (id === 'validar') return Object.values(m.validacoes || {}).some(l => l.length >= 2);
  return false;
}
function desenharPassos() {
  $('passos').innerHTML = PASSOS.map(([id, nome]) => '<button type="button" data-passo="' + id + '"' + (id === passo ? ' aria-current="step"' : '') + ' class="' + (feito(id) ? 'feito' : '') + '">' + nome + '</button>').join('');
}
$('passos').addEventListener('click', ev => { const b = ev.target.closest('[data-passo]'); if (b) { passo = b.dataset.passo; desenhar(); } });

function htmlSetas() {
  return '<div style="display:flex;gap:16px;align-items:center;flex-wrap:wrap"><div class="c-setas">' +
    '<span></span><button type="button" data-seta="0,-1" title="tilt − (↑)">▲</button><span></span>' +
    '<button type="button" data-seta="-1,0" title="pan − (←)">◀</button><span class="meio" style="display:grid;place-items:center">pan/tilt</span><button type="button" data-seta="1,0" title="pan + (→)">▶</button>' +
    '<span></span><button type="button" data-seta="0,1" title="tilt + (↓)">▼</button><span></span></div>' +
    '<div><div class="nota">Passo</div><div class="alternar">' + [1, 2, 5].map(n => '<button type="button" data-passo-mira="' + n + '" aria-checked="' + (passoMira === n) + '">' + n + '</button>').join('') + '</div>' +
    '<p class="nota" style="margin-top:6px">Setas do teclado também; Shift dobra. Espaço para.</p></div></div>';
}

function posTexto(end) {
  if (!ativa() || end == null) return '';
  const p = C.sessao.posicoes[String(end)];
  return p ? '<span class="c-pos">' + p.pan + ' / ' + p.tilt + '</span> <span class="nota">pan / tilt (cerca ' + C.sessao.cerca.pan.join('–') + ' e ' + C.sessao.cerca.tilt.join('–') + ')</span>' : '';
}

function htmlInicio() {
  const bloq = C.bloqueio;
  let h = '<h2>Antes de começar</h2>';
  if (ativa()) {
    return h + '<p class="grande">A calibração está aberta (' + esc(C.sessao.origem) + '). Siga para o passo 1.</p><div class="linha-botoes"><button type="button" class="bt forte" data-ir="pares">Ir para as cabeças</button></div>';
  }
  h += '<p class="grande">Durante a calibração a Ponte mexe <b>só no pan e no tilt</b> das cabeças, em passos pequenos, dentro de uma cerca estreita. Ao terminar, cancelar, perder contato ou passar de 20 minutos, ela devolve a cena de antes sozinha.</p>';
  if (bloq) h += '<div class="aviso-t">Agora não dá: ' + esc(bloq) + '.</div>';
  h += '<p class="nota">Acenda antes uma cena com o teto aceso (a calibração não acende nada, só mexe na direção).</p>';
  h += [['salao_vazio', 'O salão está vazio', 'ninguém no palco, na frente das cabeças nem perto da câmera'],
    ['emissor_unico', 'Só esta Ponte manda luz agora', 'a mesa Lumikit/SL3000 e o PC do som não estão mandando outra coisa. Em 29/11 o config passou para Art-Net direto (broadcast): confira se a luz chega e se há um emissor só'],
    ['fora_do_culto', 'Não é horário de culto', 'nada de ensaio ou transmissão acontecendo']]
    .map(([id, t, d]) => '<label class="c-check"><input type="checkbox" data-conf="' + id + '"><span><b>' + t + '</b><br><span class="nota">' + d + '</span></span></label>').join('');
  h += '<details' + (avancado ? ' open' : '') + ' id="avancado"><summary class="nota">Avançado: cerca de segurança</summary>' +
    '<p class="nota">Padrão: pan e tilt de 108 a 148 (±20 do centro). Os limites antigos (64–192) <b>não</b> são seguros: com ~100 unidades por volta passariam de uma volta. Alargue só para medir a volta, com o salão vazio.</p>' +
    '<div class="f2"><label>Pan mín–máx<input class="campo-t" id="cerca-pan" value="108-148"></label><label>Tilt mín–máx<input class="campo-t" id="cerca-tilt" value="108-148"></label></div>' +
    '<p class="nota">Endereços do config: ' + (C.enderecos || []).map(e => e.endereco).join(', ') + ' (pan +' + ((C.enderecos[0] || {}).pan) + ', tilt +' + ((C.enderecos[0] || {}).tilt) + ')</p></details>';
  h += '<div class="linha-botoes"><button type="button" class="bt forte grande" id="abrir"' + (bloq || !C.pode_mudar ? ' disabled' : '') + '>Abrir a calibração</button>' +
    (C.pode_mudar ? '' : '<span class="nota">Só no PC da projeção ou no celular do operador.</span>') + '</div>';
  return h;
}

function htmlPares() {
  let h = '<h2>Qual controle move quais cabeças</h2>';
  if (!ativa()) return h + '<p class="grande">Abra a calibração primeiro.</p><button type="button" class="bt" data-ir="inicio">Voltar</button>';
  const ends = C.enderecos || [];
  if (endSel == null) endSel = ends.length ? ends[0].endereco : null;
  h += '<p class="grande">Toque em <b>Balançar</b>: só as cabeças desse controle sobem e descem três vezes. Confira se foi a cabeça marcada; se não foi, toque na que mexeu (no desenho ou abaixo).</p>';
  h += '<div class="c-cabecas">' + ends.map(e => {
    const reg = C.medicoes.pares[String(e.endereco)];
    return '<button type="button" data-end="' + e.endereco + '" aria-pressed="' + (endSel === e.endereco) + '">' + letraDoEndereco(e.endereco).replace('controle ', '') +
      '<br><span class="nota" style="font-weight:400">' + (reg ? reg.cabecas.map(nomeCab).map(n => n.replace('Teto ', 'T')).join('+') : 'sem cabeça') + '</span></button>';
  }).join('') + '</div>';
  const usadas = new Set(Object.entries(C.medicoes.pares || {}).filter(([e]) => Number(e) !== endSel).flatMap(([, p]) => p.cabecas));
  h += '<div class="linha-botoes"><button type="button" class="bt forte" id="balancar"' + (C.sessao.ocupado ? ' disabled' : '') + '>Balançar o ' + letraDoEndereco(endSel) + '</button>' +
    '<span class="nota">' + (C.sessao.ocupado ? 'mexendo…' : '') + '</span></div>';
  h += '<div class="t-sub">Quais balançaram?</div><div class="c-cabecas">' + (C.cabecas || []).map(c => '<button type="button" data-cab="' + esc(c.id) + '" aria-pressed="' + marcadas.has(c.id) + '"' +
    (usadas.has(c.id) ? ' disabled title="já está em outro controle"' : '') + '>' + esc(c.nome.replace('Teto ', 'T')) + '</button>').join('') + '</div>';
  if (marcadas.size > 1) h += '<label class="c-check"><input type="checkbox" id="mesmo-lado"' + (mesmoLado ? ' checked' : '') + '><span>As duas andam para o <b>mesmo lado</b> <span class="nota">(desmarque se uma vai para a esquerda e a outra para a direita)</span></span></label>';
  h += '<div class="linha-botoes"><button type="button" class="bt forte" id="gravar-par"' + (marcadas.size ? '' : ' disabled') + '>Gravar: ' + letraDoEndereco(endSel) + ' = ' + ([...marcadas].map(nomeCab).join(' + ') || '…') + '</button>' +
    (C.medicoes.pares[String(endSel)] ? '<button type="button" class="bt" id="apagar-par">Desfazer este</button>' : '') + '</div>';
  if (avancado) h += '<p class="nota">Avançado: ' + letraDoEndereco(endSel) + ' = endereço DMX ' + endSel + '.</p>';
  return h;
}

function htmlEixos() {
  let h = '<h2>Para onde cada eixo anda, e até onde é seguro</h2>';
  if (!ativa()) return h + '<p class="grande">Abra a calibração primeiro.</p><button type="button" class="bt" data-ir="inicio">Voltar</button>';
  const ends = Object.keys(C.medicoes.pares || {}).map(Number);
  if (!ends.length) return h + '<p class="grande">Faça o passo 1 antes (as cabeças).</p>';
  if (!ends.includes(endSel)) endSel = ends[0];
  const nomes = (C.medicoes.pares[String(endSel)].cabecas || []).map(nomeCab).join(' + ');
  h += '<div class="c-cabecas">' + ends.map(e => '<button type="button" data-end="' + e + '" aria-pressed="' + (endSel === e) + '">' + C.medicoes.pares[String(e)].cabecas.map(nomeCab).map(n => n.replace('Teto ', 'T')).join('+') + '</button>').join('') + '</div>';
  h += '<p class="grande">Mexa <b>' + esc(nomes) + '</b> com as setas e anote o que você vê. Não force uma volta inteira: a cerca segura o movimento.</p>';
  h += '<div class="c-estado">' + posTexto(endSel) + '</div>' + htmlSetas();
  const v = (C.medicoes.voltas || {})[String(endSel)] || {}, f = (C.medicoes.faixas || {})[String(endSel)] || {};
  h += '<table class="c-tabela"><tr><th>Eixo</th><th>Quando aumenta, o facho…</th><th>Faixa útil</th><th>Volta</th></tr>' + ['pan', 'tilt'].map(eixo =>
    '<tr><td><b>' + eixo + '</b></td><td><div class="linha-botoes">' + (eixo === 'pan' ? [['1', 'vai à direita'], ['-1', 'vai à esquerda']] : [['1', 'vai para a plateia'], ['-1', 'vai para o fundo']])
      .map(([s, t]) => '<button type="button" class="bt peq' + (String((v[eixo] || {}).sentido) === s ? ' forte' : '') + '" data-sentido="' + eixo + '|' + s + '">' + t + '</button>').join('') + '</div></td>' +
    '<td><div class="linha-botoes"><button type="button" class="bt peq" data-faixa="' + eixo + '|lo">daqui para baixo, não</button><button type="button" class="bt peq" data-faixa="' + eixo + '|hi">daqui para cima, não</button></div>' +
    '<span class="nota">' + (f[eixo] ? f[eixo].faixa.join('–') : 'não marcada') + '</span></td>' +
    '<td><span class="nota">' + ((v[eixo] || {}).unidades ? (v[eixo].unidades + ' unidades') : ((v[eixo] || {}).sem_volta_ate ? 'não voltou até ' + v[eixo].sem_volta_ate : '—')) + '</span><br>' +
    '<button type="button" class="bt peq" data-volta="' + eixo + '" title="Use depois de ir de um lado da cerca ao outro">medir volta…</button></td></tr>').join('') + '</table>';
  h += '<p class="nota">“Faixa útil”: leve o facho até onde ele começa a pegar a câmera ou a primeira fila e toque no botão do lado certo. A faixa só restringe, nunca alarga.</p>';
  return h;
}

function htmlMira(validar) {
  let h = '<h2>' + (validar ? 'Conferir em outras marcas' : 'Mirar cada cabeça nas marcas do palco') + '</h2>';
  if (!ativa()) return h + '<p class="grande">Abra a calibração primeiro.</p><button type="button" class="bt" data-ir="inicio">Voltar</button>';
  const comPar = (C.cabecas || []).filter(c => enderecoDe(c.id) != null);
  if (!comPar.length) return h + '<p class="grande">Faça o passo 1 antes (as cabeças).</p>';
  if (!cabSel || !comPar.some(c => c.id === cabSel)) cabSel = comPar[0].id;
  const marcas = C.medicoes.marcas || [];
  const usados = new Set(((C.medicoes.pontos || {})[cabSel] || []).map(p => p.marca));
  h += '<p class="grande">' + (validar
    ? 'Escolha marcas que <b>não</b> foram usadas no passo 3. Mire, e grave onde o facho de fato caiu. A Ponte compara com o que o modelo previa.'
    : 'Escolha a cabeça e a marca. Mire com as setas até o facho <b>desta cabeça</b> cair na marca e grave. 4 a 6 marcas espalhadas, todas sem dar volta.') + '</p>';
  h += '<div class="c-cabecas">' + comPar.map(c => '<button type="button" data-cabsel="' + esc(c.id) + '" aria-pressed="' + (c.id === cabSel) + '">' + esc(c.nome.replace('Teto ', 'T')) +
    '<br><span class="nota" style="font-weight:400">' + (((validar ? C.medicoes.validacoes : C.medicoes.pontos) || {})[c.id] || []).length + ' pts</span></button>').join('') + '</div>';
  const par = C.medicoes.pares[String(enderecoDe(cabSel))];
  if (par && par.cabecas.length > 1) h += '<div class="aviso-par">' + par.cabecas.map(nomeCab).join(' + ') + ' se mexem juntas. Olhe só o facho de ' + esc(nomeCab(cabSel)) + '.</div>';
  h += '<div class="t-sub">Marca</div><div class="c-cabecas">' + marcas.map(m => '<button type="button" data-marca="' + esc(m.id) + '" aria-pressed="' + (m.id === marcaSel) + '"' +
    (validar && usados.has(m.id) ? ' disabled title="usada no ajuste"' : '') + '>' + esc(m.nome) + '<br><span class="nota" style="font-weight:400">' + m.x + ', ' + m.y + (m.medida ? ' ✓' : ' ~') + '</span></button>').join('') +
    '<button type="button" id="nova-marca">+ Marca</button></div>';
  h += '<p class="nota">✓ medida com trena · ~ estimada. Toque numa marca e depois em “Editar marca” para corrigir x e y (metros, x da esquerda olhando da plateia, y do fundo do palco).</p>';
  if (marcaSel) h += '<div class="linha-botoes"><button type="button" class="bt peq" id="editar-marca">Editar marca</button><button type="button" class="bt peq" id="ir-marca" title="Leva a cabeça para onde o modelo acha que está a marca">Aproximar pelo modelo</button></div>';
  h += '<div class="c-estado">' + posTexto(enderecoDe(cabSel)) + '</div>' + htmlSetas();
  h += '<div class="linha-botoes"><button type="button" class="bt forte grande" id="gravar-ponto"' + (marcaSel ? '' : ' disabled') + '>' + (validar ? 'O facho caiu aqui: gravar conferência' : 'O facho está na marca: gravar ponto') + '</button></div>';
  const lista = ((validar ? C.medicoes.validacoes : C.medicoes.pontos) || {})[cabSel] || [];
  if (lista.length) {
    h += '<table class="c-tabela"><tr><th>Marca</th><th>x, y</th><th>pan/tilt</th><th>origem</th><th></th></tr>' + lista.map((p, i) => '<tr><td>' + esc(p.marca) + '</td><td>' + p.x + ', ' + p.y + '</td><td>' + p.pan + ' / ' + p.tilt +
      '</td><td>' + esc(p.origem) + '</td><td><button type="button" class="bt peq" data-apagar-ponto="' + i + '">×</button></td></tr>').join('') + '</table>';
  }
  const cab = (C.cabecas || []).find(c => c.id === cabSel);
  (cab && cab.avisos || []).forEach(a => { h += '<div class="aviso-t">' + esc(a) + '</div>'; });
  return h;
}

function htmlGuardar() {
  let h = '<h2>Guardar no modelo do templo</h2><p class="grande">As medidas viram o endereço e a calibração de cada cabeça no <b>rascunho</b> do modelo. O modelo em uso só muda quando alguém ativar o rascunho na Mesa de luz.</p>';
  h += '<table class="c-tabela"><tr><th>Cabeça</th><th>Estado</th><th>Pontos</th><th>Conferência</th></tr>' + (C.cabecas || []).map(c => '<tr><td>' + esc(c.nome) + (c.posicao_estimada ? ' <span class="nota">(posição estimada)</span>' : '') +
    '</td><td><span class="conf conf-' + c.estado + '">' + c.estado + '</span></td><td>' + (((C.medicoes.pontos || {})[c.id] || []).length) + '</td><td>' + (((C.medicoes.validacoes || {})[c.id] || []).length) + '</td></tr>').join('') + '</table>';
  h += '<div class="t-sub">O que vai acontecer</div>' + ((C.previa || []).length ? '<ul>' + C.previa.map(r => '<li class="nota">' + esc(r) + '</li>').join('') + '</ul>' : '<p class="nota">Nada medido ainda.</p>');
  h += '<p class="nota">Estimado → simulado → medido → validado. Só <b>validado</b> (conferido em 2 marcas reais diferentes, dentro de 0,5 m) libera mira e movimento reais. Erro zero com poucos pontos não prova nada.</p>';
  h += '<div class="linha-botoes"><button type="button" class="bt forte" id="aplicar"' + (C.pode_mudar ? '' : ' disabled') + '>Levar ao rascunho</button>' +
    '<a class="bt" href="/api/calibracao/exportar">Baixar as medidas (JSON)</a><label class="bt">Importar medidas…<input type="file" id="importar" accept="application/json" hidden></label>' +
    '<button type="button" class="bt perigo" id="zerar">Apagar todas as medidas</button></div>';
  return h;
}

function desenharTarefa() {
  const f = {inicio: htmlInicio, pares: htmlPares, eixos: htmlEixos, mira: () => htmlMira(false), validar: () => htmlMira(true), guardar: htmlGuardar}[passo];
  const ativo = document.activeElement && document.activeElement.id;
  $('tarefa').innerHTML = f();
  if (ativo && $(ativo) && /cerca/.test(ativo)) $(ativo).focus();
}

function desenhar() {
  $('faixa-sim').hidden = C.origem !== 'simulado';
  const s = C.sessao || {};
  $('parar').hidden = !s.ativa; $('terminar').hidden = !s.ativa;
  $('sessao-nota').textContent = s.ativa ? 'aberta · ' + s.origem + ' · fecha sozinha em ' + Math.floor(s.resta_s / 60) + ' min' : (s.ultimo_motivo ? 'fechada: ' + s.ultimo_motivo : 'fechada');
  desenharPassos();
  desenharTarefa();
  desenharTeto();
}

// -- acoes -----------------------------------------------------------------------------
function alternarCabeca(id) {
  if (marcadas.has(id)) marcadas.delete(id); else marcadas.add(id);
  ladoDoModelo();
  desenhar();
}
// "Mesmo lado" comeca com o que ja se sabe: a medida gravada ou, sem ela, o
// modelo (o Par A e invertido). A pessoa confirma olhando a luz.
function ladoDoModelo() {
  const reg = C.medicoes.pares[String(endSel)];
  if (reg && [...marcadas].every(c => reg.cabecas.includes(c))) { mesmoLado = reg.mesmo_lado !== false; return; }
  mesmoLado = ![...marcadas].some(c => ((C.modelo.equipamentos || []).find(e => e.id === c) || {}).mesmo_lado_do_par === false);
}

async function mover(dp, dt) {
  const end = passo === 'mira' || passo === 'validar' ? enderecoDe(cabSel) : endSel;
  if (end == null || !ativa()) return;
  const r = await post('mover', {endereco: end, dpan: dp, dtilt: dt, id_comando: idc()});
  if (r.status === 200) { C.sessao = r.j; desenharTeto(); const el = $('tarefa').querySelector('.c-estado'); if (el) el.innerHTML = posTexto(end); }
  else await carregar();
}

$('tarefa').addEventListener('click', async ev => {
  const t = ev.target;
  const ir = t.closest('[data-ir]'); if (ir) { passo = ir.dataset.ir; desenhar(); return; }
  const seta = t.closest('[data-seta]');
  if (seta) { const [a, b] = seta.dataset.seta.split(',').map(Number); mover(a * passoMira, b * passoMira); return; }
  const pm = t.closest('[data-passo-mira]'); if (pm) { passoMira = Number(pm.dataset.passoMira); desenharTarefa(); return; }
  const be = t.closest('[data-end]'); if (be) { endSel = Number(be.dataset.end); marcadas = new Set((C.medicoes.pares[String(endSel)] || {}).cabecas || []); ladoDoModelo(); desenhar(); return; }
  const bc = t.closest('[data-cab]'); if (bc) { alternarCabeca(bc.dataset.cab); return; }
  const bs = t.closest('[data-cabsel]'); if (bs) { cabSel = bs.dataset.cabsel; desenhar(); return; }
  const bm = t.closest('[data-marca]'); if (bm) { marcaSel = bm.dataset.marca; desenhar(); return; }
  const id = t.id;
  if (id === 'abrir') {
    const confirmacoes = {};
    document.querySelectorAll('[data-conf]').forEach(c => { confirmacoes[c.dataset.conf] = c.checked; });
    const faixa = v => (v || '').split(/[-–, ]+/).map(Number).filter(n => !isNaN(n)).slice(0, 2);
    const cerca = {pan: faixa(($('cerca-pan') || {}).value), tilt: faixa(($('cerca-tilt') || {}).value)};
    const larga = ['pan', 'tilt'].some(e => cerca[e].length === 2 && Math.abs(cerca[e][1] - cerca[e][0]) > 40);
    if (larga && !(await perguntar('Cerca mais larga que o padrão', 'Com a volta ainda desconhecida, uma cerca larga pode fazer a cabeça passar de uma volta e mirar a câmera ou as pessoas. Só com o salão vazio.', 'Abrir assim'))) return;
    const r = await post('iniciar', {confirmacoes, cerca});
    if (r.status === 200) { ultima('Calibração aberta (' + r.j.origem + ')', true); passo = 'pares'; }
    await carregar(); return;
  }
  if (id === 'balancar') {
    const r = await post('balancar', {endereco: endSel, id_comando: idc()});
    if (r.status === 200) { C.sessao = r.j; desenhar(); setTimeout(carregar, 3200); }
    return;
  }
  if (id === 'gravar-par') {
    const r = await post('registrar', {tipo: 'par', medida: {endereco: endSel, cabecas: [...marcadas], mesmo_lado: mesmoLado}});
    if (r.status === 200) {
      ultima('Gravado: ' + letraDoEndereco(endSel) + ' = ' + [...marcadas].map(nomeCab).join(' + '), true);
      const prox = (C.enderecos || []).find(e => !r.j.medicoes.pares[String(e.endereco)]);
      if (prox) { endSel = prox.endereco; marcadas = new Set(); }
    }
    await carregar(); return;
  }
  if (id === 'apagar-par') { await post('registrar', {tipo: 'par', medida: {endereco: endSel, cabecas: []}}); marcadas = new Set(); await carregar(); return; }
  const sen = t.closest('[data-sentido]');
  if (sen) { const [eixo, s] = sen.dataset.sentido.split('|'); const v = ((C.medicoes.voltas || {})[String(endSel)] || {})[eixo] || {};
    await post('registrar', {tipo: 'volta', medida: Object.assign({}, v, {endereco: endSel, eixo, sentido: Number(s)})}); await carregar(); return; }
  const fx = t.closest('[data-faixa]');
  if (fx) {
    const [eixo, lado] = fx.dataset.faixa.split('|'), atual = C.sessao.posicoes[String(endSel)][eixo];
    const antes = (((C.medicoes.faixas || {})[String(endSel)] || {})[eixo] || {}).faixa || [0, 255];
    const faixa = lado === 'lo' ? [atual, antes[1]] : [antes[0], atual];
    await post('registrar', {tipo: 'faixa', medida: {endereco: endSel, eixo, faixa}}); await carregar(); return;
  }
  const vt = t.closest('[data-volta]');
  if (vt) {
    const eixo = vt.dataset.volta;
    const resp = prompt('Volta do ' + eixo + ': quantas unidades até o facho voltar ao MESMO lugar?\n\nSe não voltou dentro da cerca, escreva "não" e a Ponte anota até onde foi.', '');
    if (resp == null) return;
    const v = ((C.medicoes.voltas || {})[String(endSel)] || {})[eixo] || {};
    const medida = Object.assign({}, v, {endereco: endSel, eixo});
    if (/^n/i.test(resp.trim())) medida.sem_volta_ate = C.sessao.cerca[eixo][1]; else if (Number(resp) > 0) medida.unidades = Math.round(Number(resp)); else return;
    await post('registrar', {tipo: 'volta', medida}); await carregar(); return;
  }
  if (id === 'nova-marca' || id === 'editar-marca') {
    const m = id === 'editar-marca' ? (C.medicoes.marcas || []).find(x => x.id === marcaSel) : {id: 'm' + ((C.medicoes.marcas || []).length + 1), nome: 'Marca ' + ((C.medicoes.marcas || []).length + 1), x: 7, y: 2.5};
    const nome = prompt('Nome da marca:', m.nome); if (nome == null) return;
    const xy = prompt('x e y em metros (ex.: 7 2.5)\nx: da parede esquerda, olhando da plateia\ny: do fundo do palco para a plateia', m.x + ' ' + m.y); if (xy == null) return;
    const [x, y] = xy.split(/[\s;,]+/).map(Number);
    if (isNaN(x) || isNaN(y)) { ultima('x e y precisam ser números', false); return; }
    const medida = await perguntar('A marca foi medida com trena?', nome + ': x ' + x + ', y ' + y, 'Sim, medida');
    await post('registrar', {tipo: 'marca', medida: {id: m.id, nome, x, y, medida}});
    marcaSel = m.id; await carregar(); return;
  }
  if (id === 'ir-marca') {
    const m = (C.medicoes.marcas || []).find(x => x.id === marcaSel), end = enderecoDe(cabSel);
    const cab = (C.modelo.equipamentos || []).find(e => e.id === cabSel);
    if (!m || !cab || !cab.calibracao || cab.calibracao.modelo !== 'geometrico') { ultima('Sem calibração ainda: mire com as setas', false); return; }
    ultima('Aproximando pelo modelo (confira olhando a luz)', true);
    const cal = cab.calibracao, phi = Math.atan2(m.y - cab.y, m.x - cab.x) * 180 / Math.PI, th = Math.atan2(Math.hypot(m.x - cab.x, m.y - cab.y), cab.z) * 180 / Math.PI;
    await post('ir', {endereco: end, pan: Math.round(cal.pan.zero + cal.pan.por_grau * phi), tilt: Math.round(cal.tilt.zero + cal.tilt.por_grau * th), id_comando: idc()});
    setTimeout(carregar, 1500); return;
  }
  if (id === 'gravar-ponto') {
    const m = (C.medicoes.marcas || []).find(x => x.id === marcaSel);
    const r = await post('registrar', {tipo: passo === 'validar' ? 'validacao' : 'ponto', medida: {cabeca: cabSel, endereco: enderecoDe(cabSel), x: m.x, y: m.y, marca: m.id}});
    if (r.status === 200) ultima('Gravado: ' + nomeCab(cabSel) + ' em ' + m.nome, true);
    await carregar(); return;
  }
  const ap = t.closest('[data-apagar-ponto]');
  if (ap) { await post('registrar', {tipo: passo === 'validar' ? 'apagar_validacao' : 'apagar_ponto', medida: {cabeca: cabSel, indice: Number(ap.dataset.apagarPonto)}}); await carregar(); return; }
  if (id === 'aplicar') {
    if (!(await perguntar('Levar ao rascunho?', 'Endereços e calibrações entram no rascunho do modelo. O modelo em uso não muda até ativar.', 'Levar'))) return;
    const r = await post('aplicar_rascunho', {});
    if (r.status === 200) ultima('No rascunho: ' + r.j.relatorio.length + ' item(ns)' + (r.j.problemas.length ? ', ' + r.j.problemas.length + ' problema(s)' : ''), !r.j.problemas.length);
    await carregar(); return;
  }
  if (id === 'zerar') {
    if (!(await perguntar('Apagar todas as medidas?', 'Cabeças, voltas, faixas, pontos e marcas. Baixe o JSON antes se quiser guardar.', 'Apagar tudo'))) return;
    await post('registrar', {tipo: 'zerar', medida: {}}); await carregar();
  }
});
$('tarefa').addEventListener('change', async ev => {
  if (ev.target.id === 'mesmo-lado') mesmoLado = ev.target.checked;
  if (ev.target.id === 'importar') {
    const f = ev.target.files[0]; if (!f) return;
    let dados; try { dados = JSON.parse(await f.text()); } catch (e) { ultima('Arquivo que não é JSON', false); return; }
    const r = await post('importar', {dados}); if (r.status === 200) ultima('Medidas importadas', true); await carregar();
  }
});
$('tarefa').addEventListener('toggle', ev => { if (ev.target.id === 'avancado') avancado = ev.target.open; }, true);

$('parar').onclick = async () => { const r = await post('parar'); if (r.status === 200) C.sessao = r.j; desenhar(); };
$('terminar').onclick = async () => {
  if (!(await perguntar('Terminar a calibração?', 'A Ponte devolve a cena de antes. As medidas gravadas ficam guardadas.', 'Terminar'))) return;
  await post('terminar', {motivo: 'terminada pela tela'}); ultima('Calibração fechada; cena de antes devolvida', true); passo = 'guardar'; await carregar();
};
document.addEventListener('keydown', ev => {
  if (ev.target.closest('input,textarea,select') || !ativa()) return;
  if (ev.key === ' ') { ev.preventDefault(); $('parar').click(); return; }
  const d = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]}[ev.key];
  if (d && ['pares', 'eixos', 'mira', 'validar'].includes(passo)) { ev.preventDefault(); const k = passoMira * (ev.shiftKey ? 2 : 1); mover(d[0] * k, d[1] * k); }
});

// Batimento: sem ele, o servidor fecha e devolve a cena em ~20 s.
setInterval(async () => {
  if (!ativa()) return;
  const r = await fetch('/api/calibracao/batimento', {method: 'POST', headers: HJ, body: '{}'}).catch(() => null);
  if (!r) { $('alertas').innerHTML = '<span class="alerta falha">Sem contato com a Ponte: se durar, ela devolve a cena sozinha</span>'; return; }
  const j = await r.json();
  $('alertas').innerHTML = '';
  if (!j.ativa) { ultima('A calibração fechou: ' + (j.ultimo_motivo || ''), false); await carregar(); return; }
  C.sessao = j;
  $('sessao-nota').textContent = 'aberta · ' + j.origem + ' · fecha sozinha em ' + Math.floor(j.resta_s / 60) + ' min';
}, 5000);
window.addEventListener('resize', () => C && desenharTeto());

carregar();
