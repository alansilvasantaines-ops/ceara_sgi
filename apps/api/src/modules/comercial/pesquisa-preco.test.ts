import { describe, expect, it } from 'vitest';
import {
  diferencaPercentual,
  escolherPrecoNosso,
  escopoPesquisa,
  montarRelatorioComparativo,
  podeValidar,
  posicaoNossa,
  precoUnitarioConcorrente,
  transicionarPesquisa,
  type LinhaComparativo,
} from './pesquisa-preco.js';

describe('maquina de estados da pesquisa', () => {
  it('vincula a pendente e revincula a vinculada', () => {
    expect(transicionarPesquisa('PENDENTE_VINCULO', 'VINCULAR')).toEqual({ ok: true, para: 'VINCULADA' });
    expect(transicionarPesquisa('VINCULADA', 'VINCULAR')).toEqual({ ok: true, para: 'VINCULADA' });
  });

  it('so valida depois de vincular', () => {
    const r = transicionarPesquisa('PENDENTE_VINCULO', 'VALIDAR');
    expect(r.ok).toBe(false);
    expect(r.ok ? '' : r.motivo).toMatch(/Vincule/);
    expect(transicionarPesquisa('VINCULADA', 'VALIDAR')).toEqual({ ok: true, para: 'VALIDADA' });
  });

  it('validada e rejeitada sao finais', () => {
    for (const acao of ['VINCULAR', 'VALIDAR', 'REJEITAR'] as const) {
      expect(transicionarPesquisa('VALIDADA', acao).ok).toBe(false);
      expect(transicionarPesquisa('REJEITADA', acao).ok).toBe(false);
    }
  });

  it('rejeita pendente ou vinculada', () => {
    expect(transicionarPesquisa('PENDENTE_VINCULO', 'REJEITAR')).toEqual({ ok: true, para: 'REJEITADA' });
    expect(transicionarPesquisa('VINCULADA', 'REJEITAR')).toEqual({ ok: true, para: 'REJEITADA' });
  });
});

describe('segregacao na validacao', () => {
  it('quem registrou nao valida', () => {
    expect(podeValidar('u1', 'u1').ok).toBe(false);
    expect(podeValidar('u1', 'u2').ok).toBe(true);
  });
});

describe('preco nosso para comparar', () => {
  const precos = [
    { regiaoId: 'BAIXADA', competencia: '2026-10', precoMedio: '10.50' },
    { regiaoId: 'BAIXADA', competencia: '2026-11', precoMedio: '10.80' },
    { regiaoId: null, competencia: '2026-10', precoMedio: '10.30' },
    { regiaoId: null, competencia: '2026-11', precoMedio: '10.60' },
  ];

  it('usa a regiao no mes da coleta', () => {
    const r = escolherPrecoNosso(precos, 'BAIXADA', '2026-11-20');
    expect(r?.preco.toString()).toBe('10.8');
    expect(r?.origem).toBe('REGIAO 2026-11');
  });

  it('nunca usa mes posterior a coleta', () => {
    expect(escolherPrecoNosso(precos, 'BAIXADA', '2026-10-31')?.origem).toBe('REGIAO 2026-10');
  });

  it('sem venda na regiao, cai para a media da rede', () => {
    expect(escolherPrecoNosso(precos, 'COCAIS', '2026-11-05')).toMatchObject({ origem: 'REDE 2026-11' });
  });

  it('sem preco anterior a coleta, nao compara', () => {
    expect(escolherPrecoNosso(precos, 'BAIXADA', '2026-09-30')).toBeNull();
  });

  it('ignora preco zerado', () => {
    expect(escolherPrecoNosso([{ regiaoId: 'X', competencia: '2026-10', precoMedio: 0 }], 'X', '2026-10-10')).toBeNull();
  });
});

describe('comparativo', () => {
  it('converte o preco do concorrente para a nossa unidade de venda', () => {
    // fardo de 12 a R$ 30,00 contra o nosso preco por unidade
    expect(precoUnitarioConcorrente('30', '12').toString()).toBe('2.5');
    // pacote de 500 g a R$ 6,00 contra o nosso preco por KG
    expect(precoUnitarioConcorrente('6', '0.5').toString()).toBe('12');
    expect(() => precoUnitarioConcorrente('6', 0)).toThrow();
  });

  it('diferenca positiva quando o mercado esta acima', () => {
    expect(diferencaPercentual('11', '10').toNumber()).toBe(10);
    expect(diferencaPercentual('9.2', '10').toNumber()).toBe(-8);
    expect(() => diferencaPercentual('9', '0')).toThrow();
  });

  it('classifica a posicao com tolerancia de 5%', () => {
    expect(posicaoNossa(-8)).toBe('MAIS_CARO');
    expect(posicaoNossa(-5)).toBe('EM_LINHA');
    expect(posicaoNossa(5)).toBe('EM_LINHA');
    expect(posicaoNossa(5.01)).toBe('MAIS_BARATO');
  });
});

describe('escopo de leitura', () => {
  it('gestor ve tudo, supervisor ve regioes, promotor ve o seu', () => {
    expect(escopoPesquisa(['pesquisa_preco:consultar', 'pesquisa_preco:gerenciar', 'pesquisa_preco:validar']).tipo).toBe('TODAS');
    expect(escopoPesquisa(['pesquisa_preco:consultar', 'pesquisa_preco:validar', 'pesquisa_preco:registrar']).tipo).toBe('REGIOES_E_PROPRIAS');
    expect(escopoPesquisa(['pesquisa_preco:consultar', 'pesquisa_preco:registrar']).tipo).toBe('PROPRIAS');
    // auditor: so leitura, a rede inteira
    expect(escopoPesquisa(['pesquisa_preco:consultar']).tipo).toBe('TODAS');
  });
});

describe('relatorio comparativo por regiao', () => {
  const linha = (regiao: string, produtoCodigo: string, concorrente: string, conc: number, nosso: number): LinhaComparativo => ({
    regiao,
    produtoCodigo,
    produto: `Produto ${produtoCodigo}`,
    concorrente,
    status: 'VALIDADA',
    precoConcorrenteUnitario: conc,
    precoNosso: nosso,
    diferencaPercentual: diferencaPercentual(conc, nosso).toNumber(),
  });

  const linhas = [
    linha('BAIXADA', '1', 'Mateus', 9, 10), // -10 mais caro
    linha('BAIXADA', '2', 'Mateus', 10.2, 10), // +2 em linha
    linha('COCAIS', '1', 'Assai', 12, 10), // +20 mais barato
  ];
  const r = montarRelatorioComparativo(linhas);

  it('resume por regiao, da pior para a melhor posicao', () => {
    expect(r.porRegiao.map((g) => g.chave)).toEqual(['BAIXADA', 'COCAIS']);
    const baixada = r.porRegiao[0]!;
    expect(baixada).toMatchObject({ pesquisas: 2, produtos: 2, diferencaMedia: -4, maisCaro: 1, emLinha: 1, percentualMaisCaro: 50 });
    expect(baixada.indicePreco).toBe(96);
  });

  it('monta a matriz produto x regiao', () => {
    const p1 = r.matriz.find((m) => m.produtoCodigo === '1')!;
    expect(p1.celulas).toEqual({ BAIXADA: -10, COCAIS: 20 });
    expect(r.regioes).toEqual(['BAIXADA', 'COCAIS']);
  });

  it('alerta so onde estamos mais caros', () => {
    expect(r.alertas).toHaveLength(1);
    expect(r.alertas[0]).toMatchObject({ regiao: 'BAIXADA', produtoCodigo: '1' });
  });

  it('relatorio vazio nao quebra', () => {
    const vazio = montarRelatorioComparativo([]);
    expect(vazio.resumo).toMatchObject({ pesquisas: 0, diferencaMedia: 0, percentualMaisCaro: 0 });
    expect(vazio.porRegiao).toEqual([]);
  });
});
