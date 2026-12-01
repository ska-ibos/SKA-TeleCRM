import { Inbox, Send, Users } from "lucide-react";
import { PageHeader } from "@/components/common/ui";
import { UrlTabs } from "@/components/common/UrlTabs";
import { AssignedCallsPanel } from "@/components/calls/AssignedCallsPanel";
import { AssignNewCall } from "@/components/calls/AssignNewCall";

export const metadata = { title: "Assigned Calls" };

/** Calls handed to a colleague with a note (2026-11-30): to me, by me, and (staff) all. */
export default function AssignedCallsPage() {
  return (
    <>
      <PageHeader title="Assigned calls" subtitle="Calls a colleague handed to you, with their note, recording and transcript" actions={<AssignNewCall />} />
      <UrlTabs tabs={[
        { id: "to-me", label: "Assigned to me", icon: <Inbox className="h-4 w-4" />, content: <AssignedCallsPanel box="to_me" /> },
        { id: "by-me", label: "Assigned by me", icon: <Send className="h-4 w-4" />, content: <AssignedCallsPanel box="by_me" /> },
        { id: "all", label: "All", icon: <Users className="h-4 w-4" />, perm: "reports:read", content: <AssignedCallsPanel box="all" /> },
      ]} />
    </>
  );
}
