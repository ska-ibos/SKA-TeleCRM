"use client";
import { useEffect, useState, type CSSProperties } from "react";
import { BellRing, Headset, Phone, UserCheck, Waypoints } from "lucide-react";

/**
 * Login artwork: a looping "live call" through the real Operations routing.
 * Each cycle plays one case: the phone rings, the signal reaches the IVR, a key is pressed,
 * and the call lands on the sticky agent, the CRM desk or a callback reminder.
 * With reduced motion it shows the first case, still.
 */
const CYCLE_MS = 5200;
const INTO_IVR = "M150 150 H200";
const OUTCOME_PATHS = ["M340 150 C368 150 362 58 388 58", "M340 150 H388", "M340 150 C368 150 362 242 388 242"];
const OUTCOME_Y = [30, 122, 214];

const CASES = [
  { caller: "Known client", number: "Called before", key: "6", keyLabel: "GST", outcome: 0, badge: "Answered", text: "A known client pressed 6 (GST) and reached the agent who helped them last time." },
  { caller: "New number", number: "Not in the CRM yet", key: "1", keyLabel: "CRM", outcome: 1, badge: "Ringing", text: "A new caller pressed 1 and the CRM desk is ringing." },
  { caller: "Client call", number: "Outside office hours", key: "—", keyLabel: "After hours", outcome: 2, badge: "Callback 10:00", text: "A client called after hours, so a callback is set for 10 AM tomorrow." },
] as const;

const OUTCOMES = [
  { title: "Sticky agent", sub: "Spoke to them recently", Icon: UserCheck },
  { title: "CRM desk", sub: "Fallback for every path", Icon: Headset },
  { title: "Callback reminder", sub: "So no call is lost", Icon: BellRing },
] as const;

const d = (s: number): CSSProperties => ({ animationDelay: `${s}s` });

export function RoutingDiagram() {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const t = window.setInterval(() => setN((x) => x + 1), CYCLE_MS);
    return () => window.clearInterval(t);
  }, []);
  const c = CASES[n % CASES.length];

  return (
    <div className="w-full max-w-[36rem]">
      <svg viewBox="0 0 540 300" preserveAspectRatio="xMinYMid meet" className="w-full overflow-visible" role="img"
        aria-label="An incoming call passes through the Operations IVR and reaches the sticky agent, the CRM desk, or a callback reminder.">
        <defs>
          <linearGradient id="rd-trail" x1="0" x2="1"><stop offset="0" stopColor="#e6c98a" stopOpacity="0.2" /><stop offset="1" stopColor="#e6c98a" /></linearGradient>
          <filter id="rd-glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="4" /></filter>
        </defs>

        {/* resting lines, with a slow flow so the diagram is never fully still */}
        {[INTO_IVR, ...OUTCOME_PATHS].map((p) => (
          <g key={p}>
            <path d={p} fill="none" stroke="rgb(255 255 255 / 0.14)" strokeWidth="1.5" />
            <path d={p} fill="none" stroke="rgb(255 255 255 / 0.22)" strokeWidth="1.5" strokeDasharray="2 8" className="rd-flow" />
          </g>
        ))}

        {/* static nodes */}
        <g>
          <rect x="6" y="114" width="144" height="72" rx="16" fill="rgb(255 255 255 / 0.07)" stroke="rgb(255 255 255 / 0.18)" />
          <circle cx="40" cy="150" r="17" fill="rgb(230 201 138 / 0.14)" />
          <rect x="200" y="106" width="140" height="88" rx="18" fill="#e6c98a" />
          <rect x="194" y="100" width="152" height="100" rx="22" fill="none" stroke="#e6c98a" strokeOpacity="0.35" strokeWidth="1.5" className="breathe" />
          <Waypoints x="212" y="118" width="18" height="18" color="#16453e" strokeWidth={2.2} />
          <text x="236" y="132" fontSize="13.5" fontWeight="700" fill="#0a211e">Operations IVR</text>
          <text x="212" y="152" fontSize="10.5" fill="#16453e">Keys 1–9 or extension</text>
          {OUTCOMES.map((o, i) => (
            <g key={o.title}>
              <rect x="388" y={OUTCOME_Y[i]} width="148" height="56" rx="14" fill="rgb(255 255 255 / 0.07)" stroke="rgb(255 255 255 / 0.18)" />
              <o.Icon x="399" y={OUTCOME_Y[i] + 19} width="17" height="17" color="#aed7ce" />
              <text x="422" y={OUTCOME_Y[i] + 25} fontSize="12" fontWeight="600" fill="#fff">{o.title}</text>
              <text x="422" y={OUTCOME_Y[i] + 41} fontSize="10" fill="#aed7ce">{o.sub}</text>
            </g>
          ))}
        </g>

        {/* one live call: re-mounted each cycle so every animation restarts */}
        <g key={n} className="rd-cycle">
          {/* caller rings */}
          <circle cx="40" cy="150" r="17" fill="none" stroke="#e6c98a" strokeWidth="1.5" className="rd-wave" />
          <circle cx="40" cy="150" r="17" fill="none" stroke="#e6c98a" strokeWidth="1.5" className="rd-wave" style={d(0.35)} />
          <g className="rd-shake"><Phone x="31" y="141" width="18" height="18" color="#e6c98a" strokeWidth={2.2} /></g>
          <text x="66" y="146" fontSize="12.5" fontWeight="600" fill="#fff" className="rd-fade">{c.caller}</text>
          <text x="66" y="163" fontSize="10" fill="#aed7ce" className="rd-fade" style={d(0.1)}>{c.number}</text>

          {/* caller → IVR */}
          <path d={INTO_IVR} pathLength={100} fill="none" stroke="url(#rd-trail)" strokeWidth="2.5" className="rd-trail" style={d(0.7)} />
          <path d={INTO_IVR} pathLength={100} fill="none" stroke="#fff3d6" strokeWidth="4" strokeLinecap="round" className="rd-comet" style={d(0.7)} />

          {/* key pressed */}
          <g className="rd-pop" style={d(1.3)}>
            <rect x="212" y="164" width={c.keyLabel.length > 4 ? 96 : 70} height="20" rx="10" fill="#16453e" />
            <text x="222" y="178" fontSize="10.5" fontWeight="700" fill="#e6c98a">{c.key === "—" ? "" : `Key ${c.key} · `}{c.keyLabel}</text>
          </g>
          <rect x="200" y="106" width="140" height="88" rx="18" fill="#fff" className="rd-flash" style={d(1.2)} />

          {/* IVR → outcome */}
          <path d={OUTCOME_PATHS[c.outcome]} pathLength={100} fill="none" stroke="#e6c98a" strokeWidth="2.5" className="rd-trail" style={d(1.9)} />
          <path d={OUTCOME_PATHS[c.outcome]} pathLength={100} fill="none" stroke="#fff3d6" strokeWidth="4" strokeLinecap="round" className="rd-comet" style={d(1.9)} />

          {/* outcome lights up; the others step back */}
          {OUTCOME_Y.map((y, i) => i === c.outcome ? (
            <g key={i}>
              <rect x="388" y={y} width="148" height="56" rx="14" fill="#e6c98a" fillOpacity="0.16" stroke="#e6c98a" strokeWidth="1.5" className="rd-lit" style={d(2.5)} />
              <rect x="388" y={y} width="148" height="56" rx="14" fill="none" stroke="#e6c98a" strokeWidth="3" filter="url(#rd-glow)" className="rd-lit" style={d(2.5)} />
              <g className="rd-pop" style={d(2.75)}>
                <rect x={536 - 10 - c.badge.length * 6.2} y={y - 11} width={c.badge.length * 6.2 + 16} height="20" rx="10" fill="#e6c98a" />
                <text x={536 - 2 - c.badge.length * 6.2} y={y + 3} fontSize="10.5" fontWeight="700" fill="#0a211e">{c.badge}</text>
              </g>
            </g>
          ) : <rect key={i} x="386" y={y - 2} width="152" height="60" rx="15" fill="#0b2420" className="rd-dim" style={d(2.4)} />)}
        </g>
      </svg>

      {/* what just happened, in words */}
      <div className="mt-3 flex min-h-11 items-start gap-2.5 text-sm text-brand-100/90" aria-live="polite">
        <span className="relative mt-1.5 flex h-2 w-2 shrink-0"><span className="ping-dot absolute inset-0 rounded-full bg-brass-300" /><span className="relative h-2 w-2 rounded-full bg-brass-300" /></span>
        <p key={n} className="rd-caption">{c.text}</p>
      </div>
      <div className="mt-2 flex gap-1.5" aria-hidden>
        {CASES.map((x, i) => <span key={x.caller} className={`h-1 rounded-full transition-all duration-500 ${i === n % CASES.length ? "w-6 bg-brass-300" : "w-1.5 bg-white/25"}`} />)}
      </div>
    </div>
  );
}
