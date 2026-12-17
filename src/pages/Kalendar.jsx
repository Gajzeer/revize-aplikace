import { useEffect, useMemo, useRef, useState } from 'react'
import { useData } from '../data'
import { TODAY, addMonths, fmtDate, iso, parse } from '../lib'
import { Modal, useToast } from '../ui'
import { NAZEV, PORADI, pondeli, smenaDne, smenyCfg } from '../smeny'
import { svatek } from '../svatky'

export const TYPY = [
  ['revize', 'Revize'],
  ['schuzka', 'Schůzka'],
  ['termin', 'Termín / úřad'],
  ['soukrome', 'Soukromé'],
  ['poznamka', 'Poznámka'],
]
const TYP = Object.fromEntries(TYPY)
const DNY = ['po', 'út', 'st', 'čt', 'pá', 'so', 'ne']
const MESICE = ['leden', 'únor', 'březen', 'duben', 'květen', 'červen', 'červenec', 'srpen', 'září', 'říjen', 'listopad', 'prosinec']

// všechno, co v daný den „visí“: vlastní události, termíny revizí, splatnosti faktur, platnost dokladů
export function useAgenda(from, to) {
  const { db, idx } = useData()
  return useMemo(() => {
    const out = {}
    const push = (d, it) => d && d >= from && d <= to && (out[d] ||= []).push(it)
    db.udalosti.forEach((u) => push(u.datum, { k: 'u' + u.id, kind: u.typ || 'poznamka', title: u.nazev, time: u.cas, done: u.hotovo, u }))
    const rv = {}
    db.revize
      .filter((r) => r.stav !== 'archiv' && r.pristi)
      .forEach((r) => ((rv[r.pristi + '|' + r.objekt_id] ||= []).push(r)))
    Object.entries(rv).forEach(([key, l]) => {
      const [d] = key.split('|')
      const o = idx.objekt[l[0].objekt_id]
      push(d, { k: 'r' + key, kind: 'due', title: o?.nazev || 'Revize', sub: l.map((r) => r.typ).join(', '), href: '#/revize' })
    })
    db.faktury
      .filter((f) => !f.zaplaceno && f.datum_splatnosti)
      .forEach((f) => push(f.datum_splatnosti, { k: 'f' + f.id, kind: 'faktura', title: `Splatnost ${f.cislo}`, sub: idx.klient[f.klient_id]?.zkratka, href: '#/faktury' }))
    db.doklady
      .filter((d) => d.platnost_do)
      .forEach((d) => push(d.platnost_do, { k: 'd' + d.id, kind: 'doklad', title: `Končí platnost: ${d.nazev}`, href: '#/doklady' }))
    db.pristroje
      .filter((p) => p.aktivni && p.kalibrace_dne)
      .forEach((p) => push(iso(addMonths(parse(p.kalibrace_dne), p.interval_mesicu || 24)), { k: 'p' + p.id, kind: 'doklad', title: `Kalibrace ${p.nazev}`, href: '#/doklady' }))
    Object.values(out).forEach((l) => l.sort((a, b) => (a.kind === 'due') - (b.kind === 'due') || (a.time || '99').localeCompare(b.time || '99')))
    return out
  }, [db, idx, from, to])
}

const KRATKE = ['led', 'úno', 'bře', 'dub', 'kvě', 'čvn', 'čvc', 'srp', 'zář', 'říj', 'lis', 'pro']
const KLIENT_BARVA = { PIK: 'mol', MZP: 'mzp', 'V.L.M': 'vlm', KVS: 'kvs' }
const FILTRY = [
  ['vyjezd', 'Výjezdy a zápisy'],
  ['due', 'Termíny podle lhůty'],
  ['faktura', 'Splatnosti faktur'],
  ['doklad', 'Doklady a kalibrace'],
]
const FILTR_KLIC = 'kalendar-filtry'
const nactiFiltry = () => {
  try { return { vyjezd: true, due: false, faktura: true, doklad: true, smeny: true, ...JSON.parse(localStorage.getItem(FILTR_KLIC) || '{}') } } catch { return { vyjezd: true, due: false, faktura: true, doklad: true, smeny: true } }
}
const skupina = (x) => (x.kind === 'due' ? 'due' : x.kind === 'faktura' ? 'faktura' : x.kind === 'doklad' ? 'doklad' : 'vyjezd')
const cisloTydne = (d) => { const t = new Date(d); t.setHours(12, 0, 0, 0); t.setDate(t.getDate() + 3 - ((t.getDay() + 6) % 7)); const j = new Date(t.getFullYear(), 0, 4, 12); return 1 + Math.round(((t - j) / 864e5 - 3 + ((j.getDay() + 6) % 7)) / 7) }
const rozsah = (a, b) => (a.getMonth() === b.getMonth() ? `${a.getDate()}.–${b.getDate()}. ${b.getMonth() + 1}.` : `${a.getDate()}. ${a.getMonth() + 1}. – ${b.getDate()}. ${b.getMonth() + 1}.`)

export default function Kalendar() {
  const { db, idx } = useData()
  const smeny = smenyCfg(db)
  const [smenyEdit, setSmenyEdit] = useState(false)
  const [m, setM] = useState(() => { const d = TODAY(); d.setDate(1); return d })
  const [edit, setEdit] = useState(null)
  const [den, setDen] = useState(null)
  const [f, setF] = useState(nactiFiltry)
  const [toast, say] = useToast()
  const prepni = (k) => setF((o) => { const n = { ...o, [k]: !o[k] }; localStorage.setItem(FILTR_KLIC, JSON.stringify(n)); return n })
  const posun = (n) => setM((x) => addMonths(x, n))
  const naDnes = () => { const d = TODAY(); d.setDate(1); setM(d) }

  // šipky ← → listují měsíce (mimo psaní do formuláře)
  useEffect(() => {
    const h = (e) => {
      if (edit || den || smenyEdit || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return
      if (e.key === 'ArrowLeft') posun(-1)
      if (e.key === 'ArrowRight') posun(1)
    }
    addEventListener('keydown', h)
    return () => removeEventListener('keydown', h)
  }, [edit, den, smenyEdit])
  // v mobilu tažení prstem doleva / doprava
  const touch = useRef(null)
  const onTouchStart = (e) => (touch.current = [e.touches[0].clientX, e.touches[0].clientY])
  const onTouchEnd = (e) => {
    if (!touch.current) return
    const dx = e.changedTouches[0].clientX - touch.current[0], dy = e.changedTouches[0].clientY - touch.current[1]
    if (Math.abs(dx) > 70 && Math.abs(dx) > 2 * Math.abs(dy)) posun(dx < 0 ? 1 : -1)
    touch.current = null
  }

  const start = pondeli(m)
  const tydny = []
  for (let w = new Date(start); w.getMonth() === m.getMonth() || w < m; w.setDate(w.getDate() + 7)) {
    tydny.push(Array.from({ length: 7 }, (_, i) => { const d = new Date(w); d.setDate(w.getDate() + i); d.setHours(0, 0, 0, 0); return d }))
  }
  const agenda = useAgenda(iso(tydny[0][0]), iso(tydny[tydny.length - 1][6]))
  const rok = m.getFullYear()
  const rokAgenda = useAgenda(`${rok}-01-01`, `${rok}-12-31`)
  const today = iso(TODAY())
  const smOn = f.smeny && smeny && smeny.zapnuto !== false
  const sm = (d) => (smOn ? smenaDne(d, smeny) : null)
  const filt = (l) => (l || []).filter((x) => f[skupina(x)])
  const vyjezduMesice = MESICE.map((_, i) => {
    const pre = `${rok}-${String(i + 1).padStart(2, '0')}`
    return Object.entries(rokAgenda).filter(([d]) => d.startsWith(pre)).reduce((s, [, l]) => s + l.filter((x) => skupina(x) === 'vyjezd').length, 0)
  })
  const klientTridy = (x) => {
    const o = x.u?.objekt_id && idx?.objekt[x.u.objekt_id]
    const k = o && idx.klient[o.klient_id]?.zkratka
    return k && KLIENT_BARVA[k] ? `cl-${KLIENT_BARVA[k]}` : ''
  }
  const popis = (x) => {
    const [hlavni, ...zbytek] = (x.title || '').split(' – ')
    const sub = zbytek.join(' – ').replace(/^revize /, '') || x.sub
    return { hlavni, sub }
  }
  const nove = (d) => setEdit({ datum: d || today, nazev: '', typ: 'revize', cas: '' })

  const Chip = ({ x, velky }) => {
    const p = popis(x)
    return (
      <span className={`kc kc-${x.kind} ${klientTridy(x)} ${x.done ? 'done' : ''} ${velky ? 'kc-l' : ''}`} title={[x.title, x.sub].filter(Boolean).join(' – ')}>
        {x.time && <b className="kc-cas">{x.time}</b>}
        <span className="kc-h">{p.hlavni}</span>
        {p.sub && <span className="kc-s">{p.sub}</span>}
      </span>
    )
  }

  return (
    <div className="kal" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
      <div className="kal-top">
        <div className="kal-nav">
          <button className="kal-sip" onClick={() => posun(-1)} aria-label="Předchozí měsíc">‹</button>
          <h1 className="kal-mesic">{MESICE[m.getMonth()]} <span>{rok}</span></h1>
          <button className="kal-sip" onClick={() => posun(1)} aria-label="Další měsíc">›</button>
          <button className="btn ghost sm kal-dnes" onClick={naDnes}>Dnes</button>
        </div>
        <div className="kal-akce">
          <button className="btn ghost" onClick={() => setSmenyEdit(true)}>Nastavit směny</button>
          <button className="btn" onClick={() => nove(den)}>+ Zapsat</button>
        </div>
      </div>

      <nav className="kal-rok" aria-label={`Měsíce roku ${rok}`}>
        <button className="kal-rok-y" onClick={() => setM(new Date(rok - 1, m.getMonth(), 1))} aria-label="Předchozí rok">‹ {rok - 1}</button>
        {MESICE.map((n, i) => (
          <button key={n} className={`kal-rok-m ${i === m.getMonth() ? 'on' : ''} ${rok === TODAY().getFullYear() && i === TODAY().getMonth() ? 'now' : ''}`} onClick={() => setM(new Date(rok, i, 1))} aria-current={i === m.getMonth() ? 'date' : undefined}>
            <span>{KRATKE[i]}</span>
            <i>{vyjezduMesice[i] || ''}</i>
          </button>
        ))}
        <button className="kal-rok-y" onClick={() => setM(new Date(rok + 1, m.getMonth(), 1))} aria-label="Další rok">{rok + 1} ›</button>
      </nav>

      <div className="kal-filtry" role="group" aria-label="Co zobrazit">
        {FILTRY.map(([k, l]) => (
          <button key={k} className={`kal-f kal-f-${k} ${f[k] ? 'on' : ''}`} aria-pressed={!!f[k]} onClick={() => prepni(k)}>{l}</button>
        ))}
        {smeny && smeny.zapnuto !== false && (
          <button className={`kal-f kal-f-smeny ${f.smeny ? 'on' : ''}`} aria-pressed={!!f.smeny} onClick={() => prepni('smeny')}>
            Směny <i className="sw sw-R" /><i className="sw sw-O" /><i className="sw sw-N" />
          </button>
        )}
      </div>

      <div className="kal-grid hide-m" role="grid">
        <div className="kal-hd kal-hd-t">týden</div>
        {DNY.map((d, i) => <div key={d} className={`kal-hd ${i > 4 ? 'we' : ''}`}>{d}</div>)}
        {tydny.map((w) => {
          const s = sm(w[0])
          return [
            <div key={'t' + iso(w[0])} className={`kal-tyden ${s ? 'ts-' + s : ''}`}>
              <span className="kal-tc">{cisloTydne(w[0])}.</span>
              {s && <span className="kal-ts">{NAZEV[s]}</span>}
            </div>,
            ...w.map((d, i) => {
              const k = iso(d)
              const l = filt(agenda[k])
              const sv = svatek(k)
              const out = d.getMonth() !== m.getMonth()
              return (
                <button
                  key={k}
                  className={`kal-den ${out ? 'out' : ''} ${k === today ? 'today' : ''} ${i > 4 ? 'we' : ''} ${s ? 'ds-' + s : ''} ${sv ? 'sv' : ''}`}
                  onClick={() => setDen(k)}
                  aria-label={`${d.getDate()}. ${d.getMonth() + 1}.${sv ? ', ' + sv : ''}${l.length ? `, ${l.length} záznamů` : ''}`}
                >
                  <span className="kal-dn">{d.getDate()}</span>
                  {sv && <span className="kal-sv">{sv}</span>}
                  {l.slice(0, 3).map((x) => <Chip key={x.k} x={x} />)}
                  {l.length > 3 && <span className="kal-vic">+ {l.length - 3} další</span>}
                </button>
              )
            }),
          ]
        })}
      </div>

      <div className="show-m kal-list">
        {tydny.map((w) => {
          const s = sm(w[0])
          const dny = w.filter((d) => d.getMonth() === m.getMonth() && (filt(agenda[iso(d)]).length || svatek(iso(d)) || iso(d) === today))
          return (
            <section key={iso(w[0])} className={`kal-lt ${s ? 'ts-' + s : ''}`}>
              <header>
                <span>{cisloTydne(w[0])}. týden · {rozsah(w[0], w[6])}</span>
                {s && <b>{NAZEV[s]}</b>}
              </header>
              {dny.length === 0 && <p className="kal-prazdno">Nic naplánováno</p>}
              {dny.map((d) => {
                const k = iso(d)
                return (
                  <button key={k} className={`kal-ld ${k === today ? 'today' : ''} ${d.getDay() % 6 === 0 ? 'we' : ''} ${svatek(k) ? 'sv' : ''}`} onClick={() => setDen(k)}>
                    <span className="kal-ld-d"><b>{d.getDate()}.</b>{DNY[(d.getDay() + 6) % 7]}</span>
                    <span className="kal-ld-l">
                      {svatek(k) && <span className="kal-sv">{svatek(k)}</span>}
                      {filt(agenda[k]).map((x) => <Chip key={x.k} x={x} velky />)}
                    </span>
                  </button>
                )
              })}
            </section>
          )
        })}
      </div>

      <p className="kal-tip small faint hide-m">Tip: měsíce listujete šipkami ← → na klávesnici. Kliknutím na den zobrazíte detail nebo přidáte zápis.</p>

      {den && !edit && (
        <Modal title={parse(den).toLocaleDateString('cs-CZ', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} onClose={() => setDen(null)}>
          <div className="kal-det-meta">
            {sm(den) && <span className={`kal-pill ts-${sm(den)}`}>{NAZEV[sm(den)]} směna</span>}
            {svatek(den) && <span className="kal-sv">{svatek(den)}</span>}
          </div>
          {(agenda[den] || []).length === 0 && <div className="muted">Na tento den nic není.</div>}
          <div className="rows">
            {(agenda[den] || []).map((x) => (
              <div className="row" key={x.k}>
                <div style={{ minWidth: 0 }}>
                  <Chip x={x} velky />
                  <div className="s" style={{ marginTop: 4 }}>{[x.u ? TYP[x.u.typ] : null, x.u?.poznamka].filter(Boolean).join(' · ')}</div>
                </div>
                {x.u ? (
                  <button className="btn ghost sm" onClick={() => setEdit(x.u)}>Upravit</button>
                ) : (
                  <a className="small" href={x.href} onClick={() => setDen(null)}>Otevřít</a>
                )}
              </div>
            ))}
          </div>
          <div className="actions">
            <button className="btn ghost" onClick={() => setDen(null)}>Zavřít</button>
            <button className="btn" onClick={() => nove(den)}>Zapsat na tento den</button>
          </div>
        </Modal>
      )}
      {edit && <UdalostForm initial={edit} onClose={() => setEdit(null)} onSaved={say} />}
      {smenyEdit && <SmenyForm onClose={() => setSmenyEdit(false)} onSaved={say} />}
      {toast}
    </div>
  )
}

export function UdalostForm({ initial, onClose, onSaved }) {
  const { db, save, remove } = useData()
  const [u, setU] = useState(initial)
  const [confirm, setConfirm] = useState(false)
  const set = (k) => (e) => setU({ ...u, [k]: e.target.value })
  const objekty = [...db.objekty].sort((a, b) => a.nazev.localeCompare(b.nazev, 'cs'))
  return (
    <Modal title={u.id ? 'Upravit zápis' : 'Zapsat do kalendáře'} onClose={onClose}>
      <label>Co<input className="input" autoFocus value={u.nazev} onChange={set('nazev')} placeholder="např. Revize MOL 513, zubař, odevzdat zprávy" /></label>
      <div className="two">
        <label>Den<input className="input" type="date" value={u.datum} onChange={set('datum')} /></label>
        <label>Čas<input className="input" type="time" value={u.cas || ''} onChange={set('cas')} /></label>
      </div>
      <div className="two">
        <label>
          Druh
          <select className="select" value={u.typ || 'poznamka'} onChange={set('typ')}>
            {TYPY.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
        <label>
          Objekt (nepovinné)
          <select className="select" value={u.objekt_id || ''} onChange={set('objekt_id')}>
            <option value="">–</option>
            {objekty.map((o) => <option key={o.id} value={o.id}>{o.nazev}</option>)}
          </select>
        </label>
      </div>
      <label>Poznámka<input className="input" value={u.poznamka || ''} onChange={set('poznamka')} /></label>
      {u.id && (
        <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input type="checkbox" checked={!!u.hotovo} onChange={(e) => setU({ ...u, hotovo: e.target.checked })} /> Hotovo
        </label>
      )}
      <div className="actions">
        {u.id && (confirm ? (
          <button className="btn danger" style={{ marginRight: 'auto' }} onClick={async () => { await remove('udalosti', u.id); onSaved('Zápis smazán'); onClose() }}>Opravdu smazat</button>
        ) : (
          <button className="btn ghost" style={{ marginRight: 'auto' }} onClick={() => setConfirm(true)}>Smazat</button>
        ))}
        <button className="btn ghost" onClick={onClose}>Zrušit</button>
        <button
          className="btn"
          disabled={!u.nazev || !u.datum}
          onClick={async () => {
            try {
              await save('udalosti', {
                ...(u.id ? { id: u.id } : {}),
                datum: u.datum, cas: u.cas || null, nazev: u.nazev, typ: u.typ || 'poznamka',
                objekt_id: u.objekt_id ? Number(u.objekt_id) : null, poznamka: u.poznamka || null, hotovo: !!u.hotovo,
              })
              onSaved(u.id ? 'Zápis uložen' : `Zapsáno na ${fmtDate(u.datum)}`)
              onClose()
            } catch (e) {
              onSaved('Uložení selhalo: ' + e.message)
            }
          }}
        >
          {u.id ? 'Uložit' : 'Zapsat'}
        </button>
      </div>
    </Modal>
  )
}

function SmenyForm({ onClose, onSaved }) {
  const { db, save } = useData()
  const row = (db.nastaveni || []).find((r) => r.klic === 'smeny')
  const [od, setOd] = useState(row?.hodnota?.od || iso(pondeli(TODAY())))
  const [smena, setSmena] = useState(row?.hodnota?.smena || 'N')
  const [zapnuto, setZapnuto] = useState(row?.hodnota?.zapnuto !== false)
  const cfg = { od, smena, zapnuto: true }
  const nahled = Array.from({ length: 6 }, (_, i) => { const d = pondeli(parse(od)); d.setDate(d.getDate() + 7 * i); return d })
  return (
    <Modal title="Směny v zaměstnání" onClose={onClose}>
      <p className="small muted" style={{ marginTop: 0 }}>Turnus po týdnech: noční → odpolední → ranní → noční … Zadejte jeden týden a jakou v něm máte směnu, ostatní týdny se dopočítají.</p>
      <div className="two">
        <label>Týden od (pondělí)<input className="input" type="date" value={od} onChange={(e) => setOd(e.target.value)} /></label>
        <label>
          Směna v tom týdnu
          <select className="select" value={smena} onChange={(e) => setSmena(e.target.value)}>
            {PORADI.map((x) => <option key={x} value={x}>{NAZEV[x]}</option>)}
          </select>
        </label>
      </div>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <input type="checkbox" checked={zapnuto} onChange={(e) => setZapnuto(e.target.checked)} /> Zobrazovat směny v kalendáři
      </label>
      <div className="small" style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
        {od && nahled.map((d) => <span key={iso(d)} className={`smena smena-${smenaDne(d, cfg)}`}>{fmtDate(iso(d))}: {NAZEV[smenaDne(d, cfg)]}</span>)}
      </div>
      <div className="actions">
        <button className="btn ghost" onClick={onClose}>Zrušit</button>
        <button
          className="btn"
          disabled={!od}
          onClick={async () => {
            try {
              const hodnota = { od: iso(pondeli(parse(od))), smena, zapnuto }
              await save('nastaveni', row ? { id: row.id, hodnota } : { klic: 'smeny', hodnota })
              onSaved('Směny uloženy')
              onClose()
            } catch (e) {
              onSaved('Uložení selhalo: ' + e.message)
            }
          }}
        >
          Uložit
        </button>
      </div>
    </Modal>
  )
}
