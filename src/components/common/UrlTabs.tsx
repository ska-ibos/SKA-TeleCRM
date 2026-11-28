"use client";
import { Suspense, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { cx } from "./ui";
import { useUser } from "../layout/UserContext";
import type { Permission } from "@/lib/constants";
import { OPEN_PARAM } from "@/lib/utils/open-param";

/**
 * `icon` is an element (`<Bell className="h-4 w-4" />`), not a component: the pages that use
 * these tabs are server components, and a component function cannot be passed to a client
 * component ("Functions cannot be passed directly to Client Components").
 */
export type TabDef = { id: string; label: string; icon?: ReactNode; perm?: Permission; content: ReactNode };

/**
 * Tabs kept in the URL (?tab=<id>) so a tab can be linked to and survives a reload.
 * Tabs whose `perm` the user lacks are hidden; an unknown or hidden ?tab falls back to the first.
 */
export function UrlTabs(props: { tabs: TabDef[] }) {
  return <Suspense fallback={null}><TabsInner {...props} /></Suspense>;
}

function TabsInner({ tabs }: { tabs: TabDef[] }) {
  const { can } = useUser();
  const router = useRouter(), path = usePathname(), params = useSearchParams();
  const visible = tabs.filter((t) => !t.perm || can(t.perm));
  if (!visible.length) return null;
  const want = params.get("tab");
  const current = visible.find((t) => t.id === want) ?? visible[0];
  const select = (id: string) => {
    const next = new URLSearchParams(params.toString());
    next.delete(OPEN_PARAM); // the previewed item belongs to the tab it was picked on
    if (id === visible[0].id) next.delete("tab"); else next.set("tab", id);
    const qs = next.toString();
    router.replace(qs ? `${path}?${qs}` : path, { scroll: false });
  };
  return (
    <>
      {visible.length > 1 && (
        <div role="tablist" aria-label="Sections" className="mb-6 flex gap-1 overflow-x-auto border-b border-slate-200">
          {visible.map((t) => {
            const active = t.id === current.id;
            return (
              <button key={t.id} role="tab" type="button" aria-selected={active} onClick={() => select(t.id)}
                className={cx("-mb-px flex shrink-0 items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-semibold transition duration-200",
                  active ? "border-brand-600 text-brand-700" : "border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-800")}>
                {t.icon}{t.label}
              </button>
            );
          })}
        </div>
      )}
      <div role="tabpanel" key={current.id} className="fade-in">{current.content}</div>
    </>
  );
}
