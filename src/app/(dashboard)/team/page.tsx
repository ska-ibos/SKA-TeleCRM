import { Building2, Hash, Users } from "lucide-react";
import { PageHeader } from "@/components/common/ui";
import { UrlTabs } from "@/components/common/UrlTabs";
import { TeamManager } from "@/components/team/TeamManager";
import { DepartmentManager } from "@/components/departments/DepartmentManager";
import { ExtensionsPanel } from "@/components/team/ExtensionsPanel";

export const metadata = { title: "Team" };

/** People, the departments they answer for (IVR keys) and their extensions. Old /departments and /extensions redirect here. */
export default function TeamPage() {
  return (
    <>
      <PageHeader title="Team" subtitle="Members and their mobiles, departments (IVR keys) and extensions" />
      <UrlTabs tabs={[
        { id: "members", label: "Members", icon: <Users className="h-4 w-4" />, content: <TeamManager /> },
        { id: "departments", label: "Departments & IVR keys", icon: <Building2 className="h-4 w-4" />, content: <DepartmentManager /> },
        { id: "extensions", label: "Extensions", icon: <Hash className="h-4 w-4" />, content: <ExtensionsPanel /> },
      ]} />
    </>
  );
}
