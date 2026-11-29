// Editor do modelo do templo. O RENDERIZADOR so desenha o modelo e o estado
// virtual (cor da cena atual por grupo); ele nao conhece DMX nem manda nada.
// Mexer aqui grava o RASCUNHO; ativar e um botao com confirmacao.
'use strict';

const $ = id => document.getElementById(id);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const H = {'Content-Type': 'application/json', 'X-Ponte-Operador': '1'};
const NS = 'http://www.w3.org/2000/svg';

let R = null;         // resposta de /api/templo
let M = null;         // o rascunho em edicao
let sel = null;       // id do equipamento selecionado
let selEl = null;     // id do elemento selecionado
let salvarTimer = null;

async function post(url, corpo) {
  const r = await fetch(url, {method: 'POST', headers: H, body: JSON.stringify(corpo || {})});
  let j = {}; try { j = await r.json(); } catch (e) {}
  return {status: r.status, j};
}

async function carregar() {
  const r = await fetch('/api/templo', {cache: 'no-store'});
  R = await r.json();
  if (!r.ok) { $('faixa').textContent = R.erro; $('faixa').hidden = false; return; }
  M = R.rascunho;
  $('versoes').innerHTML = '<option value="">Versões anteriores…</option>' + R.versoes.map(v => '<option value="' + v + '">' + v + '</option>').join('');
  document.querySelectorAll('#barra-acoes button, #barra-acoes select, #importar').forEach(b => b.disabled = !R.pode_mudar);
  desenharTudo();
}

function estadoModelo() {
  const p = R.problemas || [];
  $('estado-modelo').innerHTML = (M.provisorio ? '<b style="color:var(--ambar)">PROVISÓRIO</b> · ' : '') + 'ativo v' + (R.ativo.versao || 0) +
    (R.tem_rascunho ? ' · rascunho com mudanças' : '') + (p.length ? ' · <span style="color:var(--ambar)">' + p.length + ' problema(s)</span>' : '');
  $('ativar').disabled = !R.pode_mudar || !R.tem_rascunho || p.length > 0;
  $('descartar').disabled = !R.pode_mudar || !R.tem_rascunho;
}

function salvarRascunho() {
  clearTimeout(salvarTimer);
  salvarTimer = setTimeout(async () => {
    if (!R.pode_mudar) return;
    const r = await post('/api/templo/rascunho', {modelo: M});
    if (r.status === 200) { R.problemas = r.j.problemas; R.tem_rascunho = true; estadoModelo(); desenharPainel(); }
  }, 400);
}

// -- projecao 2.5D --------------------------------------------------------------
function camera() {
  const vista = (M.vistas || [])[0] || {angulo: 32, escala_profundidade: 0.45};
  const el = $('vista'), W = el.clientWidth || 800, Hh = el.clientHeight || 500;
  const d = M.dimensoes, a = (vista.angulo || 32) * Math.PI / 180, k = vista.escala_profundidade || 0.45;
  const larguraTela = d.largura + d.profundidade * k * Math.cos(a);
  const alturaTela = d.altura + d.profundidade * k * Math.sin(a);
  const s = Math.min((W - 40) / larguraTela, (Hh - 40) / alturaTela);
  return {s, a, k, ox: 20, oy: 20 + d.altura * s};
}
function proj(c, x, y, z) { return [c.ox + (x + y * c.k * Math.cos(c.a)) * c.s, c.oy + (y * c.k * Math.sin(c.a) - z) * c.s]; }
function desproj(c, sx, sy, z) {
  const y = ((sy - c.oy) / c.s + z) / (c.k * Math.sin(c.a));
  return [(sx - c.ox) / c.s - y * c.k * Math.cos(c.a), y];
}
function el(tag, attrs, pai) { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (pai) pai.appendChild(e); return e; }
function pontos(arr) { return arr.map(p => p.join(',')).join(' '); }

const COR_ELEMENTO = {palco: '#2a2f3d', telao: '#3b4d7a', pulpito: '#5a4632', plateia: '#161b25', parede: '#20252f', teto: '#20252f', tela: '#3b4d7a', porta: '#3a2f2a', outro: '#2b2b2b'};

function grupoDe(eid) { return (M.grupos || []).find(g => (g.membros || []).includes(eid)); }

// -- estudio: intencoes virtuais (o que o operador quer), por refletor ou grupo --
let INT = {};             // {alvo: {cor, intensidade, pan, tilt, alvo:{x,y}}}
let alvoEstudio = '';     // grupo ou refletor sendo ajustado
const HEX = {vermelho: '#ff0000', laranja: '#ff5a00', ambar: '#ffa000', amarelo: '#ffdc00', verde: '#00ff28', ciano: '#00dcff',
  azul: '#0028ff', roxo: '#8c00ff', rosa: '#ff28a0', branco: '#ffffff'};
function intencaoDe(eid) {
  const g = grupoDe(eid);
  return Object.assign({}, g ? INT[g.id] || {} : {}, INT[eid] || {});
}
function corVirtual(eid, corDaCena) {
  const i = intencaoDe(eid);
  return i.cor ? (HEX[i.cor] || i.cor) : corDaCena;
}
function forcaVirtual(eid) { const i = intencaoDe(eid); return i.intensidade == null ? 1 : Math.max(0.05, i.intensidade / 100); }

function desenharVista() {
  const svg = $('vista');
  svg.innerHTML = '';
  const c = camera(), d = M.dimensoes;
  // chao e paredes do fundo
  el('polygon', {points: pontos([proj(c, 0, 0, 0), proj(c, d.largura, 0, 0), proj(c, d.largura, d.profundidade, 0), proj(c, 0, d.profundidade, 0)]), fill: '#0E1219', stroke: '#2A3242'}, svg);
  el('polygon', {points: pontos([proj(c, 0, 0, 0), proj(c, d.largura, 0, 0), proj(c, d.largura, 0, d.altura), proj(c, 0, 0, d.altura)]), fill: '#0B0E14', stroke: '#2A3242'}, svg);
  for (let y = 2; y < d.profundidade; y += 2) el('line', {x1: proj(c, 0, y, 0)[0], y1: proj(c, 0, y, 0)[1], x2: proj(c, d.largura, y, 0)[0], y2: proj(c, d.largura, y, 0)[1], stroke: '#141A24'}, svg);
  // elementos (caixas)
  (M.elementos || []).slice().sort((a, b) => a.y - b.y).forEach(e => {
    const x = +e.x, y = +e.y, z = +e.z || 0, w = +e.largura || 0, p = +e.profundidade || 0, h = +e.altura || 0;
    const cor = COR_ELEMENTO[e.tipo] || '#333';
    el('polygon', {points: pontos([proj(c, x, y, z + h), proj(c, x + w, y, z + h), proj(c, x + w, y + p, z + h), proj(c, x, y + p, z + h)]), fill: cor, stroke: '#3a4458', opacity: .95}, svg);
    if (h > 0) el('polygon', {points: pontos([proj(c, x, y + p, z), proj(c, x + w, y + p, z), proj(c, x + w, y + p, z + h), proj(c, x, y + p, z + h)]), fill: cor, stroke: '#3a4458', opacity: .75}, svg);
    const t = proj(c, x + w / 2, y + p / 2, z + h);
    el('text', {x: t[0], y: t[1] + 4, fill: '#8C97AB', 'font-size': 11, 'text-anchor': 'middle'}, svg).textContent = e.nome;
  });
  // fachos (virtuais)
  const cores = (R.virtual || {}).cor_por_grupo || {};
  (M.equipamentos || []).forEach(q => {
    const g = grupoDe(q.id), cor = corVirtual(q.id, g && cores[g.id]);
    const mira = intencaoDe(q.id).alvo || q.mira || {x: q.x, y: q.y};
    if (!cor) return;
    const raio = 0.7;
    const a1 = proj(c, +q.x, +q.y, +q.z), b1 = proj(c, mira.x - raio, mira.y, 0), b2 = proj(c, mira.x + raio, mira.y, 0);
    const f = forcaVirtual(q.id);
    el('polygon', {points: pontos([a1, b1, b2]), fill: cor, opacity: .22 * f}, svg);
    const centro = proj(c, mira.x, mira.y, 0);
    el('ellipse', {cx: centro[0], cy: centro[1], rx: raio * c.s, ry: raio * c.s * c.k * Math.sin(c.a), fill: cor, opacity: .35 * f}, svg);
  });
  // percursos (so desenho)
  (M.percursos || []).forEach(pc => {
    if (!pc.pontos || pc.pontos.length < 2) return;
    el('polyline', {points: pontos(pc.pontos.map(pt => proj(c, pt.x, pt.y, 0))), fill: 'none', stroke: '#5B8CFF', 'stroke-dasharray': '6 4', opacity: .7}, svg);
  });
  // equipamentos e alvos
  (M.equipamentos || []).forEach(q => {
    const g = grupoDe(q.id), cor = corVirtual(q.id, g && cores[g.id]) || '#8C97AB';
    const p = proj(c, +q.x, +q.y, +q.z), chao = proj(c, +q.x, +q.y, 0);
    el('line', {x1: p[0], y1: p[1], x2: chao[0], y2: chao[1], stroke: '#2A3242', 'stroke-dasharray': '3 3'}, svg);
    const bola = el('circle', {cx: p[0], cy: p[1], r: q.id === sel ? 9 : 7, fill: cor, stroke: q.id === sel ? '#fff' : '#0B0E14', 'stroke-width': 2, 'data-eq': q.id, style: 'cursor:grab'}, svg);
    el('title', {}, bola).textContent = q.nome + (g ? ' · ' + g.nome : '');
    const miraQ = intencaoDe(q.id).alvo || q.mira;
    if (miraQ) {
      const m = proj(c, miraQ.x, miraQ.y, 0);
      const alvo = el('text', {x: m[0], y: m[1] + 5, fill: q.id === sel ? '#fff' : '#5D677A', 'font-size': 14, 'text-anchor': 'middle', 'data-mira': q.id, style: 'cursor:crosshair'}, svg);
      alvo.textContent = '◎';
    }
  });
}

// arrastar refletor (no plano da altura dele) e alvo (no chao)
let arrasto = null;
$('vista').addEventListener('pointerdown', ev => {
  const alvo = ev.target.closest('[data-eq],[data-mira]');
  if (!alvo) return;
  const id = alvo.getAttribute('data-eq') || alvo.getAttribute('data-mira');
  sel = id;
  if (!R.pode_mudar) { desenharTudo(); return; }
  arrasto = {id, mira: !!alvo.getAttribute('data-mira')};
  $('vista').setPointerCapture(ev.pointerId);
  desenharTudo();
});
$('vista').addEventListener('pointermove', ev => {
  if (!arrasto) return;
  const q = M.equipamentos.find(e => e.id === arrasto.id); if (!q) return;
  const caixa = $('vista').getBoundingClientRect(), c = camera();
  const [x, y] = desproj(c, ev.clientX - caixa.left, ev.clientY - caixa.top, arrasto.mira ? 0 : +q.z);
  const lim = (v, max) => Math.round(Math.max(0, Math.min(max, v)) * 10) / 10;
  if (gravandoPercurso) return;
  if (arrasto.mira && modoEstudio) { INT[q.id] = Object.assign(INT[q.id] || {}, {alvo: {x: lim(x, M.dimensoes.largura), y: lim(y, M.dimensoes.profundidade)}}); }
  else if (arrasto.mira) q.mira = {x: lim(x, M.dimensoes.largura), y: lim(y, M.dimensoes.profundidade)};
  else { q.x = lim(x, M.dimensoes.largura); q.y = lim(y, M.dimensoes.profundidade); }
  desenharVista();
});
$('vista').addEventListener('pointerup', () => {
  if (!arrasto) return;
  const era = arrasto; arrasto = null;
  if (era.mira && modoEstudio) { mandarReal({[era.id]: {alvo: INT[era.id].alvo}}); desenharEstudio(); return; }
  salvarRascunho(); desenharPainel();
});
// clicar no chao enquanto grava um percurso acrescenta um ponto
$('vista').addEventListener('click', ev => {
  if (!gravandoPercurso || ev.target.closest('[data-eq],[data-mira]')) return;
  const caixa = $('vista').getBoundingClientRect(), c = camera();
  const [x, y] = desproj(c, ev.clientX - caixa.left, ev.clientY - caixa.top, 0);
  gravandoPercurso.pontos.push({x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10});
  desenharVista(); desenharEstudio();
});
window.addEventListener('resize', () => M && desenharVista());

// -- painel de edicao ------------------------------------------------------------
function campo(rotulo, html) { return '<span>' + rotulo + '</span>' + html; }
function inp(caminho, valor, tipo) { return '<input data-campo="' + caminho + '" type="' + (tipo || 'text') + '" step="0.1" value="' + esc(valor == null ? '' : valor) + '">'; }

function desenharPainel() {
  const d = M.dimensoes, q = (M.equipamentos || []).find(e => e.id === sel);
  let h = '<div class="nota">' + esc(M.observacoes || '') + '</div>';
  (R.problemas || []).forEach(p => { h += '<div class="problema">▲ ' + esc(p) + '</div>'; });
  h += '<details open><summary>Espaço</summary><div class="f">' + campo('Nome', inp('nome', M.nome)) +
    campo('Larg × prof × alt (m)', '<div class="xyz">' + inp('dimensoes.largura', d.largura, 'number') + inp('dimensoes.profundidade', d.profundidade, 'number') + inp('dimensoes.altura', d.altura, 'number') + '</div>') + '</div></details>';
  h += '<details' + (q ? ' open' : '') + '><summary>Refletores e câmeras (' + (M.equipamentos || []).length + ')</summary>' +
    '<ul class="lista" style="margin-top:6px">' + (M.equipamentos || []).map(e => '<li class="item' + (e.id === sel ? ' sel' : '') + '" data-sel="' + esc(e.id) + '" style="cursor:pointer"><span class="nome">' + esc(e.nome) +
      '</span><span class="det">' + esc((grupoDe(e.id) || {}).nome || 'sem grupo') + '</span></li>').join('') + '</ul>';
  if (q) {
    const vinc = (M.vinculos || []).find(v => v.id === q.vinculo);
    h += '<div class="f">' + campo('Nome', inp('eq.nome', q.nome)) +
      campo('Tipo', '<select data-campo="eq.tipo">' + (M.tipos_de_equipamento || []).map(t => '<option value="' + esc(t.id) + '"' + (t.id === q.tipo ? ' selected' : '') + '>' + esc(t.nome) + '</option>').join('') + '</select>') +
      campo('x · y · altura', '<div class="xyz">' + inp('eq.x', q.x, 'number') + inp('eq.y', q.y, 'number') + inp('eq.z', q.z, 'number') + '</div>') +
      campo('Grupo', '<select data-campo="eq.grupo"><option value="">(nenhum)</option>' + (M.grupos || []).map(g => '<option value="' + esc(g.id) + '"' + ((grupoDe(q.id) || {}).id === g.id ? ' selected' : '') + '>' + esc(g.nome) + '</option>').join('') + '</select>') +
      campo('Endereço DMX', vinc ? '<span>' + vinc.endereco + ' (universo ' + (vinc.universo || 1) + ')</span>' : '<span class="nota">sem vínculo: só desenho</span>') + '</div>' +
      '<div class="linha-botoes" style="margin-top:8px"><button class="bt peq" id="duplicar">Duplicar</button><button class="bt peq perigo" id="remover">Tirar do mapa</button></div>';
  }
  h += '</details>';
  h += '<details><summary>Grupos (' + (M.grupos || []).length + ')</summary><ul class="lista" style="margin-top:6px">' + (M.grupos || []).map(g => '<li class="item"><span class="nome">' + esc(g.nome) +
    '</span><span class="det">' + (g.membros || []).length + ' membros</span></li>').join('') + '</ul>' +
    '<div class="linha-botoes" style="margin-top:6px"><button class="bt peq" id="novo-grupo">+ Grupo</button></div></details>';
  const el_ = (M.elementos || []).find(e => e.id === selEl);
  h += '<details' + (el_ ? ' open' : '') + '><summary>Elementos (' + (M.elementos || []).length + ')</summary><ul class="lista" style="margin-top:6px">' + (M.elementos || []).map(e => '<li class="item' + (e.id === selEl ? ' sel' : '') + '" data-sel-el="' + esc(e.id) + '" style="cursor:pointer"><span class="nome">' + esc(e.nome) +
    '</span><span class="det">' + esc(e.tipo) + '</span></li>').join('') + '</ul>';
  if (el_) {
    h += '<div class="f">' + campo('Nome', inp('el.nome', el_.nome)) +
      campo('Tipo', '<select data-campo="el.tipo">' + R.catalogo.elementos.map(t => '<option' + (t === el_.tipo ? ' selected' : '') + '>' + t + '</option>').join('') + '</select>') +
      campo('x · y · z', '<div class="xyz">' + inp('el.x', el_.x, 'number') + inp('el.y', el_.y, 'number') + inp('el.z', el_.z || 0, 'number') + '</div>') +
      campo('larg · prof · alt', '<div class="xyz">' + inp('el.largura', el_.largura, 'number') + inp('el.profundidade', el_.profundidade, 'number') + inp('el.altura', el_.altura, 'number') + '</div>') +
      '</div><div class="linha-botoes" style="margin-top:6px"><button class="bt peq perigo" id="remover-el">Tirar elemento</button></div>';
  }
  h += '<div class="linha-botoes" style="margin-top:6px"><button class="bt peq" id="novo-el">+ Elemento</button><button class="bt peq" id="novo-eq">+ Refletor/câmera</button></div></details>';
  h += '<p class="nota" style="margin-top:10px">Prévia virtual: cena "' + esc((R.virtual || {}).cena || '—') + '". Aplicar alvos no palco real exige calibração na igreja (pendente).</p>';
  $('painel').innerHTML = h;
  $('painel').querySelectorAll('input,select').forEach(x => x.disabled = !R.pode_mudar);
  ['duplicar', 'remover', 'novo-grupo'].forEach(i => { if ($(i)) $(i).disabled = !R.pode_mudar; });
}

function idNovo(base) {
  const usados = new Set([].concat(M.elementos || [], M.equipamentos || []).map(x => x.id));
  let n = 1, id = base;
  while (usados.has(id)) id = base + '-' + (++n);
  return id;
}
$('painel').addEventListener('click', async ev => {
  const le = ev.target.closest('[data-sel-el]');
  if (le) { selEl = le.dataset.selEl; desenharPainel(); return; }
  if (ev.target.id === 'novo-el') {
    const id = idNovo('elemento');
    M.elementos.push({id, tipo: 'outro', nome: 'Novo elemento', x: M.dimensoes.largura / 2 - 1, y: 6, z: 0, largura: 2, profundidade: 1, altura: 1});
    selEl = id; salvarRascunho(); desenharTudo(); return;
  }
  if (ev.target.id === 'remover-el') {
    if (!confirm('Tirar este elemento do desenho?')) return;
    M.elementos = M.elementos.filter(e => e.id !== selEl); selEl = null; salvarRascunho(); desenharTudo(); return;
  }
  if (ev.target.id === 'novo-eq') {
    const tipos = M.tipos_de_equipamento || [];
    if (!tipos.length) { alert('O modelo não tem tipos de equipamento ainda.'); return; }
    const escolha = prompt('Tipo (número):\n' + tipos.map((t, n) => (n + 1) + '. ' + t.nome).join('\n'), '1');
    const t = tipos[Number(escolha) - 1]; if (!t) return;
    const id = idNovo(t.id.replace(/-tipo$/, '') + '-novo');
    M.equipamentos.push({id, tipo: t.id, nome: 'Novo ' + t.nome.toLowerCase(), x: M.dimensoes.largura / 2, y: 2, z: 6, mira: {x: M.dimensoes.largura / 2, y: 2.5}, vinculo: null});
    sel = id; salvarRascunho(); desenharTudo(); return;
  }
  const li = ev.target.closest('[data-sel]');
  if (li) { sel = li.dataset.sel; desenharTudo(); return; }
  if (ev.target.id === 'duplicar') {
    const novo = prompt('id do novo equipamento (letras minúsculas, números, -):', sel + '-b');
    if (!novo) return;
    await salvarAgora();
    const r = await post('/api/templo/duplicar', {id: sel, novo_id: novo});
    if (r.status !== 200) alert(r.j.erro); else { sel = novo; carregar(); }
  }
  if (ev.target.id === 'remover') {
    const apagar = confirm('Tirar "' + sel + '" do mapa?\n\nOK = tirar só do desenho (o endereço DMX continua no modelo).\nO refletor real não é desligado.');
    if (!apagar) return;
    await salvarAgora();
    const r = await post('/api/templo/remover', {id: sel, apagar_vinculo: false});
    if (r.status !== 200) alert(r.j.erro); else { sel = null; carregar(); }
  }
  if (ev.target.id === 'novo-grupo') {
    const nome = prompt('Nome do grupo:');
    if (!nome) return;
    const id = nome.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'grupo';
    M.grupos.push({id, nome, membros: []});
    salvarRascunho(); desenharPainel();
  }
});

$('painel').addEventListener('change', ev => {
  const c = ev.target.dataset.campo; if (!c) return;
  const v = ev.target.type === 'number' ? Number(ev.target.value) : ev.target.value;
  const q = (M.equipamentos || []).find(e => e.id === sel);
  if (c === 'nome') M.nome = v;
  else if (c.startsWith('dimensoes.')) M.dimensoes[c.split('.')[1]] = v;
  else if (q && c === 'eq.grupo') {
    M.grupos.forEach(g => { g.membros = (g.membros || []).filter(x => x !== q.id); });
    const g = M.grupos.find(g => g.id === v); if (g) g.membros.push(q.id);
  } else if (q && c.startsWith('eq.')) q[c.slice(3)] = v;
  else if (c.startsWith('el.')) { const e = (M.elementos || []).find(x => x.id === selEl); if (e) e[c.slice(3)] = v; }
  salvarRascunho(); desenharTudo();
});

async function salvarAgora() { clearTimeout(salvarTimer); if (R.pode_mudar) await post('/api/templo/rascunho', {modelo: M}); }

$('ativar').onclick = async () => {
  if (!confirm('Ativar o rascunho? O modelo em uso fica guardado como versão anterior. Isso não acende nenhuma luz.')) return;
  await salvarAgora();
  const r = await post('/api/templo/ativar', {confirmado: true});
  if (r.status !== 200) alert(r.j.erro); carregar();
};
$('descartar').onclick = async () => { if (confirm('Descartar as mudanças do rascunho?')) { await post('/api/templo/descartar'); carregar(); } };
$('versoes').onchange = async () => {
  const v = $('versoes').value; if (!v) return;
  if (!confirm('Abrir a versão ' + v + ' como rascunho? (o modelo em uso só muda se você ativar)')) { $('versoes').value = ''; return; }
  const r = await post('/api/templo/versao', {versao: v}); if (r.status !== 200) alert(r.j.erro); carregar();
};
$('importar').onchange = async () => {
  const f = $('importar').files[0]; if (!f) return;
  let modelo; try { modelo = JSON.parse(await f.text()); } catch (e) { alert('Arquivo que não é JSON.'); return; }
  const r = await post('/api/templo/importar', {modelo});
  if (r.status !== 200) alert(r.j.erro); else alert('Importado como rascunho, com ' + r.j.problemas.length + ' problema(s). Confira antes de ativar.');
  carregar();
};

function desenharTudo() { estadoModelo(); desenharPainel(); desenharVista(); desenharEstudio(); }
carregar();
setInterval(async () => {   // so a cor da cena (virtual) acompanha; o rascunho nao e recarregado por cima da edicao
  try { const r = await (await fetch('/api/templo', {cache: 'no-store'})).json(); if (R && r.virtual) { R.virtual = r.virtual; if (!arrasto) desenharVista(); } } catch (e) {}
}, 3000);


// -- painel do estudio ------------------------------------------------------------
let modoEstudio = false, gravandoPercurso = null, animacao = null;
const H2 = {'Content-Type': 'application/json', 'X-Ponte-Operador': '1'};

async function mandarReal(intencoes) {
  if (!R.estudio || !R.estudio.real) return;
  const r = await post('/api/templo/estudio/aplicar', {intencoes});
  avisoEstudio(r.status === 200 ? ((r.j.avisos || []).join(' · ') || 'enviado às luzes (sem confirmação física)') : r.j.erro, r.status === 200);
}
function avisoEstudio(t, ok) { const el = $('estudio-aviso'); if (el) { el.textContent = t || ''; el.style.color = ok ? 'var(--suave)' : '#FFB3B4'; } }

function desenharEstudio() {
  let box = $('estudio');
  if (!box) {
    box = document.createElement('section'); box.id = 'estudio'; box.className = 'area';
    box.style.cssText = 'margin-top:8px;max-height:44vh;overflow:auto';
    document.querySelector('.palco-wrap').appendChild(box);
  }
  const real = R.estudio && R.estudio.real;
  document.querySelector('.faixa-virtual').textContent = real ? 'LUZES REAIS — o que mudar aqui vai para o palco' : 'PRÉVIA VIRTUAL — nada vai para as luzes';
  document.querySelector('.faixa-virtual').style.color = real ? '#fff' : 'var(--verde)';
  document.querySelector('.faixa-virtual').style.background = real ? 'var(--vermelho)' : 'rgba(0,0,0,.7)';
  const alvos = [['', '— escolha —']].concat((M.grupos || []).map(g => [g.id, 'Grupo: ' + g.nome])).concat((M.equipamentos || []).map(e => [e.id, e.nome]));
  const i = INT[alvoEstudio] || {};
  let h = '<div class="cab"><h2 class="titulo-area">Estúdio de luz</h2><div class="linha-botoes">' +
    '<label class="nota"><input type="checkbox" id="modo-estudio"' + (modoEstudio ? ' checked' : '') + '> arrastar alvo = estúdio</label>' +
    (R.pode_mudar ? (real ? '<button class="bt peq perigo" id="real-sair">Sair do modo real</button>' : '<button class="bt peq" id="real-entrar">Aplicar no palco…</button>') : '') +
    '</div></div><p class="nota" id="estudio-aviso"></p>' +
    '<div class="linha-botoes"><select id="alvo-estudio" style="width:auto;height:30px;background:var(--area-2);color:var(--texto);border:1px solid var(--borda-forte);border-radius:6px">' +
    alvos.map(([v, n]) => '<option value="' + esc(v) + '"' + (v === alvoEstudio ? ' selected' : '') + '>' + esc(n) + '</option>').join('') + '</select>';
  if (alvoEstudio) {
    h += Object.entries(HEX).map(([n, hx]) => '<button title="' + n + '" data-cor="' + n + '" style="width:18px;height:18px;border-radius:4px;background:' + hx +
      ';border:' + (i.cor === n ? '2px solid #fff' : '1px solid #333') + '"></button>').join('') +
      '<label class="nota">força <input type="range" id="forca" min="0" max="100" step="5" value="' + (i.intensidade == null ? 100 : i.intensidade) + '"></label>' +
      '<button class="bt peq" id="limpa-int">Limpar</button>';
  }
  h += '</div>';
  h += '<div class="linha-botoes" style="margin-top:8px"><span class="nota">Salvar como cena, partindo de</span><select id="base-cena" style="width:auto;height:30px;background:var(--area-2);color:var(--texto);border:1px solid var(--borda-forte);border-radius:6px">' +
    (R.cenas_luz || []).map(c => '<option' + (c === (R.virtual || {}).cena ? ' selected' : '') + '>' + esc(c) + '</option>').join('') + '</select>' +
    '<select id="mov-cena" style="width:auto;height:30px;background:var(--area-2);color:var(--texto);border:1px solid var(--borda-forte);border-radius:6px"><option value="">sem movimento</option>' +
    (R.movimentos || []).map(m => '<option value="' + esc(m.id) + '">' + esc(m.nome) + '</option>').join('') + '</select>' +
    '<button class="bt peq forte" id="salvar-cena"' + (R.pode_mudar ? '' : ' disabled') + '>Salvar cena…</button></div>';
  // percursos
  h += '<h3 style="font-size:12px;color:var(--suave);margin:12px 0 4px;letter-spacing:.08em">PERCURSOS (prévia)</h3><div class="linha-botoes">' +
    (M.percursos || []).map(pc => '<button class="bt peq" data-percurso="' + esc(pc.id) + '">▶ ' + esc(pc.nome) + '</button>' +
      (real ? '<button class="bt peq perigo" data-percurso-real="' + esc(pc.id) + '">no palco</button>' : '')).join('') +
    (real && R.estudio.percurso ? '<button class="bt peq perigo" id="parar-percurso">■ Parar percurso</button>' : '') +
    (gravandoPercurso ? '<span class="nota">clique no chão para os pontos (' + gravandoPercurso.pontos.length + ')</span><button class="bt peq forte" id="fim-percurso">Terminar</button>'
      : '<button class="bt peq" id="novo-percurso"' + (sel && R.pode_mudar ? '' : ' disabled title="Escolha um refletor que se move"') + '>+ Percurso do refletor</button>') + '</div>';
  // calibracao
  const q = (M.equipamentos || []).find(e => e.id === sel);
  if (q) {
    const pts = ((q.calibracao || {}).pontos || []);
    h += '<h3 style="font-size:12px;color:var(--suave);margin:12px 0 4px;letter-spacing:.08em">CALIBRAÇÃO DE ' + esc(q.nome).toUpperCase() + '</h3>' +
      '<p class="nota">Na igreja: aponte o refletor para 3 ou mais pontos marcados no chão e anote x, y (metros) e pan, tilt (0–255).' +
      (q.calibracao && q.calibracao.erro_max != null ? ' Calibrado (erro máx. ' + q.calibracao.erro_max + ').' : ' Sem calibração: o alvo fica só no desenho.') + '</p>' +
      '<textarea id="pontos-cal" rows="4" style="width:100%;background:var(--area-2);color:var(--texto);border:1px solid var(--borda-forte);border-radius:6px;font-family:monospace" placeholder="x y pan tilt (um por linha)">' +
      esc(pts.map(p => [p.x, p.y, p.pan, p.tilt].join(' ')).join('\n')) + '</textarea><button class="bt peq" id="calibrar"' + (R.pode_mudar ? '' : ' disabled') + '>Calcular calibração</button>' +
      '<label class="nota" style="margin-left:8px"><input type="checkbox" id="fixo"' + (q.fixo ? ' checked' : '') + (R.pode_mudar ? '' : ' disabled') + '> nunca se move (fixo)</label>';
  }
  box.innerHTML = h;
}

document.addEventListener('change', ev => {
  if (ev.target.id === 'modo-estudio') { modoEstudio = ev.target.checked; return; }
  if (ev.target.id === 'alvo-estudio') { alvoEstudio = ev.target.value; desenharEstudio(); return; }
  if (ev.target.id === 'forca' && alvoEstudio) { INT[alvoEstudio] = Object.assign(INT[alvoEstudio] || {}, {intensidade: Number(ev.target.value)}); mandarReal({[alvoEstudio]: {intensidade: Number(ev.target.value)}}); desenharVista(); return; }
  if (ev.target.id === 'fixo') { const q = M.equipamentos.find(e => e.id === sel); if (q) { q.fixo = ev.target.checked; salvarRascunho(); } }
});
document.addEventListener('click', async ev => {
  const cor = ev.target.closest('[data-cor]');
  if (cor && alvoEstudio) { INT[alvoEstudio] = Object.assign(INT[alvoEstudio] || {}, {cor: cor.dataset.cor}); mandarReal({[alvoEstudio]: {cor: cor.dataset.cor}}); desenharVista(); desenharEstudio(); return; }
  const id = ev.target.id;
  if (id === 'limpa-int') { delete INT[alvoEstudio]; desenharVista(); desenharEstudio(); return; }
  if (id === 'real-entrar') {
    if (!confirm('Ligar o modo real? O que mudar no estúdio vai para as luzes do palco (por 30 minutos). Comece de uma cena acesa.')) return;
    let r = await post('/api/templo/estudio/real', {ligar: true, confirmado: true});
    if (r.status === 409 && r.j.durante_culto) { if (!confirm(r.j.erro)) return; r = await post('/api/templo/estudio/real', {ligar: true, confirmado: true, durante_culto: true}); }
    if (r.status !== 200) { alert(r.j.erro); return; }
    R.estudio = {real: true, ate: r.j.ate}; desenharEstudio(); return;
  }
  if (id === 'real-sair') { await post('/api/templo/estudio/real', {ligar: false}); R.estudio = {real: false}; desenharEstudio(); return; }
  if (id === 'salvar-cena') {
    const nome = prompt('Nome da cena:'); if (!nome) return;
    const corpo = {nome: nome.trim(), base: $('base-cena').value, intencoes: INT, movimento: $('mov-cena').value};
    let r = await post('/api/templo/estudio/salvar-cena', corpo);
    if (r.status === 409 && r.j.confirmar) { if (!confirm(r.j.erro)) return; r = await post('/api/templo/estudio/salvar-cena', Object.assign(corpo, {confirmado: true})); }
    avisoEstudio(r.status === 200 ? 'Cena salva' + ((r.j.avisos || []).length ? ': ' + r.j.avisos.join(' · ') : '') : r.j.erro, r.status === 200);
    return;
  }
  if (id === 'novo-percurso') { gravandoPercurso = {id: (sel + '-p' + Date.now().toString(36).slice(-3)).slice(0, 40), nome: 'Percurso', equipamentos: [sel], pontos: [], segundos: 8}; desenharEstudio(); return; }
  if (id === 'fim-percurso') {
    if (gravandoPercurso.pontos.length >= 2) {
      gravandoPercurso.nome = prompt('Nome do percurso:', 'Percurso') || 'Percurso';
      gravandoPercurso.segundos = Number(prompt('Duração de uma volta (segundos):', '8')) || 8;
      M.percursos = (M.percursos || []).concat([gravandoPercurso]); salvarRascunho();
    }
    gravandoPercurso = null; desenharVista(); desenharEstudio(); return;
  }
  const pr = ev.target.closest('[data-percurso-real]');
  if (pr) {
    let r = await post('/api/templo/estudio/percurso', {id: pr.dataset.percursoReal});
    if (r.status === 409 && r.j.durante_culto) { if (!confirm(r.j.erro)) return; r = await post('/api/templo/estudio/percurso', {id: pr.dataset.percursoReal, durante_culto: true}); }
    avisoEstudio(r.status === 200 ? 'Percurso andando no palco (até parar, máx. 10 min)' : r.j.erro, r.status === 200);
    if (r.status === 200) { R.estudio.percurso = r.j.tocando; desenharEstudio(); }
    return;
  }
  if (id === 'parar-percurso') { await post('/api/templo/estudio/percurso', {acao: 'parar'}); R.estudio.percurso = null; desenharEstudio(); return; }
  const pc = ev.target.closest('[data-percurso]');
  if (pc) { previaPercurso((M.percursos || []).find(x => x.id === pc.dataset.percurso)); return; }
  if (id === 'calibrar') {
    const pontos = $('pontos-cal').value.split('\n').map(l => l.trim().split(/[\s;,]+/).map(Number)).filter(a => a.length === 4 && a.every(n => !isNaN(n)))
      .map(([x, y, pan, tilt]) => ({x, y, pan, tilt}));
    await salvarAgora();
    const r = await post('/api/templo/estudio/calibrar', {id: sel, pontos});
    avisoEstudio(r.status === 200 ? 'Calibrado (erro máx. ' + r.j.erro_max + '). ' + r.j.nota : r.j.erro, r.status === 200);
    if (r.status === 200) carregar();
  }
});

function previaPercurso(pc) {
  if (!pc) return;
  cancelAnimationFrame(animacao);
  const inicio = performance.now(), dur = (pc.segundos || 8) * 1000, pts = pc.pontos;
  const passo = agora => {
    const t = ((agora - inicio) % dur) / dur * (pts.length - 1), i = Math.min(pts.length - 2, Math.floor(t)), f = t - i;
    const alvo = {x: pts[i].x + (pts[i + 1].x - pts[i].x) * f, y: pts[i].y + (pts[i + 1].y - pts[i].y) * f};
    (pc.equipamentos || []).forEach(eid => { INT[eid] = Object.assign(INT[eid] || {}, {alvo}); });
    desenharVista();
    if (agora - inicio < dur * 2) animacao = requestAnimationFrame(passo);
    else (pc.equipamentos || []).forEach(eid => { if (INT[eid]) delete INT[eid].alvo; });
  };
  animacao = requestAnimationFrame(passo);
  avisoEstudio('Prévia do percurso no desenho (duas voltas). Percurso nas luzes reais ainda não existe.', true);
}
