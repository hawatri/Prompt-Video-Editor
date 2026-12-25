// Colour looks as SVG filters. On its own so menus can show looks without loading the player.
import type { ReactNode } from "react";
import { lookFilter } from "../../shared/looks.ts";

export const Curves = ({ t }: { t: { r: string; g: string; b: string } }) => (
  <feComponentTransfer><feFuncR type="table" tableValues={t.r} /><feFuncG type="table" tableValues={t.g} /><feFuncB type="table" tableValues={t.b} /></feComponentTransfer>
);
export const Filter = ({ id, children }: { id: string; children: ReactNode }) => (
  <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true">
    <filter id={id} x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">{children}</filter>
  </svg>
);

export const LookFilter = ({ id, look, strength }: { id: string; look?: string; strength?: number }) => {
  const l = lookFilter(look, strength);
  return l ? <Filter id={id}><feColorMatrix type="matrix" values={l.matrix} /><Curves t={l} /></Filter> : null;
};

