import { api, ok, readJson } from "@/lib/utils/response";
import { apiCtx } from "@/lib/api/context";
import { ivrMenuSchema } from "@/lib/validations";
import { getMenuIntro, getMenuOptions, menuText, saveMenu } from "@/lib/services/ivr-menu.service";
import { listDepartments } from "@/lib/services/team.service";
import { audit } from "@/lib/services/audit.service";
import { forgetRefCache } from "@/lib/data/supabase.store";
import { finishLater } from "@/lib/voice/voice.service";
import type { TeamMember } from "@/types";

/**
 * The IVR menu (IVR Menu page, 2026-12-05).
 * GET  -> the options, the start of the menu, the spoken text in both languages, departments, people
 * PUT  -> save (admins): options + start of the menu; the spoken menu is written and recorded
 */
export const GET = api(async () => {
  const { store } = await apiCtx();
  const [{ options, saved }, intro, departments, team] = await Promise.all([
    getMenuOptions(store), getMenuIntro(store), listDepartments(store), store.list<TeamMember>("team_members", { eq: { is_active: true }, order: { column: "full_name" } }),
  ]);
  return ok({
    options, saved, ...intro,
    preview: { en: menuText(intro.intro_en, options, "en"), hi: menuText(intro.intro_hi, options, "hi") },
    departments, members: team.map((m) => ({ id: m.id, full_name: m.full_name, extension: m.extension, has_phone: !!m.phone })),
  });
});

export const PUT = api(async (req) => {
  const { store, user } = await apiCtx("settings:write");
  const input = ivrMenuSchema.parse(await readJson(req));
  const r = await saveMenu(store, input);
  if (store.capabilities.mode === "supabase") forgetRefCache();
  await audit(store, user.memberId, "update", "ivr_menu", null, input);
  // record the new menu in the natural voice in the background (the next call may still use Exotel's voice)
  finishLater(import("@/lib/voice/voice-warm").then(({ warmVoice }) => warmVoice(store, { limit: 40 })));
  return ok(r);
}, { limit: 30 });
