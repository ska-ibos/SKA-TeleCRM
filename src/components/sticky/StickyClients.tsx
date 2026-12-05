"use client";
import Link from "next/link";
import { useState } from "react";
import { Search, UserCheck } from "lucide-react";
import { useApi } from "@/hooks/useApi";
import { Avatar, Badge, Card, Empty, ErrorBox, Loading, Pagination, cx } from "../common/ui";
import { Select, type Option } from "../common/form";
import { Ext } from "../common/Ext";
import { QuickCallButton } from "../calls/OutboundDialog";
import { useUser } from "../layout/UserContext";
import { usePagination } from "@/hooks/usePagination";
import { formatPhone } from "@/lib/utils/phone";
import { fmtDateTime, timeAgo } from "@/lib/utils/date";
import type { StickyRow } from "@/lib/services/sticky-map.service";
import type { TeamMember } from "@/types";
import { deptLabel } from "@/lib/utils/dept-label";

const STAFF = ["admin", "manager", "crm_desk"];
const who = (r: StickyRow) => r.client_name ?? formatPhone(r.phone);

/** Client page: the client's sticky agent for each department (2026-12-02). */
export function ClientStickyCard({ clientId }: { clientId: string }) {
  const q = useApi<StickyRow[]>(`/api/sticky?client=${clientId}`);
  return (
    <Card title={<span className="flex items-center gap-2"><UserCheck className="h-4 w-4" />Sticky agents</span>}>
      {q.error ? <ErrorBox message={q.error} onRetry={q.reload} /> : !q.data ? <Loading rows={2} /> : !q.data.length
        ? <p className="text-sm text-slate-500">No sticky agent right now. The person who answers this client&apos;s call for a department becomes its sticky agent.</p>
        : (
          <ul className="space-y-2">
            {q.data.map((r) => (
              <li key={r.department_id} className="flex items-center gap-3 rounded-xl border border-slate-100 px-3 py-2.5 text-sm">
                <Avatar name={r.agent} size="sm" />
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-x-1.5 font-semibold">{r.agent}<Ext value={r.extension} /></p>
                  <p className="text-xs text-slate-500">spoke {timeAgo(r.answered_at)} · until {fmtDateTime(r.expires_at)}</p>
                </div>
                <Badge tone="indigo">{deptLabel({ ivr_key: r.ivr_key, name: r.department })}</Badge>
              </li>
            ))}
          </ul>
        )}
      {!!q.data?.length && <p className="mt-3 text-xs text-slate-500">When this client presses the department&apos;s key, they are offered their sticky agent first.</p>}
    </Card>
  );
}

/** Team pop-up: the clients this member is sticky agent for. */
export function MemberStickyClients({ memberId }: { memberId: string }) {
  const q = useApi<StickyRow[]>(`/api/sticky?member=${memberId}`);
  return (
    <section>
      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Sticky agent for {q.data ? `${new Set(q.data.map(who)).size} client${new Set(q.data.map(who)).size === 1 ? "" : "s"}` : "…"}</p>
      {q.error ? <ErrorBox message={q.error} onRetry={q.reload} /> : !q.data ? <Loading rows={2} /> : !q.data.length ? <p className="text-sm text-slate-500">Not sticky agent for any client right now.</p> : (
        <ul className="divide-y divide-slate-100 rounded-2xl border border-slate-100">
          {q.data.slice(0, 10).map((r) => (
            <li key={`${r.client_id ?? r.phone}-${r.department_id}`} className="flex items-center gap-3 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1 truncate">{r.client_id ? <Link className="link font-semibold" href={`/clients/${r.client_id}`}>{who(r)}</Link> : <b className="font-semibold">{who(r)}</b>}</span>
              <Badge tone="indigo">{deptLabel({ ivr_key: r.ivr_key, name: r.department })}</Badge>
              <span className="text-xs text-slate-500">until {fmtDateTime(r.expires_at)}</span>
            </li>
          ))}
        </ul>
      )}
      {(q.data?.length ?? 0) > 10 && <Link className="link mt-2 inline-block text-xs" href="/sticky">See all {q.data!.length} →</Link>}
    </section>
  );
}

/**
 * "Sticky clients" page (2026-12-02): an agent sees the clients they are sticky agent for;
 * admins, managers and the CRM desk can see everyone's and pick one person.
 */
export function StickyClientsPage() {
  const { user } = useUser();
  const staff = STAFF.includes(user.role);
  const [agent, setAgent] = useState(staff ? "" : "me");
  const [s, setS] = useState("");
  const team = useApi<TeamMember[]>(staff ? "/api/team" : null);
  const url = agent === "me" ? "/api/sticky?mine=1" : agent ? `/api/sticky?member=${agent}` : "/api/sticky?all=1";
  const q = useApi<StickyRow[]>(user.memberId || staff ? url : null, 60_000);
  const text = s.trim().toLowerCase();
  const rows = (q.data ?? []).filter((r) => !text || [r.client_name, r.phone, r.agent, r.department].some((v) => v?.toLowerCase().includes(text)));
  const pg = usePagination(rows, { pageSize: 20, resetKey: `${agent}-${text}` });
  const agents: Option[] = [
    { value: "", label: "Everyone" },
    ...(user.memberId ? [{ value: "me", label: "Me" }] : []),
    ...(team.data ?? []).filter((m) => m.is_active && m.id !== user.memberId).map((m) => ({ value: m.id, label: m.full_name })),
  ];
  const showAgent = agent !== "me" && !(agent && agent === user.memberId);

  if (!staff && !user.memberId) return <ErrorBox message="Your login is not linked to a team member, so you have no sticky clients. Ask an admin to link you on the Team page." />;
  return (
    <Card>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input className="input pl-9" placeholder="Search client, number, agent or department…" value={s} maxLength={50} onChange={(e) => setS(e.target.value)} aria-label="Search sticky clients" />
        </div>
        {staff && <div className="w-56"><Select value={agent} onChange={setAgent} options={agents} aria-label="Whose sticky clients" searchPlaceholder="Search team…" /></div>}
      </div>
      {q.error ? <ErrorBox message={q.error} onRetry={q.reload} /> : !q.data ? <Loading rows={5} /> : !rows.length ? (
        <Empty title={text ? "Nothing matches" : agent === "me" ? "You are not sticky agent for any client yet" : "No sticky clients"}
          hint="When you answer a client's call for one of your departments, you become their sticky agent for that department: their next call for it is offered to you first." />
      ) : (
        <>
          <div className="table-bleed">
            <table className="table">
              <thead><tr><th>Client</th><th>Department</th>{showAgent && <th>Sticky agent</th>}<th>Last spoke</th><th>Valid until</th><th /></tr></thead>
              <tbody>
                {pg.rows.map((r) => (
                  <tr key={`${r.client_id ?? r.phone}-${r.department_id}`}>
                    <td className="whitespace-nowrap">
                      {r.client_id ? <Link className="link font-semibold" href={`/clients/${r.client_id}`}>{who(r)}</Link> : <b className="font-semibold">{who(r)}</b>}
                      {r.client_name && <span className="block font-mono text-xs text-slate-500">{formatPhone(r.phone)}</span>}
                    </td>
                    <td className="whitespace-nowrap"><Badge tone="indigo">{deptLabel({ ivr_key: r.ivr_key, name: r.department })}</Badge></td>
                    {showAgent && <td className="whitespace-nowrap">{r.agent}<Ext value={r.extension} /></td>}
                    <td className="whitespace-nowrap text-slate-600"><Link className="link" href={`/calls/${r.call_id}`}>{timeAgo(r.answered_at)}</Link></td>
                    <td className={cx("whitespace-nowrap text-slate-600")}>{fmtDateTime(r.expires_at)}</td>
                    <td className="text-right"><QuickCallButton phone={r.phone} label="Call" /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination p={pg} noun="sticky clients" />
        </>
      )}
    </Card>
  );
}
