"use client";

import Link from "next/link";
import { ExternalLink, Loader2, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { AssistantCompanyCard } from "@/lib/api/assistant-types";
import { useAddCompany } from "../state/hooks";

export function CompanyCard({
  card,
  itemId,
  index,
}: {
  card: AssistantCompanyCard;
  itemId: string;
  index: number;
}) {
  const { pending, add } = useAddCompany(card, itemId, index);
  const place = [card.city, card.country].filter(Boolean).join(", ");

  return (
    <li className="rounded-lg border border-border p-3 text-sm">
      <p className="font-medium">{card.name}</p>
      {(place || card.industry) && (
        <p className="text-xs text-muted-foreground">
          {[card.industry, place].filter(Boolean).join(" · ")}
        </p>
      )}
      {card.reason && <p className="mt-1 text-xs">{card.reason}</p>}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {card.website && /^https?:\/\//i.test(card.website) && (
          <a
            href={card.website}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-xs text-primary underline-offset-4 hover:underline"
          >
            Web <ExternalLink className="size-3" aria-hidden />
          </a>
        )}
        {card.created ? (
          <Link
            href={`/companies?q=${encodeURIComponent(card.name)}`}
            className="ml-auto text-xs font-medium text-primary underline-offset-4 hover:underline"
          >
            Ver en Empresas
          </Link>
        ) : (
          <Button
            type="button"
            size="xs"
            className="ml-auto"
            onClick={add}
            disabled={pending}
          >
            {pending ? <Loader2 className="animate-spin" /> : <Plus />} Añadir a
            empresas
          </Button>
        )}
      </div>
    </li>
  );
}
