"""SKA TeleCRM orientation video: client IVR guide + team walkthrough.

Usage:  python3 docs/video/make_video.py <work_dir> <out.mp4>
Needs:  pip install edge-tts pillow ; ffmpeg on PATH.
Voice:  edge-tts en-IN-NeerjaNeural, rate -5%, one mp3 per scene (set HTTPS_PROXY if needed).
"""
import asyncio, os, subprocess, sys, io, json
from PIL import Image, ImageDraw, ImageFont

W, H, FPS = 1280, 720, 30
WORK, OUT = sys.argv[1], sys.argv[2]
os.makedirs(WORK, exist_ok=True)
F = "/usr/share/fonts/opentype/inter/"
def font(w, s): return ImageFont.truetype(f"{F}Inter-{w}.otf", s)
NAVY, TEAL, BRASS, PAPER, INK, MUTED, WHITE = (13, 38, 34), (31, 106, 93), (196, 154, 72), (247, 245, 240), (24, 32, 30), (95, 108, 104), (255, 255, 255)

# ------------------------------------------------------------------ scenes
# kind: title | list | keypad | flow | card ; "say" = voiceover
S = [
 dict(kind="title", tag="FOR OUR CLIENTS", h="When you call Single Key Advisory", sub="One number. The right person.",
      say="Single Key Advisory. Here's what happens when you call us."),
 dict(kind="list", tag="1 · WE KNOW YOU", h="A warm, personal welcome", items=[
      ("Namaste, Tapovan Impex ji!", "We recognise your registered number and greet you by name"),
      ("Calls are recorded", "For quality and for your records"),
      ("Always our office number", "You never need a staff member's personal mobile")],
      say="When you call our office number, our system recognises your registered number and greets you by name. Calls are recorded for quality, and you only ever deal with our office number."),
 dict(kind="keypad", tag="2 · THE MENU", h="Choose who you want to reach",
      say="Then choose who you want to reach. If you know your team member's extension, enter it and press hash, and you go straight to them. Press one for our CRM desk. Press two if we called you and you missed it. Or press three to nine for a department: FA 360, Internal Audit, MIS, GST, Income Tax, Accounting, or ROC."),
 dict(kind="card", tag="3 · THE SAME PERSON AGAIN", h="We remember who helped you", quote="“GST ke liye aapki pichhli baat Hiren se hui thi. Hiren se baat karne ke liye 1 dabaiye, nahi toh 2 dabaiye.”",
      note="Separate memory for each department · valid for 3 days · refreshed every conversation",
      say="Spoke to someone about GST in the last three days? We offer you the same person, by name. Press one to reach them, or two for our CRM desk. Each department remembers separately, so your conversation continues with the person who knows your matter."),
 dict(kind="flow", tag="4 · MISSED OUR CALL?", h="Press 2 to reach whoever called you",
      steps=[("We call you", "from our office number"), ("You miss it", "no problem"), ("You call back, press 2", "the same person rings")],
      say="Missed a call from us? Just call back and press two. You'll reach the team member who called you, not a stranger."),
 dict(kind="flow", tag="5 · NO CALL IS LOST", h="Busy, or after hours? We still reach you",
      steps=[("Your person is busy", "the CRM desk picks up"), ("Everyone is busy", "leave a voice message"), ("After office hours", "we call back next morning")],
      say="If your team member is busy, our CRM desk takes your call. If everyone is busy, or you call after office hours, leave a message, and we will call you back the next working morning."),
 dict(kind="title", tag="OFFICE HOURS · MON–SAT · 10 AM – 7 PM", h="One number. The right person.", sub="Single Key Advisory Pvt. Ltd.",
      say="Office hours are Monday to Saturday, ten A M to seven P M. Single Key Advisory. One number, the right person."),
 # ---------------- team walkthrough
 dict(kind="title", tag="FOR OUR TEAM", h="TeleCRM, page by page", sub="What happens where, and how routing learns",
      say="And now, for our team: here's what TeleCRM does, page by page."),
 dict(kind="list", tag="DASHBOARD · INCOMING QUEUE", h="See every live call", items=[
      ("Dashboard", "Today's calls, live calls, missed calls, team availability"),
      ("Incoming queue", "Calls in the menu, ringing or connected, plus pending callbacks"),
      ("Call pop-up", "Caller name, tags, latest notes, recent calls, sticky agent per department"),
      ("Availability", "Set yourself Available, Busy or Offline from the top bar")],
      say="The Dashboard shows today's calls, live calls, missed calls and who is available. The Incoming Queue lists every live call and pending callback. When a call rings for you, a pop-up shows the caller, their tags, latest notes, recent calls and their sticky agent in each department. Keep your status Available in the top bar, or calls skip you."),
 dict(kind="list", tag="CLIENTS · CALL HISTORY · NOTES", h="Everything about a client in one place", items=[
      ("Clients", "All SKA OS clients, phones, tags, reminders, full timeline"),
      ("Call client", "Exotel rings your mobile first, then the client sees our number"),
      ("Unknown caller", "Link the number to a client from the call page"),
      ("Notes", "Add notes on a client or a call; search all notes")],
      say="Clients come from SKA OS, with their numbers, tags, reminders and full call timeline. Use Call client to phone them: Exotel rings your mobile first, and the client sees our office number. This also makes press-two work. For an unknown caller, open the call and link the number to the right client. Add notes on every client and call."),
 dict(kind="flow", tag="TRANSFERS · STICKY LEARNING", h="How the system learns who handles whom",
      steps=[("New GST call", "goes to the CRM desk"), ("Desk transfers to Hiren", "on the phone, then records it"), ("Hiren is now sticky", "for that client, for 3 days")],
      say="For a new client, a department call first goes to the CRM desk. The desk transfers it to the right person on the phone, then records the transfer on the call page. That answered call makes the person the client's sticky agent for that department, for three days. Answered calls keep it fresh."),
 dict(kind="list", tag="REMINDERS", h="Nothing slips through", items=[
      ("Automatic callbacks", "Every missed, voicemail or after-hours call creates one"),
      ("Your reminders", "Create, assign, mark done; overdue shown in red"),
      ("Bell in the top bar", "Shows how many of your reminders are due"),
      ("WhatsApp", "Due reminders can be sent to your mobile")],
      say="Every missed call, voicemail and after-hours call creates a callback reminder automatically. Create your own reminders too, assign them, and mark them done. The bell shows what's due, and reminders can also reach you on WhatsApp."),
 dict(kind="list", tag="ADMIN · TEAM · DEPARTMENTS · SETTINGS", h="Set up once, adjust any time", items=[
      ("Team", "Add from SKA OS, mobile, role, departments; deactivate leavers"),
      ("Departments & Extensions", "Who answers keys 3 to 9; direct 2 to 6 digit extensions"),
      ("Settings", "Office hours, 3-day sticky rule, prompts, audit history"),
      ("Reports", "Answer rate, sticky-hit rate, missed calls, by agent and department")],
      say="Admins manage the Team page: add members from SKA OS with their mobile, role and departments, and deactivate anyone who leaves. Departments and Extensions decide who answers each key. Settings hold office hours, the three-day rule and every spoken prompt. Reports show answer rates, sticky hits and missed calls, by agent and department."),
 dict(kind="list", tag="CALL SIMULATOR · ACCESS", h="Practise safely, see only what you need", items=[
      ("Call Simulator", "Test any routing without a real phone call"),
      ("Simulated calls", "Clearly marked, never affect real routing or reports"),
      ("Access", "Agents: own calls; managers: their departments; admins: everything"),
      ("Recordings", "Only admins, the manager, or the person who handled the call")],
      say="The Call Simulator lets anyone practise routing without a real call. Simulated calls are clearly marked and never affect real routing or reports. Everyone can view clients; agents see their own call history, managers their departments, and recordings stay with the person who handled the call."),
 dict(kind="title", tag="SKA TELECRM", h="Right person. Every call.", sub="Questions? Ask your TeleCRM admin.",
      say="TeleCRM: the right person, on every call. Thank you."),
]

# ------------------------------------------------------------------ voice
async def tts():
    import edge_tts
    for i, s in enumerate(S):
        p = f"{WORK}/a{i:02d}.mp3"
        if not os.path.exists(p) or os.path.getsize(p) == 0:
            await edge_tts.Communicate(s["say"], "en-IN-NeerjaNeural", rate="-5%", proxy=os.environ.get("HTTPS_PROXY")).save(p)
asyncio.run(tts())
def dur(p): return float(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", p]).decode())

# ------------------------------------------------------------------ drawing
def ease(t): t = max(0.0, min(1.0, t)); return t * t * (3 - 2 * t)
def wrap(d, text, f, width):
    words, lines, cur = text.split(), [], ""
    for w in words:
        if d.textlength((cur + " " + w).strip(), font=f) <= width: cur = (cur + " " + w).strip()
        else: lines.append(cur); cur = w
    return lines + [cur]

def base(s):
    im = Image.new("RGB", (W, H), PAPER); d = ImageDraw.Draw(im)
    d.rectangle([0, 0, W, 6], fill=TEAL); d.rectangle([0, 6, 220, 9], fill=BRASS)
    d.text((64, H - 44), "Single Key Advisory Pvt. Ltd.  ·  TeleCRM", font=font("Medium", 15), fill=MUTED)
    return im, d

def layers(s):
    """Return (background, [(appear_time, draw_fn)]) for one scene."""
    k, L = s["kind"], []
    if k == "title":
        im = Image.new("RGB", (W, H), NAVY); d = ImageDraw.Draw(im)
        for x in range(0, W, 28):
            for y in range(0, H, 28): d.point((x, y), fill=(32, 62, 56))
        d.rectangle([0, H - 8, W, H], fill=BRASS)
        L.append((0.0, lambda d: d.text((W // 2, 250), s["tag"], font=font("SemiBold", 20), fill=BRASS, anchor="mm")))
        L.append((0.25, lambda d: d.text((W // 2, 330), s["h"], font=font("Bold", 56), fill=WHITE, anchor="mm")))
        L.append((0.6, lambda d: d.text((W // 2, 410), s["sub"], font=font("Regular", 26), fill=(190, 214, 207), anchor="mm")))
        return im, L
    im, d0 = base(s)
    L.append((0.0, lambda d: d.text((64, 52), s["tag"], font=font("SemiBold", 17), fill=TEAL)))
    L.append((0.15, lambda d: d.text((64, 80), s["h"], font=font("Bold", 42), fill=INK)))
    if k == "list":
        n = len(s["items"]); gap = 470 / n
        for i, (a, b) in enumerate(s["items"]):
            y = 170 + i * gap
            def f(d, y=y, a=a, b=b, i=i):
                d.rounded_rectangle([64, y, W - 64, y + gap - 18], 16, fill=WHITE, outline=(222, 226, 222))
                d.ellipse([88, y + (gap - 18) / 2 - 18, 124, y + (gap - 18) / 2 + 18], fill=TEAL)
                d.text((106, y + (gap - 18) / 2), str(i + 1), font=font("Bold", 18), fill=WHITE, anchor="mm")
                d.text((148, y + (gap - 18) / 2 - 14), a, font=font("SemiBold", 25), fill=INK, anchor="lm")
                d.text((148, y + (gap - 18) / 2 + 18), b, font=font("Regular", 19), fill=MUTED, anchor="lm")
            L.append((0.5 + i * 0.9, f))
    elif k == "keypad":
        keys = [("Ext + #", "Your team member, directly"), ("1", "CRM desk"), ("2", "Missed our call"), ("3", "FA 360"), ("4", "Internal Audit"),
                ("5", "MIS"), ("6", "GST"), ("7", "Income Tax"), ("8", "Accounting"), ("9", "ROC")]
        for i, (key, lab) in enumerate(keys):
            col, row = i % 2, i // 2; x, y = 64 + col * 586, 165 + row * 92
            def f(d, x=x, y=y, key=key, lab=lab, i=i):
                d.rounded_rectangle([x, y, x + 566, y + 76], 14, fill=WHITE, outline=(222, 226, 222))
                d.rounded_rectangle([x + 12, y + 12, x + 132, y + 64], 12, fill=NAVY if i else BRASS)
                d.text((x + 72, y + 38), key, font=font("Bold", 24 if len(key) < 3 else 19), fill=WHITE, anchor="mm")
                d.text((x + 152, y + 38), lab, font=font("SemiBold", 23), fill=INK, anchor="lm")
            L.append((0.6 + [0, 4.2, 5.6, 8.6, 9.6, 10.6, 11.4, 12.2, 13.2, 14.2][i] * s.get("_k", 1), f))
    elif k == "card":
        def f(d):
            d.rounded_rectangle([64, 180, W - 64, 470], 22, fill=NAVY)
            d.text((104, 214), "WHAT YOU HEAR", font=font("SemiBold", 16), fill=BRASS)
            for j, line in enumerate(wrap(d, s["quote"], font("Medium", 31), W - 220)):
                d.text((104, 258 + j * 46), line, font=font("Medium", 31), fill=WHITE)
        L.append((0.5, f))
        for j, (key, lab) in enumerate([("1", "Reach Hiren"), ("2", "CRM desk")]):
            def g(d, j=j, key=key, lab=lab):
                x = 64 + j * 300
                d.rounded_rectangle([x, 500, x + 280, 560], 14, fill=WHITE, outline=(222, 226, 222))
                d.rounded_rectangle([x + 10, 510, x + 60, 550], 10, fill=TEAL)
                d.text((x + 35, 530), key, font=font("Bold", 22), fill=WHITE, anchor="mm")
                d.text((x + 76, 530), lab, font=font("SemiBold", 22), fill=INK, anchor="lm")
            L.append((4.0 + j * 0.8, g))
        L.append((8.0, lambda d: d.text((64, 600), s["note"], font=font("Medium", 20), fill=TEAL)))
    elif k == "flow":
        n = len(s["steps"]); bw = (W - 128 - (n - 1) * 60) / n
        for i, (a, b) in enumerate(s["steps"]):
            x = 64 + i * (bw + 60)
            def f(d, x=x, a=a, b=b, i=i):
                d.rounded_rectangle([x, 230, x + bw, 470], 20, fill=WHITE, outline=(222, 226, 222))
                d.ellipse([x + bw / 2 - 34, 258, x + bw / 2 + 34, 326], fill=NAVY if i < n - 1 else TEAL)
                d.text((x + bw / 2, 292), str(i + 1), font=font("Bold", 30), fill=WHITE, anchor="mm")
                for j, line in enumerate(wrap(d, a, font("SemiBold", 25), bw - 40)):
                    d.text((x + bw / 2, 362 + j * 32), line, font=font("SemiBold", 25), fill=INK, anchor="mm")
                d.text((x + bw / 2, 432), b, font=font("Regular", 19), fill=MUTED, anchor="mm")
                if i: d.polygon([(x - 46, 340), (x - 16, 350), (x - 46, 360)], fill=BRASS)
            L.append((0.6 + i * s.get("_step", 2.2), f))
    return im, L

# ------------------------------------------------------------------ render
CRF = ["-c:v", "libx264", "-preset", "medium", "-tune", "stillimage", "-crf", "27", "-pix_fmt", "yuv420p", "-r", str(FPS), "-g", "60"]
parts, audio = [], []
for i, s in enumerate(S):
    a = f"{WORK}/a{i:02d}.mp3"; da = dur(a); T = round(da + 0.9, 2)
    s["_k"] = da / 16.5; s["_step"] = da / 3.4
    bg, L = layers(s)
    v = f"{WORK}/v{i:02d}.mp4"; parts.append(v)
    p = subprocess.Popen(["ffmpeg", "-y", "-v", "error", "-f", "image2pipe", "-framerate", str(FPS), "-c:v", "mjpeg", "-i", "-", *CRF, v], stdin=subprocess.PIPE)
    n, last = int(T * FPS), None
    fade_in, fade_out = 0.35, 0.35
    for fr in range(n):
        t = fr / FPS
        vis = tuple(j for j, (ap, _) in enumerate(L) if t >= ap)
        partial = [j for j, (ap, _) in enumerate(L) if ap <= t < ap + 0.4]
        edge = t < fade_in or t > T - fade_out
        if last is not None and not partial and not edge and vis == last[0]:
            p.stdin.write(last[1]); continue
        im = bg.copy()
        for j in vis:
            ap, fn = L[j]
            if j in partial:
                lay = bg.copy(); fn(ImageDraw.Draw(lay)); im = Image.blend(im, lay.copy(), 1.0) if False else Image.composite(lay, im, Image.new("L", (W, H), int(255 * ease((t - ap) / 0.4))))
            else: fn(ImageDraw.Draw(im))
        if edge:
            k = ease(t / fade_in) if t < fade_in else ease((T - t) / fade_out)
            im = Image.blend(Image.new("RGB", (W, H), NAVY if s["kind"] == "title" else PAPER), im, k)
        b = io.BytesIO(); im.save(b, "JPEG", quality=92); jb = b.getvalue()
        p.stdin.write(jb)
        last = (vis, jb) if not partial and not edge else None
    p.stdin.close(); p.wait()
    # audio padded to exactly the scene length (voice starts after 0.3 s)
    pa = f"{WORK}/p{i:02d}.wav"; audio.append(pa)
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", a, "-af", f"adelay=300|300,apad,atrim=0:{n / FPS}", "-ar", "44100", "-ac", "2", pa], check=True)
    print(f"scene {i + 1}/{len(S)}: {n / FPS:.1f}s", flush=True)

with open(f"{WORK}/v.txt", "w") as f: f.writelines(f"file '{x}'\n" for x in parts)
with open(f"{WORK}/a.txt", "w") as f: f.writelines(f"file '{x}'\n" for x in audio)
subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", f"{WORK}/v.txt", "-c", "copy", f"{WORK}/video.mp4"], check=True)
subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", f"{WORK}/a.txt", "-c:a", "aac", "-b:a", "96k", f"{WORK}/audio.m4a"], check=True)
subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", f"{WORK}/video.mp4", "-i", f"{WORK}/audio.m4a", "-c:v", "copy", "-c:a", "copy",
                "-map", "0:v", "-map", "1:a", "-shortest", "-movflags", "+faststart", OUT], check=True)
print(json.dumps({"out": OUT, "seconds": round(dur(OUT), 1), "mb": round(os.path.getsize(OUT) / 1e6, 2)}))
