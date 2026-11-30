import Decimal from 'decimal.js';
import type { Prisma, StatusPesquisaPreco, TipoEvidenciaPreco } from '@prisma/client';
import { novoId, prisma } from '../../core/db.js';
import { registrarAuditoria } from '../../core/audit/index.js';
import { ForbiddenError, InvalidTransitionError, NotFoundError, SodViolationError, ValidationError } from '../../core/errors/index.js';
import { salvarArquivo, urlAssinada } from '../../core/storage/index.js';
import { proximoNumero } from '../compras/numeracao.js';
import {
  diferencaPercentual,
  escolherPrecoNosso,
  escopoPesquisa,
  montarRelatorioComparativo,
  podeValidar,
  precoUnitarioConcorrente,
  transicionarPesquisa,
  type AcaoPesquisa,
  type LinhaComparativo,
} from './pesquisa-preco.js';

/**
 * Pesquisa de mercado (secao 15): o time comercial registra o preco do concorrente com a
 * evidencia anexada, vincula a um produto nosso e o supervisor da regiao valida.
 */

const ENTIDADE = 'pesquisas_preco';

/** Foto da gondola, foto ou PDF da nota, XML da NF-e e encarte em PDF. */
const MIMES_EVIDENCIA_PRECO = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'text/xml', 'application/xml']);

export interface AtorComercial {
  usuarioId: string;
  permissoes: string[];
  unidadeId?: string | null;
  ip?: string | null;
  userAgent?: string | null;
}

export interface EvidenciaParaAnexar {
  tipo: TipoEvidenciaPreco;
  conteudo: Buffer;
  mime: string;
  nome: string;
}

export interface NovaPesquisa {
  regiaoId: string;
  dataColeta: string;
  concorrente: string;
  cidade?: string | null;
  descricaoProduto: string;
  marca?: string | null;
  precoConcorrente: string;
  quantidadeReferente?: string | null;
  observacao?: string | null;
  produtoId?: string | null;
  evidencias: EvidenciaParaAnexar[];
}

const ROTULO_EVIDENCIA: Record<TipoEvidenciaPreco, string> = {
  FOTO: 'Foto',
  NOTA_FISCAL: 'Nota fiscal',
  PDF: 'PDF',
};

const auditar = (ator: AtorComercial, entidadeId: string, acao: string, valorNovo: unknown, valorAnterior?: unknown) =>
  registrarAuditoria({
    usuarioId: ator.usuarioId,
    ip: ator.ip ?? null,
    userAgent: ator.userAgent ?? null,
    entidade: ENTIDADE,
    entidadeId,
    acao,
    valorNovo,
    valorAnterior,
  });

/** Recorte de leitura aplicado em toda consulta (lista, detalhe, relatorio). */
async function filtroDeEscopo(ator: AtorComercial): Promise<Prisma.PesquisaPrecoWhereInput> {
  const escopo = escopoPesquisa(ator.permissoes);
  if (escopo.tipo === 'TODAS') return {};
  if (escopo.tipo === 'PROPRIAS') return { registradoPorId: ator.usuarioId };
  return { OR: [{ registradoPorId: ator.usuarioId }, { regiao: { supervisorId: ator.usuarioId } }] };
}

async function pesquisaNoEscopo(ator: AtorComercial, id: string) {
  const pesquisa = await prisma.pesquisaPreco.findFirst({
    where: { id, deletedAt: null, ...(await filtroDeEscopo(ator)) },
    include: { regiao: true },
  });
  if (!pesquisa) throw new NotFoundError('Pesquisa de preco');
  return pesquisa;
}

/** Calcula o comparativo com o nosso preco para um produto, na regiao e data da coleta. */
async function comparar(produtoId: string, regiaoId: string, dataColeta: Date, preco: Decimal.Value, quantidade: Decimal.Value) {
  const precos = await prisma.precoReferencia.findMany({
    where: { produtoId, OR: [{ regiaoId }, { regiaoId: null }] },
    select: { regiaoId: true, competencia: true, precoMedio: true },
  });
  const escolhido = escolherPrecoNosso(
    precos.map((p) => ({ ...p, precoMedio: p.precoMedio.toString() })),
    regiaoId,
    dataColeta.toISOString().slice(0, 10),
  );
  if (!escolhido) return { precoNosso: null, origemPrecoNosso: null, diferencaPercentual: null };
  const unitario = precoUnitarioConcorrente(preco, quantidade);
  return {
    precoNosso: escolhido.preco.toDecimalPlaces(4).toString(),
    origemPrecoNosso: escolhido.origem,
    diferencaPercentual: diferencaPercentual(unitario, escolhido.preco).toString(),
  };
}

export async function registrarPesquisa(ator: AtorComercial, dados: NovaPesquisa) {
  // a regra central do modulo: preco sem comprovante nao entra
  if (dados.evidencias.length === 0) {
    throw new ValidationError('Anexe ao menos uma foto, nota fiscal ou PDF que comprove o preco.');
  }
  const regiao = await prisma.regiaoComercial.findFirst({ where: { id: dados.regiaoId, deletedAt: null, ativo: true } });
  if (!regiao) throw new ValidationError('Escolha uma regiao comercial ativa.');

  const dataColeta = new Date(`${dados.dataColeta}T12:00:00Z`);
  const hoje = new Date();
  if (dataColeta.getTime() > hoje.getTime() + 24 * 3600 * 1000) throw new ValidationError('A data da coleta nao pode ser futura.');

  const preco = new Decimal(dados.precoConcorrente);
  const quantidade = new Decimal(dados.quantidadeReferente || '1');
  if (preco.lte(0)) throw new ValidationError('Informe o preco do concorrente.');
  if (quantidade.lte(0)) throw new ValidationError('A quantidade referente precisa ser maior que zero.');

  let comparativo: Awaited<ReturnType<typeof comparar>> | null = null;
  if (dados.produtoId) {
    const produto = await prisma.produtoComercial.findFirst({ where: { id: dados.produtoId, deletedAt: null } });
    if (!produto) throw new ValidationError('Produto nosso nao encontrado.');
    comparativo = await comparar(produto.id, regiao.id, dataColeta, preco, quantidade);
  }

  // arquivo vai antes da linha: se o storage falhar, nada fica gravado sem evidencia
  const id = novoId();
  const salvos: Array<{ ev: EvidenciaParaAnexar; salvo: Awaited<ReturnType<typeof salvarArquivo>> }> = [];
  for (const ev of dados.evidencias) {
    const salvo = await salvarArquivo({
      conteudo: ev.conteudo,
      mime: ev.mime,
      nome: ev.nome.replace(/[^\w.-]+/g, '_'),
      pasta: `pesquisas-preco/${dados.dataColeta.slice(0, 7)}`,
      mimesAceitos: MIMES_EVIDENCIA_PRECO,
    });
    salvos.push({ ev, salvo });
  }

  const pesquisa = await prisma.$transaction(async (tx) => {
    const numero = await proximoNumero(tx, 'PP');
    const criada = await tx.pesquisaPreco.create({
      data: {
        id,
        numero,
        unidadeId: ator.unidadeId ?? null,
        regiaoId: regiao.id,
        registradoPorId: ator.usuarioId,
        dataColeta,
        concorrente: dados.concorrente.trim(),
        cidade: dados.cidade?.trim() || null,
        descricaoProduto: dados.descricaoProduto.trim(),
        marca: dados.marca?.trim() || null,
        precoConcorrente: preco.toString(),
        quantidadeReferente: quantidade.toString(),
        tiposEvidencia: [...new Set(dados.evidencias.map((e) => e.tipo))],
        observacao: dados.observacao?.trim() || null,
        status: dados.produtoId ? 'VINCULADA' : 'PENDENTE_VINCULO',
        ...(dados.produtoId && comparativo
          ? { produtoId: dados.produtoId, ...comparativo, vinculadoPorId: ator.usuarioId, vinculadoEm: new Date() }
          : {}),
      },
    });
    for (const { ev, salvo } of salvos) {
      await tx.anexo.create({
        data: {
          id: novoId(),
          entidade: ENTIDADE,
          entidadeId: id,
          nome: `${ROTULO_EVIDENCIA[ev.tipo]}: ${ev.nome}`,
          mime: ev.mime,
          tamanho: salvo.tamanho,
          url: salvo.chave,
          hashSha256: salvo.hashSha256,
          usuarioId: ator.usuarioId,
        },
      });
    }
    return criada;
  });

  await auditar(ator, pesquisa.id, 'REGISTRAR_PESQUISA_PRECO', {
    numero: pesquisa.numero,
    regiao: regiao.nome,
    concorrente: pesquisa.concorrente,
    produto: pesquisa.descricaoProduto,
    preco: pesquisa.precoConcorrente.toString(),
    evidencias: salvos.map((s) => ({ tipo: s.ev.tipo, hash: s.salvo.hashSha256 })),
    status: pesquisa.status,
  });

  return pesquisa;
}

/** Aplica a acao pela maquina de estados; status nunca muda por fora dela. */
function exigirTransicao(atual: StatusPesquisaPreco, acao: AcaoPesquisa): StatusPesquisaPreco {
  const decisao = transicionarPesquisa(atual, acao);
  if (!decisao.ok) throw new ValidationError(decisao.motivo);
  return decisao.para;
}

export async function vincularProduto(ator: AtorComercial, id: string, produtoId: string) {
  const pesquisa = await pesquisaNoEscopo(ator, id);
  const para = exigirTransicao(pesquisa.status, 'VINCULAR');
  const produto = await prisma.produtoComercial.findFirst({ where: { id: produtoId, deletedAt: null } });
  if (!produto) throw new NotFoundError('Produto');

  const comparativo = await comparar(produto.id, pesquisa.regiaoId, pesquisa.dataColeta, pesquisa.precoConcorrente.toString(), pesquisa.quantidadeReferente.toString());
  const atualizada = await prisma.pesquisaPreco.update({
    where: { id, status: pesquisa.status },
    data: { status: para, produtoId: produto.id, ...comparativo, vinculadoPorId: ator.usuarioId, vinculadoEm: new Date() },
  });

  await auditar(
    ator,
    id,
    'VINCULAR_PRODUTO',
    { produto: `${produto.codigo} - ${produto.descricao}`, ...comparativo, status: para },
    { produtoId: pesquisa.produtoId, status: pesquisa.status },
  );
  return atualizada;
}

/**
 * Validacao e rejeicao: so quem tem `pesquisa_preco:validar` e, alem disso, e o supervisor
 * da regiao ou tem a visao de todas as regioes (gestor). Quem coletou nao valida.
 */
async function decidir(ator: AtorComercial, id: string, acao: 'VALIDAR' | 'REJEITAR', motivo?: string) {
  const pesquisa = await pesquisaNoEscopo(ator, id);
  const daRegiao = pesquisa.regiao.supervisorId === ator.usuarioId;
  if (escopoPesquisa(ator.permissoes).tipo !== 'TODAS' && !daRegiao) {
    throw new ForbiddenError('So o supervisor da regiao ou o gestor comercial decide esta pesquisa.');
  }
  const sod = podeValidar(pesquisa.registradoPorId, ator.usuarioId);
  if (!sod.ok) {
    await registrarAuditoria({
      usuarioId: ator.usuarioId, ip: ator.ip ?? null, userAgent: ator.userAgent ?? null,
      entidade: ENTIDADE, entidadeId: id, acao: `NEGADO:${acao}`, valorNovo: { regra: 'COLETA_X_VALIDACAO' }, severidade: 'SOD_VIOLATION',
    });
    throw new SodViolationError(sod.motivo, 'COLETA_X_VALIDACAO');
  }
  const para = exigirTransicao(pesquisa.status, acao);

  const atualizada = await prisma.pesquisaPreco
    .update({
      where: { id, status: pesquisa.status },
      data: {
        status: para,
        validadoPorId: ator.usuarioId,
        validadoEm: new Date(),
        motivoRejeicao: acao === 'REJEITAR' ? (motivo ?? null) : null,
      },
    })
    .catch(() => {
      throw new InvalidTransitionError(pesquisa.status, para);
    });

  await auditar(ator, id, acao === 'VALIDAR' ? 'VALIDAR_PESQUISA_PRECO' : 'REJEITAR_PESQUISA_PRECO', { status: para, motivo: motivo ?? null }, { status: pesquisa.status });
  return atualizada;
}

export const validarPesquisa = (ator: AtorComercial, id: string) => decidir(ator, id, 'VALIDAR');
export const rejeitarPesquisa = (ator: AtorComercial, id: string, motivo: string) => decidir(ator, id, 'REJEITAR', motivo);

export interface FiltrosPesquisa {
  cursor?: string;
  limite: number;
  status?: StatusPesquisaPreco;
  regiaoId?: string;
  busca?: string;
  /** fila do supervisor: so o que ele pode decidir */
  paraValidar?: boolean;
}

export async function listarPesquisas(ator: AtorComercial, f: FiltrosPesquisa) {
  const where: Prisma.PesquisaPrecoWhereInput = {
    deletedAt: null,
    AND: [
      await filtroDeEscopo(ator),
      f.status ? { status: f.status } : {},
      f.regiaoId ? { regiaoId: f.regiaoId } : {},
      f.busca
        ? {
            OR: [
              { numero: { contains: f.busca, mode: 'insensitive' } },
              { concorrente: { contains: f.busca, mode: 'insensitive' } },
              { descricaoProduto: { contains: f.busca, mode: 'insensitive' } },
              { produto: { descricao: { contains: f.busca, mode: 'insensitive' } } },
            ],
          }
        : {},
      f.paraValidar
        ? {
            status: 'VINCULADA',
            registradoPorId: { not: ator.usuarioId },
            ...(escopoPesquisa(ator.permissoes).tipo === 'TODAS' ? {} : { regiao: { supervisorId: ator.usuarioId } }),
          }
        : {},
    ],
  };
  const itens = await prisma.pesquisaPreco.findMany({
    where,
    include: {
      regiao: { select: { nome: true } },
      produto: { select: { codigo: true, descricao: true, unidadeVenda: true } },
      registradoPor: { select: { nome: true } },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: f.limite + 1,
    ...(f.cursor ? { cursor: { id: f.cursor }, skip: 1 } : {}),
  });
  const temProxima = itens.length > f.limite;
  const pagina = temProxima ? itens.slice(0, f.limite) : itens;
  return { itens: pagina, proximoCursor: temProxima ? (pagina.at(-1)?.id ?? null) : null };
}

export async function detalharPesquisa(ator: AtorComercial, id: string) {
  await pesquisaNoEscopo(ator, id);
  const pesquisa = await prisma.pesquisaPreco.findUniqueOrThrow({
    where: { id },
    include: {
      regiao: { select: { id: true, nome: true, supervisor: { select: { id: true, nome: true } } } },
      produto: { select: { id: true, codigo: true, descricao: true, marca: true, unidadeVenda: true } },
      registradoPor: { select: { id: true, nome: true } },
      vinculadoPor: { select: { nome: true } },
      validadoPor: { select: { nome: true } },
    },
  });
  const anexos = await prisma.anexo.findMany({
    where: { entidade: ENTIDADE, entidadeId: id, deletedAt: null },
    orderBy: { createdAt: 'asc' },
  });
  const evidencias = await Promise.all(
    anexos.map(async (a) => ({ id: a.id, nome: a.nome, mime: a.mime, tamanho: a.tamanho, url: await urlAssinada(a.url) })),
  );
  return { ...pesquisa, evidencias };
}

// ---------------------------------------------------------------- cadastros de apoio

export async function buscarProdutos(busca: string, limite = 20) {
  const termos = busca.trim().split(/\s+/).filter(Boolean);
  return prisma.produtoComercial.findMany({
    where: {
      deletedAt: null,
      ativo: true,
      AND: termos.map((t) => ({ OR: [{ descricao: { contains: t, mode: 'insensitive' as const } }, { codigo: t }] })),
    },
    select: { id: true, codigo: true, descricao: true, marca: true, departamento: true, unidadeVenda: true },
    orderBy: { descricao: 'asc' },
    take: limite,
  });
}

/** Preco nosso de um produto na regiao, para o promotor ver a comparacao antes de gravar. */
export async function previaComparativo(produtoId: string, regiaoId: string, dataColeta: string, preco: string, quantidade: string) {
  const r = await comparar(produtoId, regiaoId, new Date(`${dataColeta}T12:00:00Z`), preco, quantidade || '1');
  return r;
}

export async function listarRegioes() {
  return prisma.regiaoComercial.findMany({
    where: { deletedAt: null },
    include: { supervisor: { select: { id: true, nome: true } } },
    orderBy: { nome: 'asc' },
  });
}

export async function designarSupervisor(ator: AtorComercial, regiaoId: string, supervisorId: string | null) {
  const regiao = await prisma.regiaoComercial.findFirst({ where: { id: regiaoId, deletedAt: null }, include: { supervisor: true } });
  if (!regiao) throw new NotFoundError('Regiao');
  if (supervisorId) {
    // so quem pode validar faz sentido como supervisor: senao a fila da regiao fica sem dono
    const candidato = await prisma.usuario.findFirst({
      where: {
        id: supervisorId,
        ativo: true,
        deletedAt: null,
        perfis: { some: { perfil: { permissoes: { some: { permissao: { recurso: 'pesquisa_preco', acao: 'validar' } } } } } },
      },
    });
    if (!candidato) throw new ValidationError('O supervisor precisa ter um perfil que valide pesquisas de preco.');
  }
  const atualizada = await prisma.regiaoComercial.update({
    where: { id: regiaoId },
    data: { supervisorId, updatedBy: ator.usuarioId },
  });
  await registrarAuditoria({
    usuarioId: ator.usuarioId, ip: ator.ip ?? null, userAgent: ator.userAgent ?? null,
    entidade: 'regioes_comerciais', entidadeId: regiaoId, acao: 'DESIGNAR_SUPERVISOR',
    valorAnterior: { supervisorId: regiao.supervisorId }, valorNovo: { supervisorId },
  });
  return atualizada;
}

/** Usuarios que podem ser designados supervisores (tem `pesquisa_preco:validar`). */
export async function candidatosASupervisor() {
  return prisma.usuario.findMany({
    where: {
      ativo: true,
      deletedAt: null,
      perfis: { some: { perfil: { permissoes: { some: { permissao: { recurso: 'pesquisa_preco', acao: 'validar' } } } } } },
    },
    select: { id: true, nome: true, email: true },
    orderBy: { nome: 'asc' },
  });
}

// ---------------------------------------------------------------- relatorio

/** Teto de linhas lidas por relatorio: acima disso, o recorte de periodo precisa estreitar. */
const LIMITE = 5000;

export interface FiltrosRelatorio {
  de?: string;
  ate?: string;
  regiaoId?: string;
  somenteValidadas?: boolean;
}

export async function relatorioComparativo(ator: AtorComercial, f: FiltrosRelatorio) {
  const linhas = await prisma.pesquisaPreco.findMany({
    where: {
      deletedAt: null,
      AND: [
        await filtroDeEscopo(ator),
        { status: f.somenteValidadas ? 'VALIDADA' : { in: ['VINCULADA', 'VALIDADA'] } },
        { precoNosso: { not: null } },
        f.regiaoId ? { regiaoId: f.regiaoId } : {},
        f.de || f.ate
          ? { dataColeta: { ...(f.de ? { gte: new Date(`${f.de}T00:00:00Z`) } : {}), ...(f.ate ? { lte: new Date(`${f.ate}T00:00:00Z`) } : {}) } }
          : {},
      ],
    },
    include: { regiao: { select: { nome: true } }, produto: { select: { codigo: true, descricao: true } } },
    orderBy: { dataColeta: 'desc' },
    take: LIMITE + 1,
  });

  const truncado = linhas.length > LIMITE;
  const comparaveis: LinhaComparativo[] = linhas.slice(0, LIMITE).flatMap((p) => {
    if (!p.produto || !p.precoNosso || !p.diferencaPercentual) return [];
    return [{
      regiao: p.regiao.nome,
      produtoCodigo: p.produto.codigo,
      produto: p.produto.descricao,
      concorrente: p.concorrente,
      status: p.status as 'VINCULADA' | 'VALIDADA',
      precoConcorrenteUnitario: precoUnitarioConcorrente(p.precoConcorrente.toString(), p.quantidadeReferente.toString()).toDecimalPlaces(4).toNumber(),
      precoNosso: p.precoNosso.toNumber(),
      diferencaPercentual: p.diferencaPercentual.toNumber(),
    }];
  });

  const contagem = await prisma.pesquisaPreco.groupBy({
    by: ['status'],
    where: { deletedAt: null, AND: [await filtroDeEscopo(ator)] },
    _count: { _all: true },
  });

  return {
    ...montarRelatorioComparativo(comparaveis),
    truncado,
    situacao: Object.fromEntries(contagem.map((c) => [c.status, c._count._all])),
  };
}
