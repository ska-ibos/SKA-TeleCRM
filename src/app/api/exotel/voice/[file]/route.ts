import { CLIP_FILE, voiceFile } from "@/lib/voice/voice.service";

/**
 * The natural-voice audio of one IVR prompt (2026-12-02): `<clip>-<clip>….wav`, the clips joined
 * (see lib/voice/voice.service.ts). Public like the hold tone: Exotel fetches it without our
 * token. Names are 80-bit hashes of the words, so they can't be guessed; the content of a name
 * never changes, so Exotel and browsers may cache it for good.
 */
type Ctx = { params: Promise<{ file: string }> };

async function serve(ctx: Ctx, head: boolean) {
  const { file } = await ctx.params;
  if (!CLIP_FILE.test(file)) return new Response("Not found", { status: 404 });
  try {
    const wav = await voiceFile(file);
    if (!wav) return new Response("Not found", { status: 404 });
    // Vercel's CDN keeps a copy too (2026-12-04): Exotel's later fetches never wait on the shared database
    const headers = { "content-type": "audio/wav", "content-length": String(wav.length), "cache-control": "public, max-age=31536000, immutable", "cdn-cache-control": "public, max-age=31536000, immutable", "accept-ranges": "none" };
    return new Response(head ? null : new Uint8Array(wav), { headers });
  } catch (e) {
    console.error("[voice] serving", file, (e as Error).message);
    return new Response("Unavailable", { status: 503 });
  }
}

export const GET = (_req: Request, ctx: Ctx) => serve(ctx, false);
export const HEAD = (_req: Request, ctx: Ctx) => serve(ctx, true);
