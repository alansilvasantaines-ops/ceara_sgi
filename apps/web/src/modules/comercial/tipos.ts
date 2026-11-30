export type StatusPesquisa = 'PENDENTE_VINCULO' | 'VINCULADA' | 'VALIDADA' | 'REJEITADA';
export type TipoEvidencia = 'FOTO' | 'NOTA_FISCAL' | 'PDF';

export interface Regiao {
  id: string;
  codigo: string;
  nome: string;
  ativo: boolean;
  supervisor: { id: string; nome: string } | null;
}

export interface Produto {
  id: string;
  codigo: string;
  descricao: string;
  marca: string | null;
  departamento: string | null;
  unidadeVenda: string;
}

export interface PesquisaResumo {
  id: string;
  numero: string;
  dataColeta: string;
  concorrente: string;
  cidade: string | null;
  descricaoProduto: string;
  precoConcorrente: string;
  quantidadeReferente: string;
  status: StatusPesquisa;
  precoNosso: string | null;
  diferencaPercentual: string | null;
  tiposEvidencia: TipoEvidencia[];
  regiao: { nome: string };
  produto: { codigo: string; descricao: string; unidadeVenda: string } | null;
  registradoPor: { nome: string };
}

export interface PesquisaDetalhe extends Omit<PesquisaResumo, 'regiao' | 'produto' | 'registradoPor'> {
  marca: string | null;
  observacao: string | null;
  origemPrecoNosso: string | null;
  motivoRejeicao: string | null;
  vinculadoEm: string | null;
  validadoEm: string | null;
  regiao: { id: string; nome: string; supervisor: { id: string; nome: string } | null };
  produto: Produto | null;
  registradoPor: { id: string; nome: string };
  vinculadoPor: { nome: string } | null;
  validadoPor: { nome: string } | null;
  evidencias: Array<{ id: string; nome: string; mime: string; tamanho: number; url: string }>;
}

export const ROTULO_STATUS: Record<StatusPesquisa, string> = {
  PENDENTE_VINCULO: 'Aguardando vinculo',
  VINCULADA: 'Aguardando validacao',
  VALIDADA: 'Validada',
  REJEITADA: 'Rejeitada',
};

export const TOM_STATUS: Record<StatusPesquisa, 'ouro' | 'azul' | 'verde' | 'vermelho'> = {
  PENDENTE_VINCULO: 'ouro',
  VINCULADA: 'azul',
  VALIDADA: 'verde',
  REJEITADA: 'vermelho',
};

export const ROTULO_EVIDENCIA: Record<TipoEvidencia, string> = {
  FOTO: 'Foto',
  NOTA_FISCAL: 'Nota fiscal',
  PDF: 'PDF',
};

/** Mesma faixa do backend: dentro de +-5% e "em linha". */
export const TOLERANCIA_EM_LINHA = 5;

export const moeda = (valor: string | number): string =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 2 }).format(Number(valor));

export const percentual = (valor: string | number): string => {
  const n = Number(valor);
  return `${n > 0 ? '+' : ''}${n.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
};

export const dataBr = (iso: string): string => {
  // data de coleta e data pura: ler como UTC evita voltar um dia no fuso local
  const [a, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${a}`;
};

/** Leitura da diferenca para quem vende: negativa = estamos mais caros. */
export function leituraDiferenca(valor: string | number | null): { texto: string; tom: 'verde' | 'vermelho' | 'neutro' } {
  if (valor === null) return { texto: 'sem preco nosso', tom: 'neutro' };
  const n = Number(valor);
  if (n < -TOLERANCIA_EM_LINHA) return { texto: 'estamos mais caros', tom: 'vermelho' };
  if (n > TOLERANCIA_EM_LINHA) return { texto: 'estamos mais baratos', tom: 'verde' };
  return { texto: 'em linha', tom: 'neutro' };
}

/** "12,90" ou "1.234,50" -> "1234.50"; "12.9" fica como esta. */
export function paraApi(texto: string): string {
  const t = texto.trim();
  if (t.includes(',')) return t.replace(/\./g, '').replace(',', '.');
  return t;
}

/** Conteudo do arquivo em base64, sem o prefixo `data:`. */
export function paraBase64(arquivo: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const leitor = new FileReader();
    leitor.onload = () => resolve(String(leitor.result).split(',')[1] ?? '');
    leitor.onerror = () => reject(leitor.error);
    leitor.readAsDataURL(arquivo);
  });
}
