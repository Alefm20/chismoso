import type { ReactNode } from "react";
import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { ArrowRight } from "lucide-react";
import { usePermissions, type Permission } from "@/components/ds/permissions/permissions";

export type Fact = [label: string, value: ReactNode];

/** Marco de una tarjeta de datos del chat: qué es, su nombre, unos pocos datos y el paso a su pantalla. */
export function DataCard({
  Icon,
  kind,
  badges,
  title,
  facts = [],
  link,
  children,
}: {
  Icon: LucideIcon;
  kind: string;
  badges?: ReactNode;
  title: string;
  /** Los que no tienen valor no salen. */
  facts?: readonly Fact[];
  link: { href: string; label: string; permission: Permission };
  children?: ReactNode;
}) {
  const { can } = usePermissions();
  const known = facts.filter(([, value]) => value !== null && value !== "" && value !== undefined);
  return (
    <li className="min-w-0 rounded-lg border border-border bg-background p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <Icon className="size-3.5" aria-hidden />
          {kind}
        </span>
        {badges && <span className="flex flex-wrap gap-1">{badges}</span>}
      </div>
      <p className="mt-1.5 line-clamp-3 font-medium break-words">{title}</p>
      {children}
      {known.length > 0 && (
        <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
          {known.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="break-words">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {can(link.permission) && (
        <Link href={link.href} className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-primary underline-offset-4 hover:underline">
          {link.label}
          <ArrowRight className="size-3" aria-hidden />
        </Link>
      )}
    </li>
  );
}
