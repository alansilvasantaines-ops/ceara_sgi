import { describe, expect, it } from 'vitest';
import {
  entregaPrevista,
  estaAtrasado,
  formatarAtraso,
  montarRelatorioOperacional,
  type LinhaLoteRelatorio,
  type LinhaPedidoRelatorio,
} from './relatorio-operacional.js';

const AGORA = new Date('2026-11-27T12:00:00-03:00');
const horas = (h: number): Date => new Date(AGORA.getTime() + h * 3_600_000);

const lote = (over: Partial<LinhaLoteRelatorio> = {}): LinhaLoteRelatorio => ({
  id: 'l1',
  numero: 'LOTE-2026-0001',
  status: 'EM_COTACAO',
  criticidade: 'P3',
  valor: '1000.00',
  comprador: 'Ana',
  centroCusto: '3021',
  fornecedor: null,
  quantidadeItens: 2,
  abertoEm: horas(-48),
  slaVenceEm: horas(24),
  ...over,
});

const pedido = (over: Partial<LinhaPedidoRelatorio> = {}): LinhaPedidoRelatorio => ({
  id: 'p1',
  numero: 'PED-2026-0001',
  loteId: 'l1',
  loteNumero: 'LOTE-2026-0001',
  fornecedor: 'Alfa',
  valorTotal: '1540.00',
  status: 'EMITIDO',
  dataPrometida: horas(24),
  dataReprogramada: null,
  ...over,
});

describe('criterios de atraso', () => {
  it('lote com SLA vencido esta atrasado', () => {
    expect(estaAtrasado(lote({ slaVenceEm: horas(-1) }), AGORA)).toBe(true);
    expect(estaAtrasado(lote({ slaVenceEm: horas(1) }), AGORA)).toBe(false);
  });

  it('lote sem SLA nunca conta como atrasado', () => {
    expect(estaAtrasado(lote({ slaVenceEm: null }), AGORA)).toBe(false);
  });

  it('a data reprogramada substitui a prometida', () => {
    expect(entregaPrevista(pedido({ dataPrometida: horas(-72), dataReprogramada: horas(24) }))).toEqual(horas(24));
  });

  it('formata o atraso em minutos, horas ou dias', () => {
    expect(formatarAtraso(0.5)).toBe('30min');
    expect(formatarAtraso(5)).toBe('5h');
    expect(formatarAtraso(72)).toBe('3 dias');
  });
});

describe('relatorio operacional de compras', () => {
  const lotes = [
    lote({ id: 'a', status: 'EM_COTACAO', valor: '1000.00', slaVenceEm: horas(-2), criticidade: 'P1', comprador: 'Ana' }),
    lote({ id: 'b', status: 'EM_COTACAO', valor: '500.50', criticidade: 'P3', comprador: 'Bruno' }),
    lote({ id: 'c', status: 'AGUARDANDO_ENTREGA', valor: '1540.00', slaVenceEm: horas(-30), criticidade: 'P1', comprador: 'Ana' }),
    lote({ id: 'd', status: 'ENCERRADO', valor: '9999.00', slaVenceEm: horas(-100) }),
    lote({ id: 'e', status: 'CANCELADO', valor: '7777.00', slaVenceEm: horas(-100) }),
  ];

  it('soma apenas a carteira em aberto', () => {
    const r = montarRelatorioOperacional(lotes, [], AGORA);
    expect(r.resumo.lotesEmAberto).toBe(3);
    expect(r.resumo.valorEmAberto).toBe('3040.50');
    expect(r.resumo.itensEmAberto).toBe(6);
  });

  it('conta atraso e valor atrasado, fora encerrados e cancelados', () => {
    const r = montarRelatorioOperacional(lotes, [], AGORA);
    expect(r.resumo.lotesAtrasados).toBe(2);
    expect(r.resumo.valorAtrasado).toBe('2540.00');
    expect(r.resumo.percentualAtrasado).toBe(67);
  });

  it('lista o mais atrasado primeiro', () => {
    const r = montarRelatorioOperacional(lotes, [], AGORA);
    expect(r.lotesAtrasados.map((l) => l.id)).toEqual(['c', 'a']);
    expect(r.lotesAtrasados[0]?.atraso).toBe('30h');
    expect(r.lotesAtrasados[0]?.etapa).toBe('Aguardando entrega');
  });

  it('agrupa por etapa na ordem do processo, so etapas com lote', () => {
    const r = montarRelatorioOperacional(lotes, [], AGORA);
    expect(r.porEtapa.map((g) => g.chave)).toEqual(['EM_COTACAO', 'AGUARDANDO_ENTREGA']);
    expect(r.porEtapa[0]).toMatchObject({ quantidade: 2, valor: '1500.50', atrasados: 1, valorAtrasado: '1000.00' });
  });

  it('mostra as quatro criticidades, mesmo vazias', () => {
    const r = montarRelatorioOperacional(lotes, [], AGORA);
    expect(r.porCriticidade.map((g) => [g.chave, g.quantidade])).toEqual([['P1', 2], ['P2', 0], ['P3', 1], ['P4', 0]]);
  });

  it('ordena compradores pelo valor em carteira', () => {
    const r = montarRelatorioOperacional(lotes, [], AGORA);
    expect(r.porComprador.map((g) => [g.rotulo, g.valor, g.atrasados])).toEqual([
      ['Ana', '2540.00', 2],
      ['Bruno', '500.50', 0],
    ]);
  });

  it('sem lote aberto o percentual de atraso e zero', () => {
    expect(montarRelatorioOperacional([], [], AGORA).resumo.percentualAtrasado).toBe(0);
  });

  it('pedido em aberto com entrega vencida entra; recebido e cancelado nao', () => {
    const r = montarRelatorioOperacional(
      [],
      [
        pedido({ id: 'p1', dataPrometida: horas(-50) }),
        pedido({ id: 'p2', status: 'PARCIALMENTE_RECEBIDO', dataPrometida: horas(-24 * 5), valorTotal: '100.00' }),
        pedido({ id: 'p3', status: 'RECEBIDO', dataPrometida: horas(-200) }),
        pedido({ id: 'p4', status: 'CANCELADO', dataPrometida: horas(-200) }),
        pedido({ id: 'p5', dataPrometida: horas(-200), dataReprogramada: horas(10) }),
      ],
      AGORA,
    );
    expect(r.pedidosAtrasados.map((p) => [p.id, p.diasDeAtraso])).toEqual([['p2', 5], ['p1', 2]]);
    expect(r.resumo.pedidosComEntregaAtrasada).toBe(2);
    expect(r.resumo.valorComEntregaAtrasada).toBe('1640.00');
  });
});
