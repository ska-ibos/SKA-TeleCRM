import { PageHeader } from "@/components/common/ui";
import { StickyClientsPage } from "@/components/sticky/StickyClients";

export const metadata = { title: "Sticky Clients" };

/** Clients whose calls go to their sticky agent first (2026-12-02). Agents: their own; staff: everyone's. */
export default function StickyPage() {
  return (
    <>
      <PageHeader title="Sticky clients" subtitle="Who each client's calls go to first, per department" />
      <StickyClientsPage />
    </>
  );
}
