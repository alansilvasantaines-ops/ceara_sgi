import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowLeft, Download } from 'lucide-react';
import { get, baixarArquivo, ApiError } from '../../lib/api';
import { Badge, TOM_POR_CRITICIDADE } from '../../design-system/components/Badge';
import { Button } from '../../design-system/components/Button';
import { Card, CardCorpo, CardTitulo } from '../../design-system/components/Card';
import { EstadoVazio, Table, Tbody, Td, Th, Thead, Tr } from '../../design-system/components/Table';
import { cn } from '../../design-system/cn';
import { FiltroUnidade } from '../frota/FiltroUnidade';
import { usePermissao } from '../auth/useSessao';
import { moeda, numero, type Criticidade } from './tipos';

interface Agrupamento {
  chave: string;
  rotulo: string;
  quantidade: number;
  valor: string;
  atrasados: number;
  valorAtrasado: string;
}

interface RelatorioOperacional {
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
    etapa: string;
    criticidade: Criticidade;
    comprador: string;
    centroCusto: string;
    fornecedor: string | null;
    valor: string;
    slaVenceEm: string;
    atraso: string;
  }>;
  pedidosAtrasados: Array<{
    id: string;
    numero: string;
    loteId: string;
    loteNumero: string;
    fornecedor: string;
    valorTotal: string;
    entregaPrevista: string;
    diasDeAtraso: number;
  }>;
  memoriaDeCalculo: Record<string, string>;
}

/**
 * Relatorios de compras: a carteira em aberto por atraso, valor e quantidade.
 * Os numeros vem prontos do servidor; a tela so apresenta e exporta.
 */
export function RelatoriosCompras() {
  const veOPainel = usePermissao('lote:consultar');
  const [unidadeId, setUnidadeId] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [baixando, setBaixando] = useState<string | null>(null);
  const parametros = unidadeId ? `?unidadeId=${encodeURIComponent(unidadeId)}` : '';

  const { data, isLoading, refetch, isFetching } = useQuery({
    queryKey: ['relatorios', 'compras-operacional', unidadeId],
    queryFn: () => get<RelatorioOperacional>(`/relatorios/compras/operacional${parametros}`),
  });

  const exportar = async (relatorio: string) => {
    setErro(null);
    setBaixando(relatorio);
    try {
      await baixarArquivo(`/relatorios/exportar/${relatorio}${parametros}`, `sgi-${relatorio}.xlsx`);
    } catch (falha) {
      setErro(falha instanceof ApiError ? falha.erro.mensagem : 'Nao foi possivel gerar a planilha.');
    } finally {
      setBaixando(null);
    }
  };

  const botaoExportar = (relatorio: string) => (
    <Button
      variante="secundario"
      tamanho="sm"
      iconeEsquerda={<Download size={14} aria-hidden />}
      carregando={baixando === relatorio}
      onClick={() => void exportar(relatorio)}
    >
      Exportar Excel
    </Button>
  );

  const r = data?.resumo;

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          {veOPainel && (
            <Link to="/compras" className="mb-1 flex items-center gap-1 text-legenda text-ceara-azul hover:underline">
              <ArrowLeft size={14} aria-hidden />
              Voltar ao painel
            </Link>
          )}
          <h1 className="text-h1 text-ceara-azul">Relatorios de compras</h1>
          <p className="mt-1 text-legenda italic text-ceara-texto2">
            Carteira em aberto: lotes em atraso, valor e quantidade por etapa, criticidade e comprador.
            {data ? ` Posicao de ${new Date(data.geradoEm).toLocaleString('pt-BR')}.` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <FiltroUnidade valor={unidadeId} aoMudar={setUnidadeId} />
          <Button variante="secundario" carregando={isFetching} onClick={() => void refetch()}>
            Atualizar
          </Button>
        </div>
      </header>

      {erro && (
        <p role="alert" className="rounded-card border-l-4 border-ceara-vermelho bg-[rgba(192,57,43,0.08)] px-4 py-3 text-corpo text-ceara-vermelho">
          {erro}
        </p>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Indicador rotulo="Lotes em aberto" valor={r ? numero(r.lotesEmAberto) : '—'} detalhe={r ? `${numero(r.itensEmAberto)} itens` : undefined} />
        <Indicador rotulo="Valor em aberto" valor={r ? moeda(r.valorEmAberto) : '—'} />
        <Indicador
          rotulo="Lotes em atraso"
          valor={r ? numero(r.lotesAtrasados) : '—'}
          detalhe={r ? `${r.percentualAtrasado}% da carteira · ${moeda(r.valorAtrasado)}` : undefined}
          tom={r && r.lotesAtrasados > 0 ? 'ruim' : 'bom'}
        />
        <Indicador
          rotulo="Entregas atrasadas"
          valor={r ? numero(r.pedidosComEntregaAtrasada) : '—'}
          detalhe={r ? moeda(r.valorComEntregaAtrasada) : undefined}
          tom={r && r.pedidosComEntregaAtrasada > 0 ? 'ruim' : 'bom'}
        />
      </div>

      {isLoading && <p className="text-corpo text-ceara-texto2">Carregando relatorio...</p>}

      {data && (
        <>
          <Card>
            <CardTitulo acao={botaoExportar('lotes-atrasados')}>Lotes em atraso</CardTitulo>
            <CardCorpo>
              {data.lotesAtrasados.length > 0 ? (
                <Table>
                  <Thead>
                    <Tr>
                      <Th>Lote</Th>
                      <Th>Etapa</Th>
                      <Th>Criticidade</Th>
                      <Th>Comprador</Th>
                      <Th>CC</Th>
                      <Th>Fornecedor</Th>
                      <Th>Valor</Th>
                      <Th>Atraso</Th>
                    </Tr>
                  </Thead>
                  <Tbody>
                    {data.lotesAtrasados.map((l) => (
                      <Tr key={l.id}>
                        <Td>
                          <Link to={`/compras/lotes/${l.id}`} className="font-mono text-ceara-azul hover:underline">
                            {l.numero}
                          </Link>
                        </Td>
                        <Td>{l.etapa}</Td>
                        <Td>
                          <Badge tom={TOM_POR_CRITICIDADE[l.criticidade]}>{l.criticidade}</Badge>
                        </Td>
                        <Td>{l.comprador}</Td>
                        <Td>{l.centroCusto}</Td>
                        <Td>{l.fornecedor ?? '—'}</Td>
                        <Td>{moeda(l.valor)}</Td>
                        <Td className="font-medium text-ceara-vermelho">{l.atraso}</Td>
                      </Tr>
                    ))}
                  </Tbody>
                </Table>
              ) : (
                <EstadoVazio titulo="Nenhum lote em atraso" descricao="Todos os lotes em aberto estao dentro do SLA." />
              )}
            </CardCorpo>
          </Card>

          <Card>
            <CardTitulo acao={botaoExportar('carteira-compras')}>Valor e quantidade por etapa</CardTitulo>
            <CardCorpo>
              <TabelaAgrupada linhas={data.porEtapa} rotulo="Etapa" vazio="Nenhum lote em aberto." />
            </CardCorpo>
          </Card>

          <div className="grid gap-5 lg:grid-cols-2">
            <Card>
              <CardTitulo>Por criticidade</CardTitulo>
              <CardCorpo>
                <TabelaAgrupada linhas={data.porCriticidade} rotulo="Criticidade" vazio="Nenhum lote em aberto." />
              </CardCorpo>
            </Card>
            <Card>
              <CardTitulo>Por comprador</CardTitulo>
              <CardCorpo>
                <TabelaAgrupada linhas={data.porComprador} rotulo="Comprador" vazio="Nenhum lote em aberto." />
              </CardCorpo>
            </Card>
          </div>

          <Card>
            <CardTitulo acao={botaoExportar('pedidos-atrasados')}>Pedidos com entrega atrasada</CardTitulo>
            <CardCorpo>
              {data.pedidosAtrasados.length > 0 ? (
                <Table>
                  <Thead>
                    <Tr>
                      <Th>Pedido</Th>
                      <Th>Lote</Th>
                      <Th>Fornecedor</Th>
                      <Th>Valor</Th>
                      <Th>Entrega prevista</Th>
                      <Th>Dias de atraso</Th>
                    </Tr>
                  </Thead>
                  <Tbody>
                    {data.pedidosAtrasados.map((p) => (
                      <Tr key={p.id}>
                        <Td className="font-mono">{p.numero}</Td>
                        <Td>
                          <Link to={`/compras/lotes/${p.loteId}`} className="font-mono text-ceara-azul hover:underline">
                            {p.loteNumero}
                          </Link>
                        </Td>
                        <Td>{p.fornecedor}</Td>
                        <Td>{moeda(p.valorTotal)}</Td>
                        <Td>{new Date(p.entregaPrevista).toLocaleDateString('pt-BR')}</Td>
                        <Td className="font-medium text-ceara-vermelho">{p.diasDeAtraso}</Td>
                      </Tr>
                    ))}
                  </Tbody>
                </Table>
              ) : (
                <EstadoVazio titulo="Nenhuma entrega atrasada" descricao="Todos os pedidos em aberto estao dentro da data prometida." />
              )}
            </CardCorpo>
          </Card>

          <dl className="flex flex-col gap-1 text-legenda italic text-ceara-texto2">
            {Object.entries(data.memoriaDeCalculo).map(([chave, texto]) => (
              <p key={chave}>
                <span className="not-italic font-medium text-ceara-texto">{chave}:</span> {texto}
              </p>
            ))}
          </dl>
        </>
      )}
    </div>
  );
}

function TabelaAgrupada({ linhas, rotulo, vazio }: { linhas: Agrupamento[]; rotulo: string; vazio: string }) {
  if (linhas.every((l) => l.quantidade === 0)) {
    return <p className="text-corpo text-ceara-texto2">{vazio}</p>;
  }
  return (
    <Table>
      <Thead>
        <Tr>
          <Th>{rotulo}</Th>
          <Th>Lotes</Th>
          <Th>Valor</Th>
          <Th>Em atraso</Th>
          <Th>Valor em atraso</Th>
        </Tr>
      </Thead>
      <Tbody>
        {linhas.map((l) => (
          <Tr key={l.chave}>
            <Td className="font-medium">{l.rotulo}</Td>
            <Td>{numero(l.quantidade)}</Td>
            <Td>{moeda(l.valor)}</Td>
            <Td className={l.atrasados > 0 ? 'text-ceara-vermelho' : undefined}>{numero(l.atrasados)}</Td>
            <Td className={l.atrasados > 0 ? 'text-ceara-vermelho' : undefined}>{moeda(l.valorAtrasado)}</Td>
          </Tr>
        ))}
      </Tbody>
    </Table>
  );
}

function Indicador({
  rotulo,
  valor,
  detalhe,
  tom = 'neutro',
}: {
  rotulo: string;
  valor: string;
  detalhe?: string;
  tom?: 'bom' | 'ruim' | 'neutro';
}) {
  return (
    <Card>
      <CardCorpo className="py-3">
        <p className="text-[11px] uppercase tracking-wide text-ceara-texto2">{rotulo}</p>
        <p
          className={cn(
            'mt-1 font-mono text-[20px] leading-none',
            tom === 'bom' && 'text-ceara-verde',
            tom === 'ruim' && 'text-ceara-vermelho',
            tom === 'neutro' && 'text-ceara-texto',
          )}
        >
          {valor}
        </p>
        {detalhe && <p className="mt-1 text-legenda text-ceara-texto2">{detalhe}</p>}
      </CardCorpo>
    </Card>
  );
}
