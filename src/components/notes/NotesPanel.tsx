"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { apiFetch, useApi } from "@/hooks/useApi";
import { Avatar, Card, ConfirmButton, Empty, ErrorBox, Loading, Pagination, SearchInput, useToast } from "@/components/common/ui";
import { ListRow, MasterDetail, MasterList, useOpenItem } from "@/components/common/MasterDetail";
import { ClientPreview } from "@/components/clients/ClientList";
import { CallPreview } from "@/components/calls/CallList";
import { usePagination } from "@/hooks/usePagination";
import { useUser } from "@/components/layout/UserContext";
import { fmtDateTime } from "@/lib/utils/date";
import { formatPhone } from "@/lib/utils/phone";
import type { Note } from "@/types";

type Row = Note & { author_name: string; client_name: string | null; caller: string | null };

/** All notes, searchable (tab on Reminders & Notes): list on the left, the note and its client or call on the right. */
export function NotesPanel() {
  const { user } = useUser();
  const toast = useToast();
  const [q, setQ] = useState(""), [debounced, setDebounced] = useState("");
  useEffect(() => { const t = setTimeout(() => setDebounced(q.trim()), 300); return () => clearTimeout(t); }, [q]);
  const notes = useApi<Row[]>(`/api/notes${debounced ? `?q=${encodeURIComponent(debounced)}` : ""}`);
  const pg = usePagination(notes.data, { resetKey: debounced, pageSize: 20 });
  const [openId, setOpen] = useOpenItem();
  const opened = notes.data?.find((n) => n.id === openId) ?? null;
  const about = (n: Row) => n.client_name ?? `Unknown caller ${n.caller ? formatPhone(n.caller) : ""}`.trim();

  const list = (
    <Card>
      <SearchInput className="mb-4" placeholder="Search notes" maxLength={100} value={q} onChange={(e) => setQ(e.target.value)} />
      {notes.error ? <ErrorBox message={notes.error} onRetry={notes.reload} /> : notes.loading ? <Loading /> : !notes.data?.length ? <Empty title="No notes yet" hint="Notes are added on a call (also in the incoming-call pop-up) or on a client page." /> : (
        <>
          <MasterList key={`${pg.page}-${pg.pageSize}`}>
            {pg.rows.map((n, i) => (
              <ListRow key={n.id} selected={openId === n.id} onSelect={() => setOpen(n.id)} style={{ "--i": i } as React.CSSProperties} className="items-start">
                <Avatar name={n.author_name} size="sm" />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2 text-xs text-slate-500">
                    <b className="truncate font-semibold text-slate-800">{about(n)}</b>
                    <span className="ml-auto shrink-0">{fmtDateTime(n.created_at)}</span>
                  </span>
                  <span className="mt-1 line-clamp-2 text-sm leading-relaxed text-slate-700">{n.body}</span>
                  <span className="mt-0.5 block text-xs text-slate-500">by {n.author_name}</span>
                </span>
              </ListRow>
            ))}
          </MasterList>
          <Pagination p={pg} noun="notes" />
        </>
      )}
    </Card>
  );

  const detail = opened && (
    <div className="space-y-5">
      <div className="rounded-2xl border border-slate-100 bg-slate-50/60 p-4">
        <div className="flex items-start gap-3">
          <Avatar name={opened.author_name} />
          <div className="min-w-0 flex-1">
            <p className="text-sm"><b className="font-semibold">{opened.author_name}</b> <span className="text-slate-500">on {opened.client_id ? <Link className="link" href={`/clients/${opened.client_id}`}>{opened.client_name}</Link> : about(opened)} · {fmtDateTime(opened.created_at)}</span></p>
            {opened.call_id && <Link className="link text-xs" href={`/calls/${opened.call_id}`}>Open the call</Link>}
          </div>
          {(user.role === "admin" || opened.author_id === user.memberId) && (
            <ConfirmButton size="sm" variant="ghost" aria-label="Delete note" message="Delete this note?" onConfirm={async () => {
              try { await apiFetch(`/api/notes?id=${opened.id}`, { method: "DELETE" }); toast.success("Note deleted"); setOpen(null); notes.reload(); } catch (e) { toast.error((e as Error).message); }
            }}><Trash2 className="h-3 w-3" /></ConfirmButton>
          )}
        </div>
        <p className="mt-3 whitespace-pre-wrap text-[15px] leading-relaxed">{opened.body}</p>
      </div>
      {opened.client_id
        ? <section><p className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">Client</p><ClientPreview key={opened.client_id} id={opened.client_id} /></section>
        : opened.call_id && <section><p className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">Call</p><CallPreview key={opened.call_id} id={opened.call_id} /></section>}
    </div>
  );

  return (
    <MasterDetail open={!!openId} onClose={() => setOpen(null)} list={list}
      title={opened ? `Note on ${about(opened)}` : notes.loading ? "Loading…" : "Note not in this list"}
      fullHref={opened ? (opened.client_id ? `/clients/${opened.client_id}` : opened.call_id ? `/calls/${opened.call_id}` : undefined) : undefined}
      placeholder="Pick a note to read it in full, with its client or call"
      detail={detail || (!notes.loading && <Empty title="Not in this list" hint="This note is hidden by the search, or was deleted." />)} />
  );
}
