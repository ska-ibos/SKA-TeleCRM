import { FlaskConical, SlidersHorizontal } from "lucide-react";
import { PageHeader } from "@/components/common/ui";
import { UrlTabs } from "@/components/common/UrlTabs";
import { SettingsPanel } from "@/components/settings/SettingsPanel";
import { CallSimulator } from "@/components/simulator/CallSimulator";

export const metadata = { title: "Settings" };

/** Routing, office hours, what callers hear, system status, audit; plus the call simulator for testing. Old /simulator redirects here. */
export default function SettingsPage() {
  return (
    <>
      <PageHeader title="Settings" subtitle="Office hours, routing, what callers hear, and testing" />
      <UrlTabs tabs={[
        { id: "routing", label: "Routing & call messages", icon: <SlidersHorizontal className="h-4 w-4" />, content: <SettingsPanel /> },
        { id: "simulator", label: "Call simulator", icon: <FlaskConical className="h-4 w-4" />, perm: "simulator:use", content: <CallSimulator /> },
      ]} />
    </>
  );
}
