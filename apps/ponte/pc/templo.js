// Mesa de luz sobre o modelo do templo (/templo).
//
// Camadas (LEIA-ME v0.2): MODELO (rascunho do templo) -> ESTADO VIRTUAL
// (cena de partida + o que a mesa pede) -> DESENHO (templo-render.js). Nada
// vai para as luzes por padrao. "Aplicar no palco" e um modo explicito,
// confirmado, com prazo, no PC da projecao ou aparelho de operador; mira e movimento reais so com
// calibracao validada (o servidor confere de novo).
//
// Aparelhos que dividem um controle (pares do teto) sao escolhidos e mexidos
// juntos: a tela nunca monta pedido contraditorio para o mesmo controle.
'use strict';

const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const HJ = {'Content-Type': 'application/json', 'X-Ponte-Operador': '1'};
const PALETA = [['branco', '#ffffff'], ['ambar', '#ffa000'], ['amarelo', '#ffdc00'], ['laranja', '#ff5a00'], ['vermelho', '#ff0000'],
  ['rosa', '#ff28a0'], ['roxo', '#8c00ff'], ['azul', '#0028ff'], ['ciano', '#00dcff'], ['verde', '#00ff28']];
const NOME_COR = Object.fromEntries(PALETA.map(([n, hx]) => [hx, n]));

let R = null;            // /api/templo
let M = null;            // rascunho em edicao
let modo = 'mesa';
let sel = new Set();     // ids de aparelho (sempre unidades inteiras)
let base = {cena: null, estado: {}};   // cena de partida, lida pelo modelo
let INT = {};            // intencoes por aparelho de referencia da unidade
let movPrevia = null;    // movimento tocando no desenho
let editMov = null;      // movimento em edicao
let selEq = null, selEl = null;        // editor do modelo
let salvarTimer = null;
const miniaturas = {};   // cache das cenas lidas
let aba = 'cena';        // 'cena' (cor e forca por grupo) | 'cabecas' (direcao, movimentos)
let GL = [];             // grupos de luz do config (/api/templo grupos_luz)
// Cena aberta: o que ela tinha (lidos, por grupo) e o que mudou aqui (aj).
// nome '' = cena nova, do zero; null = nenhuma aberta.
let CE = {nome: null, lidos: {}, aj: {}, movimento: '', intOrig: '{}', beam: null, beamOrig: 'null'};

async function post(url, corpo) {
  const r = await fetch(url, {method: 'POST', headers: HJ, body: JSON.stringify(corpo || {})});
  let j = {}; try { j = await r.json(); } catch (e) { /* vazio */ }
  return {status: r.status, j};
}
function ultima(t, ok) { const el = $('ultima'); el.textContent = t || ''; el.className = 'ultima ' + (ok ? 'ok' : 'falha'); }
function perguntar(titulo, texto, sim) {
  return new Promise(resolve => {
    const d = $('dlg-confirmar');
    $('conf-titulo').textContent = titulo; $('conf-texto').textContent = texto || ''; $('conf-sim').textContent = sim || 'Confirmar';
    d.returnValue = ''; d.onclose = () => resolve(d.returnValue === 'sim'); d.showModal();
  });
}

// -- desenho ---------------------------------------------------------------------------
const render = TemploRender.criar($('tela'), {
  vista: 'palco',
  aposDesenhar: (ctx, _R, proj) => desenharBeam(ctx, proj),
  aoClicar(h, somar) {
    if (modo === 'mesa' && editMov && editMov.pegarCentro && h && h.tipo === 'chao') {
      editMov.centro = arred(h.ponto); editMov.pegarCentro = false; desenharTudo(); return;
    }
    if (modo === 'mesa' && editMov && editMov.tipo === 'percurso' && editMov.gravando && h && h.tipo === 'chao') {
      editMov.pontos.push(arred(h.ponto)); desenharTudo(); return;
    }
    if (h && h.tipo === 'aparelho') {
      if (modo === 'modelo') { selEq = h.id; selEl = null; sel = new Set([h.id]); desenharTudo(); return; }
      escolher(h.id, somar); return;
    }
    if (modo === 'mesa' && h && h.tipo === 'chao' && moveisDaSelecao().length && miraAtiva && aba === 'cabecas') { mirar(h.ponto, true); return; }
    if (!h && !somar) { sel.clear(); desenharTudo(); }
  },
  aoMirar(id, ponto, fim) { if (modo === 'mesa') mirar(ponto, fim, id); },
  aoMoverAparelho(id, ponto, fim) {
    if (modo !== 'modelo' || !R.pode_mudar) return;
    const e = M.equipamentos.find(x => x.id === id); if (!e) return;
    e.x = arred1(Math.max(0, Math.min(M.dimensoes.largura, ponto.x))); e.y = arred1(Math.max(0, Math.min(M.dimensoes.profundidade, ponto.y)));
    selEq = id;
    if (fim) { salvarRascunho(); desenharPainel(); }
    redesenhar();
  },
});
let miraAtiva = true;   // tocar no chao mira as cabecas escolhidas (aba Cabecas)
const arred1 = v => Math.round(v * 10) / 10;
const arred = p => ({x: arred1(p.x), y: arred1(p.y)});

function papel(e) { return TemploRender.papelDe(M, e); }
function equip(id) { return (M.equipamentos || []).find(e => e.id === id); }
function tipoDe(e) { return (M.tipos_de_equipamento || []).find(t => t.id === e.tipo) || {}; }
function controlaveis(e) { return new Set(tipoDe(e).capacidades || []); }
function estadoCal(e) { const c = e.calibracao; if (!c) return 'estimado'; return c.estado || (c.pan ? 'medido' : 'estimado'); }

// Estado virtual = cena de partida + intencoes (mesmas regras de luz_virtual.py).
function estadoVirtual(t) {
  const E = {};
  const B = estadoBase();
  (M.equipamentos || []).forEach(e => { E[e.id] = Object.assign({}, B[e.id] || {}); });
  const unid = TemploRender.unidades(M);
  Object.entries(INT).forEach(([ref, quer]) => {
    const r = equip(ref); if (!r) return;
    const ids = unid[TemploRender.unidadeDe(r)] || [ref];
    ids.forEach(id => {
      const e = equip(id), s = E[id] = Object.assign({}, E[id]);
      delete s.desconhecido;
      if (quer.cor != null) s.cor = quer.cor;
      if (quer.intensidade != null) s.intensidade = quer.intensidade;
      const move = controlaveis(e).has('pan_tilt') && !e.fixo;
      if (!move) return;
      if (quer.pan != null || quer.tilt != null) { delete s.alvo; if (quer.pan != null) s.pan = quer.pan; if (quer.tilt != null) s.tilt = quer.tilt; }
      if (quer.alvo) {
        if (id === ref) { s.alvo = {x: quer.alvo.x, y: quer.alvo.y}; s.referencia = true; }
        else {
          const dx = quer.alvo.x - r.x, dy = quer.alvo.y - r.y, espelho = e.mesmo_lado_do_par === false;
          s.alvo = {x: +e.x + (espelho ? -dx : dx), y: +e.y + dy}; s.referencia = false;
        }
      }
    });
  });
  // movimento em previa: o alvo anda no tempo
  if (movPrevia && t != null) {
    const alvos = membrosDosAlvos(movPrevia.alvos || []);
    const refs = [...new Set(alvos.map(id => (unid[TemploRender.unidadeDe(equip(id))] || [id])[0]))];
    refs.forEach((ref, i) => {
      const r = equip(ref), p = TemploRender.pontoDoMovimento(movPrevia, t, i);
      (unid[TemploRender.unidadeDe(r)] || [ref]).forEach(id => {
        const e = equip(id); if (!controlaveis(e).has('pan_tilt') || e.fixo) return;
        const s = E[id] = Object.assign({}, E[id]);
        if (s.intensidade == null && !s.cor) { s.intensidade = 80; s.cor = '#ffffff'; }
        const dx = p.x - r.x, dy = p.y - r.y, espelho = e.mesmo_lado_do_par === false;
        s.alvo = id === ref ? p : {x: +e.x + (espelho ? -dx : dx), y: +e.y + dy};
      });
    });
  }
  return E;
}

// O que a cena acende, pelo modelo (aparelhos com endereco) e, onde o modelo
// ainda nao sabe, pela cor do GRUPO do config que tem o mesmo id de um grupo do
// modelo: o grupo inteiro e pintado igual, sem dizer qual refletor e qual.
// `id` e um grupo ("teto") ou uma luz ("T3"). A luz herda o que o grupo mudou.
const glDe = id => GL.find(g => g.id === id || (g.luzes || []).some(l => l.id === id));
function visto(id) {
  const gl = glDe(id);
  return Object.assign({cor: null, intensidade: 0}, CE.lidos[id], gl && gl.id !== id ? CE.aj[gl.id] : null, CE.aj[id]);
}
const acesa = (gl, v) => v.intensidade > 0 && !!(v.cor || !gl.cor);
function aparelhoDa(luz) {
  const v = (M.vinculos || []).find(x => x.adaptador === 'dmx' && x.endereco === luz.base);
  return v && (M.equipamentos || []).find(e => e.vinculo === v.id);
}
const alvoDoGrupo = {};          // {grupo: luz escolhida no cartao}; sem nada = todas
function estadoBase() {
  const E = {};
  Object.entries(base.estado || {}).forEach(([id, s]) => { E[id] = Object.assign({}, s); });
  GL.forEach(gl => {
    const pintar = (id, v) => {
      const s = Object.assign({}, E[id]); delete s.desconhecido; delete s.cor;
      E[id] = Object.assign(s, acesa(gl, v) ? {cor: v.cor || '#fff4e0', intensidade: v.intensidade} : {intensidade: 0});
    };
    (gl.luzes || []).forEach(l => {
      const e = aparelhoDa(l);
      if (e && (CE.aj[gl.id] || CE.aj[l.id] || !E[e.id] || E[e.id].desconhecido)) pintar(e.id, visto(l.id));
    });
    const g = gl.no_modelo && (M.grupos || []).find(x => x.id === gl.no_modelo); if (!g) return;
    (g.membros || []).forEach(id => { if (!E[id] || E[id].desconhecido) pintar(id, visto(gl.id)); });
  });
  return E;
}
function sujo() { return Object.keys(CE.aj).length > 0 || JSON.stringify(CE.beam || null) !== CE.beamOrig || JSON.stringify(INT) !== CE.intOrig; }

function membrosDosAlvos(alvos) {
  const ids = new Set();
  alvos.forEach(a => {
    const g = (M.grupos || []).find(x => x.id === a);
    (g ? g.membros || [] : [a]).forEach(i => { if (equip(i)) ids.add(i); });
  });
  return [...ids];
}

function redesenhar() {
  render.modelo(M).estado(estadoVirtual(movPrevia ? performance.now() / 1000 : null)).selecao([...sel]);
  if (render.marcasDoPalco) render.marcasDoPalco((R && R.marcas_palco) || {});
  if (render.luzesDoTemplo) render.luzesDoTemplo(luzesTemplo);
  render.movimentos((M.movimentos || []).map(mv => Object.assign({}, mv, {selecionado: editMov && editMov.id === mv.id}))
    .concat(editMov && !(M.movimentos || []).some(m => m.id === editMov.id) ? [Object.assign({}, editMov, {selecionado: true})] : []));
  render.desenhar();
}
let animando = false;
function animar() {
  if (animando) return;
  animando = true;
  const passo = () => { if (!movPrevia) { animando = false; redesenhar(); return; } redesenhar(); requestAnimationFrame(passo); };
  requestAnimationFrame(passo);
}

// -- carregar --------------------------------------------------------------------------
async function carregar() {
  const r = await fetch('/api/templo', {cache: 'no-store'});
  const j = await r.json();
  if (!r.ok) { $('faixa').textContent = j.erro || 'sem acesso'; $('faixa').hidden = false; return; }
  R = j; M = R.rascunho; GL = R.grupos_luz || [];
  M.movimentos = M.movimentos || [];
  const noAr = R.virtual && R.virtual.cena;
  if (CE.nome === null && noAr && (R.cenas_luz || []).includes(noAr)) await abrirCena(noAr, true);
  desenharTudo();
  desenharCenas();
  abrirPeloEndereco();
}

// /templo#modelo:<equipamento> (vem do /aparelhos): abre o modo Modelo com o
// aparelho escolhido. Equipamento que nao existe no desenho: nao faz nada.
function abrirPeloEndereco() {
  const m = /^#modelo:(.+)$/.exec(location.hash || '');
  if (!m) return;
  let id;
  try { id = decodeURIComponent(m[1]); } catch (e) { return; }
  if (!(M.equipamentos || []).some(e => e.id === id)) return;
  const b = document.querySelector('[data-modo="modelo"]');
  if (b && modo !== 'modelo') b.click();
  selEq = id; selEl = null; sel = new Set([id]); desenharTudo();
}

async function lerCena(nome) {
  if (miniaturas[nome]) return miniaturas[nome];
  const r = await fetch('/api/templo/cena/' + encodeURIComponent(nome), {cache: 'no-store'});
  if (!r.ok) return null;
  miniaturas[nome] = await r.json();
  return miniaturas[nome];
}

// Abre uma cena salva para ver e editar ('' = cena nova, tudo apagado).
async function abrirCena(nome, quieto) {
  if (!quieto && sujo() && !(await perguntar('Abrir outra cena?', 'As mudanças em “' + (CE.nome || 'cena nova') + '” ainda não foram salvas e se perdem.', 'Abrir sem salvar'))) return false;
  const c = nome ? await lerCena(nome) : null;
  if (nome && !c) { ultima('Não consegui ler a cena “' + nome + '”', false); return false; }
  base = {cena: nome, estado: c ? c.estado : {}};
  INT = c && c.intencoes ? JSON.parse(JSON.stringify(c.intencoes)) : {};
  CE = {nome, lidos: {}, aj: {}, movimento: (c && c.movimento) || '', intOrig: JSON.stringify(INT),
    beam: (c && c.beam) || null, beamOrig: JSON.stringify((c && c.beam) || null)};
  ((c && c.grupos) || []).forEach(gl => [gl].concat(gl.luzes || []).forEach(x => { CE.lidos[x.id] = {cor: x.cor, intensidade: x.intensidade}; }));
  if (!quieto) { desenharTudo(); desenharCenas(); }
  agendarAoVivo();
  return true;
}

// -- cenas (esquerda) --------------------------------------------------------------------
function bolinhas(grupos) {
  const acesos = (grupos || []).filter(g => g.intensidade > 0 && g.cor);
  return acesos.length ? acesos.map(g => '<i class="bola" title="' + esc(g.nome) + '" style="background:' + esc(g.cor) + '"></i>').join('')
    : '<span class="nota">apagada</span>';
}
function desenharCenas() {
  const cenas = R.cenas_luz || [];
  $('cenas').innerHTML = cenas.map(n => {
    const aberta = n === CE.nome, c = miniaturas[n];
    return '<li><button type="button" class="t-cena" data-cena="' + esc(n) + '" aria-current="' + (aberta ? 'true' : 'false') + '">' +
      '<span class="nm">' + esc(n) + (aberta && sujo() ? ' <b class="mudou" title="mudou, não salvo">●</b>' : '') + '</span>' +
      (R.virtual && R.virtual.cena === n ? '<span class="no-ar">NO AR</span>' : '') +
      '<span class="cores">' + (c ? bolinhas(c.grupos) : '') + '</span></button></li>';
  }).join('') + '<li><button type="button" class="t-cena nova" id="cena-nova" aria-current="' + (CE.nome === '') + '">+ Nova cena</button></li>';
  cenas.forEach(async n => {
    if (miniaturas[n]) return;
    const c = await lerCena(n);
    const alvo = $('cenas').querySelector('[data-cena="' + CSS.escape(n) + '"] .cores');
    if (alvo && c) alvo.innerHTML = bolinhas(c.grupos);
  });
}
$('cenas').addEventListener('click', ev => {
  const b = ev.target.closest('[data-cena]');
  if (b) { if (b.dataset.cena !== CE.nome) abrirCena(b.dataset.cena); return; }
  if (ev.target.closest('#cena-nova') && CE.nome !== '') abrirCena('');
});

// -- escolher luzes (aba Cabecas moveis, e toque no desenho) -------------------------------
function escolher(id, somar) {
  const unid = TemploRender.companheiros(M, id);
  const ja = unid.every(i => sel.has(i));
  if (!somar) sel = new Set();
  unid.forEach(i => (ja && somar) ? sel.delete(i) : sel.add(i));
  if (modo === 'modelo') selEq = id;
  if (modo === 'mesa' && aba === 'cena') {
    // na aba Cena, tocar numa luz leva ao cartao do grupo dela
    const gl = GL.find(x => x.no_modelo && ((M.grupos || []).find(g => g.id === x.no_modelo) || {membros: []}).membros.includes(id));
    if (gl) {
      const luz = !somar && (gl.luzes || []).find(l => (aparelhoDa(l) || {}).id === id);
      alvoDoGrupo[gl.id] = luz && sel.has(id) ? luz.id : '';
    }
    if (!gl && moveisDaSelecao().length) aba = 'cabecas';
    desenharTudo();
    if (gl) { const card = $('painel').querySelector('[data-gl="' + CSS.escape(gl.id) + '"]'); if (card) { card.scrollIntoView({block: 'nearest'}); card.classList.add('foco'); } }
    return;
  }
  desenharTudo();
}
function escolherGrupo(gid) {
  const g = (M.grupos || []).find(x => x.id === gid); if (!g) return;
  const ids = new Set();
  (g.membros || []).forEach(m => TemploRender.companheiros(M, m).forEach(i => ids.add(i)));
  const todos = [...ids].every(i => sel.has(i)) && ids.size === sel.size;
  sel = todos ? new Set() : ids;
  desenharTudo();
}
function gruposMoveis() {
  return (M.grupos || []).filter(g => (g.membros || []).some(id => { const e = equip(id); return e && controlaveis(e).has('pan_tilt') && !e.fixo; }));
}

// -- ajustes (direita, modo mesa) ---------------------------------------------------------
function refsDaSelecao() {
  // um aparelho de referencia por unidade de controle
  const unid = TemploRender.unidades(M), vistos = new Set(), refs = [];
  [...sel].forEach(id => {
    const e = equip(id); if (!e) return;
    const u = TemploRender.unidadeDe(e);
    if (vistos.has(u)) return; vistos.add(u);
    const lista = unid[u];
    refs.push(lista.find(i => INT[i]) || lista[0]);
  });
  return refs;
}
function moveisDaSelecao() { return refsDaSelecao().filter(id => { const e = equip(id); return controlaveis(e).has('pan_tilt') && !e.fixo; }); }

function mudar(campos) {
  refsDaSelecao().forEach(ref => {
    const atual = Object.assign({}, INT[ref]);
    Object.entries(campos).forEach(([k, v]) => { if (v === null) delete atual[k]; else atual[k] = v; });
    if (Object.keys(atual).length) INT[ref] = atual; else delete INT[ref];
  });
  redesenhar(); desenharPainel();
  if (R.estudio && R.estudio.real) mandarReal();
}
function mirar(ponto, fim, id) {
  const refs = id ? [refDoAparelho(id)] : moveisDaSelecao();
  refs.forEach(ref => { INT[ref] = Object.assign({}, INT[ref], {alvo: arred(ponto)}); delete INT[ref].pan; delete INT[ref].tilt; });
  // o aparelho arrastado vira a referencia do par
  if (id) {
    const ref = refDoAparelho(id);
    if (ref !== id) { INT[id] = INT[ref]; delete INT[ref]; }
  }
  redesenhar();
  if (fim) { desenharPainel(); if (R.estudio && R.estudio.real) mandarReal(); }
}
function refDoAparelho(id) {
  const lista = TemploRender.companheiros(M, id);
  return lista.find(i => INT[i]) || id;
}

function desenharPainelMesa() {
  const titulo = CE.nome === null ? 'Nenhuma cena aberta' : (CE.nome || 'Cena nova');
  let h = '<div class="t-cab-cena"><h3>' + esc(titulo) + '</h3>' + (CE.nome !== null ? '<span class="t-estado' + (sujo() ? ' mudou' : '') + '">' + (sujo() ? 'mudou, não salvo' : 'sem mudanças') + '</span>' : '') + '</div>';
  if (CE.nome === null) {
    $('painel').innerHTML = h + '<p class="t-vazio">Escolha uma cena à esquerda para ver como ela fica e ajustar, ou comece uma <button type="button" class="bt peq" id="vazio-nova">Nova cena</button>.</p>';
    return;
  }
  h += htmlAoVivo();
  h += '<div class="alternar t-abas" role="tablist" aria-label="O que ajustar">' +
    '<button type="button" role="tab" data-aba="cena" aria-selected="' + (aba === 'cena') + '">Cor e força</button>' +
    '<button type="button" role="tab" data-aba="cabecas" aria-selected="' + (aba === 'cabecas') + '">Cabeças móveis</button></div>';
  h += '<div class="t-abas-corpo">' + (aba === 'cena' ? htmlBeam() + htmlGrupos() : htmlCabecas()) + '</div>';
  h += htmlRodapeCena();
  $('painel').innerHTML = h;
}

function htmlGrupos() {
  if (!GL.length) return '<p class="nota">O config desta ponte não tem grupos de luz (grupos_de_luz).</p>';
  return '<div class="linha-botoes t-apagar-tudo"><button type="button" class="bt peq" id="cena-apagar-tudo" title="Todas as luzes e o beam desta cena em 0">Apagar todas as luzes</button></div>' + GL.map(gl => {
    const alvo = alvoDoGrupo[gl.id] || gl.id, v = visto(alvo), luzes = gl.luzes || [];
    const cor = (v.cor || '').toLowerCase(), nome = alvo === gl.id ? gl.nome : alvo;
    const bola = id => { const x = visto(id), on = acesa(gl, x); return '<span class="bola' + (on ? '' : ' apagada') + '" data-bola="' + esc(id) + '" style="background:' + (on ? esc(x.cor || '#fff4e0') : 'transparent') + '"></span>'; };
    const chip = (id, texto) => '<button type="button" class="chip" data-luz="' + esc(id) + '" data-do-grupo="' + esc(gl.id) + '" aria-pressed="' + (alvo === (id || gl.id)) + '">' + (id ? bola(id) : '') + esc(texto) + '</button>';
    return '<section class="t-grupo" data-gl="' + esc(gl.id) + '"><div class="t-grupo-cab">' + (luzes.length > 1 ? '' : bola(gl.id)) +
      '<strong>' + esc(gl.nome) + '</strong><span class="nota">' + (gl.no_modelo ? '' : 'fora do desenho') + '</span>' +
      (v.intensidade > 0 ? '<button type="button" class="bt peq" data-apagar-g="' + esc(alvo) + '" title="Força em 0">Apagar</button>'
        : '<button type="button" class="bt peq" data-acender-g="' + esc(alvo) + '" title="Força em 100%">Acender</button>') +
      (CE.aj[gl.id] || luzes.some(l => CE.aj[l.id]) ? '<button type="button" class="bt peq t-volta" data-voltar="' + esc(gl.id) + '" title="Voltar ao que a cena tinha">Desfazer</button>' : '') + '</div>' +
      (luzes.length > 1 ? '<div class="t-luzes" role="group" aria-label="Luzes de ' + esc(gl.nome) + '">' + chip('', 'Todas') + luzes.map(l => chip(l.id, l.id)).join('') + '</div>' : '') +
      (gl.cor ? '<div class="paleta" role="group" aria-label="Cor de ' + esc(nome) + '">' + PALETA.map(([n, hx]) => '<button type="button" data-g="' + esc(alvo) + '" data-cor="' + hx + '" aria-label="' + n + '" title="' + n + '" aria-pressed="' + (cor === hx) + '" style="background:' + hx + '"></button>').join('') +
        coresSalvas().map(c => '<button type="button" class="salva" data-g="' + esc(alvo) + '" data-cor="' + esc(c.hex) + '" aria-label="' + esc(c.nome || c.hex) + '" title="' + esc(c.nome || c.hex) + '" aria-pressed="' + (cor === c.hex) + '" style="background:' + esc(c.hex) + '"></button>').join('') +
        '<label class="outra" title="Outra cor"><span class="sr">Outra cor</span><input type="color" data-g-livre="' + esc(alvo) + '" value="' + esc(/^#[0-9a-f]{6}$/i.test(cor) ? cor : '#ffffff') + '"></label>' +
        (corNova(cor) ? '<button type="button" class="bt peq" data-salvar-cor="' + esc(cor) + '" title="Guardar esta cor na paleta">Salvar cor</button>' : '') + '</div>'
        : '<p class="nota">Só força: este grupo não tem canal de cor.</p>') +
      '<div class="linha-r"><label for="forca-' + esc(gl.id) + '">Força</label><input type="range" id="forca-' + esc(gl.id) + '" data-forca="' + esc(alvo) + '" min="0" max="100" step="1" value="' + v.intensidade + '"><output>' + v.intensidade + '%</output></div></section>';
  }).join('') + (CE.nome ? '' : '<p class="nota">Cena nova começa tudo apagado.</p>') + htmlCoresSalvas();
}

// -- cores salvas (19/12/2026): ficam na paleta de todos os grupos ----------------------
const coresSalvas = () => (R && R.cores_salvas) || [];
const corNova = hx => /^#[0-9a-f]{6}$/.test(hx || '') && !NOME_COR[hx] && !coresSalvas().some(c => c.hex === hx);
let coresAbertas = false;
function htmlCoresSalvas() {
  const l = coresSalvas();
  if (!coresAbertas) return '<button type="button" class="bt peq t-cores-abrir" id="cores-abrir">Cores salvas' + (l.length ? ' (' + l.length + ')' : '') + '…</button>';
  return '<section class="t-grupo t-cores"><div class="t-grupo-cab"><strong>Cores salvas</strong><button type="button" class="bt peq" id="cores-fechar">Fechar</button></div>' +
    (l.length ? l.map((c, i) => '<div class="t-cor-linha"><span class="amostra" style="background:' + esc(c.hex) + '"></span><span class="cresce">' + esc(c.nome || 'sem nome') + ' <small>' + esc(c.hex) + '</small></span>' +
      '<button type="button" class="bt peq" data-cor-renomear="' + i + '">Renomear</button><button type="button" class="bt peq perigo" data-cor-apagar="' + i + '">Apagar</button></div>').join('')
      : '<p class="nota">Nenhuma ainda.</p>') +
    '<div class="t-cor-linha"><input type="color" id="cor-nova" value="#ffffff" aria-label="Cor nova"><input class="campo-t cresce" id="cor-nova-hex" maxlength="7" value="#ffffff" aria-label="Código da cor"><button type="button" class="bt" id="cor-nova-salvar">Salvar cor nova</button></div>' +
    '<p class="nota">As cores salvas aparecem na paleta de todos os grupos, no PC e no celular.</p></section>';
}
async function guardarCor(corpo) {
  const r = await post('/api/templo/cores', corpo);
  if (r.status !== 200) { ultima(r.j.erro || 'Não deu para guardar a cor', false); return false; }
  R.cores_salvas = r.j.cores_salvas; desenharPainel(); return true;
}

// -- beam (HB 230 7R): a cena guarda um efeito salvo em /beam, ou fecha -------------------
const BEAM_NO_PALCO = {x: 1.4, y: 2.5, z: 0.6};      // no chao do palco, a esquerda (foto de 16/12/2026)
function efeitoDoBeam() { return R && R.beam && CE.beam ? (R.beam.efeitos || []).find(e => e.id === CE.beam.efeito) : null; }
function htmlBeam() {
  const b = R.beam || {};
  if (!b.ligado) return '';
  const botao = (id, nome, cor) => '<button type="button" class="chip" data-beam="' + esc(id) + '" aria-pressed="' + ((CE.beam ? CE.beam.efeito : '') === id) + '"><span class="bola' + (cor === '' ? ' apagada' : '') + '" style="background:' + esc(cor || 'transparent') + '"></span> ' + esc(nome) + '</button>';
  return '<section class="t-grupo t-beam"><div class="t-grupo-cab"><strong>Beam</strong><span class="nota">' + (b.area ? '' : 'falta marcar a área liberada') + '</span></div>' +
    '<div class="t-grupos" role="group" aria-label="Beam da cena">' + botao('', 'Apagado', '') + b.efeitos.map(e => botao(e.id, e.nome, e.cor || '#5D677A')).join('') + '</div>' +
    (CE.beam && !efeitoDoBeam() ? '<p class="nota">O efeito desta cena foi apagado: escolha outro.</p>' : '') +
    (efeitoDoBeam() ? '<div class="linha-r"><label for="beam-forca">Força</label><input type="range" id="beam-forca" min="0" max="100" value="' + CE.beam.forca + '"><output>' + CE.beam.forca + '%</output></div>' : '') +
    (beamEd ? htmlBeamEditor(b) : '<div class="linha-botoes">' +
      (efeitoDoBeam() ? '<button type="button" class="bt peq" id="beam-editar">Editar efeito</button><button type="button" class="bt peq perigo" id="beam-apagar">Apagar efeito</button>' : '') +
      '<button type="button" class="bt peq" id="beam-novo"' + (b.area ? '' : ' disabled title="Marque antes as zonas escuras em /beam"') + '>Novo efeito</button>' +
      '<a class="bt peq" href="/beam" target="_blank" rel="noopener">Controle completo</a></div>') + '</section>';
}
// Montar um efeito do beam aqui mesmo (19/12/2026): cor, desenho, para onde
// aponta, movimento e forca. Fica salvo no beam e ja entra na cena aberta.
let beamEd = null;
const BEAM_MOVS = [['parado', 'Parado'], ['circulo', 'Círculo'], ['pendulo', 'Pêndulo']];
function htmlBeamEditor(b) {
  const e = beamEd, cores = b.cores || {}, posicoes = b.posicoes || [];
  const tile = n => { const hx = n === 0 ? '#ffffff' : cores[String(n)];
    return '<button type="button" class="num" data-bcor="' + n + '" aria-pressed="' + (e.cor === n) + '" title="' + (n ? 'Cor ' + n : 'Branco') + '" style="background:' + (hx || '#2a303b') + '">' + (hx ? '' : n) + '</button>'; };
  const chip = (attr, v, texto, on) => '<button type="button" class="chip" ' + attr + '="' + esc(v) + '" aria-pressed="' + on + '">' + esc(texto) + '</button>';
  let gobos = '<option value="0">Sem desenho</option>'; for (let n = 1; n <= 17; n++) gobos += '<option value="' + n + '"' + (e.gobo === n ? ' selected' : '') + '>Desenho ' + n + '</option>';
  return '<div class="t-beam-ed"><strong>' + (e.id ? 'Editar efeito' : 'Novo efeito') + '</strong>' +
    '<label class="t-campo">Nome<input class="campo-t" id="bed-nome" maxlength="30" value="' + esc(e.nome) + '" placeholder="Ex.: Anjo azul"></label>' +
    '<span class="nota">Cor</span><div class="paleta">' + Array.from({length: 15}, (_, n) => tile(n)).join('') + '</div>' +
    (Object.keys(cores).length < 14 ? '<p class="nota">Número sem cor = ainda não conferido em /beam › Configurar.</p>' : '') +
    '<label class="t-campo">Desenho no feixe<select class="campo-t" id="bed-gobo">' + gobos + '</select></label>' +
    '<span class="nota">Para onde aponta</span><div class="t-grupos">' + (e.id ? chip('data-bpos', '', 'Como está no efeito', !e.posicao) : '') +
    (posicoes.length ? posicoes.map(p => chip('data-bpos', p.id, p.nome, e.posicao === p.id)).join('') : (e.id ? '' : '<span class="nota">Onde o beam está agora. Salve posições em /beam para escolher aqui.</span>')) + '</div>' +
    '<span class="nota">Movimento</span><div class="t-grupos">' + BEAM_MOVS.map(([v, t]) => chip('data-bmov', v, t, e.mov === v)).join('') + '</div>' +
    '<div class="linha-r"><label for="bed-forca">Força</label><input type="range" id="bed-forca" min="0" max="100" value="' + e.forca + '"><output>' + e.forca + '%</output></div>' +
    '<div class="linha-botoes"><button type="button" class="bt forte" id="bed-salvar">Salvar efeito</button><button type="button" class="bt" id="bed-cancelar">Cancelar</button></div>' +
    '<p class="nota">Depois toque em Salvar por cima (ou Salvar como nova) para guardar o beam na cena.</p></div>';
}
async function salvarEfeitoBeam() {
  const e = beamEd;
  if (!e.nome.trim()) { ultima('Escreva um nome para o efeito', false); $('bed-nome') && $('bed-nome').focus(); return; }
  const r = await post('/api/beam/criar-efeito', {id: e.id || null, nome: e.nome, posicao: e.posicao || null,
    estado: {cor: e.cor, cor_gira: false, gobo: e.gobo, gobo_modo: 'fixo', mov: e.mov, forca: e.forca}});
  if (r.status !== 200) { ultima(r.j.erro || 'Não deu para salvar o efeito', false); return; }
  const criado = r.j.criado; delete r.j.criado; R.beam = r.j;
  CE.beam = {efeito: criado, forca: e.forca}; beamEd = null;
  ultima('Efeito do beam salvo: ' + e.nome + '. Toque em Salvar por cima para guardar na cena.', true);
  agendarAoVivo(); desenharTudo(); desenharCenas();
}
$('painel').addEventListener('input', ev => {
  if (ev.target.id !== 'beam-forca' || !CE.beam) return;
  CE.beam = {efeito: CE.beam.efeito, forca: +ev.target.value};
  ev.target.nextElementSibling.textContent = CE.beam.forca + '%';
  agendarAoVivo(); redesenhar();
});
$('painel').addEventListener('change', ev => { if (ev.target.id === 'beam-forca') { desenharPainel(); desenharCenas(); } });
function desenharBeam(ctx, proj) {
  if (!R || !R.beam || !R.beam.ligado || modo !== 'mesa') return;
  const p = proj(BEAM_NO_PALCO.x, BEAM_NO_PALCO.y, BEAM_NO_PALCO.z), x = efeitoDoBeam();
  if (!p) return;
  const tela = (M.elementos || []).find(e => e.tipo === 'telao');
  const alvo = x && tela && proj(+tela.x + (+tela.largura || 0) / 2, +tela.y, (+tela.z || 1.5) + (+tela.altura || 2) / 2);
  ctx.save();
  if (alvo) {
    // Direcao ilustrativa: a posicao de verdade e a do efeito salvo.
    const a = Math.atan2(alvo[1] - p[1], alvo[0] - p[0]) + Math.PI / 2, r = 16, dx = Math.cos(a) * r, dy = Math.sin(a) * r;
    ctx.fillStyle = x.cor || '#dfe6f5'; ctx.globalAlpha = .12 + .35 * CE.beam.forca / 100;
    ctx.beginPath(); ctx.moveTo(p[0] - dx / 5, p[1] - dy / 5); ctx.lineTo(p[0] + dx / 5, p[1] + dy / 5); ctx.lineTo(alvo[0] + dx, alvo[1] + dy); ctx.lineTo(alvo[0] - dx, alvo[1] - dy); ctx.fill();
    ctx.globalAlpha = .2 + .7 * CE.beam.forca / 100; ctx.beginPath(); ctx.arc(alvo[0], alvo[1], r, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = 1;
  }
  ctx.fillStyle = '#8C97AB'; ctx.fillRect(p[0] - 9, p[1] + 2, 18, 7);
  ctx.beginPath(); ctx.arc(p[0], p[1] - 1, 6, 0, Math.PI * 2); ctx.fillStyle = x ? x.cor || '#fff' : '#3a404c'; ctx.fill(); ctx.strokeStyle = '#C7CFDD'; ctx.lineWidth = 1.5; ctx.stroke();
  ctx.fillStyle = '#EEF1F6'; ctx.font = '600 11px system-ui,sans-serif'; ctx.textAlign = 'center'; ctx.fillText('Beam', p[0], p[1] + 22);
  ctx.restore();
}

function htmlCabecas() {
  const refs = refsDaSelecao(), E = estadoVirtual();
  let h = '<div class="t-grupos" role="group" aria-label="Escolher cabeças">' + gruposMoveis().map(g => {
    const ids = new Set(); (g.membros || []).forEach(m => TemploRender.companheiros(M, m).forEach(i => ids.add(i)));
    const ativo = ids.size && [...ids].every(i => sel.has(i)) && ids.size === sel.size;
    return '<button type="button" class="chip" data-grupo="' + esc(g.id) + '" aria-pressed="' + ativo + '">' + esc(g.nome) + '</button>';
  }).join('') + '</div>';
  // Cabeca por cabeca (19/12/2026): no celular o desenho e pequeno para tocar.
  const cabecas = (M.equipamentos || []).filter(e => controlaveis(e).has('pan_tilt') && !e.fixo)
    .sort((a, b) => String(a.nome || a.id).localeCompare(String(b.nome || b.id), 'pt', {numeric: true}));
  if (cabecas.length > 1) h += '<div class="t-grupos" role="group" aria-label="Uma cabeça">' + cabecas.map(e =>
    '<button type="button" class="chip" data-cabeca="' + esc(e.id) + '" aria-pressed="' + (sel.size === TemploRender.companheiros(M, e.id).length && sel.has(e.id)) + '">' + esc(e.nome || e.id) + '</button>').join('') + '</div>';
  const moveis = moveisDaSelecao();
  if (!moveis.length) {
    h += '<p class="nota">Escolha um par, uma cabeça ou toque no desenho.</p>';
  } else {
    const nomes = [...sel].map(id => (equip(id) || {}).nome).filter(Boolean);
    const pares = refs.map(r => TemploRender.companheiros(M, r)).filter(l => l.length > 1);
    h += '<p class="t-sel"><strong>' + esc(nomes.length > 4 ? nomes.length + ' cabeças' : nomes.join(', ')) + '</strong>' +
      (pares.some(l => l.some(i => equip(i).mesmo_lado_do_par === false)) ? ' · par invertido: cada uma vai para um lado' : '') + '</p>';
    const m0 = INT[moveis[0]] || {}, sm = E[moveis[0]] || {};
    const conf = moveis.map(id => estadoCal(equip(id)));
    const pan = m0.pan != null ? m0.pan : sm.pan, tilt = m0.tilt != null ? m0.tilt : sm.tilt;
    h += '<div class="bloco"><div class="cab"><span class="titulo-area">Direção</span><span class="conf conf-' + conf[0] + '">' + conf[0] + '</span></div>' +
      '<div style="display:flex;gap:12px;align-items:center"><div class="mira">' +
      '<span></span><button type="button" data-pt="0,-1" aria-label="Subir (tilt −)">▲</button><span></span>' +
      '<button type="button" data-pt="-1,0" aria-label="Esquerda (pan −)">◀</button><span class="meio">' + (pan != null ? pan + '/' + tilt : '—') + '</span><button type="button" data-pt="1,0" aria-label="Direita (pan +)">▶</button>' +
      '<span></span><button type="button" data-pt="0,1" aria-label="Descer (tilt +)">▼</button><span></span></div>' +
      '<div class="nota" style="flex:1">Ou arraste o ⊕ no desenho para mirar. Setas do teclado também.' +
      (conf.every(c => c === 'validado') ? '' : ' Sem calibração validada a direção é <b>estimada</b> e não vai ao palco.') + '</div></div>' +
      (m0.alvo ? '<p class="nota">Mira em x ' + m0.alvo.x + ' m, y ' + m0.alvo.y + ' m <button type="button" class="bt peq" id="sem-mira">Tirar mira</button></p>' : '') +
      (refs.some(id => INT[id]) ? '<button type="button" class="bt peq" id="desfazer-sel">Voltar estas cabeças ao que a cena tinha</button>' : '') + '</div>';
  }
  // Os movimentos agora se montam no /movimentos, sobre este mesmo 3D (19/12/2026).
  return h + '<div class="bloco"><div class="cab"><span class="titulo-area">Movimentos</span>' +
    '<a class="bt peq" href="/movimentos">Abrir Movimentos</a></div><p class="nota">Pontos no palco e tempo entre eles, com prévia no 3D.</p></div>';
}

function htmlMovimentos() {
  const movs = M.movimentos || [];
  let h = '<div class="bloco"><div class="cab"><span class="titulo-area">Movimentos</span><button type="button" class="bt peq" id="mov-novo"' + (R.pode_mudar ? '' : ' disabled') + '>+ Novo</button></div>';
  h += '<div class="mov-lista">' + (movs.length ? movs.map(mv => '<div class="item' + (movPrevia && movPrevia.id === mv.id ? ' atual' : '') + '"><span class="nome">' + esc(mv.nome) +
    '</span><span class="det">' + esc(mv.tipo) + ' · ' + mv.segundos + ' s</span>' +
    '<button type="button" class="bt peq" data-mov-ver="' + esc(mv.id) + '">' + (movPrevia && movPrevia.id === mv.id ? '■' : '▶') + '</button>' +
    '<button type="button" class="bt peq" data-mov-editar="' + esc(mv.id) + '">Editar</button></div>').join('') : '<p class="nota">Nenhum ainda. Movimentos aqui são caminhos no chão (metros); a prévia anda no desenho.</p>') + '</div>';
  if (editMov) {
    const e = editMov;
    h += '<div class="t-real" style="border-color:var(--azul);background:var(--azul-fundo)"><div class="f2">' +
      '<label>Nome<input class="campo-t" id="mv-nome" value="' + esc(e.nome) + '"></label>' +
      '<label>Tipo<select class="campo-t" id="mv-tipo">' + [['circulo', 'Círculo'], ['pendulo', 'Pêndulo'], ['varrer', 'Varrer'], ['percurso', 'Percurso']].map(([v, n]) => '<option value="' + v + '"' + (v === e.tipo ? ' selected' : '') + '>' + n + '</option>').join('') + '</select></label>' +
      '<label>Volta (s)<input class="campo-t" id="mv-seg" type="number" min="1" step="0.5" value="' + e.segundos + '"></label>' +
      (e.tipo === 'circulo' ? '<label>Raio (m)<input class="campo-t" id="mv-raio" type="number" min="0.2" step="0.1" value="' + (e.raio_m || 1.5) + '"></label>'
        : e.tipo === 'percurso' ? '<label>Pontos<span class="nota">' + (e.pontos || []).length + '</span></label>'
          : '<label>Largura (m)<input class="campo-t" id="mv-larg" type="number" min="0.5" step="0.1" value="' + (e.largura_m || 4) + '"></label>') +
      '<label>Atraso entre luzes<input class="campo-t" id="mv-def" type="number" min="0" max="1" step="0.05" value="' + (e.defasagem || 0) + '"></label>' +
      '<label>Alvos<span class="nota">' + esc((e.alvos || []).map(a => ((M.grupos || []).find(g => g.id === a) || equip(a) || {}).nome || a).join(', ') || '—') + '</span></label></div>' +
      '<div class="linha-botoes">' + (e.tipo === 'percurso' ? '<button type="button" class="bt peq" id="mv-gravar">' + (e.gravando ? 'Parar de marcar' : 'Marcar pontos no chão') + '</button><button type="button" class="bt peq" id="mv-limpar">Limpar pontos</button>'
        : '<button type="button" class="bt peq" id="mv-centro">' + (e.pegarCentro ? 'Toque no chão…' : 'Escolher o centro') + '</button>') +
      '<button type="button" class="bt peq" id="mv-alvos" title="Usa as luzes escolhidas agora">Usar a seleção</button></div>' +
      '<div class="linha-botoes"><button type="button" class="bt peq" id="mv-previa">' + (movPrevia && movPrevia.id === e.id ? '■ Parar prévia' : '▶ Prévia') + '</button>' +
      '<span style="flex:1"></span><button type="button" class="bt peq" id="mv-cancelar">Fechar</button>' +
      ((M.movimentos || []).some(m => m.id === e.id) ? '<button type="button" class="bt peq perigo" id="mv-apagar">Apagar</button>' : '') +
      '<button type="button" class="bt peq forte" id="mv-salvar"' + (R.pode_mudar ? '' : ' disabled') + '>Guardar no modelo</button></div>' +
      '<p class="nota">No palco, movimento real só anda em cabeças com calibração validada.</p></div>';
  }
  return h + '</div>';
}

function htmlRodapeCena() {
  const movs = R.movimentos || [];
  return '<div class="t-rodape-cena">' +
    (movs.length ? '<label class="t-mov-padrao">Movimento ao escolher a cena<select class="campo-t" id="cena-mov"><option value="">nenhum</option>' +
      movs.map(m => '<option value="' + esc(m.id) + '"' + (m.id === CE.movimento ? ' selected' : '') + '>' + esc(m.nome) + '</option>').join('') + '</select></label>' : '') +
    '<div class="linha-botoes">' +
    (CE.nome ? '<button type="button" class="bt forte" id="cena-salvar"' + (R.pode_ao_vivo ? ' title="Substitui a cena salva por esta"' : ' disabled title="Só no PC da projeção ou num aparelho de operador"') + '>Salvar por cima</button>' : '') +
    '<button type="button" class="bt' + (CE.nome ? '' : ' forte') + '" id="cena-salvar-nova"' + (R.pode_ao_vivo ? '' : ' disabled title="Só no PC da projeção ou num aparelho de operador"') + '>Salvar como nova…</button>' +
    (sujo() ? '<button type="button" class="bt peq" id="cena-descartar">Descartar mudanças</button>' : '') +
    (CE.nome ? '<button type="button" class="bt peq perigo" id="cena-apagar"' + (R.pode_ao_vivo ? '' : ' disabled title="Só no PC da projeção ou num aparelho de operador"') + '>Apagar cena</button>' : '') + '</div>' +
    '<p class="nota">Salvar não acende nada: a cena só vai para o palco quando alguém escolher.</p></div>';
}

// -- ao vivo: a cena aberta, com as mudancas, no palco ---------------------------------
let antesAoVivo = null, aoVivoTimer = null;
function htmlAoVivo() {
  const real = R.estudio && R.estudio.real;
  if (!real) {
    return '<div class="t-aovivo-off"><button type="button" class="bt" id="aovivo-ligar"' + (R.pode_ao_vivo ? '' : ' disabled title="Só no PC da projeção ou num aparelho de operador"') + '>● Ao vivo na igreja…</button>' +
      '<span class="nota">Põe esta cena no palco e manda cada mudança na hora. Pede confirmação; vale por 30 min.</span></div>';
  }
  const ate = new Date((R.estudio.ate || 0) * 1000).toLocaleTimeString('pt-BR', {timeStyle: 'short'});
  return '<div class="t-real"><strong>● AO VIVO NA IGREJA</strong><span class="nota">O que mudar aqui aparece no palco agora (até ' + ate + '). Salvar continua sendo um botão à parte.</span>' +
    '<div class="linha-botoes">' + (antesAoVivo && antesAoVivo !== CE.nome ? '<button type="button" class="bt peq" id="aovivo-voltar">Parar e voltar para “' + esc(antesAoVivo) + '”</button>' : '') +
    '<button type="button" class="bt peq perigo" id="aovivo-parar">Parar e deixar assim</button></div></div>';
}
function agendarAoVivo() {
  if (!R.estudio || !R.estudio.real || CE.nome === null) return;
  clearTimeout(aoVivoTimer);
  aoVivoTimer = setTimeout(mandarAoVivo, 120);
}
async function mandarAoVivo() {
  if (!R.estudio || !R.estudio.real || CE.nome === null) return;
  const r = await post('/api/templo/estudio/ao-vivo', {base: CE.nome || '', do_zero: CE.nome === '', ajustes: CE.aj, intencoes: INT, beam: CE.beam});
  if (r.status === 409 && /ligue|calibra/.test(r.j.erro || '')) { R.estudio = {real: false}; atualizarSelo(); desenharPainel(); }
  mostrarAvisos(r.status === 200 ? (r.j.avisos || []).filter(a => !/sem endereço DMX/.test(a)) : [r.j.erro], r.status === 200);
}
async function pararAoVivo(voltar) {
  clearTimeout(aoVivoTimer);
  if (voltar && antesAoVivo) {
    const r = await post('/api/operador/acao', {tipo: 'luz_cena', cena: antesAoVivo, id_comando: 'mesa-' + Date.now().toString(36)});
    ultima(r.status === 200 ? 'No palco de novo: ' + antesAoVivo : (r.j.erro || 'Não consegui voltar a cena ' + antesAoVivo), r.status === 200);
  }
  await post('/api/templo/estudio/real', {ligar: false});
  R.estudio = {real: false}; antesAoVivo = null; atualizarSelo(); desenharPainel();
}

function htmlTestarNoPalco() {
  const real = R.estudio && R.estudio.real;
  return '<div class="bloco">' + (real
    ? '<div class="t-real"><strong>Luzes reais ligadas</strong><span class="nota">Direção e cor das cabeças vão para o palco até ' + new Date((R.estudio.ate || 0) * 1000).toLocaleTimeString('pt-BR', {timeStyle: 'short'}) +
      '. Só em cabeças com endereço e calibração validada.</span><div class="linha-botoes"><button type="button" class="bt peq" id="real-enviar">Mandar de novo</button><button type="button" class="bt peq perigo" id="real-sair">Desligar luzes reais</button></div></div>'
    : '<button type="button" class="bt peq" id="real-entrar"' + (R.pode_ao_vivo ? '' : ' disabled title="Só no PC da projeção ou num aparelho de operador"') + '>Testar cabeças no palco…</button><p class="nota">Pede confirmação e vale por 30 min.</p>') + '</div>';
}

function mandarReal() { agendarAoVivo(); }
function mostrarAvisos(lista, ok) {
  const l = (lista || []).filter(Boolean);
  $('avisos').innerHTML = l.length ? l.slice(0, 4).map(a => '<div class="' + (ok ? 'ok' : '') + '">▲ ' + esc(a) + '</div>').join('') : '';
}

$('painel').addEventListener('click', async ev => {
  const t = ev.target;
  if (modo === 'modelo') return;
  const ab = t.closest('[data-aba]'); if (ab) { aba = ab.dataset.aba; desenharTudo(); return; }
  const cor = t.closest('[data-cor][data-g]');
  if (cor) {
    const v = visto(cor.dataset.g);
    ajustarGrupo(cor.dataset.g, Object.assign({cor: cor.dataset.cor}, v.intensidade > 0 ? {} : {intensidade: 100}));
    return;
  }
  const bt = t.closest('button'), bid = bt ? bt.id : '';
  if (bt && bt.dataset.apagarG) { ajustarGrupo(bt.dataset.apagarG, {intensidade: 0}); return; }
  if (bt && bt.dataset.acenderG) { ajustarGrupo(bt.dataset.acenderG, {intensidade: 100}); return; }
  if (bid === 'cena-apagar-tudo') { GL.forEach(gl => { alvoDoGrupo[gl.id] = ''; ajustarGrupo(gl.id, {intensidade: 0}, true); }); CE.beam = null; agendarAoVivo(); desenharTudo(); desenharCenas(); ultima('Tudo apagado nesta cena (falta salvar)', true); return; }
  if (bt && bt.dataset.cabeca) { escolher(bt.dataset.cabeca, false); return; }
  if (bt && bt.dataset.salvarCor) { const hx = bt.dataset.salvarCor, nome = await pedirNome('Nome da cor', '', 'Ela fica na paleta de todos os grupos.'); if (nome) guardarCor({acao: 'salvar', hex: hx, nome}); return; }
  if (bid === 'cores-abrir' || bid === 'cores-fechar') { coresAbertas = bid === 'cores-abrir'; desenharPainel(); return; }
  if (bt && bt.dataset.corRenomear) { const c = coresSalvas()[+bt.dataset.corRenomear], nome = c && await pedirNome('Renomear a cor', c.nome, c.hex); if (nome) guardarCor({acao: 'salvar', hex: c.hex, nome, antes: +bt.dataset.corRenomear}); return; }
  if (bt && bt.dataset.corApagar) { const c = coresSalvas()[+bt.dataset.corApagar]; if (c && await perguntar('Apagar a cor “' + (c.nome || c.hex) + '”?', 'Sai da paleta. As cenas que já usam essa cor continuam com ela.', 'Apagar')) guardarCor({acao: 'apagar', hex: c.hex}); return; }
  if (bid === 'cor-nova-salvar') {
    const hx = ($('cor-nova-hex').value || '').trim().toLowerCase();
    if (!/^#[0-9a-f]{6}$/.test(hx)) { ultima('Código de cor inválido (ex.: #ff8800)', false); return; }
    const nome = await pedirNome('Nome da cor', '', hx); if (nome) guardarCor({acao: 'salvar', hex: hx, nome}); return;
  }
  if (bid === 'beam-novo') { const p = (R.beam.posicoes || [])[0]; beamEd = {id: null, nome: '', cor: 0, gobo: 0, mov: 'parado', forca: 80, posicao: p ? p.id : null}; desenharPainel(); return; }
  if (bid === 'beam-editar') { const x = efeitoDoBeam(), s = x.estado || {}; beamEd = {id: x.id, nome: x.nome, cor: s.cor_gira ? 0 : (s.cor || 0), gobo: s.gobo || 0, mov: BEAM_MOVS.some(m => m[0] === s.mov) ? s.mov : 'parado', forca: x.forca, posicao: null}; desenharPainel(); return; }
  if (bid === 'beam-apagar') {
    const x = efeitoDoBeam();
    if (!(await perguntar('Apagar o efeito “' + x.nome + '”?', 'Some do beam e de todas as cenas que o usam: nelas o beam fica apagado. Não dá para desfazer.', 'Apagar'))) return;
    const r = await post('/api/beam/apagar', {tipo: 'efeito', id: x.id});
    if (r.status !== 200) { ultima(r.j.erro || 'Não deu para apagar', false); return; }
    R.beam.efeitos = R.beam.efeitos.filter(e => e.id !== x.id); CE.beam = null;
    ultima('Efeito apagado: ' + x.nome + '. Toque em Salvar por cima para guardar a cena sem ele.', true); agendarAoVivo(); desenharTudo(); desenharCenas(); return;
  }
  if (bid === 'bed-cancelar') { beamEd = null; desenharPainel(); return; }
  if (bid === 'bed-salvar') { salvarEfeitoBeam(); return; }
  if (bt && beamEd && bt.dataset.bcor) { beamEd.cor = +bt.dataset.bcor; desenharPainel(); return; }
  if (bt && beamEd && bt.dataset.bpos !== undefined) { beamEd.posicao = bt.dataset.bpos || null; desenharPainel(); return; }
  if (bt && beamEd && bt.dataset.bmov) { beamEd.mov = bt.dataset.bmov; desenharPainel(); return; }
  if (bid === 'cena-apagar') { apagarCena(); return; }
  const luz = t.closest('[data-luz]');
  if (luz) {
    const gl = glDe(luz.dataset.doGrupo), so = luz.dataset.luz;
    alvoDoGrupo[gl.id] = so;
    sel = new Set((gl.luzes || []).filter(l => !so || l.id === so).map(aparelhoDa).filter(Boolean).map(e => e.id));
    desenharTudo(); return;
  }
  const feixe = t.closest('[data-beam]');
  if (feixe) {
    const x = R.beam.efeitos.find(e => e.id === feixe.dataset.beam);
    CE.beam = x ? {efeito: x.id, forca: x.forca} : null;
    agendarAoVivo(); desenharTudo(); desenharCenas(); return;
  }
  const volta = t.closest('[data-voltar]'); if (volta) { const gl = glDe(volta.dataset.voltar); [gl.id].concat((gl.luzes || []).map(l => l.id)).forEach(i => delete CE.aj[i]); agendarAoVivo(); desenharTudo(); desenharCenas(); return; }
  const gr = t.closest('[data-grupo]'); if (gr) { escolherGrupo(gr.dataset.grupo); return; }
  const pt = t.closest('[data-pt]');
  if (pt) {
    const [dp, dt] = pt.dataset.pt.split(',').map(Number), passo = Number(($('passo-pt') || {}).value || 4);
    const E = estadoVirtual();
    moveisDaSelecao().forEach(ref => {
      const e = equip(ref), lim = e.limites || tipoDe(e).limites || {}, s = E[ref] || {};
      const atual = INT[ref] || {};
      const pan = (atual.pan != null ? atual.pan : (s.pan != null ? s.pan : 128)) + dp * passo;
      const tilt = (atual.tilt != null ? atual.tilt : (s.tilt != null ? s.tilt : 128)) + dt * passo;
      const lp = lim.pan || [0, 255], lt = lim.tilt || [0, 255];
      INT[ref] = Object.assign({}, atual, {pan: Math.max(lp[0], Math.min(lp[1], pan)), tilt: Math.max(lt[0], Math.min(lt[1], tilt))});
      delete INT[ref].alvo;
    });
    redesenhar(); desenharPainel(); if (R.estudio && R.estudio.real) mandarReal(); return;
  }
  const id = t.id;
  if (id === 'sem-mira') { mudar({alvo: null}); return; }
  if (id === 'desfazer-sel') { refsDaSelecao().forEach(r => TemploRender.companheiros(M, r).forEach(i => delete INT[i])); desenharTudo(); return; }
  if (id === 'mov-novo') {
    editMov = {id: 'mov-' + Date.now().toString(36).slice(-5), nome: 'Movimento', tipo: 'circulo', segundos: 8, raio_m: 1.5, defasagem: 0.33,
      centro: {x: M.dimensoes.largura / 2, y: 2.6}, alvos: alvosDaSelecao(), pontos: []};
    desenharPainel(); redesenhar(); return;
  }
  const ver = t.closest('[data-mov-ver]');
  if (ver) { const mv = M.movimentos.find(m => m.id === ver.dataset.movVer); movPrevia = movPrevia && movPrevia.id === mv.id ? null : mv; animar(); desenharPainel(); return; }
  const ed = t.closest('[data-mov-editar]');
  if (ed) { editMov = JSON.parse(JSON.stringify(M.movimentos.find(m => m.id === ed.dataset.movEditar))); desenharPainel(); redesenhar(); return; }
  if (id === 'mv-centro') { editMov.pegarCentro = !editMov.pegarCentro; desenharPainel(); return; }
  if (id === 'mv-gravar') { editMov.gravando = !editMov.gravando; desenharPainel(); return; }
  if (id === 'mv-limpar') { editMov.pontos = []; desenharPainel(); redesenhar(); return; }
  if (id === 'mv-alvos') { editMov.alvos = alvosDaSelecao(); if (!editMov.alvos.length) ultima('Escolha luzes antes', false); desenharPainel(); return; }
  if (id === 'mv-previa') { movPrevia = movPrevia && movPrevia.id === editMov.id ? null : editMov; animar(); desenharPainel(); return; }
  if (id === 'mv-cancelar') { editMov = null; movPrevia = null; desenharPainel(); redesenhar(); return; }
  if (id === 'mv-apagar') {
    if (!(await perguntar('Apagar o movimento?', editMov.nome, 'Apagar'))) return;
    M.movimentos = M.movimentos.filter(m => m.id !== editMov.id); editMov = null; movPrevia = null; salvarRascunho(); desenharPainel(); redesenhar(); return;
  }
  if (id === 'mv-salvar') {
    if (!(editMov.alvos || []).length) { ultima('Escolha as luzes do movimento (Usar a seleção)', false); return; }
    if (editMov.tipo === 'percurso' && (editMov.pontos || []).length < 2) { ultima('Marque 2 pontos ou mais no chão', false); return; }
    const limpo = Object.assign({}, editMov); delete limpo.pegarCentro; delete limpo.gravando;
    M.movimentos = (M.movimentos || []).filter(m => m.id !== limpo.id).concat([limpo]);
    salvarRascunho(); ultima('Movimento guardado no rascunho do modelo', true); editMov = null; desenharPainel(); redesenhar(); return;
  }
  if (id === 'cena-salvar') { salvarCena(false); return; }
  if (id === 'cena-salvar-nova') { salvarCena(true); return; }
  if (id === 'vazio-nova') { abrirCena(''); return; }
  if (id === 'cena-descartar') {
    if (await perguntar('Descartar as mudanças?', 'A cena volta a ser como está salva.', 'Descartar')) { CE.aj = {}; CE.intOrig = '{}'; INT = {}; await abrirCena(CE.nome, true); desenharTudo(); desenharCenas(); }
    return;
  }
  if (id === 'real-entrar' || id === 'aovivo-ligar') { entrarReal(); return; }
  if (id === 'aovivo-parar') { pararAoVivo(false); return; }
  if (id === 'aovivo-voltar') { pararAoVivo(true); return; }
  if (id === 'real-sair') { await post('/api/templo/estudio/real', {ligar: false}); R.estudio = {real: false}; atualizarSelo(); desenharPainel(); return; }
  if (id === 'real-enviar') { mandarReal(); }
});
$('painel').addEventListener('input', ev => {
  if (modo !== 'mesa') return;
  const t = ev.target;
  if (t.dataset.forca) { t.nextElementSibling.textContent = t.value + '%'; ajustarGrupo(t.dataset.forca, {intensidade: Number(t.value)}, true); return; }
  if (t.dataset.gLivre) { ajustarGrupo(t.dataset.gLivre, {cor: t.value}, true); return; }
  if (beamEd && t.id === 'bed-nome') { beamEd.nome = t.value; return; }
  if (beamEd && t.id === 'bed-gobo') { beamEd.gobo = +t.value; return; }
  if (beamEd && t.id === 'bed-forca') { beamEd.forca = +t.value; t.nextElementSibling.textContent = t.value + '%'; return; }
  if (t.id === 'cor-nova') { $('cor-nova-hex').value = t.value; return; }
  if (t.id === 'cor-nova-hex' && /^#[0-9a-f]{6}$/i.test(t.value.trim())) { $('cor-nova').value = t.value.trim().toLowerCase(); return; }
  if (editMov && t.id && t.id.startsWith('mv-')) {
    const k = {'mv-nome': 'nome', 'mv-seg': 'segundos', 'mv-raio': 'raio_m', 'mv-larg': 'largura_m', 'mv-def': 'defasagem'}[t.id];
    if (k) { editMov[k] = k === 'nome' ? t.value : Number(t.value); redesenhar(); }
  }
});
$('painel').addEventListener('change', ev => {
  if (modo !== 'mesa') return;
  const t = ev.target;
  if (t.dataset.forca || t.dataset.gLivre) { desenharPainel(); desenharCenas(); }
  if (t.id === 'cena-mov') { CE.movimento = t.value; }
  if (t.id === 'mv-tipo') { editMov.tipo = t.value; if (t.value === 'percurso') editMov.pontos = editMov.pontos || []; desenharPainel(); redesenhar(); }
});

// Muda a cor/forca de um GRUPO ou de uma LUZ na cena aberta. O que volta a ser
// igual ao salvo deixa de contar como mudanca. Mexer no grupo desfaz, so no que
// mudou, o que as luzes tinham de proprio (como luz_ajustes.juntar no servidor).
function ajustarGrupo(id, campos, leve) {
  const gl = glDe(id), noGrupo = gl.id === id, luzes = (gl.luzes || []).map(l => l.id);
  const igual = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
  const guardar = (i, v) => { if (Object.keys(v).length) CE.aj[i] = v; else delete CE.aj[i]; };
  const lido = CE.lidos[id] || {}, novo = Object.assign({}, CE.aj[id], campos);
  Object.keys(novo).forEach(k => {
    const volta = noGrupo ? luzes.every(l => igual((CE.lidos[l] || {})[k], lido[k])) : !(k in (CE.aj[gl.id] || {}));
    if (volta && igual(novo[k], lido[k])) delete novo[k];
  });
  guardar(id, novo);
  if (noGrupo) luzes.filter(l => CE.aj[l]).forEach(l => guardar(l, Object.fromEntries(Object.entries(CE.aj[l]).filter(([k]) => !(k in campos)))));
  agendarAoVivo();
  if (leve) {
    redesenhar();
    $('painel').querySelectorAll('[data-gl="' + CSS.escape(gl.id) + '"] [data-bola]').forEach(b => {
      const v = visto(b.dataset.bola), on = acesa(gl, v);
      b.style.background = on ? (v.cor || '#fff4e0') : 'transparent'; b.classList.toggle('apagada', !on);
    });
    const st = $('painel').querySelector('.t-estado');
    if (st) { st.textContent = sujo() ? 'mudou, não salvo' : 'sem mudanças'; st.classList.toggle('mudou', sujo()); }
    return;
  }
  desenharTudo(); desenharCenas();
}

function alvosDaSelecao() {
  // grupos inteiros viram o id do grupo; o resto, os aparelhos de referencia
  const ids = new Set(sel);
  const alvos = [];
  (M.grupos || []).forEach(g => {
    const m = g.membros || [];
    if (m.length && m.every(i => ids.has(i)) && m.length === ids.size) alvos.push(g.id);
  });
  return alvos.length ? alvos.slice(0, 1) : refsDaSelecao();
}

function pedirNome(titulo, sugestao, texto) {
  return new Promise(resolve => {
    const d = $('dlg-confirmar'), campo = $('conf-campo');
    $('conf-titulo').textContent = titulo; $('conf-texto').textContent = texto || 'A cena aberta continua como estava.'; $('conf-sim').textContent = 'Salvar';
    $('conf-rotulo').hidden = false; $('conf-erro').hidden = true; campo.value = sugestao || '';
    d.returnValue = '';
    d.onclose = () => { $('conf-rotulo').hidden = true; resolve(d.returnValue === 'sim' ? campo.value.trim() : null); };
    d.showModal(); campo.focus(); campo.select();
  });
}
// Enter no nome = Salvar (o primeiro botao do formulario e o Cancelar).
$('conf-campo').addEventListener('keydown', ev => { if (ev.key === 'Enter') { ev.preventDefault(); $('conf-sim').click(); } });
$('conf-sim').addEventListener('click', ev => {
  if ($('conf-rotulo').hidden) return;
  const v = $('conf-campo').value.trim(), erro = !v ? 'Escreva um nome' : (v.toLowerCase() === 'apagar' ? '“apagar” é a cena do apagão' : '');
  if (erro) { ev.preventDefault(); $('conf-erro').textContent = erro; $('conf-erro').hidden = false; $('conf-campo').focus(); }
});

async function apagarCena() {
  const nome = CE.nome;
  if (!nome || !(await perguntar('Apagar a cena “' + nome + '”?', 'Some da Mesa, do painel e do teatro. Não dá para desfazer.', 'Apagar'))) return;
  const r = await post('/api/operador/acao', {tipo: 'luz_cena_excluir', id: nome});
  if (r.status !== 200 || r.j.erro) { ultima(r.j.erro || 'Não deu para apagar', false); return; }
  delete miniaturas[nome];
  const j = await (await fetch('/api/templo', {cache: 'no-store'})).json();
  R.cenas_luz = j.cenas_luz; R.cenas_meta = j.cenas_meta; R.virtual = j.virtual;
  CE = {nome: null, lidos: {}, aj: {}, movimento: '', intOrig: '{}', beam: null, beamOrig: 'null'}; INT = {}; beamEd = null;
  ultima('Cena apagada: ' + nome, true);
  desenharTudo(); desenharCenas();
}

async function salvarCena(comoNova) {
  let nome = CE.nome, confirmado = false;
  if (comoNova || !nome) {
    nome = await pedirNome('Salvar como nova cena', nome ? nome + ' 2' : '');
    if (!nome) return;
  } else {
    if (!(await perguntar('Salvar por cima de “' + nome + '”?', 'A versão salva antes é substituída por esta e não dá para voltar.', 'Salvar por cima'))) return;
    confirmado = true;
  }
  const corpo = {nome, base: CE.nome || '', do_zero: !CE.nome, ajustes: CE.aj, intencoes: INT, beam: CE.beam,
    movimento: $('cena-mov') ? $('cena-mov').value : CE.movimento, confirmado};
  let r = await post('/api/templo/estudio/salvar-cena', corpo);
  if (r.status === 409 && r.j.confirmar) {
    if (!(await perguntar('Já existe “' + nome + '”', 'Substituir a cena salva com esse nome?', 'Substituir'))) return;
    r = await post('/api/templo/estudio/salvar-cena', Object.assign(corpo, {confirmado: true}));
  }
  if (r.status !== 200) { ultima(r.j.erro || 'Não deu para salvar', false); return; }
  ultima('Cena salva: ' + nome, true);
  mostrarAvisos((r.j.avisos || []).filter(a => !/sem endereço DMX/.test(a)), true);
  delete miniaturas[nome];
  const j = await (await fetch('/api/templo', {cache: 'no-store'})).json();
  R.cenas_luz = j.cenas_luz; R.virtual = j.virtual;
  CE.aj = {}; INT = {};          // ja esta salvo: reabrir sem perguntar
  CE.intOrig = '{}'; CE.beamOrig = JSON.stringify(CE.beam || null);
  await abrirCena(nome, true);
  desenharTudo(); desenharCenas();
}

async function entrarReal() {
  if (!(await perguntar('Ao vivo na igreja?', '“' + (CE.nome || 'Cena nova') + '” vai para o palco agora, e cada mudança aqui vai junto, por 30 minutos. A cena salva só muda quando você tocar em Salvar. Mira e movimento só em cabeças com calibração validada.', 'Pôr no palco'))) return;
  let r = await post('/api/templo/estudio/real', {ligar: true, confirmado: true});
  if (r.status === 409 && r.j.durante_culto) {
    if (!(await perguntar('O culto está em andamento', r.j.erro, 'Mexer mesmo assim'))) return;
    r = await post('/api/templo/estudio/real', {ligar: true, confirmado: true, durante_culto: true});
  }
  if (r.status !== 200) { ultima(r.j.erro || 'não deu certo', false); return; }
  antesAoVivo = (R.virtual && R.virtual.cena) || null;
  R.estudio = {real: true, ate: r.j.ate}; atualizarSelo(); desenharPainel(); mandarAoVivo();
}

function atualizarSelo() {
  const real = R.estudio && R.estudio.real;
  $('selo-modo').textContent = real ? 'LUZES REAIS — o que mudar vai para o palco' : 'PRÉVIA — nada vai para as luzes';
  $('selo-modo').classList.toggle('real', !!real);
}

// -- editor do modelo (direita, modo modelo) ----------------------------------------------
function inp(campo, valor, tipo) { return '<input class="campo-t" data-campo="' + campo + '" type="' + (tipo || 'text') + '" step="0.1" value="' + esc(valor == null ? '' : valor) + '">'; }
function desenharPainelModelo() {
  const d = M.dimensoes, q = equip(selEq);
  let h = '<div class="ed">';
  h += '<div class="linha-botoes" style="margin-bottom:6px"><button class="bt peq forte" id="ativar">Ativar rascunho</button><button class="bt peq" id="descartar">Descartar</button>' +
    '<a class="bt peq" href="/api/templo/exportar">Exportar</a><label class="bt peq">Importar…<input type="file" id="importar" accept="application/json" hidden></label>' +
    '<select id="versoes" class="campo-t" style="width:auto;height:30px"><option value="">Versões…</option>' + (R.versoes || []).map(v => '<option>' + esc(v) + '</option>').join('') + '</select></div>' +
    (M.id !== 'templo-paraiso' ? '<div class="linha-botoes" style="margin-bottom:6px"><button class="bt peq forte" id="modelo-igreja">Carregar o modelo da igreja</button>' +
      '<span class="nota">o desenho da Igreja Paraíso (fotos de 29/11), como rascunho</span></div>' : '');
  if (M.observacoes) h += '<p class="nota">' + esc(M.observacoes) + '</p>';
  (R.problemas || []).forEach(p => { h += '<div class="problema">▲ ' + esc(p) + '</div>'; });
  (R.avisos || []).forEach(p => { h += '<div class="nota">• ' + esc(p) + '</div>'; });
  h += '<details open><summary>Espaço</summary><div class="f"><span>Nome</span>' + inp('nome', M.nome) +
    '<span>Larg · prof · alt</span><div class="xyz">' + inp('dimensoes.largura', d.largura, 'number') + inp('dimensoes.profundidade', d.profundidade, 'number') + inp('dimensoes.altura', d.altura, 'number') + '</div></div></details>';
  h += '<details' + (q ? ' open' : '') + '><summary>Aparelhos (' + (M.equipamentos || []).length + ')</summary><ul class="lista" style="margin-top:6px">' +
    (M.equipamentos || []).map(e => '<li class="item' + (e.id === selEq ? ' sel' : '') + '" data-sel-eq="' + esc(e.id) + '"><span class="nome">' + esc(e.nome) + '</span><span class="det">' + esc(tipoDe(e).nome || e.tipo) + '</span></li>').join('') + '</ul>';
  if (q) {
    const v = (M.vinculos || []).find(x => x.id === q.vinculo);
    h += '<div class="f"><span>Nome</span>' + inp('eq.nome', q.nome) +
      '<span>Tipo</span><select class="campo-t" data-campo="eq.tipo">' + (M.tipos_de_equipamento || []).map(t => '<option value="' + esc(t.id) + '"' + (t.id === q.tipo ? ' selected' : '') + '>' + esc(t.nome) + '</option>').join('') + '</select>' +
      '<span>x · y · altura</span><div class="xyz">' + inp('eq.x', q.x, 'number') + inp('eq.y', q.y, 'number') + inp('eq.z', q.z, 'number') + '</div>' +
      (papel(q) !== 'camera' && papel(q) !== 'movel' ? '<span>Mira (x · y)</span><div class="xyz">' + inp('eq.mira.x', (q.mira || {}).x, 'number') + inp('eq.mira.y', (q.mira || {}).y, 'number') + '<span class="nota">para onde aponta</span></div>' : '') +
      '<span>Par</span>' + inp('eq.par', q.par || '') +
      '<span>Endereço DMX</span><span class="nota">' + (v ? v.endereco + ' (universo ' + (v.universo || 1) + ')' : 'sem vínculo: só desenho (associe na calibração)') + '</span>' +
      '<span>Posição</span><label class="nota"><input type="checkbox" data-campo="eq.posicao_estimada"' + (q.posicao_estimada ? ' checked' : '') + '> estimada (falta medir)</label>' +
      '<span>Fixo</span><label class="nota"><input type="checkbox" data-campo="eq.fixo"' + (q.fixo ? ' checked' : '') + '> nunca recebe pan/tilt</label>' +
      (q.observacoes ? '<span>Obs.</span><span class="nota">' + esc(q.observacoes) + '</span>' : '') + '</div>' +
      '<div class="linha-botoes" style="margin-top:8px"><button class="bt peq" id="duplicar">Duplicar</button><button class="bt peq perigo" id="remover">Tirar do mapa</button></div>' +
      '<p class="nota">Na vista “De cima”, arraste a luz para mudar a posição.</p>';
  }
  h += '<div class="linha-botoes" style="margin-top:6px"><button class="bt peq" id="novo-eq">+ Aparelho</button></div></details>';
  h += '<details><summary>Grupos (' + (M.grupos || []).length + ')</summary>' + (M.grupos || []).map(g => '<div style="margin-top:8px"><div class="cab"><strong style="font-size:13px">' + esc(g.nome) + '</strong>' +
    '<button class="bt peq" data-apagar-grupo="' + esc(g.id) + '">Apagar</button></div><div class="membros">' + (M.equipamentos || []).map(e => '<label><input type="checkbox" data-membro="' + esc(g.id) + '|' + esc(e.id) + '"' +
    ((g.membros || []).includes(e.id) ? ' checked' : '') + '> ' + esc(e.nome) + '</label>').join('') + '</div></div>').join('') +
    '<div class="linha-botoes" style="margin-top:8px"><button class="bt peq" id="novo-grupo">+ Grupo</button></div></details>';
  const el = (M.elementos || []).find(e => e.id === selEl);
  h += '<details' + (el ? ' open' : '') + '><summary>Elementos físicos (' + (M.elementos || []).length + ')</summary><ul class="lista" style="margin-top:6px">' +
    (M.elementos || []).map(e => '<li class="item' + (e.id === selEl ? ' sel' : '') + '" data-sel-el="' + esc(e.id) + '"><span class="nome">' + esc(e.nome) + '</span><span class="det">' + esc(e.tipo) + '</span></li>').join('') + '</ul>';
  if (el) {
    h += '<div class="f"><span>Nome</span>' + inp('el.nome', el.nome) +
      '<span>Tipo</span><select class="campo-t" data-campo="el.tipo">' + (R.catalogo.elementos || []).map(t => '<option' + (t === el.tipo ? ' selected' : '') + '>' + t + '</option>').join('') + '</select>' +
      '<span>x · y · z</span><div class="xyz">' + inp('el.x', el.x, 'number') + inp('el.y', el.y, 'number') + inp('el.z', el.z || 0, 'number') + '</div>' +
      '<span>larg · prof · alt</span><div class="xyz">' + inp('el.largura', el.largura, 'number') + inp('el.profundidade', el.profundidade, 'number') + inp('el.altura', el.altura, 'number') + '</div></div>' +
      '<div class="linha-botoes" style="margin-top:6px"><button class="bt peq perigo" id="remover-el">Tirar elemento</button></div>';
  }
  h += '<div class="linha-botoes" style="margin-top:6px"><button class="bt peq" id="novo-el">+ Elemento</button></div></details>';
  h += '<details><summary>Tipos de aparelho (' + (M.tipos_de_equipamento || []).length + ')</summary>' + (M.tipos_de_equipamento || []).map(t => '<div class="nota" style="margin-top:6px"><b>' + esc(t.nome) + '</b> · ' +
    esc(t.categoria) + ' · ' + ((t.capacidades || []).join(', ') || 'sem capacidades') + ' · canais ' + (Object.keys(t.canais || {}).length ? esc(JSON.stringify(t.canais)) : 'pendentes') + '</div>').join('') + '</details>';
  h += '</div>';
  $('painel').innerHTML = h;
  $('painel').querySelectorAll('input,select,button').forEach(x => { if (!R.pode_mudar && !/versoes/.test(x.id)) x.disabled = true; });
  const p = R.problemas || [];
  if ($('ativar')) $('ativar').disabled = !R.pode_mudar || !R.tem_rascunho || p.length > 0;
  if ($('descartar')) $('descartar').disabled = !R.pode_mudar || !R.tem_rascunho;
}

function idNovo(base_) {
  const usados = new Set([].concat(M.elementos || [], M.equipamentos || [], M.grupos || []).map(x => x.id));
  let n = 1, id = base_;
  while (usados.has(id)) id = base_ + '-' + (++n);
  return id.slice(0, 40);
}

$('painel').addEventListener('click', async ev => {
  if (modo !== 'modelo') return;
  const t = ev.target;
  const le = t.closest('[data-sel-el]'); if (le) { selEl = le.dataset.selEl; desenharPainel(); return; }
  const lq = t.closest('[data-sel-eq]'); if (lq) { selEq = lq.dataset.selEq; sel = new Set([selEq]); desenharTudo(); return; }
  const ag = t.closest('[data-apagar-grupo]');
  if (ag) { if (await perguntar('Apagar o grupo?', 'Os aparelhos continuam no modelo.', 'Apagar')) { M.grupos = M.grupos.filter(g => g.id !== ag.dataset.apagarGrupo); salvarRascunho(); desenharTudo(); } return; }
  const id = t.id;
  if (id === 'novo-el') {
    const nid = idNovo('elemento');
    M.elementos.push({id: nid, tipo: 'outro', nome: 'Novo elemento', x: M.dimensoes.largura / 2 - 1, y: 6, z: 0, largura: 2, profundidade: 1, altura: 1});
    selEl = nid; salvarRascunho(); desenharTudo(); return;
  }
  if (id === 'remover-el') { if (await perguntar('Tirar o elemento?', 'Só sai do desenho.', 'Tirar')) { M.elementos = M.elementos.filter(e => e.id !== selEl); selEl = null; salvarRascunho(); desenharTudo(); } return; }
  if (id === 'novo-eq') {
    const tipos = M.tipos_de_equipamento || [];
    if (!tipos.length) { ultima('O modelo não tem tipos de aparelho', false); return; }
    const t0 = tipos.find(x => x.id === (equip(selEq) || {}).tipo) || tipos[0];
    const nid = idNovo(t0.id + '-novo');
    M.equipamentos.push({id: nid, tipo: t0.id, nome: 'Novo ' + t0.nome.toLowerCase(), x: M.dimensoes.largura / 2, y: 3, z: 5.5, posicao_estimada: true});
    selEq = nid; sel = new Set([nid]); salvarRascunho(); desenharTudo(); return;
  }
  if (id === 'duplicar') {
    const novo = idNovo(selEq + '-b');
    await salvarAgora();
    const r = await post('/api/templo/duplicar', {id: selEq, novo_id: novo});
    if (r.status !== 200) ultima(r.j.erro, false); else { selEq = novo; await recarregarModelo(); }
    return;
  }
  if (id === 'remover') {
    if (!(await perguntar('Tirar do mapa?', '"' + (equip(selEq) || {}).nome + '" sai do desenho. O endereço DMX continua no modelo e a luz real não é desligada.', 'Tirar'))) return;
    await salvarAgora();
    const r = await post('/api/templo/remover', {id: selEq, apagar_vinculo: false});
    if (r.status !== 200) ultima(r.j.erro, false); else { selEq = null; sel.clear(); await recarregarModelo(); }
    return;
  }
  if (id === 'novo-grupo') {
    const nome = prompt('Nome do grupo:'); if (!nome) return;
    const gid = idNovo(nome.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'grupo');
    M.grupos.push({id: gid, nome, membros: [...sel]}); salvarRascunho(); desenharTudo(); return;
  }
  if (id === 'modelo-igreja') {
    if (!(await perguntar('Carregar o modelo da igreja?', 'Entra como rascunho. O modelo em uso só muda quando você ativar, e endereços e calibrações que já existirem são preservados. Nenhuma luz acende.', 'Carregar'))) return;
    const m = await fetch('/api/templo/modelo-da-igreja', {cache: 'no-store'});
    if (!m.ok) { ultima('O modelo da igreja não veio com esta Ponte', false); return; }
    const r = await post('/api/templo/importar', {modelo: await m.json()});
    ultima(r.status === 200 ? 'Modelo da igreja no rascunho: ' + r.j.problemas.length + ' problema(s)' : r.j.erro, r.status === 200 && !r.j.problemas.length);
    await recarregarModelo(); return;
  }
  if (id === 'ativar') {
    if (!(await perguntar('Ativar o rascunho?', 'O modelo em uso fica guardado como versão anterior. Isso não acende nenhuma luz.', 'Ativar'))) return;
    await salvarAgora();
    const r = await post('/api/templo/ativar', {confirmado: true});
    ultima(r.status === 200 ? 'Modelo ativado (versão ' + r.j.versao + ')' : r.j.erro, r.status === 200); await recarregarModelo(); return;
  }
  if (id === 'descartar') { if (await perguntar('Descartar o rascunho?', 'As mudanças não ativadas se perdem.', 'Descartar')) { await post('/api/templo/descartar'); await recarregarModelo(); } }
});
$('painel').addEventListener('change', async ev => {
  if (modo !== 'modelo') return;
  const t = ev.target;
  if (t.id === 'versoes') {
    const v = t.value; if (!v) return;
    if (!(await perguntar('Abrir a versão como rascunho?', v + '\n\nO modelo em uso só muda se você ativar.', 'Abrir'))) { t.value = ''; return; }
    const r = await post('/api/templo/versao', {versao: v}); if (r.status !== 200) ultima(r.j.erro, false); await recarregarModelo(); return;
  }
  if (t.id === 'importar') {
    const f = t.files[0]; if (!f) return;
    let modelo; try { modelo = JSON.parse(await f.text()); } catch (e) { ultima('Arquivo que não é JSON', false); return; }
    const r = await post('/api/templo/importar', {modelo});
    if (r.status !== 200) ultima(r.j.erro, false);
    else ultima('Importado como rascunho: ' + r.j.problemas.length + ' problema(s)' + ((r.j.preservados || []).length ? ', ' + r.j.preservados.length + ' dado(s) da igreja preservado(s)' : ''), !r.j.problemas.length);
    await recarregarModelo(); return;
  }
  const m = t.dataset.membro;
  if (m) {
    const [gid, eid] = m.split('|'), g = M.grupos.find(x => x.id === gid);
    g.membros = (g.membros || []).filter(x => x !== eid); if (t.checked) g.membros.push(eid);
    salvarRascunho(); redesenhar(); return;
  }
  const c = t.dataset.campo; if (!c) return;
  const v = t.type === 'checkbox' ? t.checked : (t.type === 'number' ? Number(t.value) : t.value);
  const q = equip(selEq);
  if (c === 'nome') M.nome = v;
  else if (c.startsWith('dimensoes.')) M.dimensoes[c.split('.')[1]] = v;
  else if (q && c.startsWith('eq.mira.')) { q.mira = Object.assign({x: +q.x, y: 2.5}, q.mira); if (t.value !== '') q.mira[c.slice(8)] = v; }
  else if (q && c.startsWith('eq.')) { const k = c.slice(3); if (v === '' || v === false) delete q[k]; else q[k] = v; }
  else if (c.startsWith('el.')) { const e = (M.elementos || []).find(x => x.id === selEl); if (e) e[c.slice(3)] = v; }
  salvarRascunho(); desenharTudo();
});

function salvarRascunho() {
  clearTimeout(salvarTimer);
  salvarTimer = setTimeout(async () => {
    if (!R.pode_mudar) return;
    const r = await post('/api/templo/rascunho', {modelo: M});
    if (r.status === 200) { R.problemas = r.j.problemas; R.tem_rascunho = true; estadoModelo(); if (modo === 'modelo') desenharPainel(); }
    else ultima(r.j.erro || 'não gravou o rascunho', false);
  }, 400);
}
async function salvarAgora() { clearTimeout(salvarTimer); if (R.pode_mudar) await post('/api/templo/rascunho', {modelo: M}); }
async function recarregarModelo() {
  const j = await (await fetch('/api/templo', {cache: 'no-store'})).json();
  R = j; M = R.rascunho; M.movimentos = M.movimentos || []; desenharTudo(); desenharCenas();
}

function estadoModelo() {
  const p = R.problemas || [];
  $('estado-modelo').innerHTML = (M.provisorio ? '<b style="color:var(--ambar)">PROVISÓRIO</b> · ' : '') + esc(M.nome || '') + ' · ativo v' + (R.ativo.versao || 0) +
    (R.tem_rascunho ? ' · rascunho com mudanças' : '') + (p.length ? ' · <span style="color:var(--ambar)">' + p.length + ' problema(s)</span>' : '');
}

function desenharLegenda() {
  $('legenda').innerHTML = modo === 'modelo'
    ? '<span>Modelo: arraste luzes na vista “De cima”</span><span><i style="border:1px dashed var(--ambar)"></i>posição estimada</span>'
    : aba === 'cena'
      ? '<span><i style="background:#fff"></i>luz acesa</span><span>sem cor: o modelo ainda não sabe</span>'
      : '<span><i style="background:#fff"></i>luz acesa</span><span>- - - direção estimada</span><span>⊕ mira (arraste)</span><span>· · · par com o mesmo controle</span>';
  $('dica-vista').textContent = modo === 'modelo' ? 'Arraste as luzes na vista “De cima”. Roda do mouse aproxima.'
    : aba === 'cena' ? 'Toque numa luz para ir ao grupo dela. Roda do mouse aproxima.'
      : 'Toque numa cabeça para escolher (Shift soma). Arraste o ⊕ ou toque no chão para mirar.';
}

function desenharPainel() { if (modo === 'modelo') desenharPainelModelo(); else desenharPainelMesa(); }
function desenharTudo() { estadoModelo(); desenharPainel(); desenharLegenda(); atualizarSelo(); redesenhar(); }

// -- barra de cima ------------------------------------------------------------------------
document.querySelectorAll('[data-modo]').forEach(b => b.addEventListener('click', () => {
  modo = b.dataset.modo;
  document.querySelectorAll('[data-modo]').forEach(x => x.setAttribute('aria-checked', x === b));
  if (modo === 'modelo') { movPrevia = null; editMov = null; render.vista('superior'); marcarVista(); }
  document.querySelector('.t-grade').classList.toggle('sem-esq', modo === 'modelo');
  desenharTudo();
}));
function marcarVista() { document.querySelectorAll('[data-vista]').forEach(x => x.setAttribute('aria-checked', x.dataset.vista === render.vista())); }
document.querySelectorAll('[data-vista]').forEach(b => b.addEventListener('click', () => { render.vista(b.dataset.vista); marcarVista(); redesenhar(); }));
$('zoom-mais').onclick = () => render.zoom(1.2);
$('zoom-menos').onclick = () => render.zoom(1 / 1.2);
$('zoom-0').onclick = () => render.zoom(null);
window.addEventListener('resize', () => { if (M) redesenhar(); });
document.addEventListener('keydown', ev => {
  if (ev.target.closest('input,textarea,select') || modo !== 'mesa') return;
  if (ev.key === 'Escape') { sel.clear(); desenharTudo(); }
  const dir = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]}[ev.key];
  if (dir && moveisDaSelecao().length) {
    ev.preventDefault();
    const b = $('painel').querySelector('[data-pt="' + dir.join(',') + '"]'); if (b) b.click();
  }
});

// Luzes do templo (Tuya) no desenho, acesas ou apagadas. Ler cada uma vai a
// rede: de 15 em 15 s, e so com a aba aberta.
let luzesTemplo = {};
async function lerLuzesTemplo() {
  if (document.hidden) return;
  try {
    const r = await fetch('/api/luzes-templo', {cache: 'no-store'});
    if (!r.ok) return;
    const novo = {};
    ((await r.json()).luzes || []).forEach(l => { novo[l.id] = l.ligada === true; });
    if (JSON.stringify(novo) !== JSON.stringify(luzesTemplo)) { luzesTemplo = novo; if (M) redesenhar(); }
  } catch (e) { /* tenta de novo */ }
}
lerLuzesTemplo();
setInterval(lerLuzesTemplo, 15000);

// O retrato do servidor: so o que nao atrapalha a edicao (cena no ar, modo real).
setInterval(async () => {
  try {
    const j = await (await fetch('/api/templo', {cache: 'no-store'})).json();
    if (!R) return;
    const mudouCena = (j.virtual || {}).cena !== (R.virtual || {}).cena;
    const beamMudou = JSON.stringify(j.beam) !== JSON.stringify(R.beam);
    R.beam = j.beam;
    if (beamMudou && modo === 'mesa' && !$('painel').contains(document.activeElement)) { desenharPainel(); redesenhar(); }
    R.virtual = j.virtual; R.estudio = j.estudio; R.calibrando = j.calibrando;
    atualizarSelo();
    if (mudouCena) desenharCenas();
    const at = j.atualizacao || {};
    $('faixa').hidden = !at.disponivel;
    if (at.disponivel) $('faixa').innerHTML = 'Esta Ponte está desatualizada (o “Ao vivo” e as novidades da mesa vêm na versão nova). <a href="/" style="color:#fff;text-decoration:underline">Atualize pelo painel</a>, fora do culto.';
    $('alertas').innerHTML = j.calibrando ? '<span class="alerta">Calibração aberta em /calibrar: o estúdio não manda nada até ela fechar</span>' : '';
  } catch (e) { /* tenta de novo */ }
}, 3000);

window.addEventListener('beforeunload', ev => { if (CE.nome !== null && sujo()) { ev.preventDefault(); ev.returnValue = ''; } });

carregar();
