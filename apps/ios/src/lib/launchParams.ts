// Ownership: Launch parameters for preview/QA. On iPhone there are none; the web preview reads them from the URL.
export type LaunchParams = {
  demo: boolean;
  theme: "dark" | "light" | null;
  demoState: string | null;
  /** Demo only: the room to open at launch (`main`, `health`, `wealth`, `career`). */
  room: string | null;
  /** Web preview only: forces the Dynamic Type factor (`?type=ax5`, `?type=2.6`) for QA shots. Null: read the system. */
  fontScale: number | null;
};

export function readLaunchParams(): LaunchParams {
  return { demo: false, theme: null, demoState: null, room: null, fontScale: null };
}
