import { prisma } from '../../core/db.js';
import { ABERTOS } from './kanban.js';
import {
  montarRelatorioOperacional,
  type LinhaLoteRelatorio,
  type LinhaPedidoRelatorio,
  type RelatorioOperacional,
} from './relatorio-operacional.js';
import type { StatusLote } from './state-machine.js';

/**
 * Leitura do relatorio operacional de compras.
 *
 * Le so a carteira em aberto - o mesmo recorte que o painel ja le a cada abertura,
 * com o mesmo teto de linhas - e agrega em memoria. Historico e series longas ficam
 * nas views materializadas do BI (secao 10.3); aqui e a fotografia do dia.
 *
 * `unidades` vazio significa rede inteira.
 */
const LIMITE = 2000;

export async function relatorioOperacional(unidades: string[], agora = new Date()): Promise<RelatorioOperacional> {
  const recorte = unidades.length > 0 ? { unidadeId: { in: unidades } } : {};

  const [lotes, pedidos] = await Promise.all([
    prisma.lote.findMany({
      where: { deletedAt: null, status: { in: ABERTOS }, ...recorte },
      select: {
        id: true,
        numero: true,
        status: true,
        criticidade: true,
        valorFechado: true,
        valorEstimado: true,
        createdAt: true,
        slaVenceEm: true,
        comprador: { select: { nome: true } },
        solicitacoes: {
          select: { centroCusto: { select: { codigo: true } }, _count: { select: { itens: true } } },
        },
        pedidos: { where: { deletedAt: null }, select: { fornecedor: { select: { razaoSocial: true } } }, take: 1 },
      },
      orderBy: { slaVenceEm: 'asc' },
      take: LIMITE,
    }),
    prisma.pedido.findMany({
      where: {
        deletedAt: null,
        status: { in: ['EMITIDO', 'CONFIRMADO', 'PARCIALMENTE_RECEBIDO'] },
        lote: { deletedAt: null, ...recorte },
      },
      select: {
        id: true,
        numero: true,
        valorTotal: true,
        status: true,
        dataPrometida: true,
        dataReprogramada: true,
        fornecedor: { select: { razaoSocial: true } },
        lote: { select: { id: true, numero: true } },
      },
      take: LIMITE,
    }),
  ]);

  const linhasLote: LinhaLoteRelatorio[] = lotes.map((l) => ({
    id: l.id,
    numero: l.numero,
    status: l.status as StatusLote,
    criticidade: l.criticidade,
    valor: l.valorFechado?.toString() ?? l.valorEstimado?.toString() ?? null,
    comprador: l.comprador.nome,
    centroCusto: l.solicitacoes[0]?.centroCusto.codigo ?? '—',
    fornecedor: l.pedidos[0]?.fornecedor.razaoSocial ?? null,
    quantidadeItens: l.solicitacoes.reduce((soma, s) => soma + s._count.itens, 0),
    abertoEm: l.createdAt,
    slaVenceEm: l.slaVenceEm,
  }));

  const linhasPedido: LinhaPedidoRelatorio[] = pedidos.map((p) => ({
    id: p.id,
    numero: p.numero,
    loteId: p.lote.id,
    loteNumero: p.lote.numero,
    fornecedor: p.fornecedor.razaoSocial,
    valorTotal: p.valorTotal.toString(),
    status: p.status,
    dataPrometida: p.dataPrometida,
    dataReprogramada: p.dataReprogramada,
  }));

  return montarRelatorioOperacional(linhasLote, linhasPedido, agora);
}
