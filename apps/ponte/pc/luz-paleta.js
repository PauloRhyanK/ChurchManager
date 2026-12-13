// Paleta de cores das luzes da igreja. Uma fonte so, usada pela tela
// "Montar uma cena de luz" (/cenas) e pelo modo Editar da apresentacao.
// rgbw = [R,G,B,W] para D, B e cabecas; p9 = [R,G,B,W,A] para a cortina
const PALETA = {
  apagado:      {nome:'Apagado',       css:'#1b232d', rgbw:[0,0,0,0],        p9:[0,0,0,0,0]},
  vermelho:     {nome:'Vermelho',      css:'#ef2b2b', rgbw:[255,0,0,0],      p9:[255,0,0,0,0]},
  ambar:        {nome:'Âmbar',         css:'#ff9a1f', rgbw:[255,80,0,0],     p9:[0,0,0,0,255]},
  amarelo:      {nome:'Amarelo',       css:'#ffd21f', rgbw:[255,170,0,0],    p9:[255,170,0,0,0]},
  verde:        {nome:'Verde',         css:'#22c55e', rgbw:[0,255,0,0],      p9:[0,255,0,0,0]},
  verde_limao:  {nome:'Verde-limão claro', css:'#c8f56b', rgbw:[120,255,0,90], p9:[120,255,0,90,0]},
  ciano:        {nome:'Ciano',         css:'#22d3ee', rgbw:[0,180,255,0],    p9:[0,180,255,0,0]},
  azul:         {nome:'Azul',          css:'#2f5bff', rgbw:[0,0,255,0],      p9:[0,0,255,0,0]},
  roxo:         {nome:'Roxo',          css:'#8b3dff', rgbw:[110,0,255,0],    p9:[110,0,255,0,0]},
  rosa:         {nome:'Rosa',          css:'#ff3d9a', rgbw:[255,0,110,0],    p9:[255,0,110,0,0]},
  branco_quente:{nome:'Branco quente', css:'#ffe2b0', rgbw:[110,35,0,255],   p9:[0,0,0,255,140]},
  branco:       {nome:'Branco',        css:'#f5f7fa', rgbw:[0,0,0,255],      p9:[0,0,0,255,0]},
  branco_frio:  {nome:'Branco frio',   css:'#d6e8ff', rgbw:[0,0,90,200],     p9:[0,0,90,200,0]},
};
const ORDEM_CORES = ['apagado','vermelho','ambar','amarelo','verde','verde_limao','ciano','azul','roxo','rosa','branco_quente','branco','branco_frio'];
