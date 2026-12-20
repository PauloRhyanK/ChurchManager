/* Area tecnica do Modo Apresentacao: importar, pendencias, mapeamento,
   edicao simples no RASCUNHO, versoes e abertura dos modos. Mudar algo aqui
   nunca toca a versao aprovada: so o rascunho, ate "Salvar versao". */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  let pid = new URLSearchParams(location.search).get('p') || localStorage.getItem('apresentacao.p') || '';
  let dados = null, rascunho = null;

  function el(tag, attrs, ...filhos) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (v !== null && v !== undefined && v !== false) e.setAttribute(k, v === true ? '' : v);
    }
    for (const f of filhos) if (f !== null && f !== undefined) e.append(f.nodeType ? f : document.createTextNode(String(f)));
    return e;
  }
  function aviso(t, erro) { const x = $('toast'); x.textContent = t; x.className = 'aviso-flutuante' + (erro ? ' erro' : ''); x.hidden = false; clearTimeout(aviso.t); aviso.t = setTimeout(() => { x.hidden = true; }, 4000); }
  async function api(caminho, corpo) {
    const op = corpo ? {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Ponte-Operador': '1'}, body: JSON.stringify(corpo)} : {};
    const r = await fetch(caminho, op); let d = {};
    try { d = await r.json(); } catch (e) { d = {}; }
    if (!r.ok) { const e = new Error(d.erro || ('erro ' + r.status)); e.dados = d; throw e; }
    return d;
  }
  const base = () => '/api/apresentacao/' + encodeURIComponent(pid);

  async function carregarLista() {
    const l = await api('/api/apresentacao');
    if (!l.local) { const f = $('faixa'); f.hidden = false; f.textContent = 'Área técnica: só o PC da projeção muda algo aqui. Neste aparelho é só leitura.'; }
    const caixa = $('lista-apresentacoes'); caixa.textContent = '';
    for (const i of l.apresentacoes) {
      caixa.append(el('button', {class: 'btn mini' + (i.id === pid ? ' primario' : ''), text: i.nome + ' (v' + i.atual + ')', onclick: () => { pid = i.id; localStorage.setItem('apresentacao.p', pid); carregar(); }}));
    }
    if ((!pid || !l.apresentacoes.some((i) => i.id === pid)) && l.apresentacoes.length) pid = l.apresentacoes[0].id;
    $('ao-vivo-texto').textContent = l.ao_vivo_autorizado
      ? 'Autorização técnica presente neste PC. Ao vivo só com a versão aprovada.'
      : 'Bloqueado: falta apresentacao.ao_vivo_autorizado: true no config.yaml deste PC (decisão da equipe técnica).';
    if (pid) await carregar();
  }

  async function carregar() {
    dados = await api(base());
    const r = await api(base() + '/rascunho');
    rascunho = r.rascunho;
    $('conteudo').hidden = false;
    const p = dados.projeto, c = dados.contagem;
    $('nome').textContent = p.nome;
    $('numeros').textContent = '';
    for (const [n, rot] of [[c.cues, 'cues'], [c.principais, 'principais'], [c.subcues, 'subcues'], [c.looks, 'looks'], [c.movimentos, 'movimentos'], [c.assets_presentes + '/' + c.assets, 'mídias presentes']])
      $('numeros').append(el('div', {}, el('span', {class: 'num', text: n}), el('span', {class: 'suave pequeno', text: rot})));
    const ind = r.indice;
    $('versoes').textContent = 'Versão em uso: v' + ind.atual + (ind.aprovada ? ' · aprovada: v' + ind.aprovada : ' · nenhuma aprovada') + ' · ' + (ind.historico || []).length + ' registros no histórico.';
    $('exportar').href = base() + '/exportar'; $('log-csv').href = base() + '/log?formato=csv'; $('log-jsonl').href = base() + '/log?formato=jsonl'; $('pdf').href = base() + '/roteiro.pdf';
    const sel = $('aprovar-versao'); sel.textContent = '';
    for (let v = ind.ultima || ind.atual; v >= 1; v -= 1) sel.append(el('option', {value: v, text: 'v' + v + (ind.aprovada === v ? ' (aprovada)' : '')}));
    $('diferencas').textContent = r.diferencas.length ? 'Rascunho difere da versão em uso: ' + r.diferencas.map((d) => (d.cue || d.look || (d.mapeamento ? 'mapeamento ' + d.mapeamento : '')) + ' ' + (Array.isArray(d.mudou) ? d.mudou.join('/') : d.mudou)).join(' · ') : '';
    desenharPendencias(r.pendencias);
    desenharMapa();
    desenharMovimentos();
    desenharDivergencias();
    desenharCues();
    const est = await api(base() + '/estado');
    $('selo').textContent = est.aberta ? est.nome_modo : 'sem sessão';
    $('sessao-estado').textContent = est.aberta ? ('Sessão aberta: ' + est.nome_modo + ', versão ' + est.versao + (est.atual_id ? ', no ar ' + est.atual_id : '') + '.') : 'Nenhuma sessão aberta.';
  }

  function desenharPendencias(lista) {
    const caixa = $('pendencias'); caixa.textContent = '';
    for (const p of lista) caixa.append(el('div', {class: 'pend'}, el('span', {class: 'nivel ' + p.nivel, text: p.nivel === 'bloqueia_ao_vivo' ? 'ao vivo' : 'aviso'}), el('span', {}, p.texto, p.cues && p.cues.length ? el('span', {class: 'suave', text: ' · cues ' + p.cues.join(', ')}) : null)));
  }

  function desenharMapa() {
    const m = rascunho.mapeamento;
    const tm = $('mapa-mics'); tm.textContent = '';
    for (const mic of rascunho.mics) {
      const v = m.mics[String(mic.id)] || {};
      tm.append(el('tr', {}, el('td', {text: 'MIC ' + mic.id}), el('td', {text: mic.usuarios.join(' → ')}),
        el('td', {}, el('input', {type: 'number', min: 1, max: 32, 'data-mic': mic.id, value: v.canal || ''})),
        el('td', {}, el('input', {type: 'checkbox', 'data-mic-ok': mic.id, checked: !!v.confirmado}))));
    }
    const tz = $('mapa-zonas'); tz.textContent = '';
    const nomes = {cafeteria: 'Cafeteria (cenário A)', palco_principal: 'Palco principal', parte_inferior: 'Parte inferior', foco_anjo: 'Foco do anjo', plateia: 'Plateia'};
    for (const [z, v] of Object.entries(m.zonas)) {
      tz.append(el('tr', {}, el('td', {text: nomes[z] || z}), el('td', {}, el('input', {type: 'text', 'data-zona': z, value: (v.canais || []).join(', ')})),
        el('td', {}, el('input', {type: 'checkbox', 'data-zona-ok': z, checked: !!v.confirmado}))));
    }
    desenharTelao(m);
    const cs = $('cena-segura'); cs.textContent = '';
    cs.append(el('option', {value: '', text: '— não definida —'}));
    for (const n of dados.cenas_luz || []) cs.append(el('option', {value: n, text: n, selected: m.cena_segura === n}));
    $('servico').checked = !!m.servico_independente;
    $('nivel').value = (rascunho.audio || {}).nivel_ensaio_db ?? -6;
  }

  let acervo = null;
  async function desenharTelao(m) {
    if (!acervo) {
      const nomes = Object.keys(m.projecao || {}).map(encodeURIComponent).join(',');
      try { acervo = await api('/api/midia?achar=' + nomes); } catch (e) { acervo = {videos: [], imagens: [], erro: e.message}; }
    }
    const aviso = $('telao-aviso');
    aviso.hidden = !acervo.erro; aviso.textContent = acervo.erro ? 'Mídia do Holyrics: ' + acervo.erro : '';
    const tb = $('mapa-telao'); tb.textContent = '';
    for (const [nome, v] of Object.entries(m.projecao || {})) {
      const cenas = rascunho.cues.filter((c) => c.projecao === nome).map((c) => c.id).join(', ');
      const sel = el('select', {'data-telao': nome});
      const auto = (acervo.achados || {})[nome];
      sel.append(el('option', {value: '', text: auto ? 'Sozinho: ' + auto.ref.split('/').pop() : 'Trocar à mão'}));
      const atual = v && v.tipo ? v.tipo + ':' + v.ref : (v && v.acao ? 'acao' : '');
      if (v && v.acao) sel.append(el('option', {value: 'acao', text: 'Ação do Holyrics: ' + v.acao, selected: true}));
      const grupo = (rotulo, tipo, itens) => {
        if (!itens.length) return;
        const g = el('optgroup', {label: rotulo});
        for (const i of itens) g.append(el('option', {value: tipo + ':' + i.ref, text: i.nome, selected: atual === tipo + ':' + i.ref}));
        sel.append(g);
      };
      grupo('Vídeos', 'video', acervo.videos || []);
      grupo('Imagens', 'imagem', acervo.imagens || []);
      if (v && v.tipo && !sel.querySelector('option:checked[value="' + CSS.escape(atual) + '"]')) {
        sel.append(el('option', {value: atual, text: v.ref + ' (não está nesta pasta)', selected: true}));
      }
      // Volume do video (0-100) so vale para video; vazio = 100.
      const vol = el('input', {type: 'number', min: 0, max: 100, step: 5, 'data-telao-volume': nome, placeholder: '100',
        title: 'Volume do vídeo nesta cena (0 a 100)', value: v && v.volume != null ? v.volume : '', style: 'width:5em'});
      const soVideo = () => { vol.disabled = !sel.value.startsWith('video:'); };
      sel.addEventListener('change', soVideo); soVideo();
      tb.append(el('tr', {}, el('td', {text: nome}), el('td', {text: cenas || '—'}), el('td', {}, sel), el('td', {}, vol)));
    }
  }

  function desenharMovimentos() {
    const tb = $('movimentos'); tb.textContent = '';
    for (const mv of Object.values(rascunho.movimentos)) {
      const sel = el('select', {});
      sel.append(el('option', {value: '', text: '— nenhum (bloqueado) —'}));
      for (const m of (dados.modos_luz || []).filter((x) => !x.perigoso)) sel.append(el('option', {value: m.id, text: m.nome, selected: mv.modo_ponte === m.id}));
      const ok = el('input', {type: 'checkbox', checked: !!mv.aprovado});
      const salvar = async () => { try { const r = await api(base() + '/rascunho', {op: 'movimento', id: mv.id, modo_ponte: sel.value, aprovado: ok.checked}); rascunho = r.rascunho; desenharPendencias(r.pendencias); aviso('Movimento salvo no rascunho.'); } catch (e) { aviso(e.message, true); } };
      sel.addEventListener('change', salvar); ok.addEventListener('change', salvar);
      tb.append(el('tr', {}, el('td', {text: mv.id}), el('td', {text: mv.nome}), el('td', {text: mv.tipo + ' · ' + mv.periodo_s + ' s'}), el('td', {text: mv.nota}), el('td', {}, sel), el('td', {}, ok)));
    }
  }

  function desenharDivergencias() {
    const caixa = $('divergencias'); caixa.textContent = '';
    (rascunho.divergencias || []).forEach((d, i) => {
      const cx = el('input', {type: 'checkbox', checked: !!d.resolvida});
      const dec = el('input', {type: 'text', value: d.decisao || '', placeholder: 'Decisão da direção'});
      const salvar = async () => { try { const r = await api(base() + '/rascunho', {op: 'divergencia', indice: i, resolvida: cx.checked, decisao: dec.value}); rascunho = r.rascunho; desenharPendencias(r.pendencias); } catch (e) { aviso(e.message, true); } };
      cx.addEventListener('change', salvar); dec.addEventListener('change', salvar);
      caixa.append(el('div', {class: 'pend'}, cx, el('span', {style: 'flex:1'}, d.texto, d.cues && d.cues.length ? el('span', {class: 'suave', text: ' · cues ' + d.cues.join(', ')}) : null), dec));
    });
    if (!(rascunho.divergencias || []).length) caixa.append(el('p', {class: 'suave pequeno', text: 'Nenhuma divergência anotada.'}));
  }

  function desenharCues() {
    const tb = $('cues'); tb.textContent = '';
    const looks = Object.keys(rascunho.looks), movs = [''].concat(Object.keys(rascunho.movimentos));
    for (const c of rascunho.cues) {
      const campo = (k, v, attrs) => { const i = el('input', Object.assign({type: 'text', value: v == null ? '' : v}, attrs || {})); i.addEventListener('change', () => editar(c.id, {[k]: transformar(k, i.value)})); return i; };
      const sel = (k, opcoes, v) => { const s = el('select', {}); for (const o of opcoes) s.append(el('option', {value: o, text: o || '—', selected: o === (v || '')})); s.addEventListener('change', () => editar(c.id, {[k]: s.value})); return s; };
      const audio = el('input', {type: 'text', value: c.audio.original || c.audio.acao}); audio.addEventListener('change', () => editar(c.id, {audio: audio.value}));
      tb.append(el('tr', {},
        el('td', {}, el('button', {class: 'btn mini', title: 'Subir', text: '↑', onclick: () => op('mover', {cue: c.id, direcao: 'subir'})}),
          el('button', {class: 'btn mini', title: 'Descer', text: '↓', onclick: () => op('mover', {cue: c.id, direcao: 'descer'})}),
          el('button', {class: 'btn mini', title: 'Duplicar', text: '⧉', onclick: () => op('duplicar', {cue: c.id})})),
        el('td', {}, el('b', {text: c.id}), c.subcue ? el('span', {class: 'suave', text: ' sub'}) : null),
        el('td', {}, campo('nome', c.nome)), el('td', {}, campo('gatilho', c.gatilho)),
        el('td', {}, sel('look', looks, c.look)), el('td', {}, sel('movimento', movs, c.movimento)), el('td', {}, audio),
        el('td', {}, campo('mics_abertos', c.mics_abertos.join(','), {style: 'width:80px;min-width:0'})),
        el('td', {}, campo('confirmacoes', c.confirmacoes.join('; '))),
        el('td', {}, campo('fade_s', (c.override_luz || {}).fade_s, {style: 'width:60px;min-width:0', placeholder: 'look'}))));
    }
  }
  function transformar(k, v) {
    if (k === 'mics_abertos') return v.split(/[ ,;]+/).filter(Boolean);
    if (k === 'confirmacoes') return v.split(';').map((x) => x.trim()).filter(Boolean);
    return v;
  }
  async function editar(cue, campos) { await op('editar', {cue, campos}); }
  async function op(nome, corpo) {
    try { const r = await api(base() + '/rascunho', Object.assign({op: nome}, corpo)); rascunho = r.rascunho; if (r.pendencias) desenharPendencias(r.pendencias); desenharCues(); aviso('Rascunho salvo.'); }
    catch (e) { aviso(e.message, true); desenharCues(); }
  }

  $('salvar-mapa').addEventListener('click', async () => {
    const campos = {mics: {}, zonas: {}, cena_segura: $('cena-segura').value, servico_independente: $('servico').checked};
    for (const i of document.querySelectorAll('[data-mic]')) campos.mics[i.dataset.mic] = {canal: i.value, confirmado: document.querySelector('[data-mic-ok="' + i.dataset.mic + '"]').checked};
    campos.projecao = {};
    for (const s of document.querySelectorAll('[data-telao]')) {
      if (s.value === 'acao') continue;   // acao da API fica como esta
      const [tipo, ...resto] = s.value.split(':');
      campos.projecao[s.dataset.telao] = s.value ? {tipo, ref: resto.join(':')} : null;
      const vol = document.querySelector('[data-telao-volume="' + CSS.escape(s.dataset.telao) + '"]');
      if (tipo === 'video' && vol && vol.value !== '') campos.projecao[s.dataset.telao].volume = Number(vol.value);
    }
    for (const i of document.querySelectorAll('[data-zona]')) campos.zonas[i.dataset.zona] = {canais: i.value.split(/[ ,;]+/).filter(Boolean).map(Number), confirmado: document.querySelector('[data-zona-ok="' + i.dataset.zona + '"]').checked};
    try {
      await api(base() + '/rascunho', {op: 'mapeamento', campos});
      const r = await api(base() + '/rascunho', {op: 'audio', nivel_ensaio_db: Number($('nivel').value)});
      rascunho = r.rascunho; desenharPendencias(r.pendencias); aviso('Mapeamento salvo no rascunho. Salve uma versão para usar na sessão.');
    } catch (e) { aviso(e.message, true); }
  });
  $('add-div').addEventListener('click', async () => {
    const texto = $('nova-div').value.trim(); if (!texto) return;
    try { const r = await api(base() + '/rascunho', {op: 'divergencia', texto, cues: $('nova-div-cues').value.split(/[ ,;]+/).filter(Boolean)}); rascunho = r.rascunho; $('nova-div').value = ''; $('nova-div-cues').value = ''; desenharDivergencias(); desenharPendencias(r.pendencias); } catch (e) { aviso(e.message, true); }
  });
  $('salvar-versao').addEventListener('click', async () => { try { const r = await api(base() + '/versao', {nota: $('nota-versao').value}); aviso('Versão ' + r.versao + ' salva.'); $('nota-versao').value = ''; carregar(); } catch (e) { aviso(e.message, true); } });
  $('descartar').addEventListener('click', async () => { if (!confirm('Descartar o rascunho?')) return; try { await api(base() + '/rascunho', {op: 'descartar'}); carregar(); } catch (e) { aviso(e.message, true); } });
  $('aprovar').addEventListener('click', async () => {
    const v = Number($('aprovar-versao').value);
    if (!confirm('Aprovar a versão ' + v + '? Ela vira a referência para o ao vivo.')) return;
    try { await api(base() + '/aprovar', {versao: v}); aviso('Versão ' + v + ' aprovada.'); carregar(); } catch (e) { aviso(e.message, true); }
  });
  for (const b of document.querySelectorAll('[data-abrir]')) b.addEventListener('click', async () => {
    const modo = b.dataset.abrir;
    const corpo = {modo, confirmacoes: {equipe_tecnica: $('c1').checked, salao_em_ensaio: $('c2').checked, emissor_unico: $('c3').checked}, confirmo_pendencias: $('c4').checked};
    try { await api(base() + '/abrir', corpo); aviso('Sessão aberta.'); carregar(); }
    catch (e) {
      if (/já há uma sessão/.test(e.message) && confirm('Já há uma sessão aberta. Trocar o modo dela para ' + modo + '?')) {
        try { await api(base() + '/modo', corpo); aviso('Modo trocado.'); carregar(); } catch (x) { aviso(x.message, true); }
      } else aviso(e.message, true);
    }
  });
  $('form-importar').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const fd = new FormData(ev.target);
    aviso('Importando… (conferindo os arquivos)');
    try {
      const r = await fetch('/api/apresentacao/importar', {method: 'POST', headers: {'X-Ponte-Operador': '1'}, body: fd});
      const d = await r.json(); if (!r.ok) throw new Error(d.erro || 'falhou');
      pid = d.id; localStorage.setItem('apresentacao.p', pid);
      aviso('Importado: ' + d.contagem.cues + ' cues (' + d.contagem.principais + ' + ' + d.contagem.subcues + ' subcues), ' + d.contagem.looks + ' looks, ' + d.contagem.movimentos + ' movimentos, versão ' + d.versao + '.');
      carregarLista();
    } catch (e) { aviso(e.message, true); }
  });

  carregarLista().catch((e) => aviso(e.message, true));
})();
