/**
 * Importa do Painel Comercial (relatorio 322) as regioes, os produtos e o nosso preco
 * praticado, base do comparativo da pesquisa de mercado (secao 15).
 *
 * Le o `_painel/dados.js` que o painel gera (`window.DADOS = {...}`). O arquivo e lido como
 * JSON - nunca executado.
 *
 * Preco praticado = valor vendido / quantidade vendida, por produto, no mes, por regiao e na
 * rede inteira. Importa os ultimos N meses (padrao 2: o ultimo fechado e o corrente parcial).
 *
 * Idempotente: regiao casa pelo codigo derivado do nome, produto pelo codigo do ERP, e os
 * precos de uma competencia sao substituidos pelos da nova carga. Nada e excluido: regiao ou
 * produto que sumiu do painel continua respondendo pelas pesquisas antigas.
 *
 * Uso:
 *   npx tsx src/db/importar-painel-comercial.ts "caminho/_painel/dados.js" [--meses=2] [--aplicar]
 *
 * Sem `--aplicar` roda em ensaio: mostra o que faria e nao grava nada.
 */
import { readFileSync } from 'node:fs';
import Decimal from 'decimal.js';
import { prisma, novoId } from '../core/db.js';
import { registrarAuditoria } from '../core/audit/index.js';
import { codigoDaRota } from '../modules/portaria/importacao-rotas.js';

interface DadosPainel {
  geradoEm: string;
  meses: string[];
  sup: string[];
  forn: string[];
  prod: [string, string, number, string][];
  prodDepto: string[];
  linhas: { m: number[]; s: number[]; p: number[]; q: number[]; v: number[] };
}

/** Regiao de campo: as demais carteiras do painel (televendas, licitacao...) entram inativas. */
const ehRegiaoDeCampo = (nome: string) => /^REGI[AÃ]O\b/i.test(nome.trim());

/** "REGIÃO - LINHA SECA" e "REGIAO LINHA SECA" sao a mesma regiao. */
const nomeDaRegiao = (bruto: string) =>
  bruto.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s*-\s*/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase();

function lerPainel(caminho: string): DadosPainel {
  const texto = readFileSync(caminho, 'utf8');
  const inicio = texto.indexOf('{');
  const fim = texto.lastIndexOf('}');
  if (inicio < 0 || fim < inicio) throw new Error('Arquivo nao parece o dados.js do painel comercial.');
  const dados = JSON.parse(texto.slice(inicio, fim + 1)) as DadosPainel;
  for (const campo of ['meses', 'sup', 'prod', 'linhas'] as const) {
    if (!dados[campo]) throw new Error(`dados.js sem o campo "${campo}".`);
  }
  return dados;
}

async function main(): Promise<void> {
  const caminho = process.argv[2];
  const aplicar = process.argv.includes('--aplicar');
  const nMeses = Number(process.argv.find((a) => a.startsWith('--meses='))?.split('=')[1] ?? 2);
  if (!caminho) throw new Error('Informe o caminho do dados.js do painel comercial.');

  const D = lerPainel(caminho);
  const L = D.linhas;
  const indicesMeses = D.meses.map((_, i) => i).slice(-nMeses);
  console.log(`Painel gerado em ${D.geradoEm}. Competencias: ${indicesMeses.map((i) => D.meses[i]).join(', ')}`);

  // soma valor (centavos) e quantidade por mes x regiao x produto, e por mes x produto (rede)
  const somas = new Map<string, { q: number; v: number }>();
  const somar = (k: string, q: number, v: number) => {
    const a = somas.get(k) ?? { q: 0, v: 0 };
    a.q += q;
    a.v += v;
    somas.set(k, a);
  };
  const mesesAlvo = new Set(indicesMeses);
  for (let i = 0; i < L.v.length; i++) {
    const m = L.m[i]!;
    if (!mesesAlvo.has(m)) continue;
    const q = L.q[i]!, v = L.v[i]!;
    somar(`${m}|${L.s[i]}|${L.p[i]}`, q, v);
    somar(`${m}|*|${L.p[i]}`, q, v);
  }

  // regioes: nomes do painel, unificando grafias diferentes da mesma regiao
  const regioesPorNome = new Map<string, { codigo: string; nome: string; ativo: boolean; indices: number[] }>();
  D.sup.forEach((bruto, idx) => {
    const nome = nomeDaRegiao(bruto);
    const atual = regioesPorNome.get(nome) ?? { codigo: codigoDaRota(nome), nome, ativo: ehRegiaoDeCampo(nome), indices: [] };
    atual.indices.push(idx);
    regioesPorNome.set(nome, atual);
  });

  const produtosVendidos = new Set<number>();
  for (const k of somas.keys()) produtosVendidos.add(Number(k.split('|')[2]));

  console.log(`Regioes: ${regioesPorNome.size} (${[...regioesPorNome.values()].filter((r) => r.ativo).length} de campo, ativas).`);
  console.log(`Produtos no painel: ${D.prod.length}; com venda nas competencias: ${produtosVendidos.size}.`);

  if (!aplicar) {
    for (const r of regioesPorNome.values()) console.log(`  ${r.ativo ? 'ativa  ' : 'inativa'} ${r.codigo.padEnd(28)} ${r.nome}`);
    console.log('\nEnsaio: nada gravado. Rode de novo com --aplicar.');
    return;
  }

  const idRegiaoPorIndice = new Map<number, string>();
  for (const r of regioesPorNome.values()) {
    const salva = await prisma.regiaoComercial.upsert({
      where: { codigo: r.codigo },
      update: { nome: r.nome },
      create: { id: novoId(), codigo: r.codigo, nome: r.nome, ativo: r.ativo },
    });
    for (const i of r.indices) idRegiaoPorIndice.set(i, salva.id);
  }

  const idProdutoPorIndice = new Map<number, string>();
  for (let i = 0; i < D.prod.length; i++) {
    const [codigo, descricao, fornIdx, unidade] = D.prod[i]!;
    const dados = {
      descricao: descricao.replace(/\s+/g, ' ').trim(),
      marca: D.forn[fornIdx] ?? null,
      departamento: D.prodDepto?.[i] ?? null,
      unidadeVenda: unidade || 'UN',
    };
    const salvo = await prisma.produtoComercial.upsert({
      where: { codigo: String(codigo) },
      update: dados,
      create: { id: novoId(), codigo: String(codigo), ...dados },
    });
    idProdutoPorIndice.set(i, salvo.id);
  }

  let precos = 0;
  for (const m of indicesMeses) {
    const competencia = D.meses[m]!;
    const linhas = [];
    for (const [k, { q, v }] of somas) {
      const [mk, s, p] = k.split('|');
      if (Number(mk) !== m || q <= 0 || v <= 0) continue;
      const produtoId = idProdutoPorIndice.get(Number(p));
      if (!produtoId) continue;
      const regiaoId = s === '*' ? null : (idRegiaoPorIndice.get(Number(s)) ?? null);
      if (s !== '*' && !regiaoId) continue;
      const valor = new Decimal(v).div(100);
      linhas.push({
        id: novoId(),
        produtoId,
        regiaoId,
        competencia,
        precoMedio: valor.div(q).toDecimalPlaces(4).toString(),
        quantidade: new Decimal(q).toDecimalPlaces(3).toString(),
        valorTotal: valor.toDecimalPlaces(2).toString(),
        origem: `painel comercial ${D.geradoEm.slice(0, 10)}`,
      });
    }
    // o mes corrente muda a cada atualizacao do painel: atualiza o que existe, cria o que falta.
    // Sem DELETE fisico (regra de ouro 2) - preco que saiu do painel fica com a carga anterior.
    const existentes = await prisma.precoReferencia.findMany({
      where: { competencia },
      select: { id: true, produtoId: true, regiaoId: true },
    });
    const idExistente = new Map(existentes.map((e) => [`${e.produtoId}|${e.regiaoId ?? '*'}`, e.id]));
    const novos = linhas.filter((l) => !idExistente.has(`${l.produtoId}|${l.regiaoId ?? '*'}`));
    const atualizar = linhas.filter((l) => idExistente.has(`${l.produtoId}|${l.regiaoId ?? '*'}`));
    await prisma.precoReferencia.createMany({ data: novos });
    for (let i = 0; i < atualizar.length; i += 500) {
      await prisma.$transaction(
        atualizar.slice(i, i + 500).map((l) =>
          prisma.precoReferencia.update({
            where: { id: idExistente.get(`${l.produtoId}|${l.regiaoId ?? '*'}`)! },
            data: { precoMedio: l.precoMedio, quantidade: l.quantidade, valorTotal: l.valorTotal, origem: l.origem, importadoEm: new Date() },
          }),
        ),
      );
    }
    precos += linhas.length;
    console.log(`  ${competencia}: ${novos.length} novo(s), ${atualizar.length} atualizado(s).`);
  }

  await registrarAuditoria({
    entidade: 'precos_referencia',
    acao: 'IMPORTAR_PAINEL_COMERCIAL',
    valorNovo: {
      arquivo: caminho.split(/[\\/]/).pop(),
      geradoEm: D.geradoEm,
      competencias: indicesMeses.map((i) => D.meses[i]),
      regioes: regioesPorNome.size,
      produtos: D.prod.length,
      precos,
    },
  });
  console.log(`\nImportado: ${regioesPorNome.size} regioes, ${D.prod.length} produtos, ${precos} precos.`);
}

main()
  .catch((erro) => {
    console.error('Falha na importacao:', erro instanceof Error ? erro.message : erro);
    process.exit(1);
  })
  .finally(() => void prisma.$disconnect());
