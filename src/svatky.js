// České státní svátky a dny pracovního klidu (zákon 245/2000 Sb.), pro libovolný rok
const PEVNE = {
  '01-01': 'Nový rok, Den obnovy samostatného českého státu',
  '05-01': 'Svátek práce',
  '05-08': 'Den vítězství',
  '07-05': 'Den slovanských věrozvěstů Cyrila a Metoděje',
  '07-06': 'Den upálení mistra Jana Husa',
  '09-28': 'Den české státnosti',
  '10-28': 'Den vzniku samostatného československého státu',
  '11-17': 'Den boje za svobodu a demokracii',
  '12-24': 'Štědrý den',
  '12-25': '1. svátek vánoční',
  '12-26': '2. svátek vánoční',
}

// Velikonoční neděle (gregoriánský kalendář, anonymní algoritmus)
function velikonoce(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451)
  const mes = Math.floor((h + l - 7 * m + 114) / 31), den = ((h + l - 7 * m + 114) % 31) + 1
  return new Date(y, mes - 1, den, 12)
}

const pad = (n) => String(n).padStart(2, '0')
const cache = {}

// { 'RRRR-MM-DD': název } pro daný rok
export function svatkyRoku(y) {
  if (cache[y]) return cache[y]
  const out = {}
  Object.entries(PEVNE).forEach(([md, n]) => (out[`${y}-${md}`] = n))
  const ne = velikonoce(y)
  const posun = (dny) => { const d = new Date(ne); d.setDate(d.getDate() + dny); return `${y}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` }
  out[posun(-2)] = 'Velký pátek'
  out[posun(1)] = 'Velikonoční pondělí'
  return (cache[y] = out)
}

export const svatek = (iso) => (iso ? svatkyRoku(Number(iso.slice(0, 4)))[iso] || null : null)
