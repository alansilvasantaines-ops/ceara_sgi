-- AlterTable
ALTER TABLE "unidades" ADD COLUMN     "inativado_em" TIMESTAMPTZ(3),
ADD COLUMN     "inativado_por" TEXT,
ADD COLUMN     "motivo_inativacao" TEXT;
