import { PageHeader } from "@/components/common/ui";
import { SettingsPanel } from "@/components/settings/SettingsPanel";

export const metadata = { title: "Settings" };

/**
 * Routing, office hours, what callers hear, system status, audit.
 * The call simulator was removed on 2026-11-28 (real calls run on Exotel); old /simulator
 * and ?tab=simulator links land here.
 */
export default function SettingsPage() {
  return (
    <>
      <PageHeader title="Settings" subtitle="Office hours, routing and what callers hear" />
      <SettingsPanel />
    </>
  );
}
