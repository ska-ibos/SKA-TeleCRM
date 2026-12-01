"use client";
import { Avatar, StatusDot } from "../common/ui";
import type { TeamMember } from "@/types";

export function AgentStatus({ team, compact }: { team: (TeamMember & { departments: { name: string }[] })[]; compact?: boolean }) {
  // available first, then busy, then offline (2026-12-01: compact list on the dashboard)
  const order = { available: 0, busy: 1, offline: 2 } as Record<string, number>;
  const rows = team.filter((m) => m.is_active).sort((a, b) => (order[a.status] ?? 3) - (order[b.status] ?? 3) || a.full_name.localeCompare(b.full_name));
  return (
    <ul className={compact ? "stagger -mr-2 max-h-80 space-y-1.5 overflow-y-auto overscroll-contain pr-2" : "stagger grid gap-2 sm:grid-cols-2 xl:grid-cols-3"}>
      {rows.map((m) => (
        <li key={m.id} className={compact ? "flex items-center gap-3 rounded-xl px-2 py-1.5 transition duration-200 hover:bg-brand-50/40" : "flex items-center gap-3 rounded-xl border border-slate-100 px-3 py-2.5 transition duration-200 hover:border-brand-200 hover:bg-brand-50/40"}>
          <Avatar name={m.full_name} size="sm">
            <StatusDot status={m.status} pulse className="absolute -bottom-0.5 -right-0.5 rounded-full ring-2 ring-white" />
          </Avatar>
          <div className="min-w-0">
            <p className="text-sm font-semibold">{m.full_name}{m.extension && <span className="ml-1.5 font-mono text-xs font-normal text-slate-500">#{m.extension}</span>}</p>
            <p className="truncate text-xs text-slate-500">{m.departments.map((d) => d.name).join(", ") || "—"}</p>
          </div>
        </li>
      ))}
    </ul>
  );
}
