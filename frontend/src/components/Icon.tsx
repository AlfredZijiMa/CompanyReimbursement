const paths = {
  user: "M20 21a8 8 0 0 0-16 0 M17 8a5 5 0 1 1-10 0 5 5 0 0 1 10 0",
  lock: "M4 10h16v11H4z M7 10V7a5 5 0 0 1 10 0v3 M12 14v3",
  eye: "M1 12Q12 -4 23 12Q12 28 1 12 M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0",
  hidden:
    "M4 16l-3-4Q8 2 16 6 M20 8l3 4Q16 22 8 18 M9 13a3 3 0 0 1 4-4 M3 21L21 3",
  arrow: "M3 12h18 M13 4l8 8-8 8",
  chart: "M3 3v18h18 M8 16v-5 M13 16V5 M18 16V8",
  list: "M4 5h1m4 0h11M4 12h1m4 0h11M4 19h1m4 0h11",
  review: "M14 2H4v20h16V8l-6-6v6h6 M8 14l3 3 5-6",
  docs: "M8 3h12v15H8z M4 6v15h12 M11 7h6 M11 11h6",
  wallet: "M21 8H5a2 2 0 0 1 0-4h13v4 M3 6v14h18V8 M21 12h-6v4h6",
  report: "M3 4h18v16H3z M3 9h18 M3 14h18 M10 9v11",
  workflow: "M3 3h6v6H3z M15 15h6v6h-6z M6 9v9h9 M12 15l3 3-3 3",
  guide: "M12 6Q8 3 2 5v15q6-2 10 1 4-3 10-1V5q-6-2-10 1v15",
  audit: "M12 3a9 9 0 1 1-9 9 M12 7v6l4 2 M3 3v5h5 M3 8q3-5 9-5",
};
export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}
