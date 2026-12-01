"use client";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, PhoneMissed, Phone, Search, Users, X } from "lucide-react";
import { Avatar, Loading, cx } from "../common/ui";
import { useApi } from "@/hooks/useApi";
import { formatPhone } from "@/lib/utils/phone";
import type { PhonePick } from "@/lib/services/phone-suggest.service";

type Tab = "missed" | "clients";

/**
 * "Phone to call back" (2026-12-01): type a number by hand, or click Choose to pick one from two
 * tabs, Missed calls and Clients, each with a search box. Picking a missed call also links the
 * reminder to that call (and its client). The panel opens inside the form, so the modal never
 * clips it; Esc closes it, arrow keys + Enter pick.
 */
export function PhonePicker({ value, onChange, picked, onPick, error, placeholder = "98765 43210" }: {
  value: string; onChange: (v: string) => void;
  picked: PhonePick | null; onPick: (p: PhonePick | null) => void;
  error?: string; placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>("missed");
  const [q, setQ] = useState(""), [sq, setSq] = useState("");
  const [active, setActive] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => { const t = setTimeout(() => setSq(q.trim()), 250); return () => clearTimeout(t); }, [q]);
  useEffect(() => { if (open) searchRef.current?.focus(); }, [open, tab]);
  useEffect(() => setActive(0), [tab, sq]);
  const list = useApi<PhonePick[]>(open ? `/api/phones?source=${tab}${sq ? `&q=${encodeURIComponent(sq)}` : ""}` : null);
  const rows = list.data ?? [];

  const choose = (p: PhonePick) => { onPick(p); onChange(p.phone); setOpen(false); setQ(""); };
  function onKey(e: React.KeyboardEvent) {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setOpen(false); }
    else if (e.key === "ArrowDown") { e.preventDefault(); setActive((i) => Math.min(i + 1, rows.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
    else if (e.key === "Enter" && rows[active]) { e.preventDefault(); choose(rows[active]); }
  }

  return (
    <div>
      <div className="flex gap-2">
        <div className="group relative min-w-0 flex-1">
          <Phone className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 transition-colors group-focus-within:text-brand-600" />
          <input className={cx("input pl-10", error && "input-error")} inputMode="tel" autoComplete="off" maxLength={40} placeholder={placeholder}
            aria-label="Phone to call back" value={value}
            onChange={(e) => { onChange(e.target.value); if (picked && e.target.value !== picked.phone) onPick(null); }} />
        </div>
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}
          className={cx("inline-flex shrink-0 items-center gap-1.5 rounded-xl border px-3 text-sm font-semibold transition",
            open ? "border-brand-300 bg-brand-50 text-brand-800" : "border-slate-200 bg-white text-slate-700 hover:border-brand-200 hover:bg-brand-50/50")}>
          Choose<ChevronDown className={cx("h-4 w-4 transition", open && "rotate-180")} />
        </button>
      </div>

      {picked && (
        <p className="mt-1.5 flex items-center gap-2 rounded-lg bg-brand-50/70 px-2.5 py-1.5 text-xs text-brand-900">
          {picked.call_id ? <PhoneMissed className="h-3.5 w-3.5 shrink-0" /> : <Users className="h-3.5 w-3.5 shrink-0" />}
          <span className="min-w-0 flex-1 truncate"><b>{picked.name}</b> · {picked.call_id ? `linked to the missed call (${picked.detail})` : picked.detail}</span>
          <button type="button" onClick={() => { onPick(null); onChange(""); }} aria-label="Clear" className="rounded p-0.5 hover:bg-brand-100"><X className="h-3.5 w-3.5" /></button>
        </p>
      )}

      {open && (
        <div className="pop-in mt-2 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-lift" onKeyDown={onKey}>
          <div className="flex border-b border-slate-100 p-1.5" role="tablist" aria-label="Pick from">
            {([["missed", "Missed calls", PhoneMissed], ["clients", "Clients", Users]] as const).map(([t, label, Icon]) => (
              <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)}
                className={cx("flex flex-1 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-sm font-semibold transition",
                  tab === t ? "bg-brand-600 text-white shadow-sm" : "text-slate-600 hover:bg-slate-100")}>
                <Icon className="h-4 w-4" />{label}
              </button>
            ))}
          </div>
          <div className="relative border-b border-slate-100 p-2">
            <Search className="pointer-events-none absolute left-5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input ref={searchRef} className="input pl-9" placeholder={tab === "missed" ? "Search caller name or number…" : "Search client name, company or number…"}
              value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" maxLength={50} />
          </div>
          <ul className="max-h-72 overflow-y-auto overscroll-contain p-1.5" role="listbox" aria-label={tab === "missed" ? "Missed calls" : "Clients"}>
            {list.loading && !list.data ? <li className="p-2"><Loading rows={3} /></li>
              : list.error ? <li className="px-3 py-6 text-center text-sm text-rose-600">{list.error}</li>
              : !rows.length ? <li className="px-3 py-6 text-center text-sm text-slate-500">{sq ? "Nothing matches your search." : tab === "missed" ? "No missed calls in the last 30 days." : "No clients with a phone number."}</li>
              : rows.map((p, i) => (
                <li key={`${p.phone}-${p.client_id ?? ""}-${p.call_id ?? ""}`} role="option" aria-selected={i === active}>
                  <button type="button" onMouseEnter={() => setActive(i)} onClick={() => choose(p)}
                    className={cx("flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition", i === active ? "bg-brand-50" : "hover:bg-slate-50")}>
                    <Avatar name={p.name} size="sm" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold text-slate-900">{p.name}</span>
                      <span className="block truncate text-xs text-slate-500">{p.detail}</span>
                    </span>
                    <span className="shrink-0 font-mono text-xs text-slate-600">{formatPhone(p.phone)}</span>
                  </button>
                </li>
              ))}
          </ul>
          <p className="border-t border-slate-100 bg-slate-50 px-3 py-2 text-[11px] text-slate-500">Not in the list? Close this and type the number in the box above.</p>
        </div>
      )}
    </div>
  );
}
