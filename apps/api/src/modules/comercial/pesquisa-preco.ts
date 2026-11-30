import Decimal from 'decimal.js';

/**
 * Regras da pesquisa de mercado (secao 15), sem banco, para serem testadas.
 *
 * O formato segue o que os apps de trade marketing fazem no PDV (preco coletado em campo
 * com a evidencia anexada no ato) somado ao que os apps de nota fiscal fazem (o preco
 * pago, provado pelo documento): preco sem evidencia nao entra, e o comparativo so usa
 * preco ligado a um produto nosso.
 */

export type StatusPesquisa = 'PENDENTE_VINCULO' | 'VINCULADA' | 'VALIDADA' | 'REJEITADA';
export type AcaoPesquisa = 'VINCULAR' | 'VALIDAR' | 'REJEITAR';

const TRANSICOES: Record<AcaoPesquisa, { de: StatusPesquisa[]; para: StatusPesquisa }> = {
  // revincular uma pesquisa ja vinculada corrige produto escolhido errado antes da validacao
  VINCULAR: { de: ['PENDENTE_VINCULO', 'VINCULADA'], para: 'VINCULADA' },
  // validar sem produto nao tem o que comparar
  VALIDAR: { de: ['VINCULADA'], para: 'VALIDADA' },
  REJEITAR: { de: ['PENDENTE_VINCULO', 'VINCULADA'], para: 'REJEITADA' },
};

const ROTULO_STATUS: Record<StatusPesquisa, string> = {
  PENDENTE_VINCULO: 'aguardando vinculo',
  VINCULADA: 'vinculada',
  VALIDADA: 'validada',
  REJEITADA: 'rejeitada',
};

export type Decisao = { ok: true; para: StatusPesquisa } | { ok: false; motivo: string };

/** Maquina de estados da pesquisa. Validada e rejeitada sao finais: corrige-se com nova coleta. */
export function transicionarPesquisa(atual: StatusPesquisa, acao: AcaoPesquisa): Decisao {
  const regra = TRANSICOES[acao];
  if (regra.de.includes(atual)) return { ok: true, para: regra.para };
  if (acao === 'VALIDAR' && atual === 'PENDENTE_VINCULO') {
    return { ok: false, motivo: 'Vincule a pesquisa a um produto nosso antes de validar.' };
  }
  return { ok: false, motivo: `Pesquisa ${ROTULO_STATUS[atual]} nao pode mais ser alterada.` };
}

/**
 * Segregacao: quem coletou o preco nao valida o proprio preco. Vale para supervisor e
 * gestor tambem — a coleta deles vai para outro validador.
 */
export function podeValidar(registradoPorId: string, usuarioId: string): { ok: true } | { ok: false; motivo: string } {
  if (registradoPorId === usuarioId) {
    return { ok: false, motivo: 'Quem registrou a pesquisa nao pode valida-la. Outro supervisor ou o gestor comercial valida.' };
  }
  return { ok: true };
}

// ---------------------------------------------------------------- comparativo

export interface PrecoDisponivel {
  regiaoId: string | null;
  competencia: string;
  precoMedio: Decimal.Value;
}

export interface PrecoEscolhido {
  preco: Decimal;
  origem: string;
}

/**
 * Qual preco nosso comparar: o da regiao da coleta, no mes da coleta ou no ultimo mes
 * anterior com venda; sem venda na regiao, a media da rede no mesmo criterio. Mes
 * posterior a coleta nunca entra — comparar com preco que ainda nao existia distorce.
 */
export function escolherPrecoNosso(
  precos: PrecoDisponivel[],
  regiaoId: string,
  dataColeta: string,
): PrecoEscolhido | null {
  const mesColeta = dataColeta.slice(0, 7);
  const elegiveis = precos.filter((p) => p.competencia <= mesColeta && new Decimal(p.precoMedio).gt(0));
  const maisRecente = (lista: PrecoDisponivel[]) =>
    [...lista].sort((a, b) => b.competencia.localeCompare(a.competencia))[0];

  const daRegiao = maisRecente(elegiveis.filter((p) => p.regiaoId === regiaoId));
  if (daRegiao) return { preco: new Decimal(daRegiao.precoMedio), origem: `REGIAO ${daRegiao.competencia}` };

  const daRede = maisRecente(elegiveis.filter((p) => p.regiaoId === null));
  if (daRede) return { preco: new Decimal(daRede.precoMedio), origem: `REDE ${daRede.competencia}` };

  return null;
}

/** Preco do concorrente por unidade de venda nossa. */
export function precoUnitarioConcorrente(preco: Decimal.Value, quantidadeReferente: Decimal.Value): Decimal {
  const q = new Decimal(quantidadeReferente);
  if (q.lte(0)) throw new Error('Quantidade referente precisa ser maior que zero.');
  return new Decimal(preco).div(q);
}

/**
 * Diferenca do concorrente sobre o nosso preco, em %.
 * Positiva: concorrente mais caro (estamos competitivos). Negativa: estamos mais caros.
 */
export function diferencaPercentual(precoConcorrenteUnitario: Decimal.Value, precoNosso: Decimal.Value): Decimal {
  const nosso = new Decimal(precoNosso);
  if (nosso.lte(0)) throw new Error('Preco nosso precisa ser maior que zero.');
  return new Decimal(precoConcorrenteUnitario).minus(nosso).div(nosso).times(100).toDecimalPlaces(2);
}

/** Faixa de leitura da diferenca: dentro de +-5% e "em linha" com o mercado. */
export const TOLERANCIA_EM_LINHA = 5;
export type Posicao = 'MAIS_CARO' | 'EM_LINHA' | 'MAIS_BARATO';

export function posicaoNossa(diferenca: Decimal.Value): Posicao {
  const d = new Decimal(diferenca);
  if (d.lt(-TOLERANCIA_EM_LINHA)) return 'MAIS_CARO';
  if (d.gt(TOLERANCIA_EM_LINHA)) return 'MAIS_BARATO';
  return 'EM_LINHA';
}

// ---------------------------------------------------------------- escopo

export type EscopoPesquisa = { tipo: 'TODAS' } | { tipo: 'REGIOES_E_PROPRIAS' } | { tipo: 'PROPRIAS' };

/**
 * Quem ve o que:
 *  - gestor comercial (gerenciar) e perfis so de leitura (auditor, diretoria): tudo;
 *  - supervisor (validar): as regioes que supervisiona, mais o que ele proprio coletou;
 *  - promotor (registrar): so o que ele coletou.
 */
export function escopoPesquisa(permissoes: string[]): EscopoPesquisa {
  const tem = (p: string) => permissoes.includes(p);
  if (tem('pesquisa_preco:gerenciar')) return { tipo: 'TODAS' };
  if (tem('pesquisa_preco:validar')) return { tipo: 'REGIOES_E_PROPRIAS' };
  if (tem('pesquisa_preco:registrar')) return { tipo: 'PROPRIAS' };
  return { tipo: 'TODAS' };
}

// ---------------------------------------------------------------- relatorio

export interface LinhaComparativo {
  regiao: string;
  produtoCodigo: string;
  produto: string;
  concorrente: string;
  status: 'VINCULADA' | 'VALIDADA';
  precoConcorrenteUnitario: number;
  precoNosso: number;
  diferencaPercentual: number;
}

export interface ResumoGrupo {
  chave: string;
  pesquisas: number;
  produtos: number;
  /** media simples das diferencas (%): positivo = mercado acima de nos */
  diferencaMedia: number;
  /** concorrente / nosso, x100: 100 = mesmo preco; 92 = mercado 8% abaixo */
  indicePreco: number;
  maisCaro: number;
  emLinha: number;
  maisBarato: number;
  percentualMaisCaro: number;
}

export interface RelatorioComparativo {
  resumo: ResumoGrupo;
  porRegiao: ResumoGrupo[];
  porConcorrente: ResumoGrupo[];
  /** produto x regiao: diferenca media por celula */
  matriz: { produtoCodigo: string; produto: string; celulas: Record<string, number>; diferencaMedia: number }[];
  regioes: string[];
  /** onde estamos mais caros, do maior gap para o menor */
  alertas: LinhaComparativo[];
  memoriaDeCalculo: string[];
}

const media = (valores: Decimal[]) =>
  valores.length === 0 ? new Decimal(0) : valores.reduce((a, b) => a.plus(b), new Decimal(0)).div(valores.length);

function resumir(chave: string, linhas: LinhaComparativo[]): ResumoGrupo {
  const difs = linhas.map((l) => new Decimal(l.diferencaPercentual));
  const indices = linhas.map((l) => new Decimal(l.precoConcorrenteUnitario).div(l.precoNosso).times(100));
  const posicoes = difs.map(posicaoNossa);
  const conta = (p: Posicao) => posicoes.filter((x) => x === p).length;
  return {
    chave,
    pesquisas: linhas.length,
    produtos: new Set(linhas.map((l) => l.produtoCodigo)).size,
    diferencaMedia: media(difs).toDecimalPlaces(2).toNumber(),
    indicePreco: media(indices).toDecimalPlaces(1).toNumber(),
    maisCaro: conta('MAIS_CARO'),
    emLinha: conta('EM_LINHA'),
    maisBarato: conta('MAIS_BARATO'),
    percentualMaisCaro: linhas.length === 0 ? 0 : new Decimal(conta('MAIS_CARO')).div(linhas.length).times(100).toDecimalPlaces(1).toNumber(),
  };
}

function agrupar(linhas: LinhaComparativo[], chaveDe: (l: LinhaComparativo) => string): ResumoGrupo[] {
  const grupos = new Map<string, LinhaComparativo[]>();
  for (const l of linhas) {
    const k = chaveDe(l);
    grupos.set(k, [...(grupos.get(k) ?? []), l]);
  }
  return [...grupos.entries()].map(([k, ls]) => resumir(k, ls)).sort((a, b) => a.diferencaMedia - b.diferencaMedia);
}

export function montarRelatorioComparativo(linhas: LinhaComparativo[], limiteAlertas = 50): RelatorioComparativo {
  const porRegiao = agrupar(linhas, (l) => l.regiao);
  const regioes = porRegiao.map((r) => r.chave).sort();

  const porProduto = new Map<string, LinhaComparativo[]>();
  for (const l of linhas) porProduto.set(l.produtoCodigo, [...(porProduto.get(l.produtoCodigo) ?? []), l]);
  const matriz = [...porProduto.entries()]
    .map(([codigo, ls]) => {
      const celulas: Record<string, number> = {};
      for (const r of new Set(ls.map((l) => l.regiao))) {
        celulas[r] = media(ls.filter((l) => l.regiao === r).map((l) => new Decimal(l.diferencaPercentual))).toDecimalPlaces(2).toNumber();
      }
      return {
        produtoCodigo: codigo,
        produto: ls[0]!.produto,
        celulas,
        diferencaMedia: media(ls.map((l) => new Decimal(l.diferencaPercentual))).toDecimalPlaces(2).toNumber(),
      };
    })
    .sort((a, b) => a.diferencaMedia - b.diferencaMedia);

  const alertas = linhas
    .filter((l) => posicaoNossa(l.diferencaPercentual) === 'MAIS_CARO')
    .sort((a, b) => a.diferencaPercentual - b.diferencaPercentual)
    .slice(0, limiteAlertas);

  return {
    resumo: resumir('Total', linhas),
    porRegiao,
    porConcorrente: agrupar(linhas, (l) => l.concorrente),
    matriz,
    regioes,
    alertas,
    memoriaDeCalculo: [
      'Preco do concorrente por unidade = preco coletado / quantidade referente (quantas unidades de venda nossas o preco cobre).',
      'Preco nosso = valor vendido / quantidade vendida no mes, na regiao da coleta (painel comercial, relatorio 322). Sem venda na regiao, usa a media da rede. Nunca usa mes posterior a coleta.',
      'Diferenca % = (concorrente - nosso) / nosso x 100. Positiva: mercado acima de nos. Negativa: estamos mais caros.',
      `Em linha: diferenca entre -${TOLERANCIA_EM_LINHA}% e +${TOLERANCIA_EM_LINHA}%. Mais caro: abaixo de -${TOLERANCIA_EM_LINHA}%.`,
      'Indice de preco = media de (concorrente / nosso x 100). 100 = mesmo preco.',
      'Entram so pesquisas vinculadas a produto nosso; rejeitadas nunca entram.',
    ],
  };
}
