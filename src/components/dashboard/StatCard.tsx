"use client";
import Link from "next/link";
import { ArrowUpRight, type LucideIcon } from "lucide-react";
import { AnimatedNumber, cx } from "../common/ui";

const accents = {
  indigo: { icon: "bg-brand-50 text-brand-600", wash: "text-brand-500", ping: "bg-brand-300" },
  green: { icon: "bg-emerald-50 text-emerald-700", wash: "text-emerald-500", ping: "bg-emerald-300" },
  amber: { icon: "bg-brass-100 text-brass-600", wash: "text-brass-500", ping: "bg-brass-300" },
  rose: { icon: "bg-rose-50 text-rose-600", wash: "text-rose-500", ping: "bg-rose-300" },
  sky: { icon: "bg-sky-50 text-sky-700", wash: "text-sky-500", ping: "bg-sky-300" },
};

/**
 * A number on the dashboard. `href` makes the whole card a link (with an arrow on hover);
 * `live` pulses the icon, e.g. while a call is in progress.
 */
export function StatCard({ label, value, suffix, hint, icon: Icon, accent = "indigo", href, live, compact }: {
  label: string; value: string | number; suffix?: string; hint?: string; icon: LucideIcon; accent?: keyof typeof accents; href?: string; live?: boolean;
  /** smaller card for the dashboard row (2026-12-01) */
  compact?: boolean;
}) {
  const a = accents[accent];
  const body = (
    <>
      <div className="min-w-0">
        <p className="flex items-center gap-1 text-[13px] font-medium text-slate-500">
          {label}
          {href && <ArrowUpRight className="h-3.5 w-3.5 -translate-x-1 opacity-0 transition duration-300 ease-soft group-hover:translate-x-0 group-hover:opacity-100" />}
        </p>
        <p className={cx("font-display font-medium leading-none tracking-tight text-slate-900", compact ? "mt-1 text-2xl" : "mt-1.5 text-[2rem]")}>
          {typeof value === "number" ? <AnimatedNumber value={value} suffix={suffix} /> : value}
        </p>
        {hint && <p className={cx("truncate text-xs text-slate-500", compact ? "mt-1" : "mt-2")}>{hint}</p>}
      </div>
      <span className={cx("relative grid shrink-0 place-items-center rounded-xl transition-transform duration-300 ease-soft group-hover:scale-110 group-hover:-rotate-6", compact ? "h-9 w-9" : "h-10 w-10", a.icon)}>
        {live && <span className={cx("ping-dot absolute inset-0 rounded-xl", a.ping)} />}
        <Icon className="relative h-5 w-5" />
      </span>
    </>
  );
  const cls = cx("card card-lift stat-wash group flex items-start justify-between gap-3", compact ? "px-4 py-3.5" : "p-5", a.wash);
  return href
    ? <Link href={href} className={cx(cls, "focus-visible:ring-4 focus-visible:ring-brand-100")}>{body}</Link>
    : <div className={cls}>{body}</div>;
}
