import type { ReactNode, SVGProps } from "react";

export type IconName =
  | "home"
  | "chart"
  | "lab"
  | "settings"
  | "flame"
  | "install"
  | "play"
  | "pause"
  | "stop"
  | "spark"
  | "arrow-right"
  | "arrow-left"
  | "arrow-up-right"
  | "close"
  | "check"
  | "lock"
  | "globe"
  | "grid"
  | "sliders"
  | "bolt"
  | "trophy"
  | "target"
  | "calendar"
  | "download"
  | "upload"
  | "trash"
  | "chevron-down"
  | "keyboard"
  | "info"
  | "brain"
  | "refresh"
  | "layers"
  | "clock"
  | "backspace";

const PATHS: Record<IconName, ReactNode> = {
  home: (
    <>
      <path d="M3.5 10.4 12 3.5l8.5 6.9" />
      <path d="M5.5 9.5v10h13v-10" />
      <path d="M9.5 19.5v-5.2h5v5.2" />
    </>
  ),
  chart: (
    <>
      <path d="M4 20V4" />
      <path d="M4 20h16" />
      <path d="M8 16v-5" />
      <path d="M12.5 16V7" />
      <path d="M17 16v-8" />
    </>
  ),
  lab: (
    <>
      <path d="M9 3h6" />
      <path d="M10 3v5.2L5.4 17a2.4 2.4 0 0 0 2.1 3.5h9a2.4 2.4 0 0 0 2.1-3.5L14 8.2V3" />
      <path d="M7.2 14.5h9.6" />
      <circle cx="10.2" cy="17.4" r="0.7" />
      <circle cx="13.8" cy="16.2" r="0.5" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.56V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1.1-1.55 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.64 8.9a1.7 1.7 0 0 0-.34-1.87l-.06-.06A2 2 0 1 1 7.07 4.14l.06.06a1.7 1.7 0 0 0 1.87.34H9a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.55 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87V9a1.7 1.7 0 0 0 1.55 1H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51 1Z" />
    </>
  ),
  flame: (
    <path d="M12.1 2.5c.4 3.1-1.5 4.4-2.8 6.1-1.2 1.6-2.2 3.2-2.2 5.4a4.9 4.9 0 0 0 9.8 0c0-1.5-.6-2.6-1.3-3.6-.4 1.2-1.2 2-2.3 2 .4-2.3-.7-4.4-2.2-5.9-.3 1.1-1 1.9-1.9 2.6.1-2.4.9-4.6 2.9-6.6Z" />
  ),
  install: (
    <>
      <path d="M12 3v11" />
      <path d="m8 10.5 4 4 4-4" />
      <path d="M5 18.5h14" />
    </>
  ),
  play: <path d="M8 5.5v13l10.5-6.5L8 5.5Z" />,
  pause: (
    <>
      <path d="M9 5v14" />
      <path d="M15 5v14" />
    </>
  ),
  stop: <rect x="6.5" y="6.5" width="11" height="11" rx="2" />,
  spark: (
    <>
      <path d="M12 3.5 13.8 9l5.5 1.8-5.5 1.8L12 18.1l-1.8-5.5L4.7 10.8 10.2 9 12 3.5Z" />
      <path d="M19 3v3M17.5 4.5h3" />
    </>
  ),
  "arrow-right": (
    <>
      <path d="M4 12h15" />
      <path d="m13.5 6.5 5.5 5.5-5.5 5.5" />
    </>
  ),
  "arrow-left": (
    <>
      <path d="M20 12H5" />
      <path d="M10.5 6.5 5 12l5.5 5.5" />
    </>
  ),
  "arrow-up-right": (
    <>
      <path d="M7 17 17 7" />
      <path d="M8.5 7H17v8.5" />
    </>
  ),
  close: (
    <>
      <path d="m6 6 12 12" />
      <path d="M18 6 6 18" />
    </>
  ),
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  lock: (
    <>
      <rect x="4.5" y="10" width="15" height="10.5" rx="2.5" />
      <path d="M8 10V7.5a4 4 0 0 1 8 0V10" />
    </>
  ),
  globe: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M3.5 12h17" />
      <path d="M12 3.5c2.3 2.3 3.5 5.1 3.5 8.5S14.3 18.2 12 20.5c-2.3-2.3-3.5-5.1-3.5-8.5S9.7 5.8 12 3.5Z" />
    </>
  ),
  grid: (
    <>
      <rect x="4" y="4" width="7" height="7" rx="2" />
      <rect x="13" y="4" width="7" height="7" rx="2" />
      <rect x="4" y="13" width="7" height="7" rx="2" />
      <rect x="13" y="13" width="7" height="7" rx="2" />
    </>
  ),
  sliders: (
    <>
      <path d="M4 7h16" />
      <path d="M4 17h16" />
      <circle cx="9" cy="7" r="2.2" />
      <circle cx="15" cy="17" r="2.2" />
    </>
  ),
  bolt: <path d="M13 2.8 5.5 13.2h5L10.5 21l8-11h-5.2l-.3-7.2Z" />,
  trophy: (
    <>
      <path d="M8 4h8v5.5a4 4 0 0 1-8 0V4Z" />
      <path d="M8 6H4.5v1.5A3.5 3.5 0 0 0 8 11" />
      <path d="M16 6h3.5v1.5A3.5 3.5 0 0 1 16 11" />
      <path d="M12 13.5V17" />
      <path d="M8.5 20h7" />
      <path d="M10 17h4l.8 3h-5.6l.8-3Z" />
    </>
  ),
  target: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <circle cx="12" cy="12" r="4.5" />
      <circle cx="12" cy="12" r="1" />
    </>
  ),
  calendar: (
    <>
      <rect x="3.5" y="5.5" width="17" height="15" rx="2.5" />
      <path d="M3.5 10h17" />
      <path d="M8 3v4M16 3v4" />
    </>
  ),
  download: (
    <>
      <path d="M12 3.5v11" />
      <path d="m7.5 10.5 4.5 4.5 4.5-4.5" />
      <path d="M4.5 20h15" />
    </>
  ),
  upload: (
    <>
      <path d="M12 14.5v-11" />
      <path d="m7.5 8 4.5-4.5L16.5 8" />
      <path d="M4.5 20h15" />
    </>
  ),
  trash: (
    <>
      <path d="M4.5 7h15" />
      <path d="M9 7V4.5h6V7" />
      <path d="M6.5 7 7.5 20h9L17.5 7" />
      <path d="M10.5 11v5M13.5 11v5" />
    </>
  ),
  "chevron-down": <path d="m6.5 9 5.5 5.5L17.5 9" />,
  keyboard: (
    <>
      <rect x="3" y="6" width="18" height="12" rx="2.5" />
      <path d="M7 10h.01M10.3 10h.01M13.7 10h.01M17 10h.01M7 14h.01M17 14h.01" />
      <path d="M9.5 14h5" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 11v5" />
      <path d="M12 7.8h.01" />
    </>
  ),
  brain: (
    <>
      <path d="M9.5 4.5A3 3 0 0 0 6.7 8a3 3 0 0 0-1.2 5.5A3.2 3.2 0 0 0 8.5 19c.6.6 1.3 1 2.2 1v-15a3 3 0 0 0-1.2-.5Z" />
      <path d="M14.5 4.5A3 3 0 0 1 17.3 8a3 3 0 0 1 1.2 5.5A3.2 3.2 0 0 1 15.5 19c-.6.6-1.3 1-2.2 1V5c.4 0 .8.2 1.2.5Z" />
    </>
  ),
  refresh: (
    <>
      <path d="M20 11a8 8 0 0 0-14-4.5L3.5 9" />
      <path d="M3.5 4.5V9H8" />
      <path d="M4 13a8 8 0 0 0 14 4.5l2.5-2.5" />
      <path d="M20.5 19.5V15H16" />
    </>
  ),
  layers: (
    <>
      <path d="m12 3 8.5 4.5L12 12 3.5 7.5 12 3Z" />
      <path d="m4 12 8 4.3 8-4.3" />
      <path d="m4 16.5 8 4.3 8-4.3" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  backspace: (
    <>
      <path d="M9 5h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-5-7 5-7Z" />
      <path d="m12 9 6 6" />
      <path d="m18 9-6 6" />
    </>
  ),
};

export function Icon({
  name,
  size = 20,
  ...props
}: { name: IconName; size?: number } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      {PATHS[name]}
    </svg>
  );
}
