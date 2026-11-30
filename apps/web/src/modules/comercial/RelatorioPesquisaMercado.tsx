import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowLeft, Download } from 'lucide-react';
import { get, baixarArquivo, ApiError } from '../../lib/api';
import { Button } from '../../design-system/components/Button';
import { Card, CardCorpo, CardTitulo } from '../../design-system/components/Card';
import { Campo, classeControle } from '../../design-system/components/Campo';
import { EstadoVazio, Table, Tbody, Td, Th, Thead, Tr } from '../../design-system/components/Table';
import { cn } from '../../design-system/cn';
import { usePermissao } from '../auth/useSessao';
import { TOLERANCIA_EM_LINHA, moeda, percentual, type Regiao } from './tipos';

interface ResumoGrupo {
  chave: string;
  pesquisas: number;
  produtos: number;
  diferencaMedia: number;
  indicePreco: number;
  maisCaro: number;
  emLinha: number;
  maisBarato: number;
  percentualMaisCaro: number;
}

interface Relatorio {
  resumo: ResumoGrupo;
  porRegiao: ResumoGrupo[];
  porConcorrente: ResumoGrupo[];
  matriz: Array<{ produtoCodigo: string; produto: string; celulas: Record<string, number>; diferencaMedia: number }>;
  regioes: string[];
  alertas: Array<{
    regiao: string;
    produtoCodigo: string;
    produto: string;
    concorrente: string;
    status: string;
    precoConcorrenteUnitario: number;
    precoNosso: number;
    diferencaPercentual: number;
  }>;
  memoriaDeCalculo: string[];
  truncado: boolean;
  situacao: Partial<Record<'PENDENTE_VINCULO' | 'VINCULADA' | 'VALIDADA' | 'REJEITADA', number>>;
}

const tomDif = (n: number) => (n < -TOLERANCIA_EM_LINHA ? 'text-ceara-vermelho' : n > TOLERANCIA_EM_LINHA ? 'text-ceara-verde' : 'text-ceara-texto');
const nomeCurto = (regiao: string) => regiao.replace(/^REGIAO\s+/i, '');

/**
 * Comparativo da pesquisa de mercado por regiao: onde o mercado esta abaixo de nos,
 * em quais produtos e contra quais concorrentes. Calculo no servidor; a tela apresenta.
 */
export function RelatorioPesquisaMercado() {
  const veModulo = usePermissao('pesquisa_preco:consultar');
  const [de, setDe] = useState('');
  const [ate, setAte] = useState('');
  const [regiaoId, setRegiaoId] = useState('');
  const [somenteValidadas, setSomenteValidadas] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [baixando, setBaixando] = useState(false);

  const regioes = useQuery({ queryKey: ['comercial', 'regioes'], queryFn: () => get<{ itens: Regiao[] }>('/comercial/regioes') });
  const parametros = useMemo(() => {
    const p = new URLSearchParams();
    if (de) p.set('de', de);
    if (ate) p.set('ate', ate);
    if (regiaoId) p.set('regiaoId', regiaoId);
    if (somenteValidadas) p.set('somenteValidadas', 'true');
    return p.toString();
  }, [de, ate, regiaoId, somenteValidadas]);

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ['comercial', 'relatorio', parametros],
    queryFn: () => get<Relatorio>(`/comercial/relatorio?${parametros}`),
  });

  const exportar = async () => {
    setErro(null);
    setBaixando(true);
    try {
      await baixarArquivo(`/comercial/relatorio/exportar?${parametros}`, 'pesquisa-de-mercado.xlsx');
    } catch (falha) {
      setErro(falha instanceof ApiError ? falha.erro.mensagem : 'Nao foi possivel gerar a planilha.');
    } finally {
      setBaixando(false);
    }
  };

  const r = data?.resumo;
  const s = data?.situacao ?? {};
  const maiorAbs = Math.max(1, ...(data?.porRegiao ?? []).map((g) => Math.abs(g.diferencaMedia)));

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          {veModulo && (
            <Link to="/comercial/pesquisa-precos" className="mb-1 flex items-center gap-1 text-legenda text-ceara-azul hover:underline">
              <ArrowLeft size={14} aria-hidden />
              Voltar a pesquisa de mercado
            </Link>
          )}
          <h1 className="text-h1 text-ceara-azul">Comparativo de precos por regiao</h1>
          <p className="mt-1 text-legenda italic text-ceara-texto2">
            Preco do concorrente contra o nosso preco praticado na regiao (painel comercial). Negativo: estamos mais caros.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variante="secundario" carregando={isFetching} onClick={() => void refetch()}>
            Atualizar
          </Button>
          <Button variante="secundario" iconeEsquerda={<Download size={14} aria-hidden />} carregando={baixando} onClick={() => void exportar()}>
            Exportar Excel
          </Button>
        </div>
      </header>

      <Card>
        <CardCorpo className="flex flex-wrap items-end gap-3">
          <Campo rotulo="De" htmlFor="rel-de">
            <input id="rel-de" type="date" className={classeControle()} value={de} onChange={(e) => setDe(e.target.value)} />
          </Campo>
          <Campo rotulo="Ate" htmlFor="rel-ate">
            <input id="rel-ate" type="date" className={classeControle()} value={ate} onChange={(e) => setAte(e.target.value)} />
          </Campo>
          <Campo rotulo="Regiao" htmlFor="rel-regiao">
            <select id="rel-regiao" className={classeControle()} value={regiaoId} onChange={(e) => setRegiaoId(e.target.value)}>
              <option value="">Todas que voce acompanha</option>
              {(regioes.data?.itens ?? []).filter((x) => x.ativo).map((x) => (
                <option key={x.id} value={x.id}>
                  {x.nome}
                </option>
              ))}
            </select>
          </Campo>
          <label className="flex h-10 items-center gap-2 text-corpo">
            <input type="checkbox" checked={somenteValidadas} onChange={(e) => setSomenteValidadas(e.target.checked)} />
            Somente validadas pelo supervisor
          </label>
        </CardCorpo>
      </Card>

      {erro && (
        <p role="alert" className="rounded-card border-l-4 border-ceara-vermelho bg-[rgba(192,57,43,0.08)] px-4 py-3 text-corpo text-ceara-vermelho">
          {erro}
        </p>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Indicador rotulo="Pesquisas comparadas" valor={r ? String(r.pesquisas) : '—'} detalhe={r ? `${r.produtos} produtos` : undefined} />
        <Indicador
          rotulo="Diferenca media"
          valor={r && r.pesquisas ? percentual(r.diferencaMedia) : '—'}
          detalhe="concorrente sobre o nosso preco"
          classe={r && r.pesquisas ? tomDif(r.diferencaMedia) : undefined}
        />
        <Indicador
          rotulo="Estamos mais caros"
          valor={r ? `${r.maisCaro}` : '—'}
          detalhe={r && r.pesquisas ? `${r.percentualMaisCaro.toLocaleString('pt-BR')}% das pesquisas` : undefined}
          classe={r && r.maisCaro > 0 ? 'text-ceara-vermelho' : undefined}
        />
        <Indicador
          rotulo="Fila de validacao"
          valor={`${s.VINCULADA ?? 0}`}
          detalhe={`${s.PENDENTE_VINCULO ?? 0} sem vinculo · ${s.VALIDADA ?? 0} validadas · ${s.REJEITADA ?? 0} rejeitadas`}
        />
      </div>

      {isLoading ? (
        <p className="text-legenda text-ceara-texto2">Carregando…</p>
      ) : !data || data.resumo.pesquisas === 0 ? (
        <Card>
          <EstadoVazio
            titulo="Ainda nao ha pesquisas para comparar"
            descricao="O comparativo usa pesquisas vinculadas a produto nosso com preco praticado na regiao. Registre e vincule pesquisas para os numeros aparecerem."
          />
        </Card>
      ) : (
        <>
          <Card>
            <CardTitulo>Por regiao</CardTitulo>
            <div className="overflow-x-auto">
              <Table>
                <Thead>
                  <Tr>
                    <Th>Regiao</Th>
                    <Th className="text-right">Pesquisas</Th>
                    <Th className="text-right">Produtos</Th>
                    <Th>Diferenca media</Th>
                    <Th className="text-right">Indice</Th>
                    <Th className="text-right">Mais caros</Th>
                    <Th className="text-right">Em linha</Th>
                    <Th className="text-right">Mais baratos</Th>
                  </Tr>
                </Thead>
                <Tbody>
                  {data.porRegiao.map((g) => (
                    <Tr key={g.chave}>
                      <Td>{g.chave}</Td>
                      <Td className="text-right font-mono">{g.pesquisas}</Td>
                      <Td className="text-right font-mono">{g.produtos}</Td>
                      <Td>
                        <BarraDiferenca valor={g.diferencaMedia} maiorAbs={maiorAbs} />
                      </Td>
                      <Td className="text-right font-mono">{g.indicePreco.toLocaleString('pt-BR')}</Td>
                      <Td className="text-right font-mono text-ceara-vermelho">{g.maisCaro}</Td>
                      <Td className="text-right font-mono">{g.emLinha}</Td>
                      <Td className="text-right font-mono text-ceara-verde">{g.maisBarato}</Td>
                    </Tr>
                  ))}
                </Tbody>
              </Table>
            </div>
          </Card>

          <Card destaque={data.alertas.length ? 'risco' : 'ok'}>
            <CardTitulo>Onde estamos mais caros</CardTitulo>
            {data.alertas.length === 0 ? (
              <CardCorpo>
                <p className="text-legenda text-ceara-texto2">Nenhuma pesquisa com o mercado mais de {TOLERANCIA_EM_LINHA}% abaixo do nosso preco.</p>
              </CardCorpo>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <Thead>
                    <Tr>
                      <Th>Produto</Th>
                      <Th>Regiao</Th>
                      <Th>Concorrente</Th>
                      <Th className="text-right">Concorrente</Th>
                      <Th className="text-right">Nosso</Th>
                      <Th className="text-right">Dif.</Th>
                    </Tr>
                  </Thead>
                  <Tbody>
                    {data.alertas.map((a, i) => (
                      <Tr key={`${a.produtoCodigo}-${a.regiao}-${i}`}>
                        <Td>
                          <span className="block">{a.produto}</span>
                          <span className="text-legenda text-ceara-texto2">Cod. {a.produtoCodigo}{a.status === 'VINCULADA' ? ' · aguardando validacao' : ''}</span>
                        </Td>
                        <Td>{nomeCurto(a.regiao)}</Td>
                        <Td>{a.concorrente}</Td>
                        <Td className="text-right font-mono">{moeda(a.precoConcorrenteUnitario)}</Td>
                        <Td className="text-right font-mono">{moeda(a.precoNosso)}</Td>
                        <Td className="text-right font-mono text-ceara-vermelho">{percentual(a.diferencaPercentual)}</Td>
                      </Tr>
                    ))}
                  </Tbody>
                </Table>
              </div>
            )}
          </Card>

          <Card>
            <CardTitulo>Produto x regiao (diferenca media)</CardTitulo>
            <div className="overflow-x-auto">
              <Table>
                <Thead>
                  <Tr>
                    <Th>Produto</Th>
                    {data.regioes.map((reg) => (
                      <Th key={reg} className="text-right">
                        {nomeCurto(reg)}
                      </Th>
                    ))}
                    <Th className="text-right">Media</Th>
                  </Tr>
                </Thead>
                <Tbody>
                  {data.matriz.slice(0, 100).map((m) => (
                    <Tr key={m.produtoCodigo}>
                      <Td>{m.produto}</Td>
                      {data.regioes.map((reg) => {
                        const v = m.celulas[reg];
                        return (
                          <Td key={reg} className={cn('text-right font-mono', v !== undefined && tomDif(v))}>
                            {v === undefined ? '—' : percentual(v)}
                          </Td>
                        );
                      })}
                      <Td className={cn('text-right font-mono font-semibold', tomDif(m.diferencaMedia))}>{percentual(m.diferencaMedia)}</Td>
                    </Tr>
                  ))}
                </Tbody>
              </Table>
            </div>
          </Card>

          <Card>
            <CardTitulo>Por concorrente</CardTitulo>
            <div className="overflow-x-auto">
              <Table>
                <Thead>
                  <Tr>
                    <Th>Concorrente</Th>
                    <Th className="text-right">Pesquisas</Th>
                    <Th className="text-right">Diferenca media</Th>
                    <Th className="text-right">Indice</Th>
                    <Th className="text-right">% mais caros</Th>
                  </Tr>
                </Thead>
                <Tbody>
                  {data.porConcorrente.map((g) => (
                    <Tr key={g.chave}>
                      <Td>{g.chave}</Td>
                      <Td className="text-right font-mono">{g.pesquisas}</Td>
                      <Td className={cn('text-right font-mono', tomDif(g.diferencaMedia))}>{percentual(g.diferencaMedia)}</Td>
                      <Td className="text-right font-mono">{g.indicePreco.toLocaleString('pt-BR')}</Td>
                      <Td className="text-right font-mono">{g.percentualMaisCaro.toLocaleString('pt-BR')}%</Td>
                    </Tr>
                  ))}
                </Tbody>
              </Table>
            </div>
          </Card>
        </>
      )}

      {data && (
        <Card>
          <CardTitulo>Memoria de calculo</CardTitulo>
          <CardCorpo>
            <ul className="list-disc pl-5 text-legenda text-ceara-texto2">
              {data.memoriaDeCalculo.map((m) => (
                <li key={m}>{m}</li>
              ))}
              {data.truncado && <li className="text-ceara-vermelho">Recorte acima de 5.000 pesquisas: estreite o periodo.</li>}
            </ul>
          </CardCorpo>
        </Card>
      )}
    </div>
  );
}

function Indicador({ rotulo, valor, detalhe, classe }: { rotulo: string; valor: string; detalhe?: string; classe?: string }) {
  return (
    <Card>
      <CardCorpo className="py-3">
        <p className="text-[11px] uppercase tracking-wide text-ceara-texto2">{rotulo}</p>
        <p className={cn('mt-1 font-mono text-[20px] leading-none text-ceara-texto', classe)}>{valor}</p>
        {detalhe && <p className="mt-1 text-legenda text-ceara-texto2">{detalhe}</p>}
      </CardCorpo>
    </Card>
  );
}

/** Barra divergente: para a esquerda (vermelho) estamos mais caros; para a direita, mais baratos. */
function BarraDiferenca({ valor, maiorAbs }: { valor: number; maiorAbs: number }) {
  const largura = Math.min(50, (Math.abs(valor) / maiorAbs) * 50);
  return (
    <div className="flex items-center gap-2">
      <div className="relative h-3 w-32 rounded bg-ceara-nevoa" aria-hidden>
        <div className="absolute left-1/2 top-0 h-3 w-px bg-ceara-borda" />
        <div
          className={cn('absolute top-0 h-3 rounded', valor < 0 ? 'bg-ceara-vermelho' : 'bg-ceara-verde')}
          style={valor < 0 ? { right: '50%', width: `${largura}%` } : { left: '50%', width: `${largura}%` }}
        />
      </div>
      <span className={cn('font-mono text-tabela', tomDif(valor))}>{percentual(valor)}</span>
    </div>
  );
}
