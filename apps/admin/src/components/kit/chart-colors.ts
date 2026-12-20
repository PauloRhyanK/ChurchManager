/**
 * Cores das séries dos gráficos, em ordem fixa (validadas para daltonismo na superfície
 * branca do painel). A série N usa sempre CHART_SERIES[N]: a cor acompanha a entidade,
 * nunca a posição no ranking. Passou de 8 séries, agrupe o resto em "Outros".
 * As cores 2 a 5 ficam abaixo de 3:1 sobre o branco: mantenha a legenda e a tabela à vista.
 */
export const CHART_SERIES = [
  "#257de0", // azul
  "#f47230", // laranja
  "#00b894", // água
  "#f2a600", // amarelo
  "#ee7fac", // magenta
  "#008a17", // verde
  "#6a4ce2", // violeta
  "#ec4647", // vermelho
] as const;

/** Linhas de grade e eixo: discretas, uma volta acima da superfície. */
export const CHART_GRID = "#e7e7e7";
export const CHART_AXIS = "#c2c2c2";
