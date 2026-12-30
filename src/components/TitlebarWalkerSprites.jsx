import React from 'react';

export function StudioBotSvg({ paused }) {
  return (
    <svg viewBox="0 0 64 64" className="w-full h-full drop-shadow-[0_4px_10px_rgba(100,210,255,0.42)]" aria-hidden="true">
      <defs>
        <linearGradient id="odBotBody" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#8ce3ff" />
          <stop offset="55%" stopColor="#0A84FF" />
          <stop offset="100%" stopColor="#1b3a8a" />
        </linearGradient>
        <linearGradient id="odBotHead" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#f5fbff" />
          <stop offset="100%" stopColor="#a9d4ff" />
        </linearGradient>
        <linearGradient id="odBotVisor" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#0f172a" />
          <stop offset="100%" stopColor="#1e293b" />
        </linearGradient>
      </defs>
      <g className={paused ? '' : 'od-bot-antenna'}>
        <line x1="32" y1="11" x2="32" y2="4" stroke="#64D2FF" strokeWidth="2.4" strokeLinecap="round" />
        <circle cx="32" cy="4" r="2.8" fill="#FFD60A" />
      </g>
      <g className={paused ? '' : 'od-bot-leg-back'}>
        <rect x="24" y="45" width="6.5" height="12" rx="3.2" fill="#1d4ed8" />
        <rect x="23" y="53" width="9.5" height="4.8" rx="2.4" fill="#64D2FF" />
      </g>
      <g className={paused ? '' : 'od-bot-arm-back'}>
        <rect x="16" y="31" width="6" height="13" rx="3" fill="#38bdf8" />
      </g>
      <rect x="21" y="29" width="22" height="18" rx="7" fill="url(#odBotBody)" stroke="#e0f2fe" strokeWidth="1.2" />
      <polygon points="30,34.5 30,41.5 36.5,38" fill="#FFD60A" />
      <g className={paused ? '' : 'od-bot-leg-front'}>
        <rect x="33.5" y="45" width="6.5" height="12" rx="3.2" fill="#2563eb" />
        <rect x="33" y="53" width="9.5" height="4.8" rx="2.4" fill="#e0f2fe" />
      </g>
      <rect x="15" y="10" width="34" height="22" rx="9" fill="url(#odBotHead)" stroke="#ffffff" strokeWidth="1.3" />
      <rect x="11.5" y="16" width="4.5" height="10" rx="2.2" fill="#FF9F0A" />
      <rect x="48" y="16" width="4.5" height="10" rx="2.2" fill="#FF9F0A" />
      <rect x="20" y="14.5" width="24" height="13" rx="5.5" fill="url(#odBotVisor)" />
      <g className={paused ? '' : 'od-bot-eyes'}>
        <circle cx="28" cy="21" r="2.7" fill="#64D2FF" />
        <circle cx="38" cy="21" r="2.7" fill="#64D2FF" />
        <circle cx="28.8" cy="20.1" r="0.9" fill="#ffffff" />
        <circle cx="38.8" cy="20.1" r="0.9" fill="#ffffff" />
      </g>
      <path d="M30.5 24.4 Q33 26.2 35.5 24.4" stroke="#30D158" strokeWidth="1.4" strokeLinecap="round" fill="none" />
      <g className={paused ? '' : 'od-bot-arm-front'}>
        <rect x="42" y="31" width="6" height="13" rx="3" fill="#7dd3fc" />
        <circle cx="45" cy="44" r="2.2" fill="#FFD60A" />
      </g>
    </svg>
  );
}

export function CatMouseChaseSvg({ paused }) {
  return (
    <svg viewBox="0 0 100 64" className="w-full h-full drop-shadow-[0_4px_10px_rgba(148,163,184,0.38)]" aria-hidden="true">
      {/* Blue-gray cartoon cat chasing on left */}
      <g>
        {/* Wagging tail */}
        <path
          d="M18 42 Q6 36 9 25"
          fill="none"
          stroke="#64748b"
          strokeWidth="4"
          strokeLinecap="round"
          className={paused ? '' : 'od-bot-tail'}
        />
        {/* Back leg */}
        <g className={paused ? '' : 'od-bot-leg-back'}>
          <rect x="20" y="45" width="7" height="12" rx="3.4" fill="#475569" />
          <ellipse cx="25.5" cy="57" rx="5.5" ry="3.2" fill="#f1f5f9" />
        </g>
        {/* Torso */}
        <ellipse cx="31" cy="40" rx="14" ry="11" fill="#64748b" />
        <ellipse cx="35" cy="41.5" rx="8.5" ry="7.5" fill="#e2e8f0" />
        {/* Front leg */}
        <g className={paused ? '' : 'od-bot-leg-front'}>
          <rect x="33" y="45" width="7" height="12" rx="3.4" fill="#64748b" />
          <ellipse cx="38.5" cy="57" rx="5.5" ry="3.2" fill="#ffffff" />
        </g>
        {/* Reaching arm */}
        <g className={paused ? '' : 'od-bot-arm-front'}>
          <path d="M40 34 L53 31" stroke="#64748b" strokeWidth="5.5" strokeLinecap="round" />
          <circle cx="53.5" cy="31" r="3.4" fill="#f8fafc" />
        </g>
        {/* Cat Head */}
        <polygon points="21,21 25,8 32,18" fill="#64748b" />
        <polygon points="23.5,19 26,12 29.5,17.5" fill="#fbcfe8" />
        <polygon points="34,18 41,8 44,21" fill="#64748b" />
        <polygon points="36.2,17.5 40,12 42,19" fill="#fbcfe8" />
        <ellipse cx="33" cy="24" rx="13.5" ry="11.5" fill="#64748b" />
        <ellipse cx="37.5" cy="27.5" rx="8" ry="6" fill="#f1f5f9" />
        {/* Eyes */}
        <g className={paused ? '' : 'od-bot-eyes'}>
          <ellipse cx="32.5" cy="21" rx="3.2" ry="4" fill="#fef08a" stroke="#1e293b" strokeWidth="0.9" />
          <ellipse cx="40.5" cy="21" rx="3" ry="3.8" fill="#fef08a" stroke="#1e293b" strokeWidth="0.9" />
          <circle cx="33.5" cy="21.5" r="1.4" fill="#0f172a" />
          <circle cx="41.5" cy="21.5" r="1.4" fill="#0f172a" />
        </g>
        {/* Nose & whiskers */}
        <ellipse cx="40" cy="26.2" rx="2.3" ry="1.6" fill="#1e293b" />
        <path d="M43 26.8 L49 25.2 M43 28.4 L49.5 29" stroke="#cbd5e1" strokeWidth="0.9" strokeLinecap="round" />
      </g>

      {/* Tiny cheerful brown mouse running in front */}
      <g transform="translate(65, 19)">
        <path
          d="M12 28 Q2 28 3 19"
          fill="none"
          stroke="#f9a8d4"
          strokeWidth="2.1"
          strokeLinecap="round"
          className={paused ? '' : 'od-bot-tail'}
        />
        {/* Mouse legs */}
        <g className={paused ? '' : 'od-bot-leg-back'}>
          <rect x="13" y="30" width="4.2" height="8" rx="2" fill="#92400e" />
        </g>
        <g className={paused ? '' : 'od-bot-leg-front'}>
          <rect x="19" y="30" width="4.2" height="8" rx="2" fill="#b45309" />
        </g>
        {/* Body */}
        <ellipse cx="18" cy="26" rx="8.5" ry="7.2" fill="#b45309" />
        <ellipse cx="20.5" cy="27.2" rx="4.8" ry="4.5" fill="#fde68a" />
        {/* Big round ears */}
        <circle cx="15" cy="11" r="5.6" fill="#b45309" />
        <circle cx="15.3" cy="11.3" r="3.2" fill="#fbcfe8" />
        <circle cx="23.5" cy="10.5" r="5.3" fill="#b45309" />
        <circle cx="23.5" cy="10.8" r="3" fill="#fbcfe8" />
        {/* Head */}
        <ellipse cx="21" cy="17.5" rx="7.5" ry="6.2" fill="#c2641a" />
        <ellipse cx="24" cy="19.3" rx="4.2" ry="3.4" fill="#fde68a" />
        <g className={paused ? '' : 'od-bot-eyes'}>
          <circle cx="23" cy="15.8" r="1.6" fill="#0f172a" />
          <circle cx="23.5" cy="15.3" r="0.55" fill="#ffffff" />
        </g>
        <circle cx="28.2" cy="18.2" r="1.5" fill="#1e293b" />
        {/* Cheese wedge / spark */}
        <polygon points="27,26 33,24 31,30" fill="#facc15" stroke="#ca8a04" strokeWidth="0.7" />
      </g>
    </svg>
  );
}

export function BlueRobotCatSvg({ paused }) {
  return (
    <svg viewBox="0 0 64 64" className="w-full h-full drop-shadow-[0_4px_10px_rgba(56,189,248,0.45)]" aria-hidden="true">
      {/* Mini flying bamboo rotor */}
      <g>
        <rect x="30.6" y="4" width="2.8" height="7" rx="1.4" fill="#facc15" />
        <ellipse
          cx="32"
          cy="4.5"
          rx="12"
          ry="2.2"
          fill="#fde047"
          stroke="#ca8a04"
          strokeWidth="0.8"
          className={paused ? '' : 'od-bot-rotor'}
        />
      </g>
      {/* Back leg */}
      <g className={paused ? '' : 'od-bot-leg-back'}>
        <rect x="23" y="45" width="8" height="10" rx="4" fill="#0284c7" />
        <ellipse cx="27" cy="56" rx="6" ry="3.8" fill="#ffffff" stroke="#bae6fd" strokeWidth="0.8" />
      </g>
      {/* Back arm */}
      <g className={paused ? '' : 'od-bot-arm-back'}>
        <rect x="13" y="33" width="8" height="9" rx="4" fill="#0ea5e9" />
        <circle cx="14.5" cy="39" r="4" fill="#ffffff" />
      </g>
      {/* Round Blue Body */}
      <ellipse cx="32" cy="41" rx="14.5" ry="12.5" fill="#0ea5e9" stroke="#e0f2fe" strokeWidth="1" />
      {/* White Belly + Pocket */}
      <ellipse cx="33.5" cy="42.5" rx="9.5" ry="8.5" fill="#ffffff" />
      <path d="M27.5 42 A6 5.5 0 0 0 39.5 42 Z" fill="#f8fafc" stroke="#94a3b8" strokeWidth="0.9" />
      {/* Front leg */}
      <g className={paused ? '' : 'od-bot-leg-front'}>
        <rect x="33" y="45" width="8" height="10" rx="4" fill="#0ea5e9" />
        <ellipse cx="37.5" cy="56" rx="6" ry="3.8" fill="#ffffff" stroke="#bae6fd" strokeWidth="0.8" />
      </g>
      {/* Front arm */}
      <g className={paused ? '' : 'od-bot-arm-front'}>
        <rect x="42" y="33" width="8" height="9" rx="4" fill="#38bdf8" />
        <circle cx="49" cy="38.5" r="4" fill="#ffffff" />
      </g>
      {/* Big Round Head */}
      <circle cx="32" cy="22" r="14.8" fill="#0ea5e9" stroke="#e0f2fe" strokeWidth="1.2" />
      <ellipse cx="33.5" cy="24.5" rx="11.8" ry="10.2" fill="#ffffff" />
      {/* Eyes */}
      <g className={paused ? '' : 'od-bot-eyes'}>
        <ellipse cx="29.5" cy="17.5" rx="3.5" ry="4.4" fill="#ffffff" stroke="#0f172a" strokeWidth="1" />
        <ellipse cx="37" cy="17.5" rx="3.5" ry="4.4" fill="#ffffff" stroke="#0f172a" strokeWidth="1" />
        <circle cx="30.8" cy="18.2" r="1.4" fill="#0f172a" />
        <circle cx="36" cy="18.2" r="1.4" fill="#0f172a" />
      </g>
      {/* Red Nose & Smile */}
      <circle cx="33.3" cy="22" r="2.7" fill="#ef4444" />
      <circle cx="32.5" cy="21.1" r="0.8" fill="#fecaca" />
      <line x1="33.3" y1="24.6" x2="33.3" y2="29.8" stroke="#0f172a" strokeWidth="1.1" />
      <path d="M25.5 27.6 Q33.3 33.2 41 27.6" fill="none" stroke="#0f172a" strokeWidth="1.15" strokeLinecap="round" />
      {/* Whiskers */}
      <path d="M21 24 L27.5 25 M20.5 27 L27.5 26.8 M21.5 29.8 L27.5 28.4" stroke="#334155" strokeWidth="0.9" strokeLinecap="round" />
      <path d="M39 25 L45.5 24 M39 26.8 L46 27 M39 28.4 L45 29.8" stroke="#334155" strokeWidth="0.9" strokeLinecap="round" />
      {/* Red Collar + Golden Bell */}
      <rect x="20" y="33.2" width="24" height="3.6" rx="1.8" fill="#ef4444" />
      <circle cx="33.3" cy="36.2" r="3.4" fill="#facc15" stroke="#a16207" strokeWidth="0.9" />
      <line x1="30.6" y1="36.2" x2="36" y2="36.2" stroke="#a16207" strokeWidth="0.9" />
      <circle cx="33.3" cy="37.4" r="0.8" fill="#78350f" />
    </svg>
  );
}

export function ElectricMouseSvg({ paused }) {
  return (
    <svg viewBox="0 0 64 64" className="w-full h-full drop-shadow-[0_4px_10px_rgba(250,204,21,0.45)]" aria-hidden="true">
      {/* Lightning tail */}
      <g className={paused ? '' : 'od-bot-tail'}>
        <polygon points="18,43 7,35 14,31 4,21 15,21 19,29 13,33 22,40" fill="#facc15" stroke="#ca8a04" strokeWidth="1" />
      </g>
      {/* Long pointy ears */}
      <g className={paused ? '' : 'od-bot-antenna'}>
        <path d="M22 18 L15 4 Q19 5 26 14 Z" fill="#facc15" stroke="#ca8a04" strokeWidth="0.9" />
        <path d="M15 4 L17.6 9.5 L20.2 7 Z" fill="#1e293b" />
        <path d="M40 16 L49 5 Q48 11 43 19 Z" fill="#facc15" stroke="#ca8a04" strokeWidth="0.9" />
        <path d="M49 5 L45 10 L47.5 11.8 Z" fill="#1e293b" />
      </g>
      {/* Back leg */}
      <g className={paused ? '' : 'od-bot-leg-back'}>
        <ellipse cx="26" cy="54" rx="5.8" ry="3.6" fill="#eab308" />
      </g>
      {/* Body */}
      <ellipse cx="32" cy="41" rx="13.5" ry="12" fill="#facc15" stroke="#eab308" strokeWidth="1" />
      <ellipse cx="34.5" cy="42.5" rx="7.5" ry="7" fill="#fef08a" />
      {/* Front leg */}
      <g className={paused ? '' : 'od-bot-leg-front'}>
        <ellipse cx="38" cy="54.5" rx="6" ry="3.6" fill="#facc15" stroke="#ca8a04" strokeWidth="0.7" />
      </g>
      {/* Arms */}
      <g className={paused ? '' : 'od-bot-arm-front'}>
        <ellipse cx="44" cy="39" rx="4.5" ry="3" fill="#facc15" transform="rotate(-18 44 39)" />
      </g>
      {/* Head */}
      <circle cx="33" cy="24" r="13.2" fill="#facc15" stroke="#eab308" strokeWidth="1" />
      {/* Rosy red cheeks */}
      <circle cx="24.5" cy="27.5" r="3.4" fill="#ef4444" opacity="0.92" />
      <circle cx="42" cy="27.5" r="3.4" fill="#ef4444" opacity="0.92" />
      {/* Eyes */}
      <g className={paused ? '' : 'od-bot-eyes'}>
        <circle cx="28.8" cy="22.5" r="2.7" fill="#0f172a" />
        <circle cx="38.2" cy="22.5" r="2.7" fill="#0f172a" />
        <circle cx="29.6" cy="21.6" r="0.9" fill="#ffffff" />
        <circle cx="39" cy="21.6" r="0.9" fill="#ffffff" />
      </g>
      <circle cx="34.2" cy="25.6" r="1.1" fill="#0f172a" />
      <path d="M30.5 28 Q32.5 29.8 34.2 28 Q36 29.8 37.8 28" fill="none" stroke="#78350f" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  );
}

export function PandaHeroSvg({ paused }) {
  return (
    <svg viewBox="0 0 64 64" className="w-full h-full drop-shadow-[0_4px_10px_rgba(255,255,255,0.3)]" aria-hidden="true">
      {/* Fluttering red headband ribbons */}
      <g className={paused ? '' : 'od-bot-tail'}>
        <path d="M18 18 L5 14 L8 20 L4 24 L19 22 Z" fill="#ef4444" />
      </g>
      {/* Back leg */}
      <g className={paused ? '' : 'od-bot-leg-back'}>
        <rect x="23" y="45" width="8" height="12" rx="4" fill="#18181b" />
      </g>
      {/* Back arm */}
      <g className={paused ? '' : 'od-bot-arm-back'}>
        <ellipse cx="18" cy="37" rx="4.5" ry="7" fill="#27272a" transform="rotate(16 18 37)" />
      </g>
      {/* Round panda torso */}
      <ellipse cx="32" cy="40.5" rx="14.2" ry="12.2" fill="#f8fafc" stroke="#cbd5e1" strokeWidth="1" />
      {/* Black belt sash */}
      <rect x="19" y="41" width="26" height="4.2" rx="2" fill="#ef4444" />
      {/* Front leg */}
      <g className={paused ? '' : 'od-bot-leg-front'}>
        <rect x="33" y="45" width="8" height="12" rx="4" fill="#09090b" />
      </g>
      {/* Ears */}
      <circle cx="20.5" cy="12.5" r="5.6" fill="#09090b" />
      <circle cx="43.5" cy="12.5" r="5.6" fill="#09090b" />
      {/* Head */}
      <ellipse cx="32" cy="23" rx="15" ry="12.8" fill="#ffffff" stroke="#e2e8f0" strokeWidth="1" />
      {/* Red headband */}
      <path d="M17.5 17 Q32 13 46.5 17 L46 21 Q32 17.5 18 21 Z" fill="#ef4444" />
      {/* Eye patches */}
      <ellipse cx="26.5" cy="24" rx="4.6" ry="3.8" fill="#09090b" transform="rotate(-14 26.5 24)" />
      <ellipse cx="38.5" cy="24" rx="4.6" ry="3.8" fill="#09090b" transform="rotate(14 38.5 24)" />
      <g className={paused ? '' : 'od-bot-eyes'}>
        <circle cx="27.2" cy="23.8" r="1.5" fill="#ffffff" />
        <circle cx="38.2" cy="23.8" r="1.5" fill="#ffffff" />
      </g>
      <ellipse cx="33" cy="27.8" rx="2.4" ry="1.6" fill="#09090b" />
      <path d="M29.8 30.2 Q33 32.2 36.2 30.2" fill="none" stroke="#09090b" strokeWidth="1.2" strokeLinecap="round" />
      {/* Front arm */}
      <g className={paused ? '' : 'od-bot-arm-front'}>
        <ellipse cx="46" cy="36.5" rx="4.5" ry="7" fill="#09090b" transform="rotate(-22 46 36.5)" />
      </g>
    </svg>
  );
}

export function MiniDragonSvg({ paused }) {
  return (
    <svg viewBox="0 0 64 64" className="w-full h-full drop-shadow-[0_4px_12px_rgba(48,209,88,0.45)]" aria-hidden="true">
      {/* Jade tail */}
      <path
        d="M21 44 Q8 46 7 35 Q12 37 18 40"
        fill="#10b981"
        stroke="#047857"
        strokeWidth="0.9"
        className={paused ? '' : 'od-bot-tail'}
      />
      {/* Flapping wings */}
      <g className={paused ? '' : 'od-bot-wing'}>
        <path d="M26 30 Q14 14 7 22 Q13 28 22 33 Z" fill="#34d399" stroke="#fde047" strokeWidth="1" />
        <path d="M38 30 Q49 16 56 23 Q50 29 42 33 Z" fill="#10b981" stroke="#fde047" strokeWidth="0.9" />
      </g>
      {/* Back leg */}
      <g className={paused ? '' : 'od-bot-leg-back'}>
        <rect x="24" y="45" width="7" height="11" rx="3.4" fill="#047857" />
      </g>
      {/* Body */}
      <ellipse cx="32" cy="40" rx="13" ry="11.5" fill="#10b981" stroke="#a7f3d0" strokeWidth="1" />
      <ellipse cx="34.5" cy="41.5" rx="7.5" ry="8" fill="#fef08a" />
      {/* Front leg */}
      <g className={paused ? '' : 'od-bot-leg-front'}>
        <rect x="33.5" y="45" width="7" height="11" rx="3.4" fill="#059669" />
      </g>
      {/* Golden horns */}
      <polygon points="24,14 19,4 28,11" fill="#facc15" stroke="#ca8a04" strokeWidth="0.8" />
      <polygon points="39,13 46,4 42,14" fill="#facc15" stroke="#ca8a04" strokeWidth="0.8" />
      {/* Head */}
      <ellipse cx="33" cy="22" rx="14" ry="11.5" fill="#10b981" stroke="#a7f3d0" strokeWidth="1.1" />
      {/* Snout */}
      <ellipse cx="42" cy="24" rx="7" ry="5.5" fill="#34d399" />
      <circle cx="44" cy="22.8" r="1.2" fill="#064e3b" />
      {/* Tiny flame puff */}
      <circle cx="53" cy="24" r="3" fill="#fb923c" opacity="0.85" className={paused ? '' : 'od-bot-antenna'} />
      <circle cx="53.5" cy="23.8" r="1.4" fill="#fef08a" />
      {/* Eyes */}
      <g className={paused ? '' : 'od-bot-eyes'}>
        <circle cx="30" cy="20" r="3.4" fill="#ffffff" />
        <circle cx="31.2" cy="20.2" r="1.7" fill="#064e3b" />
        <circle cx="38.2" cy="19.8" r="3" fill="#ffffff" />
        <circle cx="39.2" cy="20" r="1.5" fill="#064e3b" />
      </g>
      <path d="M36 27 Q41 29.2 46 26.8" fill="none" stroke="#064e3b" strokeWidth="1.1" strokeLinecap="round" />
    </svg>
  );
}

export function StudioBotBg() {
  return (
    <div className="absolute inset-0 overflow-hidden pointer-events-none" aria-hidden="true">
      <div
        className="absolute inset-0"
        style={{
          background:
            'linear-gradient(90deg, rgba(6,24,48,0.92) 0%, rgba(10,48,88,0.82) 45%, rgba(8,36,72,0.88) 75%, rgba(6,20,42,0.94) 100%)'
        }}
      />
      {/* Subtle sci-fi grid */}
      <div
        className="absolute inset-0 opacity-20"
        style={{
          backgroundImage:
            'linear-gradient(rgba(100,210,255,0.35) 1px, transparent 1px), linear-gradient(90deg, rgba(100,210,255,0.28) 1px, transparent 1px)',
          backgroundSize: '36px 22px'
        }}
      />
      {/* Glowing cyber nodes */}
      <svg viewBox="0 0 1200 66" preserveAspectRatio="none" className="absolute inset-0 w-full h-full opacity-75">
        <g className="od-bg-twinkle">
          <circle cx="140" cy="18" r="1.6" fill="#64D2FF" />
          <circle cx="310" cy="28" r="1.3" fill="#FFD60A" />
          <circle cx="520" cy="14" r="1.8" fill="#64D2FF" />
          <circle cx="760" cy="22" r="1.4" fill="#93c5fd" />
          <circle cx="940" cy="16" r="1.8" fill="#64D2FF" />
          <circle cx="1090" cy="26" r="1.4" fill="#FFD60A" />
        </g>
        <path d="M0 59 Q300 44 600 58 T1200 55 L1200 66 L0 66 Z" fill="rgba(10,132,255,0.20)" />
      </svg>
    </div>
  );
}

export function CatMouseBg() {
  return (
    <div className="absolute inset-0 overflow-hidden pointer-events-none" aria-hidden="true">
      {/* Cozy warm cartoon house / golden sunset wallpaper */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'linear-gradient(90deg, rgba(74,34,18,0.92) 0%, rgba(120,62,24,0.82) 38%, rgba(138,76,22,0.80) 68%, rgba(70,32,16,0.92) 100%)'
        }}
      />
      {/* Subtle vintage vertical stripes */}
      <div
        className="absolute inset-0 opacity-[0.12]"
        style={{
          backgroundImage: 'repeating-linear-gradient(90deg, #fde68a 0px, #fde68a 2px, transparent 2px, transparent 42px)'
        }}
      />
      <svg viewBox="0 0 1200 66" preserveAspectRatio="none" className="absolute inset-0 w-full h-full">
        {/* Soft warm light rays / arches */}
        <ellipse cx="260" cy="20" rx="140" ry="34" fill="rgba(253,224,71,0.14)" />
        <ellipse cx="780" cy="16" rx="170" ry="36" fill="rgba(251,191,36,0.13)" />
        {/* Tiny decorative cheese-colored baseboard & mouse-hole silhouettes */}
        <path d="M180 61 A14 14 0 0 1 208 61 Z" fill="rgba(24,10,4,0.65)" />
        <path d="M980 61 A14 14 0 0 1 1008 61 Z" fill="rgba(24,10,4,0.65)" />
        {/* Wooden floor strip */}
        <rect x="0" y="55" width="1200" height="11" fill="rgba(69,26,3,0.65)" />
        <line x1="0" y1="55" x2="1200" y2="55" stroke="rgba(253,224,71,0.35)" strokeWidth="1" />
        {/* Floating golden cheese sparkles */}
        <g className="od-bg-twinkle">
          <circle cx="380" cy="22" r="2" fill="#fde047" />
          <circle cx="620" cy="17" r="1.6" fill="#fef08a" />
          <circle cx="880" cy="26" r="1.8" fill="#fbbf24" />
        </g>
      </svg>
    </div>
  );
}

export function BlueRobotCatBg() {
  return (
    <div className="absolute inset-0 overflow-hidden pointer-events-none" aria-hidden="true">
      {/* Dreamy sky-blue horizon */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'linear-gradient(180deg, rgba(12,74,110,0.92) 0%, rgba(2,132,199,0.78) 62%, rgba(16,122,87,0.72) 100%)'
        }}
      />
      {/* Drifting fluffy clouds */}
      <svg viewBox="0 0 1200 66" preserveAspectRatio="none" className="absolute inset-0 w-full h-full">
        <g className="od-bg-drift" fill="rgba(255,255,255,0.22)">
          <ellipse cx="140" cy="22" rx="44" ry="12" />
          <ellipse cx="165" cy="16" rx="26" ry="10" />
          <ellipse cx="430" cy="18" rx="52" ry="11" />
          <ellipse cx="458" cy="12" rx="28" ry="9" />
          <ellipse cx="760" cy="24" rx="48" ry="11" />
          <ellipse cx="788" cy="17" rx="25" ry="9" />
          <ellipse cx="1050" cy="19" rx="42" ry="11" />
        </g>
        {/* Soft sunny glow */}
        <circle cx="610" cy="10" r="28" fill="rgba(253,224,71,0.18)" />
        {/* Green meadow hills strip */}
        <path d="M0 57 Q180 45 360 56 T720 55 T1080 54 T1200 57 L1200 66 L0 66 Z" fill="rgba(16,185,129,0.34)" />
        <rect x="0" y="58" width="1200" height="8" fill="rgba(5,150,105,0.45)" />
      </svg>
    </div>
  );
}

export function ElectricMouseBg() {
  return (
    <div className="absolute inset-0 overflow-hidden pointer-events-none" aria-hidden="true">
      {/* Charged navy-amber thunder sky */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'linear-gradient(90deg, rgba(30,27,54,0.94) 0%, rgba(78,56,12,0.82) 45%, rgba(42,30,68,0.88) 78%, rgba(24,20,42,0.95) 100%)'
        }}
      />
      <svg viewBox="0 0 1200 66" preserveAspectRatio="none" className="absolute inset-0 w-full h-full">
        {/* Soft lightning silhouettes */}
        <g className="od-bg-twinkle">
          <polyline points="210,4 198,24 212,24 202,44" fill="none" stroke="rgba(250,204,21,0.42)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          <polyline points="620,6 608,22 622,22 612,42" fill="none" stroke="rgba(254,240,138,0.40)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          <polyline points="990,5 978,23 992,23 982,42" fill="none" stroke="rgba(250,204,21,0.38)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="340" cy="20" r="1.8" fill="#fef08a" />
          <circle cx="510" cy="30" r="1.5" fill="#facc15" />
          <circle cx="840" cy="18" r="2" fill="#facc15" />
        </g>
        <path d="M0 57 Q300 49 600 57 T1200 55 L1200 66 L0 66 Z" fill="rgba(250,204,21,0.18)" />
      </svg>
    </div>
  );
}

export function PandaHeroBg() {
  return (
    <div className="absolute inset-0 overflow-hidden pointer-events-none" aria-hidden="true">
      {/* Misty bamboo forest */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'linear-gradient(90deg, rgba(10,36,26,0.94) 0%, rgba(18,62,42,0.84) 48%, rgba(14,48,34,0.88) 78%, rgba(10,30,22,0.95) 100%)'
        }}
      />
      <svg viewBox="0 0 1200 66" preserveAspectRatio="none" className="absolute inset-0 w-full h-full">
        {/* Soft bamboo stalks */}
        <g fill="rgba(74,222,128,0.16)">
          <rect x="95" y="0" width="7" height="66" />
          <rect x="260" y="0" width="5" height="66" />
          <rect x="440" y="0" width="8" height="66" />
          <rect x="690" y="0" width="6" height="66" />
          <rect x="860" y="0" width="9" height="66" />
          <rect x="1080" y="0" width="6" height="66" />
        </g>
        {/* Warm crimson dojo lantern glow */}
        <ellipse cx="350" cy="16" rx="46" ry="20" fill="rgba(239,68,68,0.15)" />
        <ellipse cx="940" cy="18" rx="48" ry="20" fill="rgba(239,68,68,0.14)" />
        {/* Misty hills */}
        <path d="M0 56 Q220 42 460 55 T920 53 T1200 56 L1200 66 L0 66 Z" fill="rgba(16,185,129,0.22)" />
      </svg>
    </div>
  );
}

export function MiniDragonBg() {
  return (
    <div className="absolute inset-0 overflow-hidden pointer-events-none" aria-hidden="true">
      {/* Epic Xianxia jade & gold misty mountain peaks */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'linear-gradient(90deg, rgba(6,34,30,0.95) 0%, rgba(15,62,48,0.82) 45%, rgba(56,42,18,0.78) 76%, rgba(14,32,26,0.94) 100%)'
        }}
      />
      <svg viewBox="0 0 1200 66" preserveAspectRatio="none" className="absolute inset-0 w-full h-full">
        {/* Distant Xianxia mountain silhouettes */}
        <path
          d="M0 66 L0 48 L90 22 L175 45 L280 14 L380 42 L510 18 L630 44 L760 12 L885 40 L1020 19 L1130 42 L1200 26 L1200 66 Z"
          fill="rgba(5,150,105,0.24)"
        />
        {/* Golden sun halo */}
        <circle cx="760" cy="18" r="24" fill="rgba(250,204,21,0.18)" />
        {/* Floating embers & jade mist */}
        <g className="od-bg-twinkle">
          <circle cx="190" cy="24" r="1.8" fill="#fb923c" />
          <circle cx="420" cy="16" r="1.6" fill="#fde047" />
          <circle cx="670" cy="26" r="1.9" fill="#34d399" />
          <circle cx="910" cy="18" r="1.7" fill="#fb923c" />
          <circle cx="1060" cy="28" r="1.5" fill="#fde047" />
        </g>
        <g className="od-bg-drift" fill="rgba(209,250,229,0.12)">
          <ellipse cx="260" cy="48" rx="95" ry="9" />
          <ellipse cx="640" cy="46" rx="115" ry="10" />
          <ellipse cx="990" cy="49" rx="90" ry="8" />
        </g>
      </svg>
    </div>
  );
}

export const WALKER_PRESETS = [
  {
    id: 'robot',
    name: 'Studio Bot (ដើម)',
    short: 'ដើម',
    width: 50,
    height: 50,
    floorColor: '#64D2FF',
    Component: StudioBotSvg,
    BgComponent: StudioBotBg
  },
  {
    id: 'cat_mouse',
    name: 'ឆ្មា & កណ្តុរ (Tom & Jerry)',
    short: 'Cat & Mouse',
    width: 78,
    height: 50,
    floorColor: '#fbbf24',
    Component: CatMouseChaseSvg,
    BgComponent: CatMouseBg
  },
  {
    id: 'robot_cat',
    name: 'ឆ្មាយន្តខៀវ (Doraemon)',
    short: 'Robot Cat',
    width: 50,
    height: 50,
    floorColor: '#38bdf8',
    Component: BlueRobotCatSvg,
    BgComponent: BlueRobotCatBg
  },
  {
    id: 'electric_mouse',
    name: 'កណ្តុរអគ្គិសនី (Pikachu)',
    short: 'Electric Mouse',
    width: 50,
    height: 50,
    floorColor: '#facc15',
    Component: ElectricMouseSvg,
    BgComponent: ElectricMouseBg
  },
  {
    id: 'panda_hero',
    name: 'ខ្លាឃ្មុំផេនដា (Panda)',
    short: 'Panda',
    width: 50,
    height: 50,
    floorColor: '#4ade80',
    Component: PandaHeroSvg,
    BgComponent: PandaHeroBg
  },
  {
    id: 'mini_dragon',
    name: 'នាគតូច (Dragon)',
    short: 'Dragon',
    width: 52,
    height: 50,
    floorColor: '#34d399',
    Component: MiniDragonSvg,
    BgComponent: MiniDragonBg
  }
];

export function resolveWalkerPreset(presetId) {
  return WALKER_PRESETS.find((p) => p.id === presetId) || WALKER_PRESETS[0];
}
