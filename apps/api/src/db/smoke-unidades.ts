/** Fumaca do cadastro de unidades (secao 5.6): criar, editar, inativar em uso, reativar e RBAC. */
import { criarApp } from '../app.js';
import { prisma, novoId } from '../core/db.js';
import { gerarHashSenha } from '../core/auth/password.js';

const ok = (nome: string, cond: boolean, extra?: unknown) => {
  console.log(`${cond ? 'OK ' : 'FALHA'} ${nome}`, cond ? '' : JSON.stringify(extra));
  if (!cond) process.exitCode = 1;
};

const app = await criarApp();
const matriz = await prisma.unidade.findUniqueOrThrow({ where: { codigo: 'MATRIZ' } });
const sufixo = String(Date.now()).slice(-8);
const senha = 'Smoke#Unidades2026';
const senhaHash = await gerarHashSenha(senha);
const base = '/api/v1/cadastros/unidades';

async function comoPerfil(nome: string) {
  const perfil = await prisma.perfil.findUniqueOrThrow({ where: { nome } });
  const email = `smk-un-${perfil.id.slice(-6)}-${sufixo}@cearaalimentos.com.br`;
  const usuario = await prisma.usuario.create({
    data: { id: novoId(), nome: `Smoke ${nome}`, email, senhaHash, unidadeId: matriz.id },
  });
  await prisma.usuarioPerfil.create({
    data: { usuarioId: usuario.id, perfilId: perfil.id, escopo: { unidades: [matriz.id], centrosCusto: [] } },
  });
  const login = await app.inject({
    method: 'POST', url: '/api/v1/auth/login', payload: { login: email, email, senha, unidadeId: matriz.id },
  });
  ok(`login como ${nome}`, login.statusCode === 200, login.body);
  const cookie = login.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
  const chamar = (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown) =>
    app.inject({ method, url, payload: payload as never, headers: { cookie } });
  return { usuario, perfil, chamar };
}

const { chamar: admin } = await comoPerfil('Administrador');
const { chamar: comprador, usuario, perfil } = await comoPerfil('Comprador');
const { chamar: motorista } = await comoPerfil('Motorista');

const nova = { codigo: `smk-${sufixo}`, nome: 'Filial Smoke', cidade: 'Bacabal', uf: 'ma' };
const criada = await admin('POST', base, nova);
const id = criada.json().id as string;
ok('cria e normaliza codigo e UF', criada.statusCode === 201 && criada.json().codigo === `SMK-${sufixo}` && criada.json().uf === 'MA', criada.body);
ok('codigo repetido devolve 409', (await admin('POST', base, nova)).statusCode === 409);
ok('UF invalida devolve 400 na criacao', (await admin('POST', base, { ...nova, codigo: 'SMK-X', uf: 'MAR' })).statusCode === 400);

ok('comprador lista', (await comprador('GET', base)).statusCode === 200);
ok('comprador nao cria', (await comprador('POST', base, nova)).statusCode === 403);
ok('comprador nao edita', (await comprador('PATCH', `${base}/${id}`, { nome: 'Outra' })).statusCode === 403);
ok('motorista nao lista', (await motorista('GET', base)).statusCode === 403);

const editada = await admin('PATCH', `${base}/${id}`, { codigo: 'OUTRO', nome: 'Filial Editada', cidade: 'Bacabal', uf: 'pi' });
ok('edita sem mudar o codigo', editada.json().nome === 'Filial Editada' && editada.json().uf === 'PI' && editada.json().codigo === `SMK-${sufixo}`, editada.body);
ok('UF invalida devolve 400 na edicao', (await admin('PATCH', `${base}/${id}`, { uf: 'MAR' })).statusCode === 400);
ok('nome vazio devolve 400 na edicao', (await admin('PATCH', `${base}/${id}`, { nome: null })).statusCode === 400);

const motivo = { motivo: 'Teste de fumaca' };
ok('matriz com vinculos nao inativa', (await admin('POST', `${base}/${matriz.id}/inativar`, motivo)).statusCode === 409);

const vinculo = { usuarioId_perfilId: { usuarioId: usuario.id, perfilId: perfil.id } };
await prisma.usuarioPerfil.update({ where: vinculo, data: { escopo: { unidades: [matriz.id, id], centrosCusto: [] } } });
const comAlcance = await admin('POST', `${base}/${id}/inativar`, motivo);
ok('alcance de usuario tambem impede a inativacao', comAlcance.statusCode === 409 && comAlcance.body.includes('usuarios (1)'), comAlcance.body);
await prisma.usuarioPerfil.update({ where: vinculo, data: { escopo: { unidades: [matriz.id], centrosCusto: [] } } });

ok('inativar exige motivo', (await admin('POST', `${base}/${id}/inativar`, { motivo: '' })).statusCode === 400);
ok('inativa sem vinculos', (await admin('POST', `${base}/${id}/inativar`, motivo)).statusCode === 200);
ok('inativa some da lista de apoio', !(await admin('GET', '/api/v1/unidades')).body.includes(id));
ok('inativa segue no cadastro', (await admin('GET', `${base}?busca=${sufixo}`)).body.includes(id));
ok('reativa', (await admin('POST', `${base}/${id}/reativar`, motivo)).json().ativo === true);

const trilha = await prisma.auditoria.findMany({ where: { entidade: 'unidades', entidadeId: id }, select: { acao: true } });
ok('trilha completa', ['CRIAR', 'EDITAR', 'INATIVAR', 'REATIVAR'].every((a) => trilha.some((t) => t.acao === a)), trilha);

// nao deixa a filial de teste nem os usuarios ativos na base
await admin('POST', `${base}/${id}/inativar`, motivo);
await prisma.usuario.updateMany({ where: { email: { startsWith: 'smk-un-', contains: sufixo } }, data: { ativo: false } });

await app.close();
await prisma.$disconnect();
process.exit();
