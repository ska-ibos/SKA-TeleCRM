import { IvrMenuEditor } from "@/components/ivr/IvrMenuEditor";

export const metadata = { title: "IVR Menu" };

/** The phone menu, set from the UI (2026-12-05): keys, what they do, what callers hear, departments. */
export default function IvrMenuPage() {
  return <IvrMenuEditor />;
}
