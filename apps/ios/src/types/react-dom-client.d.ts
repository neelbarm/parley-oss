// Ownership: Types for the one react-dom entry the web tests use (`*.web.test.tsx` mount into jsdom). The package ships no
// types and @types/react-dom is not a dependency.
declare module "react-dom/client" {
  import type { ReactNode } from "react";

  export type Root = { render(children: ReactNode): void; unmount(): void };
  export function createRoot(container: Element | DocumentFragment): Root;
}
