/* eslint-disable react/prop-types */
/**
 * Crisp inline SVG icons (zero-dependency, inherits currentColor)
 */

const baseStyle = (size = 16) => ({
  width: `${size}px`,
  height: `${size}px`,
  display: "inline-block",
  verticalAlign: "middle",
  flexShrink: 0,
});

export function DownloadIcon({ size = 16 }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" style={baseStyle(size)} aria-hidden="true">
      <path d="M10 3v10m0 0l-3.5-3.5M10 13l3.5-3.5M4 16.5h12" />
    </svg>
  );
}

export function SearchIcon({ size = 14 }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" style={baseStyle(size)} aria-hidden="true">
      <circle cx="8.5" cy="8.5" r="5.5" />
      <path d="M13 13l4 4" />
    </svg>
  );
}

export function ChevronUpIcon({ size = 14 }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={baseStyle(size)} aria-hidden="true">
      <path d="M5 12.5l5-5 5 5" />
    </svg>
  );
}

export function StarIcon({ size = 14 }) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" style={baseStyle(size)} aria-hidden="true">
      <path d="M10 2.5l2.35 4.76 5.25.76-3.8 3.7.9 5.23L10 14.48l-4.7 2.47.9-5.23-3.8-3.7 5.25-.76L10 2.5z" />
    </svg>
  );
}

export function AlertTriangleIcon({ size = 15 }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" style={baseStyle(size)} aria-hidden="true">
      <path d="M10 3L2.5 16.5h15L10 3z" />
      <path d="M10 8.5v3.5m0 2.5h.01" />
    </svg>
  );
}

export function ClockIcon({ size = 15 }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" style={baseStyle(size)} aria-hidden="true">
      <circle cx="10" cy="10" r="7.5" />
      <path d="M10 5.5v4.5l3 2" />
    </svg>
  );
}

export function ChartBarIcon({ size = 22 }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" style={baseStyle(size)} aria-hidden="true">
      <path d="M3 16.5h14M5.5 16.5v-5m4.5 5v-9m4.5 9v-6.5" />
    </svg>
  );
}

export function WrenchIcon({ size = 15 }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" style={baseStyle(size)} aria-hidden="true">
      <path d="M13.5 3.5a4 4 0 0 0-4.9 5.3L4 13.4a1.5 1.5 0 0 0 2.1 2.1l4.6-4.6a4 4 0 0 0 5.3-4.9l-2.3 2.3-2.5-.5-.5-2.5 2.8-1.8z" />
    </svg>
  );
}

export function BoltIcon({ size = 14 }) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" style={baseStyle(size)} aria-hidden="true">
      <path d="M11.5 2L4 11.5h5.5L8.5 18 16 8.5h-5.5L11.5 2z" />
    </svg>
  );
}

export function RocketIcon({ size = 14 }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" style={baseStyle(size)} aria-hidden="true">
      <path d="M12.5 3.5c2.5 0 4 1.5 4 4 0 3.5-3.5 7-7 8.5L7 13.5c1.5-3.5 2-10 5.5-10z" />
      <path d="M7 13.5L4.5 16l2.5-.5L9 13.5M12.5 7.5h.01" />
    </svg>
  );
}

export function DocumentIcon({ size = 15 }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" style={baseStyle(size)} aria-hidden="true">
      <path d="M6 2.5h5.5L15 6v11.5H6V2.5z" />
      <path d="M11.5 2.5V6H15" />
    </svg>
  );
}

export function PlayIcon({ size = 14 }) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" style={baseStyle(size)} aria-hidden="true">
      <path d="M6 4.5l10 5.5-10 5.5V4.5z" />
    </svg>
  );
}

export function CheckIcon({ size = 16 }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" style={baseStyle(size)} aria-hidden="true">
      <path d="M4.5 10.5l3.5 3.5 7.5-8" />
    </svg>
  );
}

export function CloseIcon({ size = 14 }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={baseStyle(size)} aria-hidden="true">
      <path d="M5.5 5.5l9 9m0-9l-9 9" />
    </svg>
  );
}
