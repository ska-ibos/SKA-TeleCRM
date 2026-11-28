"use client";
import { Avatar, Badge, Empty, ErrorBox, Loading, Pagination, statusTone } from "../common/ui";
import { ListRow, MasterList } from "../common/MasterDetail";
import { usePagination } from "@/hooks/usePagination";
import { useApi } from "@/hooks/useApi";
import { formatPhone } from "@/lib/utils/phone";
import { ClientDetails } from "./ClientDetails";
import type { ClientRow } from "./ClientTable";
import type { getClientDetail } from "@/lib/services/client.service";

const clientTone = (s: string) => statusTone(s === "active" ? "answered" : s === "prospect" ? "pending" : "offline");

/** Compact client list for the split view. `resetKey`: current search/filter (back to page 1). */
export function ClientList({ rows, resetKey, openId, onOpen }: { rows: ClientRow[]; resetKey?: string; openId: string | null; onOpen: (id: string) => void }) {
  const pg = usePagination(rows, { resetKey });
  if (!rows.length) return <Empty title="No clients found" hint="Try a different search, or add a new client." />;
  return (
    <>
      <MasterList key={`${pg.page}-${pg.pageSize}`}>
        {pg.rows.map((c, i) => (
          <ListRow key={c.id} selected={openId === c.id} onSelect={() => onOpen(c.id)} style={{ "--i": i } as React.CSSProperties}>
            <Avatar name={c.name} size="sm" className="transition-transform duration-200 ease-soft group-hover:scale-110" />
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2">
                <span className="truncate font-semibold text-slate-900">{c.name}</span>
                <Badge tone={clientTone(c.status)} className="ml-auto">{c.status}</Badge>
              </span>
              <span className="mt-0.5 flex items-center gap-2 text-xs text-slate-500">
                <span className="truncate">{c.company ?? c.email ?? "—"}</span>
                <span className="ml-auto shrink-0 font-mono">{formatPhone(c.phones[0]?.phone)}</span>
              </span>
              {c.tags.length > 0 && <span className="mt-1 flex flex-wrap gap-1">{c.tags.slice(0, 3).map((t) => <span key={t.id} className="rounded-full px-1.5 py-px text-[10px] font-medium text-white" style={{ background: t.color }}>{t.name}</span>)}{c.tags.length > 3 && <span className="text-[10px] text-slate-500">+{c.tags.length - 3}</span>}</span>}
            </span>
          </ListRow>
        ))}
      </MasterList>
      <Pagination p={pg} noun="clients" />
    </>
  );
}

/** Client shown in the preview pane (same content as the client's own page). */
export function ClientPreview({ id }: { id: string }) {
  const q = useApi<Awaited<ReturnType<typeof getClientDetail>>>(`/api/clients?id=${id}`);
  if (q.error) return <ErrorBox message={q.error} onRetry={q.reload} />;
  if (!q.data) return <Loading rows={5} />;
  const c = q.data.client;
  return (
    <div className="space-y-5">
      <div className="flex items-center gap-4">
        <Avatar name={c.name} size="lg" />
        <div className="min-w-0">
          <h2 className="truncate font-display text-2xl font-medium leading-tight">{c.name}</h2>
          <p className="text-sm text-slate-500">{[c.company, formatPhone(q.data.phones[0]?.phone)].filter(Boolean).join(" · ")}</p>
        </div>
      </div>
      <ClientDetails d={q.data} reload={q.reload} />
    </div>
  );
}
