"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { PhoneCall, Star, UserSearch } from "lucide-react";
import { Card, ErrorBox, PageHeader, useToast } from "@/components/common/ui";
import { ClientForm } from "@/components/clients/ClientForm";
import { useUser } from "@/components/layout/UserContext";

const WHY = [
  { icon: UserSearch, title: "Caller identification", text: "When this number calls, the team sees the client record instead of an unknown caller." },
  { icon: Star, title: "Primary number", text: "The first number you add becomes the primary number for this client." },
  { icon: PhoneCall, title: "Smarter routing", text: "Sticky agents and missed-call callbacks follow the client across all their numbers." },
];

export default function NewClientPage() {
  const router = useRouter();
  const toast = useToast();
  const { can, user } = useUser();
  // ?phone= from an unknown caller's call page (read after mount: no search params on the server render)
  const [phone, setPhone] = useState<string | null>(null);
  useEffect(() => setPhone(new URLSearchParams(window.location.search).get("phone")?.slice(0, 20) ?? ""), []);
  // clients come from SKA OS: there is nothing to create here, go to the list (2026-12-01)
  const external = user.clientsManagedExternally;
  useEffect(() => { if (external) router.replace("/clients"); }, [external, router]);
  if (!can("clients:write")) return <ErrorBox message="You do not have permission to create clients." />;
  if (external) return null;
  return (
    <>
      <PageHeader title="New client" subtitle="Add a client and their phone numbers for caller identification" />
      <div className="grid items-start gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          {phone !== null && <ClientForm key={phone} defaultPhone={phone} onCancel={() => router.back()} onSaved={(c) => { toast.success(`Client "${c.name}" created`); router.push(`/clients/${c.id}`); }} />}
        </Card>
        <Card title="Why phone numbers matter">
          <ul className="stagger space-y-4">
            {WHY.map((w) => (
              <li key={w.title} className="flex gap-3">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-600"><w.icon className="h-4 w-4" /></span>
                <div>
                  <p className="text-sm font-semibold">{w.title}</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-slate-500">{w.text}</p>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );
}
