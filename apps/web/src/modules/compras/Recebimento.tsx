import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowLeft, PackageCheck } from 'lucide-react';
import { get, post, ApiError } from '../../lib/api';
import { Badge } from '../../design-system/components/Badge';
import { Button } from '../../design-system/components/Button';
import { Card, CardCorpo, CardTitulo } from '../../design-system/components/Card';
import { Campo, classeControle } from '../../design-system/components/Campo';
import { EstadoVazio, Table, Tbody, Td, Th, Thead, Tr } from '../../design-system/components/Table';
import { usePermissao } from '../auth/useSessao';
import { LancarEntradaFiscal, NotasAnexadas } from './DetalheLote';
import { moeda } from './tipos';

interface LoteResumo {
  id: string;
  numero: string;
  tipo: 'MATERIAL' | 'SERVICO';
  status: string;
}

interface PedidoNaFila {
  id: string;
  numero: string;
  status: string;
  valorTotal: string;
  dataPrometida: string;
  dataReprogramada: string | null;
  fornecedor: { razaoSocial: string };
  lote: LoteResumo;
  itens: Array<{ id: string; descricao: string; quantidade: string; precoUnitario: string; quantidadeRecebida: string }>;
}

interface RecebimentoNaFila {
  id: string;
  recebidoEm: string;
  status: string;
  threeWayOk: boolean;
  nfNumero: string | null;
  almoxarife: { nome: string };
  itens: Array<{ quantidadeRecebida: string; precoNotaFiscal: string | null; pagamentoRetido: boolean; tipoDivergencia: string | null }>;
  pedido: { numero: string; fornecedor: { razaoSocial: string }; lote: LoteResumo };
}

interface Conferencia {
  status: string;
  threeWayOk: boolean;
  entregaPendente: boolean;
  valorLiberado: string;
  valorRetido: string;
  divergencias: string[];
  motivoBloqueio: string | null;
}

/** "1,5" vira "1.5"; o servidor so aceita ponto decimal. */
const paraApi = (texto: string): string => {
  const t = texto.trim();
  // com virgula, o ponto e separador de milhar; sem virgula, o ponto ja e o decimal
  return t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t;
};
const paraCampo = (valor: string): string => String(Number(valor)).replace('.', ',');
const numeroBr = (valor: string | number): string => new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 4 }).format(Number(valor));

/**
 * Recebimento de mercadoria e entrada da nota (secoes 6.1.10 e 6.1.11).
 *
 * Duas filas na mesma tela, na ordem do processo: o almoxarife confere o que chegou
 * contra o pedido (three-way match) e, com o aceite, o fiscal lanca a nota e provisiona o
 * titulo. Com a nota lancada, o lote encerra sozinho.
 */
export function Recebimento() {
  const podeReceber = usePermissao('recebimento:registrar');
  const podeLancar = usePermissao('nota_fiscal:lancar');
  const veOPainel = usePermissao('lote:consultar');
  const cliente = useQueryClient();
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['compras', 'recebimento', 'fila'],
    queryFn: () => get<{ pedidos: PedidoNaFila[]; recebimentos: RecebimentoNaFila[] }>('/compras/recebimento/fila'),
  });

  const atualizar = () => cliente.invalidateQueries({ queryKey: ['compras'] });

  return (
    <div className="flex flex-col gap-5">
      <header>
        {veOPainel && (
          <Link to="/compras" className="mb-1 flex items-center gap-1 text-legenda text-ceara-azul hover:underline">
            <ArrowLeft size={14} aria-hidden />
            Voltar ao painel
          </Link>
        )}
        <h1 className="text-h1 text-ceara-azul">Recebimento e nota fiscal</h1>
        <p className="mt-1 text-legenda italic text-ceara-texto2">
          1. O almoxarifado confere o que chegou contra o pedido. 2. O fiscal lanca a nota e o titulo. 3. O lote encerra
          sozinho.
        </p>
      </header>

      {erro && (
        <p role="alert" className="rounded-card border-l-4 border-ceara-vermelho bg-[rgba(192,57,43,0.08)] px-4 py-3 text-corpo text-ceara-vermelho">
          {erro}
        </p>
      )}
      {aviso && (
        <p role="status" className="rounded-card border-l-4 border-ceara-verde bg-[rgba(30,132,73,0.08)] px-4 py-3 text-corpo text-ceara-texto">
          {aviso}
        </p>
      )}

      {isLoading && <p className="text-corpo text-ceara-texto2">Carregando...</p>}

      {data && (
        <>
          <section className="flex flex-col gap-3" aria-labelledby="titulo-entregas">
            <h2 id="titulo-entregas" className="text-h3 text-ceara-azul">
              1. Aguardando entrega ({data.pedidos.length})
            </h2>
            {!podeReceber && data.pedidos.length > 0 && (
              <p className="text-legenda text-ceara-texto2">
                A conferencia fisica e feita pelo almoxarife. Seu perfil apenas acompanha esta fila.
              </p>
            )}
            {data.pedidos.length === 0 ? (
              <Card>
                <CardCorpo>
                  <EstadoVazio titulo="Nenhum pedido aguardando entrega" descricao="Pedidos emitidos aparecem aqui ate serem recebidos." />
                </CardCorpo>
              </Card>
            ) : (
              data.pedidos.map((p) => (
                <ConferirPedido
                  key={p.id}
                  pedido={p}
                  podeReceber={podeReceber}
                  aoErrar={setErro}
                  aoConcluir={(texto) => {
                    setErro(null);
                    setAviso(texto);
                    void atualizar();
                  }}
                />
              ))
            )}
          </section>

          <section className="flex flex-col gap-3" aria-labelledby="titulo-notas">
            <h2 id="titulo-notas" className="text-h3 text-ceara-azul">
              2. Aguardando nota fiscal ({data.recebimentos.length})
            </h2>
            {!podeLancar && data.recebimentos.length > 0 && (
              <p className="text-legenda text-ceara-texto2">
                A entrada da nota e feita pelo fiscal/financeiro. Seu perfil apenas acompanha esta fila.
              </p>
            )}
            {data.recebimentos.length === 0 ? (
              <Card>
                <CardCorpo>
                  <EstadoVazio titulo="Nenhuma nota pendente" descricao="Depois da conferencia, o recebimento espera aqui a entrada da nota." />
                </CardCorpo>
              </Card>
            ) : (
              data.recebimentos.map((r) => (
                <NotaPendente
                  key={r.id}
                  recebimento={r}
                  podeLancar={podeLancar}
                  aoErrar={setErro}
                  aoAtualizar={(encerrado) => {
                    setErro(null);
                    setAviso(
                      encerrado?.ok
                        ? `Nota do pedido ${r.pedido.numero} lancada e titulo provisionado. O lote ${r.pedido.lote.numero} foi encerrado.`
                        : `Nota do pedido ${r.pedido.numero} lancada e titulo provisionado. O lote ${r.pedido.lote.numero} continua aberto${encerrado?.motivo ? `: ${encerrado.motivo}` : '.'}`,
                    );
                    void atualizar();
                  }}
                />
              ))
            )}
          </section>
        </>
      )}
    </div>
  );
}

type Divergencia = '' | 'AVARIA' | 'ESPECIFICACAO' | 'DOCUMENTACAO';

function ConferirPedido({
  pedido,
  podeReceber,
  aoErrar,
  aoConcluir,
}: {
  pedido: PedidoNaFila;
  podeReceber: boolean;
  aoErrar: (e: string | null) => void;
  aoConcluir: (texto: string) => void;
}) {
  const ehServico = pedido.lote.tipo === 'SERVICO';
  const documento = ehServico ? 'NFS-e' : 'NF-e';
  const prevista = new Date(pedido.dataReprogramada ?? pedido.dataPrometida);
  const atrasado = prevista.getTime() < Date.now();

  const [aberto, setAberto] = useState(false);
  const [nfNumero, setNfNumero] = useState('');
  const [observacao, setObservacao] = useState('');
  const [linhas, setLinhas] = useState(() =>
    Object.fromEntries(
      pedido.itens.map((i) => {
        const pendente = Math.max(0, Number(i.quantidade) - Number(i.quantidadeRecebida));
        return [i.id, { quantidade: paraCampo(String(pendente)), preco: paraCampo(i.precoUnitario), divergencia: '' as Divergencia, observacao: '' }];
      }),
    ),
  );
  const [resultado, setResultado] = useState<Conferencia | null>(null);

  const alterar = (id: string, campo: 'quantidade' | 'preco' | 'divergencia' | 'observacao', valor: string) =>
    setLinhas((atual) => ({ ...atual, [id]: { ...atual[id]!, [campo]: valor } }));

  const registrar = useMutation({
    mutationFn: () =>
      post<{ conferencia: Conferencia }>(`/compras/pedidos/${pedido.id}/recebimento`, {
        nfNumero: nfNumero.trim() || null,
        observacao: observacao.trim() || null,
        itens: pedido.itens
          .filter((i) => (linhas[i.id]?.quantidade ?? '').trim() !== '')
          .map((i) => {
            const l = linhas[i.id]!;
            return {
              pedidoItemId: i.id,
              quantidadeRecebida: paraApi(l.quantidade),
              precoNotaFiscal: l.preco.trim() ? paraApi(l.preco) : null,
              divergenciaManual: l.divergencia || null,
              observacao: l.observacao.trim() || null,
            };
          }),
      }),
    onSuccess: ({ conferencia }) => {
      setResultado(conferencia);
      aoConcluir(
        conferencia.motivoBloqueio
          ? `Recebimento do pedido ${pedido.numero} registrado com bloqueio: ${conferencia.motivoBloqueio}`
          : conferencia.entregaPendente
            ? `Recebimento parcial do pedido ${pedido.numero} registrado. O saldo continua na fila de entrega.`
            : `Recebimento do pedido ${pedido.numero} registrado. Agora falta a entrada da ${documento}.`,
      );
    },
    onError: (falha) => aoErrar(falha instanceof ApiError ? falha.erro.mensagem : 'Falha ao registrar o recebimento.'),
  });

  return (
    <Card>
      <CardTitulo
        acao={
          podeReceber && !aberto ? (
            <Button tamanho="sm" iconeEsquerda={<PackageCheck size={14} aria-hidden />} onClick={() => setAberto(true)}>
              Conferir entrega
            </Button>
          ) : undefined
        }
      >
        Pedido {pedido.numero} · {pedido.fornecedor.razaoSocial}
      </CardTitulo>
      <CardCorpo className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-corpo">
          <span>
            Lote{' '}
            <Link to={`/compras/lotes/${pedido.lote.id}`} className="font-mono text-ceara-azul hover:underline">
              {pedido.lote.numero}
            </Link>
          </span>
          <span>Valor {moeda(pedido.valorTotal)}</span>
          <span>
            Entrega prevista {prevista.toLocaleDateString('pt-BR')}{' '}
            {atrasado && <Badge tom="vermelho">atrasada</Badge>}
          </span>
          {pedido.status === 'PARCIALMENTE_RECEBIDO' && <Badge tom="ouro">recebido em parte</Badge>}
        </div>

        {resultado && (
          <p className="rounded-card border-l-4 border-ceara-ouro bg-ceara-nevoa px-4 py-3 text-corpo">
            Conferencia: {resultado.status.replaceAll('_', ' ').toLowerCase()} · three-way match{' '}
            {resultado.threeWayOk ? 'conforme' : 'com divergencia'} · liberado {moeda(resultado.valorLiberado)}
            {Number(resultado.valorRetido) > 0 ? ` · retido ${moeda(resultado.valorRetido)}` : ''}
            {resultado.divergencias.length > 0 ? `. Divergencias: ${resultado.divergencias.join('; ')}` : ''}
          </p>
        )}

        {aberto && !resultado && (
          <>
            <Table>
              <Thead>
                <Tr>
                  <Th>Item</Th>
                  <Th>Pedido</Th>
                  <Th>Ja recebido</Th>
                  <Th>Recebido agora</Th>
                  <Th>Preco na {documento}</Th>
                  <Th>Problema</Th>
                </Tr>
              </Thead>
              <Tbody>
                {pedido.itens.map((i) => {
                  const l = linhas[i.id]!;
                  return (
                    <Tr key={i.id}>
                      <Td>
                        {i.descricao}
                        <span className="block text-legenda text-ceara-texto2">pedido a {moeda(i.precoUnitario)}</span>
                      </Td>
                      <Td>{numeroBr(i.quantidade)}</Td>
                      <Td>{numeroBr(i.quantidadeRecebida)}</Td>
                      <Td>
                        <input
                          aria-label={`Quantidade recebida de ${i.descricao}`}
                          inputMode="decimal"
                          className={classeControle()}
                          value={l.quantidade}
                          onChange={(e) => alterar(i.id, 'quantidade', e.target.value)}
                        />
                      </Td>
                      <Td>
                        <input
                          aria-label={`Preco na nota de ${i.descricao}`}
                          inputMode="decimal"
                          className={classeControle()}
                          value={l.preco}
                          onChange={(e) => alterar(i.id, 'preco', e.target.value)}
                        />
                      </Td>
                      <Td>
                        <select
                          aria-label={`Problema encontrado em ${i.descricao}`}
                          className={classeControle()}
                          value={l.divergencia}
                          onChange={(e) => alterar(i.id, 'divergencia', e.target.value)}
                        >
                          <option value="">Nenhum</option>
                          <option value="AVARIA">Avaria</option>
                          <option value="ESPECIFICACAO">Fora da especificacao</option>
                          <option value="DOCUMENTACAO">Documentacao</option>
                        </select>
                      </Td>
                    </Tr>
                  );
                })}
              </Tbody>
            </Table>

            <div className="grid gap-3 sm:grid-cols-2">
              <Campo rotulo={`Numero da ${documento}`} htmlFor={`nf-rec-${pedido.id}`} ajuda="Opcional aqui; o fiscal confirma na entrada da nota.">
                <input id={`nf-rec-${pedido.id}`} className={classeControle()} value={nfNumero} onChange={(e) => setNfNumero(e.target.value)} />
              </Campo>
              <Campo rotulo="Observacao" htmlFor={`obs-rec-${pedido.id}`}>
                <input id={`obs-rec-${pedido.id}`} className={classeControle()} value={observacao} onChange={(e) => setObservacao(e.target.value)} />
              </Campo>
            </div>

            <div className="flex justify-end gap-2">
              <Button variante="texto" onClick={() => setAberto(false)}>
                Cancelar
              </Button>
              <Button carregando={registrar.isPending} onClick={() => registrar.mutate()}>
                Registrar recebimento
              </Button>
            </div>
          </>
        )}
      </CardCorpo>
    </Card>
  );
}

function NotaPendente({
  recebimento,
  podeLancar,
  aoErrar,
  aoAtualizar,
}: {
  recebimento: RecebimentoNaFila;
  podeLancar: boolean;
  aoErrar: (e: string | null) => void;
  aoAtualizar: (encerrado?: { ok: boolean; motivo: string | null }) => void;
}) {
  const ehServico = recebimento.pedido.lote.tipo === 'SERVICO';
  const documento = ehServico ? 'NFS-e' : 'NF-e';
  const bloqueado = recebimento.itens.some((i) => i.tipoDivergencia === 'PRECO_ACIMA_TOLERANCIA');
  const recusado = recebimento.status === 'RECUSADO';

  return (
    <Card>
      <CardTitulo>
        Pedido {recebimento.pedido.numero} · {recebimento.pedido.fornecedor.razaoSocial}
      </CardTitulo>
      <CardCorpo className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-corpo">
          <span>
            Lote{' '}
            <Link to={`/compras/lotes/${recebimento.pedido.lote.id}`} className="font-mono text-ceara-azul hover:underline">
              {recebimento.pedido.lote.numero}
            </Link>
          </span>
          <span>Recebido em {new Date(recebimento.recebidoEm).toLocaleString('pt-BR')} por {recebimento.almoxarife.nome}</span>
          <Badge tom={recebimento.threeWayOk ? 'verde' : 'ouro'}>
            {recebimento.status.replaceAll('_', ' ').toLowerCase()}
          </Badge>
        </div>

        {recusado || bloqueado ? (
          <p className="rounded-card border-l-4 border-ceara-vermelho bg-[rgba(192,57,43,0.08)] px-4 py-3 text-corpo text-ceara-vermelho">
            {recusado
              ? 'Recebimento recusado: nao gera titulo. O comprador trata a devolucao com o fornecedor.'
              : 'Divergencia de preco acima da tolerancia bloqueia a entrada da nota. O comprador precisa resolver com o fornecedor.'}
          </p>
        ) : (
          <>
            <NotasAnexadas recebimentoId={recebimento.id} documento={documento} aoErrar={aoErrar} />
            {podeLancar && (
              <LancarEntradaFiscal
                recebimentoId={recebimento.id}
                documento={documento}
                ehServico={ehServico}
                nfNumeroAtual={recebimento.nfNumero}
                aoErrar={aoErrar}
                aoAtualizar={aoAtualizar}
              />
            )}
          </>
        )}
      </CardCorpo>
    </Card>
  );
}
