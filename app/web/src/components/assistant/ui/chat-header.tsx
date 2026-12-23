// Cabecera del chat: título, subtítulo y los botones que ponga quien la use.
export function ChatHeader({ title, titleId, subtitle, icon, children }: {
  title: string;
  titleId?: string;
  subtitle?: string | null;
  icon?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-2 border-b border-border px-3 py-2">
      {icon}
      <div className="min-w-0 flex-1">
        <h2 id={titleId} className="truncate text-sm font-semibold">{title}</h2>
        {subtitle && <p className="truncate text-[11px] text-muted-foreground">{subtitle}</p>}
      </div>
      {children}
    </div>
  );
}
