// Směny v zaměstnání: týdenní turnus noční → odpolední → ranní → noční …
// Nastavení v tabulce nastaveni, klic 'smeny': { od: 'RRRR-MM-DD' (pondělí), smena: 'N' | 'O' | 'R', zapnuto }
import { iso, parse } from './lib'

export const PORADI = ['N', 'O', 'R']
export const NAZEV = { N: 'Noční', O: 'Odpolední', R: 'Ranní' }

export function pondeli(d) {
  const x = new Date(d)
  x.setHours(12, 0, 0, 0)
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7))
  return x
}

// směna v týdnu, do kterého patří den d (Date nebo 'RRRR-MM-DD')
export function smenaDne(d, cfg) {
  if (!cfg || cfg.zapnuto === false || !cfg.od || !PORADI.includes(cfg.smena)) return null
  const den = typeof d === 'string' ? parse(d) : d
  const tydnu = Math.round((pondeli(den) - pondeli(parse(cfg.od))) / (7 * 864e5))
  return PORADI[(((PORADI.indexOf(cfg.smena) + tydnu) % 3) + 3) % 3]
}

export function smenyCfg(db) {
  return (db.nastaveni || []).find((r) => r.klic === 'smeny')?.hodnota || null
}

// pondělí všech týdnů s danou směnou v rozmezí
export function tydnySmeny(smena, from, to, cfg) {
  const out = []
  for (let d = pondeli(parse(from)); iso(d) <= to; d.setDate(d.getDate() + 7)) if (smenaDne(d, cfg) === smena) out.push(iso(d))
  return out
}
