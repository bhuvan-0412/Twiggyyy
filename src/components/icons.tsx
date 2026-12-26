const PATHS = {
  mic: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></>,
  send: <path d="M12 19V5M6 11l6-6 6 6" />,
  speaker: <path d="M4 9.500v5h3.500L12 18.500v-13L7.500 9.500zM15.500 9a4.200 4.200 0 0 1 0 6M18 6.500a8 8 0 0 1 0 11" />,
  muted: <path d="M4 9.500v5h3.500L12 18.500v-13L7.500 9.500zM16 9.500l5 5M21 9.500l-5 5" />,
  stop: <rect x="7" y="7" width="10" height="10" rx="2" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  blocked: <><circle cx="12" cy="12" r="8" /><path d="M6.500 6.500l11 11" /></>,
  back: <path d="M14.500 5.500L8 12l6.500 6.500" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  cart: <><path d="M3 4h2.200l2.300 11h10l2-8H6" /><circle cx="9" cy="19" r="1.500" /><circle cx="16.500" cy="19" r="1.500" /></>,
  home: <path d="M4 11l8-7 8 7v7.500a1.500 1.500 0 0 1-1.500 1.500h-13A1.500 1.500 0 0 1 4 18.500zM9.500 15.500h5" />,
  orders: <path d="M6 3.500h12v17l-3-2-3 2-3-2-3 2zM9.500 8.500h5M9.500 12.500h5" />,
  person: <><circle cx="12" cy="9" r="3.500" /><path d="M5 20c.800-3.500 3.500-5 7-5s6.200 1.500 7 5" /></>,
  pin: <><path d="M12 21c4.500-4.500 6.500-7.700 6.500-10.700a6.500 6.500 0 0 0-13 0C5.500 13.300 7.500 16.500 12 21z" /><circle cx="12" cy="10.300" r="2.300" /></>,
  clock: <><circle cx="12" cy="12" r="8" /><path d="M12 7.500V12l3 2" /></>,
  shield: <path d="M12 3.500l7 2.500v5.500c0 4.500-3 7.500-7 9-4-1.500-7-4.500-7-9V6zM9 12l2.200 2.200L15.200 10" />,
};

export function Icon({ name, size = 20 }: { name: keyof typeof PATHS; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PATHS[name]}
    </svg>
  );
}
