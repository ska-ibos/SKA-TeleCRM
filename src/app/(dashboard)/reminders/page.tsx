import { Bell, StickyNote } from "lucide-react";
import { PageHeader } from "@/components/common/ui";
import { UrlTabs } from "@/components/common/UrlTabs";
import { RemindersPanel } from "@/components/reminders/RemindersPanel";
import { NotesPanel } from "@/components/notes/NotesPanel";

export const metadata = { title: "Reminders & Notes" };

/** Follow-ups in one place: reminders (incl. missed-call / after-hours callbacks) and all notes. Old /notes redirects here. */
export default function RemindersAndNotesPage() {
  return (
    <>
      <PageHeader title="Reminders & Notes" subtitle="Callbacks, follow-ups and everything written about clients and calls" />
      <UrlTabs tabs={[
        { id: "reminders", label: "Reminders", icon: <Bell className="h-4 w-4" />, content: <RemindersPanel /> },
        { id: "notes", label: "Notes", icon: <StickyNote className="h-4 w-4" />, content: <NotesPanel /> },
      ]} />
    </>
  );
}
