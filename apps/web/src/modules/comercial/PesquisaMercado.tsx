import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { BarChart3, Camera, FileText, Paperclip, Receipt, Search, X } from 'lucide-react';
import { get, post, ApiError } from '../../lib/api';
import { Badge } from '../../design-system/components/Badge';
import { Button } from '../../design-system/components/Button';
import { Card, CardCorpo, CardTitulo } from '../../design-system/components/Card';
import { Campo, classeControle } from '../../design-system/components/Campo';
import { EstadoVazio, Table, Tbody, Td, Th, Thead, Tr } from '../../design-system/components/Table';
import { cn } from '../../design-system/cn';
import { usePermissao, useSessao } from '../auth/useSessao';
import {
  ROTULO_EVIDENCIA,
  ROTULO_STATUS,
  TOM_STATUS,
  dataBr,
  leituraDiferenca,
  moeda,
  paraApi,
  paraBase64,
  percentual,
  type PesquisaDetalhe,
  type PesquisaResumo,
  type Produto,
  type Regiao,
  type StatusPesquisa,
  type TipoEvidencia,
} from './tipos';

type Aba = 'nova' | 'lista' | 'validar' | 'regioes';

const mensagemDe = (falha: unknown, padrao: string) => (falha instanceof ApiError ? falha.erro.mensagem : padrao);

function Alerta({ tom, children }: { tom: 'erro' | 'ok'; children: React.ReactNode }) {
  return (
    <p
      role={tom === 'erro' ? 'alert' : 'status'}
      className={cn(
        'rounded-card border-l-4 px-4 py-3 text-corpo',
        tom === 'erro' ? 'border-ceara-vermelho bg-[rgba(192,57,43,0.08)] text-ceara-vermelho' : 'border-ceara-verde bg-[rgba(30,122,68,0.08)] text-ceara-verde',
      )}
    >
      {children}
    </p>
  );
}

/**
 * Pesquisa de mercado (secao 15): o promotor registra o preco do concorrente com a
 * evidencia, vincula ao nosso produto e o supervisor da regiao valida.
 */
export function PesquisaMercado() {
  const podeRegistrar = usePermissao('pesquisa_preco:registrar');
  const podeValidar = usePermissao('pesquisa_preco:validar');
  const podeGerenciar = usePermissao('pesquisa_preco:gerenciar');
  const veRelatorio = usePermissao('relatorio:comercial');
  const [aba, setAba] = useState<Aba>(podeRegistrar ? 'nova' : podeValidar ? 'validar' : 'lista');
  const [aberta, setAberta] = useState<string | null>(null);

  const abas: Array<{ id: Aba; rotulo: string; visivel: boolean }> = [
    { id: 'nova', rotulo: 'Nova pesquisa', visivel: podeRegistrar },
    { id: 'validar', rotulo: 'Para validar', visivel: podeValidar },
    { id: 'lista', rotulo: 'Pesquisas', visivel: true },
    { id: 'regioes', rotulo: 'Regioes e supervisores', visivel: podeGerenciar },
  ];

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-h1 text-ceara-azul">Pesquisa de mercado</h1>
          <p className="mt-1 text-legenda italic text-ceara-texto2">
            Preco de concorrente so entra com foto, nota fiscal ou PDF. Depois de vinculado ao nosso produto, o supervisor da regiao valida.
          </p>
        </div>
        {veRelatorio && (
          <Link to="/comercial/pesquisa-precos/relatorio">
            <Button variante="secundario" iconeEsquerda={<BarChart3 size={16} aria-hidden />}>
              Comparativo por regiao
            </Button>
          </Link>
        )}
      </header>

      <nav className="flex flex-wrap gap-1 border-b border-ceara-borda" aria-label="Secoes da pesquisa de mercado">
        {abas
          .filter((a) => a.visivel)
          .map((a) => (
            <button
              key={a.id}
              type="button"
              onClick={() => {
                setAba(a.id);
                setAberta(null);
              }}
              className={cn(
                '-mb-px border-b-2 px-4 py-2 text-corpo',
                aba === a.id ? 'border-ceara-azul font-semibold text-ceara-azul' : 'border-transparent text-ceara-texto2 hover:text-ceara-azul',
              )}
            >
              {a.rotulo}
            </button>
          ))}
      </nav>

      {aba === 'nova' && <NovaPesquisa aoRegistrar={(id) => { setAba('lista'); setAberta(id); }} />}
      {(aba === 'lista' || aba === 'validar') && (
        <div className={cn('grid grid-cols-1 gap-4', aberta && 'xl:grid-cols-[minmax(0,1fr)_minmax(0,460px)]')}>
          <ListaPesquisas paraValidar={aba === 'validar'} selecionada={aberta} aoAbrir={setAberta} />
          {aberta && <DetalhePesquisa id={aberta} aoFechar={() => setAberta(null)} />}
        </div>
      )}
      {aba === 'regioes' && <RegioesESupervisores />}
    </div>
  );
}

// ---------------------------------------------------------------- nova pesquisa

interface ArquivoEscolhido {
  arquivo: File;
  tipo: TipoEvidencia;
}

const hoje = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

function mimeDe(arquivo: File): string {
  if (arquivo.type) return arquivo.type;
  return arquivo.name.toLowerCase().endsWith('.xml') ? 'text/xml' : 'application/octet-stream';
}

function NovaPesquisa({ aoRegistrar }: { aoRegistrar: (id: string) => void }) {
  const cliente = useQueryClient();
  const regioes = useQuery({ queryKey: ['comercial', 'regioes'], queryFn: () => get<{ itens: Regiao[] }>('/comercial/regioes') });
  const ativas = (regioes.data?.itens ?? []).filter((r) => r.ativo);

  const [regiaoId, setRegiaoId] = useState('');
  const [dataColeta, setDataColeta] = useState(hoje());
  const [concorrente, setConcorrente] = useState('');
  const [cidade, setCidade] = useState('');
  const [descricaoProduto, setDescricaoProduto] = useState('');
  const [marca, setMarca] = useState('');
  const [preco, setPreco] = useState('');
  const [quantidade, setQuantidade] = useState('1');
  const [observacao, setObservacao] = useState('');
  const [produto, setProduto] = useState<Produto | null>(null);
  const [arquivos, setArquivos] = useState<ArquivoEscolhido[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  const precoApi = paraApi(preco);
  const qtdApi = paraApi(quantidade || '1');
  const previa = useQuery({
    queryKey: ['comercial', 'previa', produto?.id, regiaoId, dataColeta, precoApi, qtdApi],
    queryFn: () =>
      get<{ precoNosso: string | null; origemPrecoNosso: string | null; diferencaPercentual: string | null }>(
        `/comercial/comparativo/previa?produtoId=${produto!.id}&regiaoId=${regiaoId}&dataColeta=${dataColeta}&preco=${precoApi}&quantidade=${qtdApi}`,
      ),
    enabled: Boolean(produto && regiaoId && /^\d+(\.\d{1,4})?$/.test(precoApi) && Number(precoApi) > 0 && /^\d+(\.\d{1,4})?$/.test(qtdApi) && Number(qtdApi) > 0),
  });

  const registrar = useMutation({
    mutationFn: async () => {
      const evidencias = await Promise.all(
        arquivos.map(async (a) => ({ tipo: a.tipo, nome: a.arquivo.name, mime: mimeDe(a.arquivo), conteudoBase64: await paraBase64(a.arquivo) })),
      );
      return post<{ id: string; numero: string; status: StatusPesquisa }>('/comercial/pesquisas', {
        regiaoId,
        dataColeta,
        concorrente,
        cidade: cidade || null,
        descricaoProduto,
        marca: marca || null,
        precoConcorrente: precoApi,
        quantidadeReferente: qtdApi,
        observacao: observacao || null,
        produtoId: produto?.id ?? null,
        evidencias,
      });
    },
    onSuccess: (r) => {
      void cliente.invalidateQueries({ queryKey: ['comercial'] });
      setOk(`Pesquisa ${r.numero} registrada (${ROTULO_STATUS[r.status].toLowerCase()}).`);
      aoRegistrar(r.id);
    },
    onError: (f) => setErro(mensagemDe(f, 'Nao foi possivel registrar a pesquisa.')),
  });

  const adicionar = (lista: FileList | null, tipo: TipoEvidencia) => {
    if (!lista) return;
    const novos = [...lista].map((arquivo) => ({ arquivo, tipo }));
    setArquivos((atuais) => [...atuais, ...novos].slice(0, 4));
  };

  const enviar = (e: FormEvent) => {
    e.preventDefault();
    setErro(null);
    setOk(null);
    // o backend recusa igual; aqui so poupa o envio do arquivo a toa
    if (arquivos.length === 0) return setErro('Anexe ao menos uma foto, nota fiscal ou PDF que comprove o preco.');
    if (!regiaoId) return setErro('Escolha a regiao da coleta.');
    if (!(Number(precoApi) > 0)) return setErro('Informe o preco do concorrente.');
    registrar.mutate();
  };

  const p = previa.data;
  const leitura = leituraDiferenca(p?.diferencaPercentual ?? null);

  return (
    <form onSubmit={enviar} className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,380px)]">
      <Card>
        <CardTitulo>Onde e o que foi coletado</CardTitulo>
        <CardCorpo className="grid gap-4 sm:grid-cols-2">
          <Campo rotulo="Regiao" obrigatorio htmlFor="pp-regiao">
            <select id="pp-regiao" className={classeControle()} value={regiaoId} onChange={(e) => setRegiaoId(e.target.value)}>
              <option value="">Escolha a regiao</option>
              {ativas.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.nome}
                </option>
              ))}
            </select>
          </Campo>
          <Campo rotulo="Data da coleta" obrigatorio htmlFor="pp-data">
            <input id="pp-data" type="date" max={hoje()} className={classeControle()} value={dataColeta} onChange={(e) => setDataColeta(e.target.value)} />
          </Campo>
          <Campo rotulo="Concorrente" obrigatorio htmlFor="pp-conc" ajuda="Loja, rede, atacarejo ou distribuidor.">
            <input id="pp-conc" className={classeControle()} value={concorrente} onChange={(e) => setConcorrente(e.target.value)} placeholder="Ex.: Mateus Supermercados - Pinheiro" />
          </Campo>
          <Campo rotulo="Cidade" htmlFor="pp-cidade">
            <input id="pp-cidade" className={classeControle()} value={cidade} onChange={(e) => setCidade(e.target.value)} />
          </Campo>
          <Campo rotulo="Produto no concorrente" obrigatorio htmlFor="pp-desc" className="sm:col-span-2">
            <input id="pp-desc" className={classeControle()} value={descricaoProduto} onChange={(e) => setDescricaoProduto(e.target.value)} placeholder="Como aparece na gondola ou na nota" />
          </Campo>
          <Campo rotulo="Marca" htmlFor="pp-marca">
            <input id="pp-marca" className={classeControle()} value={marca} onChange={(e) => setMarca(e.target.value)} />
          </Campo>
          <Campo rotulo="Preco do concorrente (R$)" obrigatorio htmlFor="pp-preco">
            <input id="pp-preco" inputMode="decimal" className={classeControle()} value={preco} onChange={(e) => setPreco(e.target.value)} placeholder="12,90" />
          </Campo>
          <Campo
            rotulo="O preco cobre quantas unidades nossas?"
            htmlFor="pp-qtd"
            ajuda={produto ? `Nossa unidade de venda: ${produto.unidadeVenda}. Fardo com 12 = 12; pacote de 500 g contra KG = 0,5.` : 'Fardo com 12 = 12; pacote de 500 g contra KG = 0,5.'}
            className="sm:col-span-2"
          >
            <input id="pp-qtd" inputMode="decimal" className={classeControle()} value={quantidade} onChange={(e) => setQuantidade(e.target.value)} />
          </Campo>
          <Campo rotulo="Observacao" htmlFor="pp-obs" className="sm:col-span-2">
            <textarea id="pp-obs" rows={2} className={cn(classeControle(), 'h-auto py-2')} value={observacao} onChange={(e) => setObservacao(e.target.value)} />
          </Campo>
        </CardCorpo>
      </Card>

      <div className="flex flex-col gap-4">
        <Card destaque={arquivos.length === 0 ? 'regra' : 'ok'}>
          <CardTitulo>Comprovante (obrigatorio)</CardTitulo>
          <CardCorpo className="flex flex-col gap-3">
            <div className="grid grid-cols-3 gap-2">
              <BotaoArquivo icone={<Camera size={18} aria-hidden />} rotulo="Foto" accept="image/*" capture aoEscolher={(l) => adicionar(l, 'FOTO')} />
              <BotaoArquivo icone={<Receipt size={18} aria-hidden />} rotulo="Nota fiscal" accept="image/*,application/pdf,.xml,text/xml" aoEscolher={(l) => adicionar(l, 'NOTA_FISCAL')} />
              <BotaoArquivo icone={<FileText size={18} aria-hidden />} rotulo="PDF" accept="application/pdf" aoEscolher={(l) => adicionar(l, 'PDF')} />
            </div>
            {arquivos.length === 0 ? (
              <p className="text-legenda italic text-ceara-texto2">Sem comprovante a pesquisa nao e aceita. Ate 4 arquivos de 8 MB.</p>
            ) : (
              <ul className="flex flex-col gap-1">
                {arquivos.map((a, i) => (
                  <li key={`${a.arquivo.name}-${i}`} className="flex items-center justify-between gap-2 rounded-lg border border-ceara-borda px-3 py-2 text-legenda">
                    <span className="flex min-w-0 items-center gap-2">
                      <Paperclip size={14} aria-hidden className="shrink-0 text-ceara-texto2" />
                      <Badge tom="azul">{ROTULO_EVIDENCIA[a.tipo]}</Badge>
                      <span className="truncate">{a.arquivo.name}</span>
                    </span>
                    <button type="button" aria-label={`Remover ${a.arquivo.name}`} onClick={() => setArquivos((l) => l.filter((_, j) => j !== i))}>
                      <X size={14} aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </CardCorpo>
        </Card>

        <Card>
          <CardTitulo>Nosso produto</CardTitulo>
          <CardCorpo className="flex flex-col gap-3">
            {produto ? (
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-corpo font-semibold text-ceara-texto">{produto.descricao}</p>
                  <p className="text-legenda text-ceara-texto2">
                    Cod. {produto.codigo} · {produto.unidadeVenda}
                    {produto.marca ? ` · ${produto.marca}` : ''}
                  </p>
                </div>
                <Button type="button" variante="texto" tamanho="sm" onClick={() => setProduto(null)}>
                  Trocar
                </Button>
              </div>
            ) : (
              <>
                <BuscaProduto aoEscolher={setProduto} sugestao={descricaoProduto} />
                <p className="text-legenda italic text-ceara-texto2">Opcional agora: pode vincular depois. Sem vinculo, a pesquisa nao entra no comparativo.</p>
              </>
            )}
            {produto && regiaoId && p && (
              <div className="rounded-lg bg-ceara-nevoa px-3 py-2 text-legenda">
                {p.precoNosso ? (
                  <>
                    <p>
                      Nosso preco: <strong className="font-mono">{moeda(p.precoNosso)}</strong> / {produto.unidadeVenda}{' '}
                      <span className="text-ceara-texto2">({p.origemPrecoNosso?.replace('REGIAO', 'regiao').replace('REDE', 'media da rede')})</span>
                    </p>
                    <p className={cn(leitura.tom === 'vermelho' && 'text-ceara-vermelho', leitura.tom === 'verde' && 'text-ceara-verde')}>
                      Concorrente {percentual(p.diferencaPercentual!)} · {leitura.texto}
                    </p>
                  </>
                ) : (
                  <p className="text-ceara-texto2">Sem venda nossa deste produto ate a data da coleta: nao ha preco para comparar.</p>
                )}
              </div>
            )}
          </CardCorpo>
        </Card>

        {erro && <Alerta tom="erro">{erro}</Alerta>}
        {ok && <Alerta tom="ok">{ok}</Alerta>}
        <Button type="submit" carregando={registrar.isPending} disabled={arquivos.length === 0}>
          Registrar pesquisa
        </Button>
      </div>
    </form>
  );
}

function BotaoArquivo({
  icone,
  rotulo,
  accept,
  capture,
  aoEscolher,
}: {
  icone: React.ReactNode;
  rotulo: string;
  accept: string;
  capture?: boolean;
  aoEscolher: (l: FileList | null) => void;
}) {
  return (
    <label className="flex cursor-pointer flex-col items-center gap-1 rounded-lg border border-dashed border-ceara-azul px-2 py-3 text-legenda text-ceara-azul hover:bg-[var(--ceara-azul-10)]">
      {icone}
      {rotulo}
      <input
        type="file"
        className="sr-only"
        accept={accept}
        {...(capture ? { capture: 'environment' as const } : {})}
        onChange={(e) => {
          aoEscolher(e.target.files);
          e.target.value = '';
        }}
      />
    </label>
  );
}

function BuscaProduto({ aoEscolher, sugestao }: { aoEscolher: (p: Produto) => void; sugestao?: string }) {
  const [busca, setBusca] = useState('');
  const [termo, setTermo] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setTermo(busca.trim()), 300);
    return () => clearTimeout(t);
  }, [busca]);

  const resultado = useQuery({
    queryKey: ['comercial', 'produtos', termo],
    queryFn: () => get<{ itens: Produto[] }>(`/comercial/produtos?busca=${encodeURIComponent(termo)}`),
    enabled: termo.length >= 2,
  });

  return (
    <div className="flex flex-col gap-2">
      <div className="relative">
        <Search size={16} aria-hidden className="pointer-events-none absolute left-3 top-3 text-ceara-texto2" />
        <input
          aria-label="Buscar produto nosso por descricao ou codigo"
          className={cn(classeControle(), 'w-full pl-9')}
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          placeholder="Buscar por descricao ou codigo"
        />
      </div>
      {!busca && sugestao && sugestao.trim().length >= 3 && (
        <button type="button" className="self-start text-legenda text-ceara-azul hover:underline" onClick={() => setBusca(sugestao.trim().split(/\s+/).slice(0, 2).join(' '))}>
          Buscar por “{sugestao.trim().split(/\s+/).slice(0, 2).join(' ')}”
        </button>
      )}
      {resultado.data && (
        <ul className="max-h-64 overflow-y-auto rounded-lg border border-ceara-borda">
          {resultado.data.itens.length === 0 && <li className="px-3 py-2 text-legenda text-ceara-texto2">Nenhum produto encontrado.</li>}
          {resultado.data.itens.map((p) => (
            <li key={p.id}>
              <button type="button" className="w-full px-3 py-2 text-left hover:bg-ceara-nevoa" onClick={() => aoEscolher(p)}>
                <span className="block text-corpo text-ceara-texto">{p.descricao}</span>
                <span className="text-legenda text-ceara-texto2">
                  Cod. {p.codigo} · {p.unidadeVenda}
                  {p.departamento ? ` · ${p.departamento}` : ''}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- lista

function ListaPesquisas({ paraValidar, selecionada, aoAbrir }: { paraValidar: boolean; selecionada: string | null; aoAbrir: (id: string) => void }) {
  const [status, setStatus] = useState<StatusPesquisa | ''>('');
  const [regiaoId, setRegiaoId] = useState('');
  const [busca, setBusca] = useState('');
  const [paginas, setPaginas] = useState<string[]>([]);
  const cursor = paginas.at(-1);
  const regioes = useQuery({ queryKey: ['comercial', 'regioes'], queryFn: () => get<{ itens: Regiao[] }>('/comercial/regioes') });

  const parametros = useMemo(() => {
    const p = new URLSearchParams({ limite: '25' });
    if (paraValidar) p.set('paraValidar', 'true');
    else if (status) p.set('status', status);
    if (regiaoId) p.set('regiaoId', regiaoId);
    if (busca.trim()) p.set('busca', busca.trim());
    if (cursor) p.set('cursor', cursor);
    return p.toString();
  }, [paraValidar, status, regiaoId, busca, cursor]);

  const { data, isLoading } = useQuery({
    queryKey: ['comercial', 'pesquisas', parametros],
    queryFn: () => get<{ itens: PesquisaResumo[]; proximoCursor: string | null }>(`/comercial/pesquisas?${parametros}`),
  });

  return (
    <Card>
      <CardCorpo className="flex flex-wrap items-end gap-3 border-b border-ceara-borda">
        {!paraValidar && (
          <Campo rotulo="Situacao" htmlFor="pp-f-status">
            <select id="pp-f-status" className={classeControle()} value={status} onChange={(e) => { setStatus(e.target.value as StatusPesquisa | ''); setPaginas([]); }}>
              <option value="">Todas</option>
              {(Object.keys(ROTULO_STATUS) as StatusPesquisa[]).map((s) => (
                <option key={s} value={s}>
                  {ROTULO_STATUS[s]}
                </option>
              ))}
            </select>
          </Campo>
        )}
        <Campo rotulo="Regiao" htmlFor="pp-f-regiao">
          <select id="pp-f-regiao" className={classeControle()} value={regiaoId} onChange={(e) => { setRegiaoId(e.target.value); setPaginas([]); }}>
            <option value="">Todas</option>
            {(regioes.data?.itens ?? []).map((r) => (
              <option key={r.id} value={r.id}>
                {r.nome}
              </option>
            ))}
          </select>
        </Campo>
        <Campo rotulo="Buscar" htmlFor="pp-f-busca" className="min-w-[200px] flex-1">
          <input id="pp-f-busca" className={classeControle()} value={busca} onChange={(e) => { setBusca(e.target.value); setPaginas([]); }} placeholder="Numero, concorrente ou produto" />
        </Campo>
      </CardCorpo>
      {isLoading ? (
        <p className="p-4 text-legenda text-ceara-texto2">Carregando…</p>
      ) : !data || data.itens.length === 0 ? (
        <EstadoVazio
          titulo={paraValidar ? 'Nada para validar' : 'Nenhuma pesquisa'}
          descricao={paraValidar ? 'Pesquisas vinculadas das suas regioes aparecem aqui. As que voce mesmo coletou vao para outro validador.' : 'As pesquisas registradas aparecem aqui.'}
        />
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <Thead>
              <Tr>
                <Th>Pesquisa</Th>
                <Th>Regiao / concorrente</Th>
                <Th>Produto</Th>
                <Th className="text-right">Concorrente</Th>
                <Th className="text-right">Nosso</Th>
                <Th className="text-right">Dif.</Th>
                <Th>Situacao</Th>
              </Tr>
            </Thead>
            <Tbody>
              {data.itens.map((p) => {
                const leitura = leituraDiferenca(p.diferencaPercentual);
                const unitario = Number(p.precoConcorrente) / Number(p.quantidadeReferente);
                return (
                  <Tr key={p.id} className={cn('cursor-pointer', selecionada === p.id && 'bg-[var(--ceara-azul-10)]')}>
                    <Td>
                      <button type="button" className="text-left text-ceara-azul hover:underline" onClick={() => aoAbrir(p.id)}>
                        <span className="block font-mono">{p.numero}</span>
                        <span className="text-legenda text-ceara-texto2">{dataBr(p.dataColeta)} · {p.registradoPor.nome}</span>
                      </button>
                    </Td>
                    <Td>
                      <span className="block">{p.regiao.nome}</span>
                      <span className="text-legenda text-ceara-texto2">{p.concorrente}</span>
                    </Td>
                    <Td>
                      <span className="block">{p.produto?.descricao ?? <em className="text-ceara-texto2">sem vinculo</em>}</span>
                      <span className="text-legenda text-ceara-texto2">{p.descricaoProduto}</span>
                    </Td>
                    <Td className="text-right font-mono">{moeda(unitario)}</Td>
                    <Td className="text-right font-mono">{p.precoNosso ? moeda(p.precoNosso) : '—'}</Td>
                    <Td className={cn('text-right font-mono', leitura.tom === 'vermelho' && 'text-ceara-vermelho', leitura.tom === 'verde' && 'text-ceara-verde')}>
                      {p.diferencaPercentual !== null ? percentual(p.diferencaPercentual) : '—'}
                    </Td>
                    <Td>
                      <Badge tom={TOM_STATUS[p.status]}>{ROTULO_STATUS[p.status]}</Badge>
                    </Td>
                  </Tr>
                );
              })}
            </Tbody>
          </Table>
        </div>
      )}
      {(paginas.length > 0 || data?.proximoCursor) && (
        <CardCorpo className="flex justify-between border-t border-ceara-borda">
          <Button variante="texto" tamanho="sm" disabled={paginas.length === 0} onClick={() => setPaginas((l) => l.slice(0, -1))}>
            Anterior
          </Button>
          <Button variante="texto" tamanho="sm" disabled={!data?.proximoCursor} onClick={() => data?.proximoCursor && setPaginas((l) => [...l, data.proximoCursor!])}>
            Proxima
          </Button>
        </CardCorpo>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------- detalhe

function DetalhePesquisa({ id, aoFechar }: { id: string; aoFechar: () => void }) {
  const cliente = useQueryClient();
  const eu = useSessao((s) => s.usuario);
  const podeRegistrar = usePermissao('pesquisa_preco:registrar');
  const podeValidar = usePermissao('pesquisa_preco:validar');
  const podeGerenciar = usePermissao('pesquisa_preco:gerenciar');
  const [trocando, setTrocando] = useState(false);
  const [rejeitando, setRejeitando] = useState(false);
  const [motivo, setMotivo] = useState('');
  const [erro, setErro] = useState<string | null>(null);

  const { data: p, isLoading } = useQuery({
    queryKey: ['comercial', 'pesquisa', id],
    queryFn: () => get<PesquisaDetalhe>(`/comercial/pesquisas/${id}`),
  });

  const atualizar = () => void cliente.invalidateQueries({ queryKey: ['comercial'] });
  const acao = useMutation({
    mutationFn: (a: { caminho: string; corpo?: unknown }) => post(`/comercial/pesquisas/${id}/${a.caminho}`, a.corpo ?? {}),
    onSuccess: () => {
      setErro(null);
      setTrocando(false);
      setRejeitando(false);
      setMotivo('');
      atualizar();
    },
    onError: (f) => setErro(mensagemDe(f, 'Nao foi possivel concluir a acao.')),
  });

  if (isLoading || !p) {
    return (
      <Card>
        <CardCorpo>Carregando…</CardCorpo>
      </Card>
    );
  }

  const aberta = p.status === 'PENDENTE_VINCULO' || p.status === 'VINCULADA';
  const minha = p.registradoPor.id === eu?.sub;
  const souSupervisor = p.regiao.supervisor?.id === eu?.sub;
  const decide = podeValidar && (podeGerenciar || souSupervisor) && !minha && aberta;
  const vincula = aberta && ((podeRegistrar && minha) || podeValidar);
  const unitario = Number(p.precoConcorrente) / Number(p.quantidadeReferente);
  const leitura = leituraDiferenca(p.diferencaPercentual);

  return (
    <Card className="self-start">
      <CardTitulo
        acao={
          <button type="button" aria-label="Fechar detalhe" onClick={aoFechar} className="text-ceara-texto2 hover:text-ceara-azul">
            <X size={18} aria-hidden />
          </button>
        }
      >
        <span className="font-mono">{p.numero}</span> <Badge tom={TOM_STATUS[p.status]}>{ROTULO_STATUS[p.status]}</Badge>
      </CardTitulo>
      <CardCorpo className="flex flex-col gap-4">
        <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-legenda">
          <dt className="text-ceara-texto2">Regiao</dt>
          <dd>{p.regiao.nome}</dd>
          <dt className="text-ceara-texto2">Supervisor</dt>
          <dd>{p.regiao.supervisor?.nome ?? <em className="text-ceara-vermelho">sem supervisor designado</em>}</dd>
          <dt className="text-ceara-texto2">Concorrente</dt>
          <dd>{p.concorrente}{p.cidade ? ` · ${p.cidade}` : ''}</dd>
          <dt className="text-ceara-texto2">Coleta</dt>
          <dd>{dataBr(p.dataColeta)} por {p.registradoPor.nome}</dd>
          <dt className="text-ceara-texto2">Produto no concorrente</dt>
          <dd>{p.descricaoProduto}{p.marca ? ` · ${p.marca}` : ''}</dd>
          <dt className="text-ceara-texto2">Preco coletado</dt>
          <dd className="font-mono">
            {moeda(p.precoConcorrente)}
            {Number(p.quantidadeReferente) !== 1 && ` / ${Number(p.quantidadeReferente).toLocaleString('pt-BR')} un. = ${moeda(unitario)}`}
          </dd>
          {p.observacao && (
            <>
              <dt className="text-ceara-texto2">Observacao</dt>
              <dd>{p.observacao}</dd>
            </>
          )}
        </dl>

        <section>
          <h3 className="mb-2 text-h3 text-ceara-texto">Comprovantes</h3>
          <ul className="grid grid-cols-2 gap-2">
            {p.evidencias.map((e) => (
              <li key={e.id}>
                <a href={e.url} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-lg border border-ceara-borda hover:border-ceara-azul">
                  {e.mime.startsWith('image/') ? (
                    <img src={e.url} alt={e.nome} className="h-28 w-full object-cover" />
                  ) : (
                    <span className="flex h-28 items-center justify-center bg-ceara-nevoa text-ceara-azul">
                      <FileText size={28} aria-hidden />
                    </span>
                  )}
                  <span className="block truncate px-2 py-1 text-legenda">{e.nome}</span>
                </a>
              </li>
            ))}
          </ul>
        </section>

        <section className="rounded-lg bg-ceara-nevoa p-3">
          <h3 className="mb-1 text-h3 text-ceara-texto">Nosso produto</h3>
          {p.produto && !trocando ? (
            <>
              <p className="text-corpo">{p.produto.descricao}</p>
              <p className="text-legenda text-ceara-texto2">Cod. {p.produto.codigo} · {p.produto.unidadeVenda}</p>
              {p.precoNosso ? (
                <p className="mt-2 text-legenda">
                  Nosso preco <strong className="font-mono">{moeda(p.precoNosso)}</strong> ({p.origemPrecoNosso}) · concorrente{' '}
                  <strong className={cn('font-mono', leitura.tom === 'vermelho' && 'text-ceara-vermelho', leitura.tom === 'verde' && 'text-ceara-verde')}>
                    {percentual(p.diferencaPercentual!)}
                  </strong>{' '}
                  · {leitura.texto}
                </p>
              ) : (
                <p className="mt-2 text-legenda text-ceara-texto2">Sem venda nossa do produto ate a data da coleta.</p>
              )}
              {vincula && (
                <Button variante="texto" tamanho="sm" className="mt-1 px-0" onClick={() => setTrocando(true)}>
                  Trocar produto
                </Button>
              )}
            </>
          ) : vincula ? (
            <div className="flex flex-col gap-2">
              <BuscaProduto sugestao={p.descricaoProduto} aoEscolher={(prod) => acao.mutate({ caminho: 'vincular', corpo: { produtoId: prod.id } })} />
              {trocando && (
                <Button variante="texto" tamanho="sm" className="self-start px-0" onClick={() => setTrocando(false)}>
                  Cancelar troca
                </Button>
              )}
            </div>
          ) : (
            <p className="text-legenda italic text-ceara-texto2">Sem vinculo.</p>
          )}
        </section>

        {p.status === 'REJEITADA' && p.motivoRejeicao && (
          <Alerta tom="erro">
            Rejeitada por {p.validadoPor?.nome}: {p.motivoRejeicao}
          </Alerta>
        )}
        {p.status === 'VALIDADA' && (
          <p className="text-legenda text-ceara-verde">
            Validada por {p.validadoPor?.nome} em {p.validadoEm ? new Date(p.validadoEm).toLocaleString('pt-BR') : ''}.
          </p>
        )}
        {aberta && minha && podeValidar && (
          <p className="text-legenda italic text-ceara-texto2">Voce registrou esta pesquisa: outro supervisor ou o gestor comercial valida.</p>
        )}

        {erro && <Alerta tom="erro">{erro}</Alerta>}

        {decide && !rejeitando && (
          <div className="flex flex-wrap gap-2">
            <Button carregando={acao.isPending} disabled={p.status !== 'VINCULADA'} onClick={() => acao.mutate({ caminho: 'validar' })}>
              Validar
            </Button>
            <Button variante="destrutivo" onClick={() => setRejeitando(true)}>
              Rejeitar
            </Button>
            {p.status !== 'VINCULADA' && <p className="w-full text-legenda italic text-ceara-texto2">Vincule a um produto nosso antes de validar.</p>}
          </div>
        )}
        {decide && rejeitando && (
          <div className="flex flex-col gap-2">
            <Campo rotulo="Motivo da rejeicao" obrigatorio htmlFor="pp-motivo">
              <textarea id="pp-motivo" rows={2} className={cn(classeControle(), 'h-auto py-2')} value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ex.: foto nao mostra o preco; produto diferente do nosso" />
            </Campo>
            <div className="flex gap-2">
              <Button variante="destrutivo" carregando={acao.isPending} onClick={() => acao.mutate({ caminho: 'rejeitar', corpo: { motivo } })}>
                Confirmar rejeicao
              </Button>
              <Button variante="texto" onClick={() => setRejeitando(false)}>
                Cancelar
              </Button>
            </div>
          </div>
        )}
      </CardCorpo>
    </Card>
  );
}

// ---------------------------------------------------------------- regioes

function RegioesESupervisores() {
  const cliente = useQueryClient();
  const regioes = useQuery({ queryKey: ['comercial', 'regioes'], queryFn: () => get<{ itens: Regiao[] }>('/comercial/regioes') });
  const candidatos = useQuery({
    queryKey: ['comercial', 'supervisores'],
    queryFn: () => get<{ itens: Array<{ id: string; nome: string; email: string }> }>('/comercial/supervisores'),
  });
  const [erro, setErro] = useState<string | null>(null);
  const designar = useMutation({
    mutationFn: (a: { regiaoId: string; supervisorId: string | null }) => post(`/comercial/regioes/${a.regiaoId}/supervisor`, { supervisorId: a.supervisorId }),
    onSuccess: () => {
      setErro(null);
      void cliente.invalidateQueries({ queryKey: ['comercial'] });
    },
    onError: (f) => setErro(mensagemDe(f, 'Nao foi possivel designar o supervisor.')),
  });

  return (
    <Card>
      <CardTitulo>Regioes do painel comercial</CardTitulo>
      <CardCorpo className="flex flex-col gap-3">
        <p className="text-legenda italic text-ceara-texto2">
          O supervisor designado valida as pesquisas da regiao. Regioes e produtos vem do painel comercial (npm run db:importar-painel-comercial). Carteiras que nao sao de campo entram inativas.
        </p>
        {erro && <Alerta tom="erro">{erro}</Alerta>}
        <div className="overflow-x-auto">
          <Table>
            <Thead>
              <Tr>
                <Th>Regiao</Th>
                <Th>Situacao</Th>
                <Th>Supervisor</Th>
              </Tr>
            </Thead>
            <Tbody>
              {(regioes.data?.itens ?? []).map((r) => (
                <Tr key={r.id}>
                  <Td>{r.nome}</Td>
                  <Td>{r.ativo ? <Badge tom="verde">Ativa</Badge> : <Badge>Inativa</Badge>}</Td>
                  <Td>
                    <select
                      aria-label={`Supervisor da ${r.nome}`}
                      className={classeControle()}
                      value={r.supervisor?.id ?? ''}
                      disabled={designar.isPending}
                      onChange={(e) => designar.mutate({ regiaoId: r.id, supervisorId: e.target.value || null })}
                    >
                      <option value="">Sem supervisor</option>
                      {(candidatos.data?.itens ?? []).map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.nome}
                        </option>
                      ))}
                    </select>
                  </Td>
                </Tr>
              ))}
            </Tbody>
          </Table>
        </div>
      </CardCorpo>
    </Card>
  );
}
