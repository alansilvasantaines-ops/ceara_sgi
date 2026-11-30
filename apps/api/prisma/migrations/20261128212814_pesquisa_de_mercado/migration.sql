-- CreateEnum
CREATE TYPE "StatusPesquisaPreco" AS ENUM ('PENDENTE_VINCULO', 'VINCULADA', 'VALIDADA', 'REJEITADA');

-- CreateEnum
CREATE TYPE "TipoEvidenciaPreco" AS ENUM ('FOTO', 'NOTA_FISCAL', 'PDF');

-- CreateTable
CREATE TABLE "regioes_comerciais" (
    "id" TEXT NOT NULL,
    "codigo" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "supervisor_id" TEXT,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),
    "created_by" TEXT,
    "updated_by" TEXT,

    CONSTRAINT "regioes_comerciais_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "produtos_comerciais" (
    "id" TEXT NOT NULL,
    "codigo" TEXT NOT NULL,
    "descricao" TEXT NOT NULL,
    "marca" TEXT,
    "departamento" TEXT,
    "unidade_venda" TEXT NOT NULL,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "produtos_comerciais_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "precos_referencia" (
    "id" TEXT NOT NULL,
    "produto_id" TEXT NOT NULL,
    "regiao_id" TEXT,
    "competencia" TEXT NOT NULL,
    "preco_medio" DECIMAL(14,4) NOT NULL,
    "quantidade" DECIMAL(16,3) NOT NULL,
    "valor_total" DECIMAL(16,2) NOT NULL,
    "origem" TEXT NOT NULL,
    "importado_em" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "precos_referencia_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pesquisas_preco" (
    "id" TEXT NOT NULL,
    "numero" TEXT NOT NULL,
    "unidade_id" TEXT,
    "regiao_id" TEXT NOT NULL,
    "registrado_por_id" TEXT NOT NULL,
    "data_coleta" DATE NOT NULL,
    "concorrente" TEXT NOT NULL,
    "cidade" TEXT,
    "descricao_produto" TEXT NOT NULL,
    "marca" TEXT,
    "preco_concorrente" DECIMAL(14,4) NOT NULL,
    "quantidade_referente" DECIMAL(12,4) NOT NULL DEFAULT 1,
    "tipos_evidencia" "TipoEvidenciaPreco"[],
    "status" "StatusPesquisaPreco" NOT NULL DEFAULT 'PENDENTE_VINCULO',
    "observacao" TEXT,
    "produto_id" TEXT,
    "preco_nosso" DECIMAL(14,4),
    "origem_preco_nosso" TEXT,
    "diferenca_percentual" DECIMAL(9,2),
    "vinculado_por_id" TEXT,
    "vinculado_em" TIMESTAMPTZ(3),
    "validado_por_id" TEXT,
    "validado_em" TIMESTAMPTZ(3),
    "motivo_rejeicao" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "deleted_at" TIMESTAMPTZ(3),

    CONSTRAINT "pesquisas_preco_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "regioes_comerciais_codigo_key" ON "regioes_comerciais"("codigo");

-- CreateIndex
CREATE INDEX "regioes_comerciais_supervisor_id_idx" ON "regioes_comerciais"("supervisor_id");

-- CreateIndex
CREATE UNIQUE INDEX "produtos_comerciais_codigo_key" ON "produtos_comerciais"("codigo");

-- CreateIndex
CREATE INDEX "produtos_comerciais_descricao_idx" ON "produtos_comerciais"("descricao");

-- CreateIndex
CREATE INDEX "precos_referencia_produto_id_competencia_idx" ON "precos_referencia"("produto_id", "competencia");

-- CreateIndex
CREATE INDEX "precos_referencia_regiao_id_competencia_idx" ON "precos_referencia"("regiao_id", "competencia");

-- CreateIndex
CREATE UNIQUE INDEX "pesquisas_preco_numero_key" ON "pesquisas_preco"("numero");

-- CreateIndex
CREATE INDEX "pesquisas_preco_regiao_id_status_idx" ON "pesquisas_preco"("regiao_id", "status");

-- CreateIndex
CREATE INDEX "pesquisas_preco_registrado_por_id_idx" ON "pesquisas_preco"("registrado_por_id");

-- CreateIndex
CREATE INDEX "pesquisas_preco_produto_id_idx" ON "pesquisas_preco"("produto_id");

-- CreateIndex
CREATE INDEX "pesquisas_preco_data_coleta_idx" ON "pesquisas_preco"("data_coleta");

-- AddForeignKey
ALTER TABLE "regioes_comerciais" ADD CONSTRAINT "regioes_comerciais_supervisor_id_fkey" FOREIGN KEY ("supervisor_id") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "precos_referencia" ADD CONSTRAINT "precos_referencia_produto_id_fkey" FOREIGN KEY ("produto_id") REFERENCES "produtos_comerciais"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "precos_referencia" ADD CONSTRAINT "precos_referencia_regiao_id_fkey" FOREIGN KEY ("regiao_id") REFERENCES "regioes_comerciais"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pesquisas_preco" ADD CONSTRAINT "pesquisas_preco_regiao_id_fkey" FOREIGN KEY ("regiao_id") REFERENCES "regioes_comerciais"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pesquisas_preco" ADD CONSTRAINT "pesquisas_preco_produto_id_fkey" FOREIGN KEY ("produto_id") REFERENCES "produtos_comerciais"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pesquisas_preco" ADD CONSTRAINT "pesquisas_preco_registrado_por_id_fkey" FOREIGN KEY ("registrado_por_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pesquisas_preco" ADD CONSTRAINT "pesquisas_preco_vinculado_por_id_fkey" FOREIGN KEY ("vinculado_por_id") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pesquisas_preco" ADD CONSTRAINT "pesquisas_preco_validado_por_id_fkey" FOREIGN KEY ("validado_por_id") REFERENCES "usuarios"("id") ON DELETE SET NULL ON UPDATE CASCADE;
