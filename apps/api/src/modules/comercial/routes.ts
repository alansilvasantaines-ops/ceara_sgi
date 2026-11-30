import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { usuarioDe } from '../../core/rbac/plugin.js';
import { registrarAuditoria } from '../../core/audit/index.js';
import { gerarXlsx } from '../relatorios/exportacao.js';
import * as servico from './pesquisa-preco.service.js';

/**
 * Comercial - pesquisa de mercado (secao 15).
 * Toda rota: entrada validada com zod, permissao no preHandler e auditoria no servico.
 */

const atorDe = (req: FastifyRequest): servico.AtorComercial => {
  const u = usuarioDe(req);
  return {
    usuarioId: u.sub,
    permissoes: u.permissoes,
    unidadeId: u.unidadeAtivaId ?? null,
    ip: req.ip,
    userAgent: req.headers['user-agent'] ?? null,
  };
};

const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data no formato AAAA-MM-DD.');
const decimal = z
  .string()
  .trim()
  .regex(/^\d+(\.\d{1,4})?$/, 'Valor numerico com ponto decimal, ex.: 12.90.');

const evidenciaSchema = z.object({
  tipo: z.enum(['FOTO', 'NOTA_FISCAL', 'PDF']),
  nome: z.string().trim().min(1).max(200),
  mime: z.enum(['image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'text/xml', 'application/xml']),
  conteudoBase64: z.string().min(16, 'Arquivo vazio.'),
});

const novaPesquisaSchema = z.object({
  regiaoId: z.string().min(1, 'Escolha a regiao.'),
  dataColeta: data,
  concorrente: z.string().trim().min(2, 'Informe o concorrente (loja, rede ou atacado).').max(120),
  cidade: z.string().trim().max(80).nullish(),
  descricaoProduto: z.string().trim().min(2, 'Descreva o produto como aparece no concorrente.').max(200),
  marca: z.string().trim().max(80).nullish(),
  precoConcorrente: decimal,
  quantidadeReferente: decimal.nullish(),
  observacao: z.string().trim().max(500).nullish(),
  produtoId: z.string().nullish(),
  evidencias: z
    .array(evidenciaSchema)
    .min(1, 'Anexe ao menos uma foto, nota fiscal ou PDF que comprove o preco.')
    .max(4, 'No maximo 4 arquivos por pesquisa.'),
});

const listagemSchema = z.object({
  cursor: z.string().optional(),
  limite: z.coerce.number().int().min(1).max(100).default(25),
  status: z.enum(['PENDENTE_VINCULO', 'VINCULADA', 'VALIDADA', 'REJEITADA']).optional(),
  regiaoId: z.string().optional(),
  busca: z.string().trim().optional(),
  paraValidar: z.enum(['true', 'false']).optional().transform((v) => v === 'true'),
});

const relatorioSchema = z.object({
  de: data.optional(),
  ate: data.optional(),
  regiaoId: z.string().optional(),
  somenteValidadas: z.enum(['true', 'false']).optional().transform((v) => v === 'true'),
});

export const comercialRoutes: FastifyPluginAsync = async (app) => {
  const registrar = [app.autenticar, app.exigirPermissao('pesquisa_preco:registrar')];
  const consultar = [app.autenticar, app.exigirPermissao('pesquisa_preco:consultar')];
  const validar = [app.autenticar, app.exigirPermissao('pesquisa_preco:validar')];
  const gerenciar = [app.autenticar, app.exigirPermissao('pesquisa_preco:gerenciar')];
  // vincular: quem coletou ou quem valida
  const vincular = [app.autenticar, app.exigirQualquerPermissao('pesquisa_preco:registrar', 'pesquisa_preco:validar')];

  app.post('/pesquisas', { preHandler: registrar, bodyLimit: 40 * 1024 * 1024 }, async (req, reply) => {
    const dados = novaPesquisaSchema.parse(req.body);
    const pesquisa = await servico.registrarPesquisa(atorDe(req), {
      ...dados,
      evidencias: dados.evidencias.map((e) => ({ tipo: e.tipo, nome: e.nome, mime: e.mime, conteudo: Buffer.from(e.conteudoBase64, 'base64') })),
    });
    return reply.status(201).send(pesquisa);
  });

  app.get('/pesquisas', { preHandler: consultar }, async (req) => servico.listarPesquisas(atorDe(req), listagemSchema.parse(req.query)));

  app.get('/pesquisas/:id', { preHandler: consultar }, async (req) =>
    servico.detalharPesquisa(atorDe(req), (req.params as { id: string }).id),
  );

  app.post('/pesquisas/:id/vincular', { preHandler: vincular }, async (req) => {
    const { produtoId } = z.object({ produtoId: z.string().min(1, 'Escolha o produto nosso.') }).parse(req.body);
    return servico.vincularProduto(atorDe(req), (req.params as { id: string }).id, produtoId);
  });

  app.post('/pesquisas/:id/validar', { preHandler: validar }, async (req) =>
    servico.validarPesquisa(atorDe(req), (req.params as { id: string }).id),
  );

  app.post('/pesquisas/:id/rejeitar', { preHandler: validar }, async (req) => {
    const { motivo } = z.object({ motivo: z.string().trim().min(5, 'Diga o motivo da rejeicao.') }).parse(req.body);
    return servico.rejeitarPesquisa(atorDe(req), (req.params as { id: string }).id, motivo);
  });

  // ---------------------------------------------------------------- apoio

  app.get('/produtos', { preHandler: consultar }, async (req) => {
    const { busca } = z.object({ busca: z.string().trim().min(2, 'Digite ao menos 2 letras.') }).parse(req.query);
    return { itens: await servico.buscarProdutos(busca) };
  });

  app.get('/comparativo/previa', { preHandler: consultar }, async (req) => {
    const q = z
      .object({ produtoId: z.string(), regiaoId: z.string(), dataColeta: data, preco: decimal, quantidade: decimal.optional() })
      .parse(req.query);
    return servico.previaComparativo(q.produtoId, q.regiaoId, q.dataColeta, q.preco, q.quantidade ?? '1');
  });

  app.get('/regioes', { preHandler: consultar }, async () => ({ itens: await servico.listarRegioes() }));

  app.get('/supervisores', { preHandler: gerenciar }, async () => ({ itens: await servico.candidatosASupervisor() }));

  app.post('/regioes/:id/supervisor', { preHandler: gerenciar }, async (req) => {
    const { supervisorId } = z.object({ supervisorId: z.string().nullable() }).parse(req.body);
    return servico.designarSupervisor(atorDe(req), (req.params as { id: string }).id, supervisorId);
  });

  // ---------------------------------------------------------------- relatorio

  const relatorio = [app.autenticar, app.exigirPermissao('relatorio:comercial')];

  app.get('/relatorio', { preHandler: relatorio }, async (req) => servico.relatorioComparativo(atorDe(req), relatorioSchema.parse(req.query)));

  app.get('/relatorio/exportar', { preHandler: relatorio }, async (req, reply) => {
    const filtros = relatorioSchema.parse(req.query);
    const r = await servico.relatorioComparativo(atorDe(req), filtros);
    const usuario = usuarioDe(req);
    const recorte = {
      periodo: `${filtros.de ?? 'inicio'} a ${filtros.ate ?? 'hoje'}`,
      situacao: filtros.somenteValidadas ? 'somente validadas' : 'vinculadas e validadas',
    };
    const arquivo = await gerarXlsx({
      titulo: 'Pesquisa de mercado - comparativo por regiao',
      subtitulo: 'Preco do concorrente contra o nosso preco praticado',
      recorte,
      geradoPor: usuario.nome,
      colunas: [
        { cabecalho: 'Regiao', chave: 'chave', largura: 32, formato: 'texto' },
        { cabecalho: 'Pesquisas', chave: 'pesquisas', formato: 'inteiro' },
        { cabecalho: 'Produtos', chave: 'produtos', formato: 'inteiro' },
        { cabecalho: 'Diferenca media', chave: 'diferenca', formato: 'percentual' },
        { cabecalho: 'Indice de preco', chave: 'indicePreco', formato: 'decimal' },
        { cabecalho: 'Estamos mais caros', chave: 'maisCaro', formato: 'inteiro' },
        { cabecalho: 'Em linha', chave: 'emLinha', formato: 'inteiro' },
        { cabecalho: 'Estamos mais baratos', chave: 'maisBarato', formato: 'inteiro' },
      ],
      linhas: [...r.porRegiao, r.resumo].map((g) => ({ ...g, diferenca: g.diferencaMedia / 100 })),
      memoriaDeCalculo: Object.fromEntries(r.memoriaDeCalculo.map((m, i) => [`${i + 1}`, m])),
    });

    await registrarAuditoria({
      usuarioId: usuario.sub,
      ip: req.ip,
      userAgent: req.headers['user-agent'] ?? null,
      entidade: 'relatorios',
      entidadeId: null,
      acao: 'EXPORTAR',
      valorNovo: { relatorio: 'pesquisa-mercado', ...recorte, linhas: r.porRegiao.length },
    });

    return reply
      .header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .header('Content-Disposition', 'attachment; filename="pesquisa-de-mercado.xlsx"')
      .send(arquivo);
  });
};
