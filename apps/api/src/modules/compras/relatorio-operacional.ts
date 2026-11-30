import { Decimal, centavos, dinheiro } from '../../core/money.js';
import { ABERTOS, ROTULO_COLUNA } from './kanban.js';
import type { StatusLote } from './state-machine.js';

/**
 * Relatorio operacional de compras: a carteira em aberto vista por atraso, valor e
 * quantidade. Modulo puro - recebe as linhas ja lidas e devolve os agregados.
 *
 * "Atrasado" segue o mesmo criterio do painel: SLA vencido (secao 6.3). Para pedido,
 * atraso e entrega nao concluida depois da data prometida - a reprogramada, se houver.
 */

export type Criticidade = 'P1' | 'P2' | 'P3' | 'P4';

export interface LinhaLoteRelatorio {
  id: string;
  numero: string;
  status: StatusLote;
  criticidade: Criticidade;
  /** valor fechado quando ha; senao o estimado */
  valor: string | null;
  comprador: string;
  centroCusto: string;
  fornecedor: string | null;
  quantidadeItens: number;
  abertoEm: Date;
  slaVenceEm: Date | null;
}

export interface LinhaPedidoRelatorio {
  id: string;
  numero: string;
  loteId: string;
  loteNumero: string;
  fornecedor: string;
  valorTotal: string;
  status: 'EMITIDO' | 'CONFIRMADO' | 'PARCIALMENTE_RECEBIDO' | 'RECEBIDO' | 'CANCELADO';
  dataPrometida: Date;
  dataReprogramada: Date | null;
}

export interface Agrupamento {
  chave: string;
  rotulo: string;
  quantidade: number;
  valor: string;
  atrasados: number;
  valorAtrasado: string;
}

export interface RelatorioOperacional {
  geradoEm: string;
  resumo: {
    lotesEmAberto: number;
    valorEmAberto: string;
    itensEmAberto: number;
    lotesAtrasados: number;
    valorAtrasado: string;
    percentualAtrasado: number;
    pedidosComEntregaAtrasada: number;
    valorComEntregaAtrasada: string;
  };
  porEtapa: Agrupamento[];
  porCriticidade: Agrupamento[];
  porComprador: Agrupamento[];
  lotesAtrasados: Array<{
    id: string;
    numero: string;
    status: StatusLote;
    etapa: string;
    criticidade: Criticidade;
    comprador: string;
    centroCusto: string;
    fornecedor: string | null;
    valor: string;
    slaVenceEm: string;
    horasDeAtraso: number;
    atraso: string;
  }>;
  pedidosAtrasados: Array<{
    id: string;
    numero: string;
    loteId: string;
    loteNumero: string;
    fornecedor: string;
    valorTotal: string;
    status: string;
    entregaPrevista: string;
    diasDeAtraso: number;
  }>;
  memoriaDeCalculo: Record<string, string>;
}

const HORA_MS = 3_600_000;
const PEDIDO_EM_ABERTO: LinhaPedidoRelatorio['status'][] = ['EMITIDO', 'CONFIRMADO', 'PARCIALMENTE_RECEBIDO'];
const CRITICIDADES: Criticidade[] = ['P1', 'P2', 'P3', 'P4'];

export const estaAtrasado = (lote: Pick<LinhaLoteRelatorio, 'slaVenceEm'>, agora: Date): boolean =>
  lote.slaVenceEm !== null && lote.slaVenceEm.getTime() < agora.getTime();

/** Data que vale para cobrar a entrega: a reprogramada substitui a original. */
export const entregaPrevista = (p: Pick<LinhaPedidoRelatorio, 'dataPrometida' | 'dataReprogramada'>): Date =>
  p.dataReprogramada ?? p.dataPrometida;

export function formatarAtraso(horas: number): string {
  if (horas < 1) return `${Math.max(1, Math.round(horas * 60))}min`;
  if (horas < 48) return `${Math.round(horas)}h`;
  return `${Math.round(horas / 24)} dias`;
}

function agrupar(
  lotes: LinhaLoteRelatorio[],
  chaveDe: (l: LinhaLoteRelatorio) => string,
  rotuloDe: (chave: string) => string,
  ordem: string[] | null,
  agora: Date,
): Agrupamento[] {
  const grupos = new Map<string, { quantidade: number; valor: Decimal; atrasados: number; valorAtrasado: Decimal }>();
  for (const chave of ordem ?? []) grupos.set(chave, { quantidade: 0, valor: new Decimal(0), atrasados: 0, valorAtrasado: new Decimal(0) });

  for (const l of lotes) {
    const chave = chaveDe(l);
    const g = grupos.get(chave) ?? { quantidade: 0, valor: new Decimal(0), atrasados: 0, valorAtrasado: new Decimal(0) };
    const valor = dinheiro(l.valor ?? 0);
    g.quantidade += 1;
    g.valor = g.valor.plus(valor);
    if (estaAtrasado(l, agora)) {
      g.atrasados += 1;
      g.valorAtrasado = g.valorAtrasado.plus(valor);
    }
    grupos.set(chave, g);
  }

  const linhas = [...grupos.entries()].map(([chave, g]) => ({
    chave,
    rotulo: rotuloDe(chave),
    quantidade: g.quantidade,
    valor: centavos(g.valor).toFixed(2),
    atrasados: g.atrasados,
    valorAtrasado: centavos(g.valorAtrasado).toFixed(2),
  }));

  // com ordem propria (etapa, criticidade) a sequencia e a do processo; sem ela, maior valor primeiro
  if (!ordem) linhas.sort((a, b) => dinheiro(b.valor).comparedTo(dinheiro(a.valor)) || a.rotulo.localeCompare(b.rotulo, 'pt-BR'));
  return linhas;
}

export function montarRelatorioOperacional(
  lotes: LinhaLoteRelatorio[],
  pedidos: LinhaPedidoRelatorio[],
  agora = new Date(),
): RelatorioOperacional {
  const abertos = lotes.filter((l) => ABERTOS.includes(l.status));
  const atrasados = abertos.filter((l) => estaAtrasado(l, agora));

  const soma = (ls: LinhaLoteRelatorio[]) => ls.reduce((acc, l) => acc.plus(dinheiro(l.valor ?? 0)), new Decimal(0));

  const pedidosAtrasados = pedidos
    .filter((p) => PEDIDO_EM_ABERTO.includes(p.status) && entregaPrevista(p).getTime() < agora.getTime())
    .map((p) => ({
      id: p.id,
      numero: p.numero,
      loteId: p.loteId,
      loteNumero: p.loteNumero,
      fornecedor: p.fornecedor,
      valorTotal: centavos(p.valorTotal).toFixed(2),
      status: p.status,
      entregaPrevista: entregaPrevista(p).toISOString(),
      diasDeAtraso: Math.floor((agora.getTime() - entregaPrevista(p).getTime()) / (24 * HORA_MS)),
    }))
    .sort((a, b) => b.diasDeAtraso - a.diasDeAtraso);

  return {
    geradoEm: agora.toISOString(),
    resumo: {
      lotesEmAberto: abertos.length,
      valorEmAberto: centavos(soma(abertos)).toFixed(2),
      itensEmAberto: abertos.reduce((acc, l) => acc + l.quantidadeItens, 0),
      lotesAtrasados: atrasados.length,
      valorAtrasado: centavos(soma(atrasados)).toFixed(2),
      // sem lote aberto nao ha atraso: 0%, e nao divisao por zero
      percentualAtrasado: abertos.length === 0 ? 0 : Math.round((atrasados.length / abertos.length) * 100),
      pedidosComEntregaAtrasada: pedidosAtrasados.length,
      valorComEntregaAtrasada: centavos(
        pedidosAtrasados.reduce((acc, p) => acc.plus(dinheiro(p.valorTotal)), new Decimal(0)),
      ).toFixed(2),
    },
    porEtapa: agrupar(abertos, (l) => l.status, (s) => ROTULO_COLUNA[s as StatusLote], [...ABERTOS], agora)
      .filter((g) => g.quantidade > 0),
    porCriticidade: agrupar(abertos, (l) => l.criticidade, (c) => c, CRITICIDADES, agora),
    porComprador: agrupar(abertos, (l) => l.comprador, (c) => c, null, agora),
    lotesAtrasados: atrasados
      .map((l) => {
        const horas = (agora.getTime() - (l.slaVenceEm as Date).getTime()) / HORA_MS;
        return {
          id: l.id,
          numero: l.numero,
          status: l.status,
          etapa: ROTULO_COLUNA[l.status],
          criticidade: l.criticidade,
          comprador: l.comprador,
          centroCusto: l.centroCusto,
          fornecedor: l.fornecedor,
          valor: centavos(l.valor ?? 0).toFixed(2),
          slaVenceEm: (l.slaVenceEm as Date).toISOString(),
          horasDeAtraso: Math.round(horas * 10) / 10,
          atraso: formatarAtraso(horas),
        };
      })
      .sort((a, b) => b.horasDeAtraso - a.horasDeAtraso),
    pedidosAtrasados,
    memoriaDeCalculo: {
      carteira: 'Lotes em aberto: da triagem a NF lancada, mais renegociacao e bloqueio por divergencia. Encerrados, cancelados e reprovados ficam fora.',
      valor: 'Valor fechado no mapa quando existe; antes disso, o valor estimado da solicitacao.',
      atraso: 'Lote atrasado e o que passou do vencimento do SLA (horas uteis, por criticidade) - o mesmo criterio do painel.',
      entrega: 'Pedido com entrega atrasada: emitido, confirmado ou recebido em parte, com a data prometida (ou a reprogramada) ja vencida.',
    },
  };
}
