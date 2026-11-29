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
    const g = grupoDe(q.id), cor = g && cores[g.id];
    const mira = q.mira || {x: q.x, y: q.y};
    if (!cor) return;
    const raio = 0.7;
    const a1 = proj(c, +q.x, +q.y, +q.z), b1 = proj(c, mira.x - raio, mira.y, 0), b2 = proj(c, mira.x + raio, mira.y, 0);
    el('polygon', {points: pontos([a1, b1, b2]), fill: cor, opacity: .22}, svg);
    const centro = proj(c, mira.x, mira.y, 0);
    el('ellipse', {cx: centro[0], cy: centro[1], rx: raio * c.s, ry: raio * c.s * c.k * Math.sin(c.a), fill: cor, opacity: .35}, svg);
  });
  // equipamentos e alvos
  (M.equipamentos || []).forEach(q => {
    const g = grupoDe(q.id), cor = (g && cores[g.id]) || '#8C97AB';
    const p = proj(c, +q.x, +q.y, +q.z), chao = proj(c, +q.x, +q.y, 0);
    el('line', {x1: p[0], y1: p[1], x2: chao[0], y2: chao[1], stroke: '#2A3242', 'stroke-dasharray': '3 3'}, svg);
    const bola = el('circle', {cx: p[0], cy: p[1], r: q.id === sel ? 9 : 7, fill: cor, stroke: q.id === sel ? '#fff' : '#0B0E14', 'stroke-width': 2, 'data-eq': q.id, style: 'cursor:grab'}, svg);
    el('title', {}, bola).textContent = q.nome + (g ? ' · ' + g.nome : '');
    if (q.mira) {
      const m = proj(c, q.mira.x, q.mira.y, 0);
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
  if (arrasto.mira) q.mira = {x: lim(x, M.dimensoes.largura), y: lim(y, M.dimensoes.profundidade)};
  else { q.x = lim(x, M.dimensoes.largura); q.y = lim(y, M.dimensoes.profundidade); }
  desenharVista();
});
$('vista').addEventListener('pointerup', () => { if (arrasto) { arrasto = null; salvarRascunho(); desenharPainel(); } });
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
  h += '<details><summary>Elementos (' + (M.elementos || []).length + ')</summary><ul class="lista" style="margin-top:6px">' + (M.elementos || []).map(e => '<li class="item"><span class="nome">' + esc(e.nome) +
    '</span><span class="det">' + esc(e.tipo) + '</span></li>').join('') + '</ul></details>';
  h += '<p class="nota" style="margin-top:10px">Prévia virtual: cena "' + esc((R.virtual || {}).cena || '—') + '". Aplicar alvos no palco real exige calibração na igreja (pendente).</p>';
  $('painel').innerHTML = h;
  $('painel').querySelectorAll('input,select').forEach(x => x.disabled = !R.pode_mudar);
  ['duplicar', 'remover', 'novo-grupo'].forEach(i => { if ($(i)) $(i).disabled = !R.pode_mudar; });
}

$('painel').addEventListener('click', async ev => {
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

function desenharTudo() { estadoModelo(); desenharPainel(); desenharVista(); }
carregar();
setInterval(async () => {   // so a cor da cena (virtual) acompanha; o rascunho nao e recarregado por cima da edicao
  try { const r = await (await fetch('/api/templo', {cache: 'no-store'})).json(); if (R && r.virtual) { R.virtual = r.virtual; if (!arrasto) desenharVista(); } } catch (e) {}
}, 3000);
