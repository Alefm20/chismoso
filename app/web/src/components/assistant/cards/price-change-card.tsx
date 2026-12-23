import { ArrowDown, ArrowUp, Equal, Tag } from "lucide-react";
import { CONFIDENCE_LEVEL, cubaDay, priceText } from "@/components/app/market/market-utils";
import { ConfidenceBadge } from "@/components/ds/market/confidence-badge";
import { Badge } from "@/components/ui/badge";
import { formatDay } from "@/lib/fx/rates";
import { DataCard } from "./data-card";
import { priceMove, type PriceBlockPoint, type PriceChangeBlock } from "./market-blocks";

const percentFormat = new Intl.NumberFormat("es-CU", { maximumFractionDigits: 1 });
const MOVE = { up: { word: "Sube", Icon: ArrowUp }, down: { word: "Baja", Icon: ArrowDown }, same: { word: "Sin cambios", Icon: Equal } } as const;

function Move({ before, now }: { before: PriceBlockPoint | null; now: PriceBlockPoint }) {
  if (!before) return "Solo ha tenido este precio: aún no hay cambio.";
  const move = priceMove(before, now);
  if (move.direction === "currency") return "Cambió de moneda: los dos precios no se comparan directamente.";
  const { word, Icon } = MOVE[move.direction];
  const percent = move.percent === null || move.direction === "same" ? "" : move.percent < 0.1 ? " menos del 0.1 %" : ` un ${percentFormat.format(move.percent)} %`;
  return (
    <span className="inline-flex items-center gap-1">
      <Icon className="size-3.5" aria-hidden />
      {word}
      {percent}
    </span>
  );
}

/** El último cambio de precio de una oferta. Son precios que se ofrecen, no ventas. */
export function PriceChangeCard({ change: { offer, total, now, before } }: { change: PriceChangeBlock }) {
  return (
    <DataCard
      Icon={Tag}
      kind="Precio de una oferta"
      title={offer.title}
      badges={
        <>
          {!offer.available && <Badge variant="outline">Agotada o retirada</Badge>}
          {offer.confidence && <ConfidenceBadge level={CONFIDENCE_LEVEL[offer.confidence]} />}
        </>
      }
      facts={[
        ["Antes", before && `${priceText(before.amount, before.currency)}, desde el ${formatDay(cubaDay(before.date))}`],
        ["En USD", now.currency === "USD" ? null : now.amountUsd === null ? "Sin tasa" : priceText(now.amountUsd, "USD")],
        ["Competencia", offer.competitor],
        ["Canal", offer.channel],
        ["Vista por última vez", offer.lastSeenAt && formatDay(cubaDay(offer.lastSeenAt))],
        ["Precios guardados", String(total)],
      ]}
      link={{ href: `/offers?offer=${offer.id}`, label: "Ver la oferta y su historial", permission: "ofertas.ver" }}
    >
      <p className="mt-1.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className="text-base font-semibold tabular-nums">{priceText(now.amount, now.currency)}</span>
        <span className="text-xs text-muted-foreground">desde el {formatDay(cubaDay(now.date))}</span>
      </p>
      <p className="mt-0.5 text-xs">
        <Move before={before} now={now} />
      </p>
    </DataCard>
  );
}
