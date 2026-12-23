import { Store } from "lucide-react";
import { cubaDay, HEALTH_LABEL } from "@/components/app/market/market-utils";
import { SourceLink, webAddress } from "@/components/ds/market/source-link";
import { Badge } from "@/components/ui/badge";
import { formatDay } from "@/lib/fx/rates";
import { DataCard } from "./data-card";
import type { CompetitorBlock } from "./market-blocks";

const MAX_LIST = 6;
const list = (items: readonly string[]) => (items.length > MAX_LIST ? `${items.slice(0, MAX_LIST).join(", ")} y ${items.length - MAX_LIST} más` : items.join(", "));

export function CompetitorCard({ competitor: c }: { competitor: CompetitorBlock }) {
  return (
    <DataCard
      Icon={Store}
      kind="Competencia"
      title={c.name}
      badges={
        <>
          {c.archived && <Badge variant="outline">Archivada</Badge>}
          {c.health && <Badge variant={c.health === "ROTO" ? "destructive" : "outline"}>{HEALTH_LABEL[c.health]}</Badge>}
        </>
      }
      facts={[
        ["Web", c.website && <SourceLink name={webAddress(c.website)?.host ?? c.website} href={c.website} />],
        ["Provincia", c.province],
        ["Vende", list(c.sells)],
        ["Marcas", list(c.brands)],
        ["Ofertas", c.offers === null ? null : String(c.offers)],
        ["Última lectura", c.lastReadAt ? formatDay(cubaDay(c.lastReadAt)) : "Todavía no se ha leído"],
      ]}
      link={{ href: `/competitors/${c.id}`, label: "Ver la competencia", permission: "competidores.ver" }}
    />
  );
}
