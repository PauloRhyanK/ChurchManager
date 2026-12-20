/* Tocador do Modo Apresentacao. Roda no PC ligado ao som; busca o ultimo
   comando na Ponte e relata o que esta tocando (posicao autoritativa).

   Regra de ouro: ao abrir ou recarregar, o comando que ja estava la e so
   ANOTADO, nunca executado. Um "tocar" antigo nao pode soar de novo porque a
   pagina recarregou. */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const pid = new URLSearchParams(location.search).get('p') || localStorage.getItem('apresentacao.p') || '';
  const meuId = (() => {
    let v = localStorage.getItem('apresentacao.tocador');
    if (!v) { v = (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2) + Date.now()); localStorage.setItem('apresentacao.tocador', v); }
    return v;
  })();
  const audios = {};            // id -> HTMLAudioElement
  const prontos = new Set();
  const erros = {};
  let ultimoN = null, atual = null, estadoLocal = 'parado', ganhoBase = 0.5, trim = 0, ganhoCena = 0, fadeTimer = null, ativo = false, lista = [];
  let pidAtual = pid;

  function tempo(s) { if (s == null || isNaN(s)) return '0:00'; s = Math.max(0, Math.floor(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }
  function ganho() { return Math.max(0, Math.min(1, Math.pow(10, (ganhoBase + trim + ganhoCena) / 20))); }

  async function descobrirPid() {
    if (pidAtual) return pidAtual;
    const r = await fetch('/api/apresentacao'); const d = await r.json();
    const aberta = (d.apresentacoes || []).find((i) => i.sessao_aberta) || (d.apresentacoes || [])[0];
    pidAtual = aberta ? aberta.id : '';
    return pidAtual;
  }

  function preparar(assets) {
    lista = assets;
    for (const a of assets) {
      if (audios[a.id]) continue;
      const el = new Audio();
      el.preload = 'auto';
      el.src = '/api/apresentacao/' + encodeURIComponent(pidAtual) + '/arquivo/' + encodeURIComponent(a.id);
      el.addEventListener('canplaythrough', () => { prontos.add(a.id); delete erros[a.id]; desenharArquivos(); });
      el.addEventListener('error', () => { prontos.delete(a.id); erros[a.id] = 'não carregou (' + ((el.error && el.error.code) || '?') + ')'; desenharArquivos(); });
      el.addEventListener('ended', () => { if (atual === a.id) { estadoLocal = 'terminou'; relatar(); } });
      el.load();
      audios[a.id] = el;
    }
    desenharArquivos();
  }

  function pararTudo() {
    clearInterval(fadeTimer); fadeTimer = null;
    for (const a of Object.values(audios)) { a.pause(); }
  }

  function executar(c) {
    const el = c.asset ? audios[c.asset] : (atual ? audios[atual] : null);
    if (c.trim_db !== undefined && c.trim_db !== null) trim = Number(c.trim_db) || 0;
    switch (c.acao) {
      case 'tocar':
        pararTudo();
        if (!el || !prontos.has(c.asset)) { erros[c.asset] = 'pedido para tocar, mas não está carregado'; estadoLocal = 'parado'; atual = null; break; }
        ganhoCena = Number(c.ganho_db) || 0;
        atual = c.asset; el.currentTime = Number(c.pos) || 0; el.volume = ganho();
        el.play().then(() => { estadoLocal = 'tocando'; relatar(); }).catch((e) => { erros[c.asset] = 'o navegador bloqueou: toque em Ligar o tocador'; estadoLocal = 'parado'; relatar(); });
        break;
      case 'pausar': if (el) { el.pause(); estadoLocal = 'pausado'; } break;
      case 'retomar': if (el) { el.volume = ganho(); el.play().then(() => { estadoLocal = 'tocando'; relatar(); }).catch(() => {}); } break;
      case 'parar': if (el) { el.pause(); el.currentTime = 0; } estadoLocal = 'parado'; atual = null; break;
      case 'fade_parar': {
        if (!el) { estadoLocal = 'parado'; break; }
        clearInterval(fadeTimer);
        const passos = Math.max(1, Math.round((Number(c.fade_s) || 3) * 20));
        const inicio = el.volume; let i = 0;
        estadoLocal = 'parando';
        fadeTimer = setInterval(() => {
          i += 1; el.volume = Math.max(0, inicio * (1 - i / passos));
          if (i >= passos) { clearInterval(fadeTimer); fadeTimer = null; el.pause(); el.currentTime = 0; el.volume = ganho(); estadoLocal = 'parado'; atual = null; relatar(); }
        }, 50);
        break;
      }
      case 'ir_para': if (el) el.currentTime = Math.max(0, Number(c.pos) || 0); break;
      case 'volume': if (el && !fadeTimer) el.volume = ganho(); break;
    }
  }

  async function ciclo() {
    try {
      if (!(await descobrirPid())) { $('situacao').textContent = 'Nenhuma apresentação cadastrada.'; return; }
      const r = await fetch('/api/apresentacao/' + encodeURIComponent(pidAtual) + '/tocador?id=' + encodeURIComponent(meuId));
      const d = await r.json();
      if (!r.ok) { $('situacao').textContent = d.erro || ('erro ' + r.status); return; }
      if (!d.aberta) { $('situacao').textContent = 'Nenhuma sessão aberta. Aguardando…'; $('selo').textContent = '—'; ultimoN = null; return; }
      ativo = d.ativo;
      $('selo').textContent = d.modo === 'simulacao' ? 'Ensaio' : (d.modo === 'ao_vivo' ? 'Ao vivo' : 'Ensaio técnico');
      ganhoBase = Number(d.nivel_ensaio_db) || -6; trim = Number(d.trim_db) || 0;
      if (!ativo) { $('situacao').textContent = 'Outro PC é o tocador ativo (' + ((d.tocador || {}).nome || '?') + '). Este não toca.'; return; }
      preparar(d.assets || []);
      const c = d.comando;
      if (ultimoN === null) { ultimoN = c ? c.n : 0; }          // ao abrir: so anota
      else if (c && c.n > ultimoN) { ultimoN = c.n; executar(c); }
      $('situacao').textContent = 'Tocador ativo. Nível de ensaio ' + ganhoBase + ' dB, ajuste ' + (trim > 0 ? '+' : '') + trim + ' dB.';
      await relatar();
    } catch (e) {
      $('situacao').textContent = 'Sem conexão com a Ponte. O que está tocando continua.';
    } finally {
      desenhar();
    }
  }

  async function relatar() {
    if (!ativo || !pidAtual) return;
    const el = atual ? audios[atual] : null;
    const corpo = {id: meuId, estado: estadoLocal, asset: atual, pos: el ? el.currentTime : null, dur: el ? el.duration : null,
      n_aplicado: ultimoN, prontos: Array.from(prontos), erros};
    try {
      await fetch('/api/apresentacao/' + encodeURIComponent(pidAtual) + '/tocador', {method: 'POST',
        headers: {'Content-Type': 'application/json', 'X-Ponte-Operador': '1'}, body: JSON.stringify(corpo)});
    } catch (e) { /* tenta no proximo ciclo */ }
  }

  function desenhar() {
    const el = atual ? audios[atual] : null;
    const rotulo = (lista.find((a) => a.id === atual) || {}).rotulo;
    $('agora').textContent = atual ? atual + ' · ' + (rotulo || '') + ' — ' + estadoLocal : ({terminou: 'Terminou · aguardando GO', parado: 'Parado'}[estadoLocal] || estadoLocal);
    $('tempo').textContent = tempo(el && el.currentTime) + ' / ' + tempo(el && el.duration);
    $('barra').style.width = el && el.duration ? (el.currentTime / el.duration * 100) + '%' : '0';
    $('nivel').textContent = 'volume ' + Math.round(ganho() * 100) + '%';
  }

  function desenharArquivos() {
    const caixa = $('arquivos'); caixa.textContent = '';
    for (const a of lista) {
      const ok = prontos.has(a.id), erro = erros[a.id];
      const d = document.createElement('div');
      d.className = 'arquivo' + (ok ? ' ok' : '') + (erro ? ' erro' : '') + (atual === a.id ? ' tocando' : '');
      const n = document.createElement('span'); n.textContent = a.id + ' · ' + a.rotulo;
      const s = document.createElement('span'); s.textContent = erro ? erro : (ok ? 'pronto ✓' : 'carregando…');
      d.append(n, s); caixa.append(d);
    }
  }

  $('ligar').addEventListener('click', () => {
    // Toque do usuario: libera o audio do navegador.
    const ctx = new (window.AudioContext || window.webkitAudioContext)(); ctx.resume().catch(() => {});
    $('ligar').hidden = true; $('painel').hidden = false;
    const laco = async () => { await ciclo(); setTimeout(laco, 300); };
    laco(); setInterval(desenhar, 250);
  });
  // Aberto pela Ponte no PC da projecao (?auto=1), num navegador que toca som
  // sem toque: liga sozinho.
  if (new URLSearchParams(location.search).get('auto') === '1') $('ligar').click();
})();
