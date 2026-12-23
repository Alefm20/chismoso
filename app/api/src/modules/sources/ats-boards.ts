import type { PrismaService } from '../../core/prisma/prisma.service.js';
import { configureAtsConnector, type AtsBoard, type AtsCompanyBoards } from './connectors/ats.js';

// Empresas con tablero ATS detectado que siguen siendo objetivo (algún
// CompanyTarget no descartado): de ahí salen sus vacantes oficiales.
export async function listAtsCompanyBoards(prisma: PrismaService): Promise<AtsCompanyBoards[]> {
  const companies = await prisma.company.findMany({
    where: { atsBoards: { not: { equals: null } }, targets: { some: { status: { not: 'DISCARDED' } } } },
    select: { name: true, atsBoards: true },
  });
  return companies
    .map((c) => ({ companyName: c.name, boards: (Array.isArray(c.atsBoards) ? c.atsBoards : []) as unknown as AtsBoard[] }))
    .filter((c) => c.boards.length > 0);
}

export function registerAtsBoardsProvider(prisma: PrismaService) {
  configureAtsConnector(() => listAtsCompanyBoards(prisma));
}
