const paths = {
  guest: "M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1",
  house: "m3 10 9-7 9 7v10H15v-7H9v7H3z",
  play: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M10 8l6 4-6 4z",
  archive: "M3 4h18v5H3z M5 9v11h14V9 M10 13h4",
  check: "M4 12l5 5L20 6",
  guide: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M9 9a3 3 0 1 1 4 2.83c-1 .35-1 1-1 2 M12 17h.01",
  lock: "M5 10h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1 M7 10V7a5 5 0 0 1 10 0v3",
  clock: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M12 6v6l4 2",
  calendar: "M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2 M7 3v4 M17 3v4 M3 10h18",
  verified: "m12 2 3 1.6 3.4.4 1.5 3 2.1 2.6-.6 3.4.1 3.3-2.8 2-2 2.7-3.4-.1L10 22l-2.6-2.1-3-1.5L4 15 2 12l1.5-3 .5-3.4 3.2-1.3L9.5 2z M8.5 12l2.4 2.4 4.9-5",
  plus: "M5 12h14 M12 5v14",
  bars: "M5 19v-6 M12 19V5 M19 19V9",
  edit: "m4 16 12-12q1-1 2 0l2 2q1 1 0 2L8 20l-5 1z M14 6l4 4",
  flag: "M5 21V4q4-2 8 0t7 0v10q-3 2-7 0t-8 0",
  down: "m6 9 6 6 6-6",
  close: "m6 6 12 12M6 18 18 6",
  arrow: "M4 12h16m-7-7 7 7-7 7",
  copy: "M9 9h12v12H9z M15 6V3H3v12h3",
};
export function Icon({ name }: { name: keyof typeof paths }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"
    strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}
