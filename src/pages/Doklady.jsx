import { useEffect, useRef, useState } from 'react'
import { useData } from '../data'
import { addMonths, fmtDate, iso, parse, supabase } from '../lib'
import { kvGet, kvSet } from '../offline'
import { Due, Icon, Modal, useToast } from '../ui'

const nextCal = (p) => (p.kalibrace_dne ? iso(addMonths(parse(p.kalibrace_dne), p.interval_mesicu || 24)) : null)

// Soubory dokladů leží v soukromém úložišti 'prilohy' ve složce doklady/<id>/.
// Sloupec doklady.soubor = JSON seznam [{ n: název, c: cesta v úložišti, t: typ, s: velikost }];
// položka bez c = soubor, který se teprve má nahrát (aplikace ho pozná podle názvu).
const BUCKET = 'prilohy'
const RANK = { 'osvědčení': 0, 'oprávnění': 1, 'zkouška': 2, 'živnost': 3, 'kalibrace': 4, 'školení': 5, 'vzdělání': 6 }
const isImg = (f) => (f.t || '').startsWith('image/') || /\.(jpe?g|png|webp|heic)$/i.test(f.n || '')
const velikost = (b) => (b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} kB`)
const klic = (s) => String(s || '').normalize('NFC').toLowerCase().replace(/\.(jpe?g)$/, '.jpg').trim()
const stejne = (a, b) => klic(a) === klic(b)

export function soubory(x) {
  const s = x?.soubor
  if (!s) return []
  if (s.trim().startsWith('[')) {
    try { return JSON.parse(s) } catch { return [] }
  }
  return [{ n: s.split('/').pop() }] // starší zápis: jen cesta ve složce na počítači
}

// fotka dokladu: zmenšit na max 2600 px (čitelné, ale ne 4 MB)
async function zmensit(file) {
  if (!file.type.startsWith('image/') || file.type === 'image/gif' || file.size < 900e3) return file
  try {
    const bmp = await createImageBitmap(file)
    const k = Math.min(1, 2600 / Math.max(bmp.width, bmp.height))
    const c = document.createElement('canvas')
    c.width = Math.round(bmp.width * k)
    c.height = Math.round(bmp.height * k)
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height)
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85))
    return blob && blob.size < file.size ? new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : file
  } catch {
    return file
  }
}

async function nahratSoubor(dokladId, file) {
  const f = await zmensit(file)
  const c = `doklady/${dokladId}/${Date.now()}-${f.name.normalize('NFD').replace(/[^\w.-]+/g, '_')}`
  const { error } = await supabase.storage.from(BUCKET).upload(c, f, { contentType: f.type || 'application/octet-stream' })
  if (error) throw error
  kvSet('dok:' + c, f)
  return { c, t: f.type || null, s: f.size }
}

// odkazy na soubory: online podepsaný odkaz (a kopie do zařízení), bez signálu kopie ze zařízení
function useUrls(cesty) {
  const [urls, setUrls] = useState({})
  const key = cesty.join('|')
  useEffect(() => {
    let pryc = false
    const chybi = cesty.filter((c) => !urls[c])
    if (!chybi.length) return
    ;(async () => {
      const m = {}
      if (navigator.onLine) {
        const { data } = await supabase.storage.from(BUCKET).createSignedUrls(chybi, 3600)
        ;(data || []).forEach((d, i) => d.signedUrl && (m[chybi[i]] = d.signedUrl))
      }
      for (const c of chybi.filter((c) => !m[c])) {
        const b = await kvGet('dok:' + c)
        if (b) m[c] = URL.createObjectURL(b)
      }
      if (!pryc) setUrls((u) => ({ ...u, ...m }))
      // kopie do zařízení, ať jsou doklady po ruce i bez signálu
      for (const c of chybi.filter((c) => m[c]?.startsWith('http'))) {
        if (await kvGet('dok:' + c)) continue
        try { const r = await fetch(m[c]); if (r.ok) await kvSet('dok:' + c, await r.blob()) } catch {}
      }
    })()
    return () => { pryc = true }
  }, [key])
  return urls
}

export default function Doklady() {
  const { db, save } = useData()
  const [d, setD] = useState(null)
  const [p, setP] = useState(null)
  const [view, setView] = useState(null)
  const [busy, setBusy] = useState(null)
  const [zprava, setZprava] = useState(null)
  const [toast, say] = useToast()
  const hromadne = useRef(null)
  const slozka = useRef(null)
  const pr = [...db.pristroje].sort((a, b) => Number(b.aktivni) - Number(a.aktivni))
  const klPristroje = (x) => (x.typ === 'kalibrace' ? db.pristroje.find((q) => q.vyrobni_cislo && q.vyrobni_cislo === x.cislo) : null)
  const platiDo = (x) => x.platnost_do || (klPristroje(x) && nextCal(klPristroje(x))) || null
  const dok = [...db.doklady].sort((a, b) => (RANK[a.typ] ?? 9) - (RANK[b.typ] ?? 9) || String(b.vydano || '').localeCompare(String(a.vydano || '')))
  const chybi = db.doklady.reduce((n, x) => n + soubory(x).filter((f) => !f.c).length, 0)
  const vsechnyCesty = db.doklady.flatMap((x) => soubory(x).filter((f) => f.c).map((f) => f.c)).join('|')
  const urls = useUrls(vsechnyCesty ? vsechnyCesty.split('|') : [])

  // soubory vybrané najednou: každý se přiřadí k dokladu, kde čeká soubor stejného jména
  async function nahratHromadne(files) {
    const zmeny = {}
    const nesparovane = []
    let ok = 0
    const arr = [...files]
    for (let i = 0; i < arr.length; i++) {
      setBusy(`Nahrávám ${i + 1} z ${arr.length}…`)
      const f = arr[i]
      const x = db.doklady.find((x) => (zmeny[x.id] || soubory(x)).some((s) => !s.c && stejne(s.n, f.name)))
      if (!x) { nesparovane.push(f.name); continue }
      try {
        const list = zmeny[x.id] || soubory(x)
        const k = list.findIndex((s) => !s.c && stejne(s.n, f.name))
        list[k] = { ...list[k], ...(await nahratSoubor(x.id, f)) }
        zmeny[x.id] = list
        ok++
      } catch (e) {
        nesparovane.push(`${f.name} (${e.message})`)
      }
    }
    for (const [id, list] of Object.entries(zmeny)) await save('doklady', { id: Number(id), soubor: JSON.stringify(list) })
    setBusy(null)
    setZprava({ ok, nesparovane })
  }

  return (
    <>
      <div className="head">
        <div>
          <h1>Doklady a přístroje</h1>
          <p>Osvědčení, oprávnění, zkoušky, živnostenský list a kalibrace měřicích přístrojů · <a href="#/import">Nahrát úpravy ze souboru</a></p>
        </div>
      </div>
      {chybi > 0 && (
        <section className="panel" style={{ marginBottom: 14 }}>
          <h2>Nahrát soubory k dokladům</h2>
          <p className="small muted" style={{ margin: '0 0 10px' }}>
            U dokladů chybí {chybi} {chybi === 1 ? 'soubor' : chybi < 5 ? 'soubory' : 'souborů'}. Na počítači klikněte na <b>Vybrat složku</b> a zvolte složku <b>CLAUDE - o mě</b> na ploše. Aplikace z ní vezme jen soubory dokladů (podle názvu, i z podsložek), ostatní nechá být. Soubory se uloží jen do vašeho soukromého úložiště a pak je uvidíte i v telefonu.
          </p>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn" disabled={!!busy} onClick={() => slozka.current.click()}>{busy || 'Vybrat složku'}</button>
            <button className="btn ghost" disabled={!!busy} onClick={() => hromadne.current.click()}>Vybrat jednotlivé soubory</button>
          </div>
          <input ref={slozka} type="file" multiple hidden webkitdirectory="" onChange={(e) => { nahratHromadne(e.target.files); e.target.value = '' }} />
          <input ref={hromadne} type="file" multiple hidden accept="image/*,application/pdf" onChange={(e) => { nahratHromadne(e.target.files); e.target.value = '' }} />
          {zprava && <p className="small" style={{ marginTop: 8 }}>Nahráno souborů: {zprava.ok}.{zprava.nesparovane.length > 0 && <span className="faint"> Ostatních souborů přeskočeno: {zprava.nesparovane.length}.</span>}</p>}
        </section>
      )}
      <div className="grid g-two">
        <section className="panel">
          <h2>Moje doklady<button className="link small" onClick={() => setD({})}>Přidat doklad</button></h2>
          <div className="rows">
            {dok.map((x) => {
              const fs = soubory(x)
              const nahled = fs.find((f) => f.c && isImg(f) && urls[f.c])
              const pd = platiDo(x)
              return (
                <button key={x.id} className="row rowbtn dok-row" onClick={() => setView(x)}>
                  <span className="dok-nahled">{nahled ? <img src={urls[nahled.c]} alt="" loading="lazy" /> : <Icon name="doc" size={18} />}</span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="t">{x.nazev}</div>
                    <div className="s">
                      {[x.typ, x.cislo, x.vydano && `vydáno ${fmtDate(x.vydano)}`, pd && `${x.platnost_do ? 'platí' : 'kalibrace'} do ${fmtDate(pd)}`].filter(Boolean).join(' · ')}
                    </div>
                    <div className="s faint">{fs.length ? `${fs.filter((f) => f.c).length} z ${fs.length} ${fs.length === 1 ? 'souboru' : 'souborů'}` : 'bez souboru'}</div>
                  </div>
                  {pd ? <Due date={pd} showDate={false} /> : <span className="faint small">{x.typ === 'kalibrace' ? '–' : 'bez omezení'}</span>}
                </button>
              )
            })}
          </div>
        </section>
        <section className="panel">
          <h2>Měřicí přístroje<button className="link small" onClick={() => setP({ interval_mesicu: 24, aktivni: true })}>Přidat přístroj</button></h2>
          <div className="rows">
            {pr.map((x) => {
              const kl = db.doklady.find((d) => d.typ === 'kalibrace' && x.vyrobni_cislo && d.cislo === x.vyrobni_cislo)
              return (
                <div key={x.id} className="row" style={{ opacity: x.aktivni ? 1 : 0.55 }}>
                  <div style={{ flex: 1 }}>
                    <button className="link t" style={{ padding: 0, textAlign: 'left' }} onClick={() => setP(x)}>{x.nazev}</button>{!x.aktivni && <span className="faint small"> (vyřazený)</span>}
                    <div className="s">
                      v. č. {x.vyrobni_cislo || '–'}
                      {x.kalibracni_list && `, KL ${x.kalibracni_list}`}
                      {x.kalibrace_dne ? `, kalibrace ${fmtDate(x.kalibrace_dne)}` : ', datum kalibrace chybí'}
                    </div>
                    {x.poznamka && <div className="s faint">{x.poznamka}</div>}
                    {kl && <button className="link small" style={{ padding: 0 }} onClick={() => setView(kl)}>Zobrazit kalibrační list</button>}
                  </div>
                  {x.aktivni && nextCal(x) ? <Due date={nextCal(x)} showDate={false} /> : <span className="faint small">–</span>}
                </div>
              )
            })}
          </div>
        </section>
      </div>
      {view && <DokladDetail doklad={db.doklady.find((q) => q.id === view.id) || view} urls={urls} platiDo={platiDo} onEdit={(x) => { setView(null); setD(x) }} onClose={() => setView(null)} />}
      {d && <DokladForm initial={d} onClose={() => setD(null)} onSaved={(v) => { say('Doklad uložen'); if (!d.id && v) setView(v) }} />}
      {p && <PristrojForm initial={p} onClose={() => setP(null)} onSaved={() => say('Přístroj uložen')} />}
      {toast}
    </>
  )
}

// detail dokladu: náhled všech stránek, otevření v plné velikosti, přidání/odebrání souboru
function DokladDetail({ doklad: x, urls, platiDo, onEdit, onClose }) {
  const { save } = useData()
  const [busy, setBusy] = useState(null)
  const [err, setErr] = useState(null)
  const [del, setDel] = useState(null)
  const pridat = useRef(null)
  const fs = soubory(x)
  const pd = platiDo(x)

  async function pridatSoubory(files) {
    setErr(null)
    const list = [...fs]
    const arr = [...files]
    for (let i = 0; i < arr.length; i++) {
      setBusy(`Nahrávám ${i + 1} z ${arr.length}…`)
      try {
        const f = arr[i]
        const k = list.findIndex((s) => !s.c && stejne(s.n, f.name))
        const v = { n: f.name, ...(await nahratSoubor(x.id, f)) }
        if (k >= 0) list[k] = v
        else list.push(v)
      } catch (e) {
        setErr(`${arr[i].name}: ${e.message}`)
      }
    }
    await save('doklady', { id: x.id, soubor: JSON.stringify(list) })
    setBusy(null)
  }

  async function odebrat(i) {
    const f = fs[i]
    if (f.c) await supabase.storage.from(BUCKET).remove([f.c])
    await save('doklady', { id: x.id, soubor: JSON.stringify(fs.filter((_, j) => j !== i)) })
    setDel(null)
  }

  return (
    <Modal title={x.nazev} onClose={onClose}>
      <div className="small muted">
        {[x.typ, x.cislo && `č. ${x.cislo}`, x.vydano && `vydáno ${fmtDate(x.vydano)}`].filter(Boolean).join(' · ')}
      </div>
      {pd ? <div><Due date={pd} /> <span className="small muted">{x.platnost_do ? 'platnost' : 'další kalibrace'}</span></div> : null}
      {x.poznamka && <div className="small">{x.poznamka}</div>}
      <div className="dok-stranky">
        {fs.map((f, i) => (
          <div key={i} className="dok-stranka">
            {!f.c ? (
              <div className="small faint">{f.n} – soubor zatím není nahraný</div>
            ) : isImg(f) ? (
              urls[f.c] ? <a href={urls[f.c]} target="_blank" rel="noreferrer" title="Otevřít v plné velikosti"><img src={urls[f.c]} alt={f.n} /></a> : <div className="small faint">Načítám {f.n}…</div>
            ) : (
              <a className="btn ghost" href={urls[f.c] || '#'} target="_blank" rel="noreferrer" style={{ textDecoration: 'none', display: 'inline-flex', gap: 6, alignItems: 'center' }}><Icon name="doc" size={16} />Otevřít {f.n}</a>
            )}
            <div className="small faint dok-stranka-pata">
              <span>{f.c ? f.n : ''}{f.s ? ` · ${velikost(f.s)}` : ''}</span>
              <button className={`link small ${del === i ? 'err' : ''}`} onClick={() => (del === i ? odebrat(i) : setDel(i))}>{del === i ? 'opravdu odebrat' : 'odebrat'}</button>
            </div>
          </div>
        ))}
      </div>
      {busy && <div className="small muted">{busy}</div>}
      {err && <div className="small err">Nahrání selhalo: {err}</div>}
      <input ref={pridat} type="file" multiple hidden accept="image/*,application/pdf" onChange={(e) => { pridatSoubory(e.target.files); e.target.value = '' }} />
      <div className="actions">
        <button className="btn ghost" style={{ marginRight: 'auto' }} onClick={() => onEdit(x)}>Upravit údaje</button>
        <button className="btn ghost" disabled={!!busy} onClick={() => pridat.current.click()}>Přidat soubor / fotku</button>
        <button className="btn" onClick={onClose}>Zavřít</button>
      </div>
    </Modal>
  )
}

function DokladForm({ initial, onClose, onSaved }) {
  const { save } = useData()
  const [x, setX] = useState(initial)
  const f = (k, l, t = 'text') => <label>{l}<input className="input" type={t} value={x[k] || ''} onChange={(e) => setX({ ...x, [k]: e.target.value })} /></label>
  return (
    <Modal title={x.id ? 'Upravit doklad' : 'Nový doklad'} onClose={onClose}>
      {f('nazev', 'Název')}
      <div className="two">{f('typ', 'Typ')}{f('cislo', 'Číslo')}</div>
      <div className="two">{f('vydano', 'Vydáno', 'date')}{f('platnost_do', 'Platí do', 'date')}</div>
      {f('poznamka', 'Poznámka')}
      <div className="actions">
        <button className="btn ghost" onClick={onClose}>Zrušit</button>
        <button className="btn" disabled={!x.nazev} onClick={async () => {
          const { created_at, ...row } = x
          const v = await save('doklady', { ...row, vydano: row.vydano || null, platnost_do: row.platnost_do || null })
          onSaved(v); onClose()
        }}>Uložit doklad</button>
      </div>
    </Modal>
  )
}

function PristrojForm({ initial, onClose, onSaved }) {
  const { save } = useData()
  const [x, setX] = useState(initial)
  const f = (k, l, t = 'text') => <label>{l}<input className="input" type={t} value={x[k] ?? ''} onChange={(e) => setX({ ...x, [k]: e.target.value })} /></label>
  return (
    <Modal title={x.id ? 'Upravit přístroj' : 'Nový přístroj'} onClose={onClose}>
      {f('nazev', 'Název')}
      <div className="two">{f('vyrobni_cislo', 'Výrobní číslo')}{f('kalibracni_list', 'Kalibrační list')}</div>
      <div className="two">{f('kalibrace_dne', 'Kalibrace dne', 'date')}{f('interval_mesicu', 'Interval (měsíce)', 'number')}</div>
      <label style={{ flexDirection: 'row', alignItems: 'center', gap: 8, display: 'flex' }}>
        <input type="checkbox" checked={!!x.aktivni} onChange={(e) => setX({ ...x, aktivni: e.target.checked })} /> Přístroj používám
      </label>
      <div className="actions">
        <button className="btn ghost" onClick={onClose}>Zrušit</button>
        <button className="btn" disabled={!x.nazev} onClick={async () => {
          const { created_at, ...row } = x
          await save('pristroje', { ...row, kalibrace_dne: row.kalibrace_dne || null, interval_mesicu: Number(row.interval_mesicu) || 24 })
          onSaved(); onClose()
        }}>Uložit přístroj</button>
      </div>
    </Modal>
  )
}
