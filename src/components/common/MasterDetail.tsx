"use client";
import Link from "next/link";
import { useCallback, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, ExternalLink, MousePointerClick, X } from "lucide-react";
import { cx } from "./ui";
import { OPEN_PARAM, parseOpenId, withOpenId } from "@/lib/utils/open-param";

/** Selected item of a list page, kept in the URL (`?open=<uuid>`). Other params (tab, …) are kept. */
export function useOpenItem(): [string | null, (id: string | null) => void] {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const open = parseOpenId(params.get(OPEN_PARAM));
  const setOpen = useCallback((id: string | null) => {
    router.replace(`${pathname}${withOpenId(params.toString(), id)}`, { scroll: false });
  }, [router, pathname, params]);
  return [open, setOpen];
}

/**
 * List on the left, preview of the selected item on the right (like an inbox).
 * Wide screens: both side by side, the preview sticks under the header and scrolls on its own.
 * Narrow screens: the preview replaces the list, with a back button.
 */
export function MasterDetail({ list, detail, open, onClose, fullHref, title, placeholder = "Select an item to see it here" }: {
  list: ReactNode; detail: ReactNode; open: boolean; onClose: () => void;
  /** Link to the item's own page, shown in the preview's top bar. */
  fullHref?: string; title?: ReactNode; placeholder?: string;
}) {
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(19rem,25rem)_minmax(0,1fr)]">
      <div className={cx("min-w-0", open && "hidden lg:block")}>{list}</div>
      <aside className={cx("min-w-0 lg:sticky lg:top-20 lg:max-h-[calc(100vh-6rem)] lg:self-start", !open && "hidden lg:block")} aria-label="Preview">
        {open ? (
          <div key={fullHref} className="preview-in card flex max-h-[inherit] flex-col overflow-hidden p-0">
            <div className="flex items-center gap-2 border-b border-slate-100 px-4 py-2.5">
              <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 lg:hidden" aria-label="Back to list"><ArrowLeft className="h-4 w-4" /></button>
              <div className="min-w-0 flex-1 truncate text-sm font-semibold">{title}</div>
              {fullHref && <Link href={fullHref} className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-brand-700 transition hover:bg-brand-50"><ExternalLink className="h-3.5 w-3.5" />Open full page</Link>}
              <button type="button" onClick={onClose} className="hidden rounded-lg p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 lg:block" aria-label="Close preview"><X className="h-4 w-4" /></button>
            </div>
            <div className="@container min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">{detail}</div>
          </div>
        ) : (
          <div className="card fade-in flex min-h-80 flex-col p-8 items-center justify-center gap-3 border-dashed text-center text-sm text-slate-500">
            <span className="grid h-12 w-12 place-items-center rounded-2xl bg-brand-50 text-brand-500"><MousePointerClick className="h-5 w-5" /></span>
            {placeholder}
          </div>
        )}
      </aside>
    </div>
  );
}

/** One row of a master list: a button that selects the item. Arrow keys move between rows. */
/** `trailing`: a button beside the row (not inside it), e.g. "Call now" (2026-12-02). */
export function ListRow({ selected, onSelect, children, className, style, trailing }: {
  selected: boolean; onSelect: () => void; children: ReactNode; className?: string; style?: React.CSSProperties; trailing?: ReactNode;
}) {
  const onKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const rows = Array.from(e.currentTarget.closest("[data-master-list]")?.querySelectorAll<HTMLButtonElement>("[data-list-row]") ?? []);
    const next = rows[rows.indexOf(e.currentTarget) + (e.key === "ArrowDown" ? 1 : -1)];
    if (next) { next.focus(); next.click(); }
  };
  return (
    <li style={style} className={cx("row-enter", !!trailing && "relative")}>
      <button type="button" data-list-row aria-current={selected || undefined} onClick={onSelect} onKeyDown={onKeyDown}
        className={cx("group relative flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition duration-200",
          selected ? "border-brand-300 bg-brand-50/80 shadow-sm ring-1 ring-brand-300" : "border-transparent hover:border-slate-200 hover:bg-slate-50", className)}>
        {selected && <span className="absolute inset-y-2 left-0 w-1 rounded-full bg-brand-500" />}
        {children}
        {trailing && <span className="w-24 shrink-0" aria-hidden />}
      </button>
      {trailing && <div className="absolute right-3 top-1/2 -translate-y-1/2">{trailing}</div>}
    </li>
  );
}

/** The `<ul>` around ListRows (needed for arrow-key moves). */
export function MasterList({ children, className }: { children: ReactNode; className?: string }) {
  return <ul data-master-list className={cx("space-y-1", className)}>{children}</ul>;
}
