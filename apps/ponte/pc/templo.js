// Mesa de luz sobre o modelo do templo (/templo).
//
// Camadas (LEIA-ME v0.2): MODELO (rascunho do templo) -> ESTADO VIRTUAL
// (cena de partida + o que a mesa pede) -> DESENHO (templo-render.js). Nada
// vai para as luzes por padrao. "Aplicar no palco" e um modo explicito,
// confirmado, com prazo, so no PC da projecao; mira e movimento reais so com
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
const NOME_PAPEL = {movel: 'Cabeças móveis', fixa: 'Fixas do teto', cortina: 'Cortina', frente: 'Frente', camera: 'Câmeras'};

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
    if (modo === 'mesa' && h && h.tipo === 'chao' && moveisDaSelecao().length && miraAtiva) { mirar(h.ponto, true); return; }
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
let miraAtiva = false;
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
  (M.equipamentos || []).forEach(e => { E[e.id] = Object.assign({}, base.estado[e.id] || (base.cena ? {} : {})); });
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
  R = j; M = R.rascunho;
  M.movimentos = M.movimentos || [];
  if (base.cena === null && R.virtual && R.virtual.cena && (R.cenas_luz || []).includes(R.virtual.cena)) await escolherCena(R.virtual.cena, true);
  desenharTudo();
  desenharCenas();
}

async function lerCena(nome) {
  if (miniaturas[nome]) return miniaturas[nome];
  const r = await fetch('/api/templo/cena/' + encodeURIComponent(nome), {cache: 'no-store'});
  if (!r.ok) return null;
  miniaturas[nome] = await r.json();
  return miniaturas[nome];
}

async function escolherCena(nome, quieto) {
  if (!quieto && Object.keys(INT).length && !(await perguntar('Trocar a cena de partida?', 'Os ajustes feitos aqui e ainda não salvos se perdem.', 'Trocar'))) return;
  const c = await lerCena(nome);
  base = {cena: nome, estado: c ? c.estado : {}};
  INT = c && c.intencoes ? JSON.parse(JSON.stringify(c.intencoes)) : {};
  if (!quieto) { desenharTudo(); desenharCenas(); }
}

// -- cenas (esquerda) --------------------------------------------------------------------
function desenharCenas() {
  const cenas = R.cenas_luz || [];
  $('cena-base').textContent = base.cena ? 'partindo de: ' + base.cena : 'sem cena de partida';
  const semEnderecos = !(M.vinculos || []).length;
  $('cenas').innerHTML = (semEnderecos ? '<p class="nota" style="grid-column:1/-1">O modelo ainda não tem endereços DMX: as cenas salvas aparecem apagadas no desenho (associe os pares na calibração).</p>' : '') +
    cenas.map(n => '<button type="button" class="t-cena" data-cena="' + esc(n) + '" aria-pressed="' + (n === base.cena) + '">' +
    (R.virtual && R.virtual.cena === n ? '<b class="no-palco">NO PALCO</b>' : '') + '<canvas width="200" height="125"></canvas><span>' + esc(n) + '</span></button>').join('') +
    '<button type="button" class="t-cena nova" id="cena-vazia">Começar do zero</button>';
  cenas.forEach(async n => {
    const c = await lerCena(n);
    const cv = $('cenas').querySelector('[data-cena="' + CSS.escape(n) + '"] canvas');
    if (!cv || !c) return;
    TemploRender.criar(cv, {vista: 'palco', interativo: false, rotulos: false, cadeiras: false}).modelo(M).estado(c.estado).desenhar();
  });
}
$('cenas').addEventListener('click', ev => {
  const b = ev.target.closest('[data-cena]');
  if (b) { escolherCena(b.dataset.cena); return; }
  if (ev.target.closest('#cena-vazia')) {
    (Object.keys(INT).length ? perguntar('Começar do zero?', 'Os ajustes não salvos se perdem.', 'Começar') : Promise.resolve(true)).then(ok => {
      if (!ok) return; base = {cena: '', estado: {}}; INT = {}; desenharTudo(); desenharCenas();
    });
  }
});

// -- arvore de luzes ----------------------------------------------------------------------
function escolher(id, somar) {
  const unid = TemploRender.companheiros(M, id);
  const ja = unid.every(i => sel.has(i));
  if (!somar) sel = new Set();
  unid.forEach(i => (ja && somar) ? sel.delete(i) : sel.add(i));
  if (modo === 'modelo') selEq = id;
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

function desenharArvore() {
  const E = estadoVirtual();
  const grupos = (M.grupos || []).map(g => {
    const ids = new Set(); (g.membros || []).forEach(m => TemploRender.companheiros(M, m).forEach(i => ids.add(i)));
    const ativo = ids.size && [...ids].every(i => sel.has(i)) && ids.size === sel.size;
    return '<button type="button" class="chip" data-grupo="' + esc(g.id) + '" aria-pressed="' + ativo + '" title="' + esc((g.membros || []).length + ' aparelho(s)') + '">' + esc(g.nome) + '</button>';
  }).join('');
  const porPapel = {};
  (M.equipamentos || []).forEach(e => (porPapel[papel(e)] = porPapel[papel(e)] || []).push(e));
  let h = '<div class="t-grupos">' + grupos + '</div>';
  ['movel', 'fixa', 'cortina', 'frente', 'camera'].forEach(p => {
    const lista = porPapel[p]; if (!lista) return;
    h += '<div class="t-sub">' + NOME_PAPEL[p] + ' · ' + lista.length + '</div><ul class="t-aparelhos">' + lista.map(e => {
      const s = E[e.id] || {}, acesa = !s.desconhecido && (s.intensidade == null ? !!s.cor : s.intensidade > 0);
      const cor = acesa ? TemploRender.corDe(s.cor || '#fff4e0') : 'transparent';
      const par = e.par ? '<span class="tag" title="' + (e.mesmo_lado_do_par === false ? 'par invertido' : 'mesmo lado') + '">PAR ' + esc(e.par) + (e.mesmo_lado_do_par === false ? ' ⇄' : '') + '</span>' : '';
      const conf = p === 'movel' ? '<span class="conf conf-' + estadoCal(e) + '">' + estadoCal(e) + '</span>' : (!e.vinculo && p !== 'camera' ? '<span class="tag" title="sem endereço DMX: só no desenho">DESENHO</span>' : '');
      return '<li><button type="button" data-eq="' + esc(e.id) + '" aria-pressed="' + sel.has(e.id) + '"><span class="bola" style="background:' + cor + '"></span>' +
        '<span class="nm">' + esc(e.nome) + '</span>' + par + conf + '</button></li>';
    }).join('') + '</ul>';
  });
  $('arvore').innerHTML = h;
}
$('arvore').addEventListener('click', ev => {
  const g = ev.target.closest('[data-grupo]'); if (g) { escolherGrupo(g.dataset.grupo); return; }
  const e = ev.target.closest('[data-eq]'); if (e) escolher(e.dataset.eq, ev.shiftKey || ev.metaKey || ev.ctrlKey);
});
$('limpar-sel').onclick = () => { sel.clear(); desenharTudo(); };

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
  redesenhar(); desenharArvore(); desenharPainel(); desenharCenasMarcadas();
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
function desenharCenasMarcadas() { $('cena-base').textContent = (base.cena ? 'partindo de: ' + base.cena : 'sem cena de partida') + (Object.keys(INT).length ? ' · com ajustes' : ''); }

function desenharPainelMesa() {
  const refs = refsDaSelecao();
  const E = estadoVirtual();
  let h = '';
  if (!refs.length) {
    h += '<div class="bloco"><h3>Escolha luzes</h3><p class="nota">Toque numa luz no desenho ou na lista, ou num grupo. As duas cabeças de um par vêm juntas: elas dividem o mesmo controle.</p></div>';
  } else {
    const nomes = [...sel].map(id => (equip(id) || {}).nome).filter(Boolean);
    h += '<div class="bloco"><h3>' + esc(nomes.length > 3 ? nomes.length + ' luzes' : nomes.join(', ')) + '</h3>';
    const pares = refs.map(r => TemploRender.companheiros(M, r)).filter(l => l.length > 1);
    if (pares.length) h += '<div class="aviso-par">' + pares.map(l => l.map(i => equip(i).nome).join(' + ') +
      (l.some(i => equip(i).mesmo_lado_do_par === false) ? ' (invertido: com o mesmo valor, cada uma vai para um lado)' : ' (mesmo lado: fachos paralelos)')).join(' · ') +
      ' dividem o mesmo controle e mexem juntas.</div>';
    const semEnd = refs.filter(id => { const e = equip(id); return !e.vinculo && papel(e) !== 'camera'; });
    if (semEnd.length) h += '<div class="aviso-t">' + semEnd.length + ' sem endereço DMX: ajuste só no desenho até associar.</div>';
    const semCanal = refs.filter(id => !Object.keys(tipoDe(equip(id)).canais || {}).length && papel(equip(id)) !== 'camera');
    if (semCanal.length) h += '<p class="nota">Perfil de canais pendente: cor e força aqui são ilustrativas.</p>';
    h += '</div>';
    const r0 = INT[refs[0]] || {}, s0 = E[refs[0]] || {};
    const corAtual = r0.cor || s0.cor || null;
    h += '<div class="bloco"><div class="titulo-area">Cor</div><div class="paleta">' + PALETA.map(([n, hx]) => '<button type="button" title="' + n + '" data-cor="' + hx + '" aria-pressed="' + (String(corAtual).toLowerCase() === hx) + '" style="background:' + hx + '"></button>').join('') +
      '<input type="color" id="cor-livre" value="' + esc(/^#[0-9a-f]{6}$/i.test(corAtual || '') ? corAtual : '#ffffff') + '" title="Outra cor"></div>' +
      '<div class="linha-r"><span>Força</span><input type="range" id="forca" min="0" max="100" step="1" value="' + (r0.intensidade != null ? r0.intensidade : (s0.intensidade != null ? s0.intensidade : 100)) + '"><output id="forca-v">' +
      (r0.intensidade != null ? r0.intensidade : (s0.intensidade != null ? s0.intensidade : 100)) + '%</output></div>' +
      '<p class="nota">A cor da tela é a cor pedida; nas luzes sem perfil de cor confirmado ela não é a cor real.</p></div>';
    const moveis = moveisDaSelecao();
    if (moveis.length) {
      const m0 = INT[moveis[0]] || {}, sm = E[moveis[0]] || {};
      const conf = moveis.map(id => estadoCal(equip(id)));
      h += '<div class="bloco"><div class="cab"><span class="titulo-area">Direção</span><span class="conf conf-' + conf[0] + '">' + conf[0] + '</span></div>' +
        '<label class="nota"><input type="checkbox" id="mira-ativa"' + (miraAtiva ? ' checked' : '') + '> tocar no chão mira as cabeças escolhidas</label>' +
        '<div style="display:flex;gap:12px;align-items:center"><div class="mira">' +
        '<span></span><button type="button" data-pt="0,-1" title="tilt −">▲</button><span></span>' +
        '<button type="button" data-pt="-1,0" title="pan −">◀</button><span class="meio" style="display:grid;place-items:center">' + (m0.pan != null || sm.pan != null ? (m0.pan != null ? m0.pan : sm.pan) + '/' + (m0.tilt != null ? m0.tilt : sm.tilt) : '—') + '</span><button type="button" data-pt="1,0" title="pan +">▶</button>' +
        '<span></span><button type="button" data-pt="0,1" title="tilt +">▼</button><span></span></div>' +
        '<div class="nota" style="flex:1">Setas: valor de pan/tilt (passo <select id="passo-pt" class="campo-t" style="width:auto;height:26px"><option>1</option><option selected>4</option><option>10</option></select>).' +
        (conf.every(c => c === 'validado') ? '' : ' Sem calibração validada, a direção desenhada é <b>estimada</b> e a mira não vai ao palco.') + '</div></div>' +
        (m0.alvo ? '<p class="nota">Mira: x ' + m0.alvo.x + ' m, y ' + m0.alvo.y + ' m <button type="button" class="bt peq" id="sem-mira">Tirar mira</button></p>' : '') + '</div>';
    }
    if (refs.some(id => INT[id])) h += '<div class="bloco"><button type="button" class="bt peq" id="desfazer-sel">Voltar estas luzes à cena</button></div>';
  }
  h += htmlMovimentos();
  h += htmlSalvarEAplicar();
  $('painel').innerHTML = h;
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

function htmlSalvarEAplicar() {
  const real = R.estudio && R.estudio.real;
  let h = '<div class="bloco"><div class="titulo-area">Cena</div>' +
    '<div class="f2"><label>Nome<input class="campo-t" id="cena-nome" placeholder="ex.: Louvor azul" value="' + esc(base.cena && Object.keys(INT).length ? '' : '') + '"></label>' +
    '<label>Movimento padrão<select class="campo-t" id="cena-mov"><option value="">nenhum</option>' + (R.movimentos || []).map(m => '<option value="' + esc(m.id) + '">' + esc(m.nome) + '</option>').join('') + '</select></label></div>' +
    '<div class="linha-botoes"><button type="button" class="bt forte" id="cena-salvar"' + (R.pode_mudar && base.cena != null ? '' : ' disabled') + '>Salvar como cena</button>' +
    '<span class="nota">' + (base.cena ? 'parte de “' + esc(base.cena) + '”' : 'parte do zero') + '; só vai para o palco quando alguém escolher a cena.</span></div></div>';
  h += '<div class="bloco">' + (real
    ? '<div class="t-real"><strong>Luzes reais ligadas</strong><span class="nota">O que mudar aqui vai para o palco até ' + new Date((R.estudio.ate || 0) * 1000).toLocaleTimeString('pt-BR', {timeStyle: 'short'}) +
      '. Mira e movimento só em cabeças validadas.</span><div class="linha-botoes"><button type="button" class="bt peq" id="real-enviar">Mandar de novo</button><button type="button" class="bt peq perigo" id="real-sair">Desligar luzes reais</button></div></div>'
    : '<button type="button" class="bt" id="real-entrar"' + (R.pode_mudar ? '' : ' disabled title="Só no PC da projeção"') + '>Testar no palco…</button><p class="nota">Pede confirmação, vale por 30 min e começa da cena que está no ar.</p>') + '</div>';
  return h;
}

async function mandarReal() {
  if (!R.estudio || !R.estudio.real) return;
  const r = await post('/api/templo/estudio/aplicar', {intencoes: INT});
  mostrarAvisos(r.status === 200 ? r.j.avisos : [r.j.erro], r.status === 200);
}
function mostrarAvisos(lista, ok) {
  const l = (lista || []).filter(Boolean);
  $('avisos').innerHTML = l.length ? l.slice(0, 4).map(a => '<div class="' + (ok ? 'ok' : '') + '">▲ ' + esc(a) + '</div>').join('') : '';
}

$('painel').addEventListener('click', async ev => {
  const t = ev.target;
  if (modo === 'modelo') return;
  const cor = t.closest('[data-cor]'); if (cor) { mudar({cor: cor.dataset.cor}); return; }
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
  if (id === 'cena-salvar') { salvarCena(); return; }
  if (id === 'real-entrar') { entrarReal(); return; }
  if (id === 'real-sair') { await post('/api/templo/estudio/real', {ligar: false}); R.estudio = {real: false}; atualizarSelo(); desenharPainel(); return; }
  if (id === 'real-enviar') { mandarReal(); }
});
$('painel').addEventListener('input', ev => {
  if (modo !== 'mesa') return;
  const t = ev.target;
  if (t.id === 'forca') { $('forca-v').textContent = t.value + '%'; refsDaSelecao().forEach(r => { INT[r] = Object.assign({}, INT[r], {intensidade: Number(t.value)}); }); redesenhar(); desenharArvore(); return; }
  if (t.id === 'cor-livre') { refsDaSelecao().forEach(r => { INT[r] = Object.assign({}, INT[r], {cor: t.value}); }); redesenhar(); desenharArvore(); return; }
  if (editMov && t.id && t.id.startsWith('mv-')) {
    const k = {'mv-nome': 'nome', 'mv-seg': 'segundos', 'mv-raio': 'raio_m', 'mv-larg': 'largura_m', 'mv-def': 'defasagem'}[t.id];
    if (k) { editMov[k] = k === 'nome' ? t.value : Number(t.value); redesenhar(); }
  }
});
$('painel').addEventListener('change', ev => {
  if (modo !== 'mesa') return;
  const t = ev.target;
  if (t.id === 'forca' || t.id === 'cor-livre') { desenharPainel(); if (R.estudio && R.estudio.real) mandarReal(); }
  if (t.id === 'mira-ativa') { miraAtiva = t.checked; }
  if (t.id === 'mv-tipo') { editMov.tipo = t.value; if (t.value === 'percurso') editMov.pontos = editMov.pontos || []; desenharPainel(); redesenhar(); }
});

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

async function salvarCena() {
  const nome = ($('cena-nome').value || '').trim();
  if (!nome) { ultima('Dê um nome para a cena', false); $('cena-nome').focus(); return; }
  const corpo = {nome, base: base.cena || '', intencoes: INT, movimento: $('cena-mov').value};
  if (!base.cena) { ultima('Escolha uma cena de partida (a cena guarda o quadro inteiro)', false); return; }
  let r = await post('/api/templo/estudio/salvar-cena', corpo);
  if (r.status === 409 && r.j.confirmar) {
    if (!(await perguntar('Sobrescrever?', r.j.erro, 'Sobrescrever'))) return;
    r = await post('/api/templo/estudio/salvar-cena', Object.assign(corpo, {confirmado: true}));
  }
  if (r.status !== 200) { ultima(r.j.erro || 'não deu certo', false); return; }
  ultima('Cena salva: ' + nome, true);
  mostrarAvisos(r.j.avisos, true);
  delete miniaturas[nome];
  const j = await (await fetch('/api/templo', {cache: 'no-store'})).json();
  R.cenas_luz = j.cenas_luz; R.virtual = j.virtual;
  base.cena = nome; desenharCenas();
}

async function entrarReal() {
  if (!(await perguntar('Testar no palco?', 'O que mudar aqui vai para as luzes de verdade, por 30 minutos, partindo da cena no ar. Mira e movimento só em cabeças com calibração validada.', 'Ligar luzes reais'))) return;
  let r = await post('/api/templo/estudio/real', {ligar: true, confirmado: true});
  if (r.status === 409 && r.j.durante_culto) {
    if (!(await perguntar('O culto está em andamento', r.j.erro, 'Mexer mesmo assim'))) return;
    r = await post('/api/templo/estudio/real', {ligar: true, confirmado: true, durante_culto: true});
  }
  if (r.status !== 200) { ultima(r.j.erro || 'não deu certo', false); return; }
  R.estudio = {real: true, ate: r.j.ate}; atualizarSelo(); desenharPainel(); mandarReal();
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
    '<select id="versoes" class="campo-t" style="width:auto;height:30px"><option value="">Versões…</option>' + (R.versoes || []).map(v => '<option>' + esc(v) + '</option>').join('') + '</select></div>';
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
    salvarRascunho(); desenharArvore(); redesenhar(); return;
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
    : '<span><i style="background:#fff"></i>luz acesa</span><span>- - - direção estimada</span><span>⊕ mira (arraste)</span><span>· · · par com o mesmo controle</span>';
}

function desenharPainel() { if (modo === 'modelo') desenharPainelModelo(); else desenharPainelMesa(); }
function desenharTudo() { estadoModelo(); desenharArvore(); desenharPainel(); desenharLegenda(); atualizarSelo(); redesenhar(); desenharCenasMarcadas(); }

// -- barra de cima ------------------------------------------------------------------------
document.querySelectorAll('[data-modo]').forEach(b => b.addEventListener('click', () => {
  modo = b.dataset.modo;
  document.querySelectorAll('[data-modo]').forEach(x => x.setAttribute('aria-checked', x === b));
  if (modo === 'modelo') { movPrevia = null; editMov = null; render.vista('superior'); marcarVista(); }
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

// O retrato do servidor: so o que nao atrapalha a edicao (cena no ar, modo real).
setInterval(async () => {
  try {
    const j = await (await fetch('/api/templo', {cache: 'no-store'})).json();
    if (!R) return;
    const mudouCena = (j.virtual || {}).cena !== (R.virtual || {}).cena;
    R.virtual = j.virtual; R.estudio = j.estudio; R.calibrando = j.calibrando;
    atualizarSelo();
    if (mudouCena) desenharCenas();
    $('alertas').innerHTML = j.calibrando ? '<span class="alerta">Calibração aberta em /calibrar: o estúdio não manda nada até ela fechar</span>' : '';
  } catch (e) { /* tenta de novo */ }
}, 3000);

carregar();
