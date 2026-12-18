import * as React from "react"

// Paylaşımlı yolculuk rota planlayıcı + Yandex harita önizlemesi.
// Her yolcunun biniş noktası kendi inişinden önce gelmek şartıyla tüm durak sıralamaları denenir,
// toplam yolu en kısa olan sıralama seçilir (en fazla 3 yolcu = 6 durak → 720 permütasyon, anlık).

export type LatLng = [number, number]
export type Passenger = { name: string; from: string; to: string; fromCoord: LatLng; toCoord: LatLng; isMe?: boolean }
export type Stop = { kind: "pickup" | "drop"; passenger: number; isMe?: boolean; label: string; shortLabel: string; address: string; coord: LatLng }

export const PASSENGER_COLORS = ["#3a3af4", "#0e8a5f", "#d97706"]

const toRad = (d: number) => (d * Math.PI) / 180
export function haversineKm(a: LatLng, b: LatLng) {
    const dLat = toRad(b[0] - a[0])
    const dLng = toRad(b[1] - a[1])
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLng / 2) ** 2
    return 2 * 6371 * Math.asin(Math.sqrt(h))
}

export function planSharedStops(passengers: Passenger[]): { stops: Stop[]; km: number } {
    const all: Stop[] = []
    passengers.forEach((p, i) => {
        const isMe = Boolean(p.isMe || p.name === "Siz")
        const who = isMe ? "Siz" : `Yolcu ${i + 1}`
        const shortWho = isMe ? "Siz" : `Y${i + 1}`
        all.push({ kind: "pickup", passenger: i, isMe, label: `${who} Biniş`, shortLabel: shortWho, address: p.from, coord: p.fromCoord })
        all.push({ kind: "drop", passenger: i, isMe, label: `${who} İniş`, shortLabel: shortWho, address: p.to, coord: p.toCoord })
    })
    let best: Stop[] = all
    let bestKm = Infinity
    const used = new Array(all.length).fill(false)
    const cur: Stop[] = []
    const walk = (km: number) => {
        if (km >= bestKm) return
        if (cur.length === all.length) {
            bestKm = km
            best = [...cur]
            return
        }
        all.forEach((s, i) => {
            if (used[i]) return
            // iniş, aynı yolcunun binişinden önce gelemez
            if (s.kind === "drop" && !cur.some((c) => c.passenger === s.passenger && c.kind === "pickup")) return
            used[i] = true
            const add = cur.length ? haversineKm(cur[cur.length - 1].coord, s.coord) : 0
            cur.push(s)
            walk(km + add)
            cur.pop()
            used[i] = false
        })
    }
    walk(0)
    return { stops: best, km: Math.round(bestKm * 1.3 * 10) / 10 } // 1.3: kuş uçuşu → yaklaşık yol
}

export function normalFare(km: number) {
    return Math.max(250, Math.round((50 + km * 45) / 5) * 5)
}

export type PassengerFare = {
    soloFare: number
    sharedFare: number
    savingsPct: number
    directKm: number
}

/**
 * Seçenek B: Toplam ortak rota üzerinden oransal bölüşüm.
 * Garanti: Bir yolcunun paylaşımlı ücreti ASLA kendi normal (tekil) ücretini geçemez.
 */
export function calculateSharedFares(
    passengers: Passenger[],
    totalSharedKm: number,
    capacity = 2
): { fares: PassengerFare[]; poolTotal: number } {
    const directKms = passengers.map((p) => Math.max(1, Math.round(haversineKm(p.fromCoord, p.toCoord) * 1.3 * 10) / 10))
    const soloFares = directKms.map((km) => normalFare(km))
    const poolTotal = Math.round(((50 + totalSharedKm * 45) * 1.15) / 5) * 5

    // Henüz tek yolcu varsa, kapasite dolduğundaki tahmini kişi başı payı hesapla
    const effectiveDivisor = passengers.length === 1 ? Math.max(2, capacity) : 1
    const sumDirect = directKms.reduce((a, b) => a + b, 0) || 1

    const fares = passengers.map((_, i) => {
        const soloFare = soloFares[i]
        const rawShare =
            passengers.length === 1
                ? Math.round((poolTotal / effectiveDivisor) / 5) * 5
                : Math.round((poolTotal * (directKms[i] / sumDirect)) / 5) * 5
        // KESİN KURAL: Paylaşımlı ücret asla normal ücreti geçemez (her zaman en az 10 TL daha ucuz)
        const maxAllowed = Math.max(100, Math.min(soloFare - 10, Math.round((soloFare * 0.85) / 5) * 5))
        const sharedFare = Math.min(maxAllowed, Math.max(100, rawShare))
        const savingsPct = Math.max(1, Math.round(((soloFare - sharedFare) / soloFare) * 100))
        return { soloFare, sharedFare, savingsPct, directKm: directKms[i] }
    })

    return { fares, poolTotal }
}

export type SharedCandidate = {
    id: string
    from: string
    to: string
    time: string
    isShared: boolean
    capacity: number
    filled: number
    fromLat?: number
    fromLng?: number
    toLat?: number
    toLng?: number
    ts?: number
    passengers?: Passenger[]
}

export type EfficientMatch<T extends SharedCandidate = SharedCandidate> = {
    ride: T
    score: number
    sharedFare: number
    soloFare: number
    savingsPct: number
    extraKm: number
    extraMin: number
    tag: string
    onTheWay: boolean
}

function bearingDeg(a: LatLng, b: LatLng) {
    const y = Math.sin(toRad(b[1] - a[1])) * Math.cos(toRad(b[0]))
    const x =
        Math.cos(toRad(a[0])) * Math.sin(toRad(b[0])) -
        Math.sin(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.cos(toRad(b[1] - a[1]))
    return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360
}

/**
 * Yol Üstü (Marjinal Sapma / Koridor) + Fiyat/Süre Verimlilik Motoru.
 * Başlangıçlar uzak olsa bile (ör. Çaydaçıra→Havalimanı aracına Çarşı→Havalimanı katılması)
 * aracı çok az saptırıyorsa (≤3 km veya ≤%30) ve yön aynıysa (≤50°) yakalar;
 * Seçenek B ile kullanıcının kendi ücretini hesaplayıp en verimli + en ucuz sırayla döner.
 */
export function findBestSharedMatches<T extends SharedCandidate>(
    userFrom: LatLng,
    userTo: LatLng,
    candidates: T[],
    userFromLabel = "Alış noktanız",
    userToLabel = "Varış noktanız"
): EfficientMatch<T>[] {
    const userDirectAir = haversineKm(userFrom, userTo)
    if (userDirectAir < 0.3) return []
    const userBearing = bearingDeg(userFrom, userTo)
    const me: Passenger = { name: "Siz", from: userFromLabel, to: userToLabel, fromCoord: userFrom, toCoord: userTo }
    const results: EfficientMatch<T>[] = []

    for (const ride of candidates) {
        if (!ride.isShared || ride.filled >= ride.capacity) continue
        if (ride.ts && ride.ts <= Date.now()) continue
        if (ride.fromLat == null || ride.fromLng == null || ride.toLat == null || ride.toLng == null) continue

        const apFrom: LatLng = [ride.fromLat, ride.fromLng]
        const apTo: LatLng = [ride.toLat, ride.toLng]
        const apAir = haversineKm(apFrom, apTo)
        if (apAir < 0.3) continue

        // 1) Yön uyumu kontrolü (aynı koridor yönü ≤ 50°)
        const rawDiff = Math.abs(userBearing - bearingDeg(apFrom, apTo))
        const angle = Math.min(rawDiff, 360 - rawDiff)
        if (angle > 50) continue

        // 2) Mevcut yolcular + yeni yolcu için en kısa ortak rota ve marjinal sapma (detour)
        const existing: Passenger[] = [
            { name: "Yolcu 1", from: ride.from, to: ride.to, fromCoord: apFrom, toCoord: apTo },
            ...(ride.passengers || []),
        ].slice(0, 2)
        const before = planSharedStops(existing)
        const withUser = [...existing, me]
        const after = planSharedStops(withUser)

        const extraKm = Math.max(0, Math.round((after.km - before.km) * 10) / 10)
        const detourRatio = extraKm / Math.max(2, before.km)
        // Yeni yolcuyu almak mevcut rotayı en fazla 3.2 km veya %32 uzatabilir (yol üstüyse ~0 km!)
        if (extraKm > 3.2 && detourRatio > 0.32) continue

        // 3) Seçenek B ile kullanıcının kendi ödeyeceği net ücret (asla normal ücreti geçmez)
        const { fares } = calculateSharedFares(withUser, after.km, ride.capacity)
        const myFare = fares[fares.length - 1]
        if (!myFare) continue

        // 4) Çok kriterli verimlilik skoru: %45 tasarruf + %30 düşük sapma + %15 doluluk + %10 yön uyumu
        const extraMin = Math.max(1, Math.round(extraKm * 2.2))
        const savingsScore = Math.min(100, (myFare.savingsPct / 60) * 100)
        const detourScore = Math.max(0, 100 - extraKm * 24)
        const occupancyScore = (ride.filled / Math.max(2, ride.capacity)) * 100
        const angleScore = Math.max(0, 100 - angle * 2)
        const score = Math.round(savingsScore * 0.45 + detourScore * 0.3 + occupancyScore * 0.15 + angleScore * 0.1)

        if (score < 48) continue
        const onTheWay = extraKm <= 1.2
        const tag = onTheWay ? "Yol üstü eşleşme" : score >= 78 ? "Çok verimli" : "Uygun rota"

        results.push({
            ride,
            score,
            sharedFare: myFare.sharedFare,
            soloFare: myFare.soloFare,
            savingsPct: myFare.savingsPct,
            extraKm,
            extraMin,
            tag,
            onTheWay,
        })
    }

    return results.sort((a, b) => b.score - a.score || a.sharedFare - b.sharedFare)
}

/** Şoför için tüm durakları sırasıyla açan Google Haritalar yol tarifi linki */
export function googleMapsRouteUrl(stops: Stop[]) {
    const f = (c: LatLng) => `${c[0]},${c[1]}`
    const origin = f(stops[0].coord)
    const dest = f(stops[stops.length - 1].coord)
    const way = stops.slice(1, -1).map((s) => f(s.coord)).join("|")
    return `https://www.google.com/maps/dir/?api=1&origin=${origin}&destination=${dest}${way ? `&waypoints=${encodeURIComponent(way)}` : ""}&travelmode=driving`
}

export default function SharedRouteMap({ stops, height = 240, showList = true, radius = 14 }: { stops: Stop[]; height?: number | string; showList?: boolean; radius?: number }) {
    const ref = React.useRef<HTMLDivElement | null>(null)
    const mapRef = React.useRef<any>(null)
    const key = stops.map((s) => s.coord.join(",")).join("|")

    React.useEffect(() => {
        let cancelled = false
        let tries = 0
        const init = () => {
            const ym = (window as any).ymaps
            if (!ym) {
                if (tries++ < 40) setTimeout(init, 250)
                return
            }
            ym.ready(async () => {
                if (cancelled || !ref.current) return
                try { mapRef.current?.destroy() } catch {}
                const map = new ym.Map(ref.current, { center: stops[0].coord, zoom: 13, controls: ["zoomControl"] }, { suppressMapOpenBlock: true })
                mapRef.current = map

                // Ana ekranla aynı cam pill pin — kompakt, aynı noktadaki durakları tek pinde birleştirir, yakınları sağa/sola kaydırır
                const makePin = (
                    label: string,
                    dots: Array<{ color: string; isDrop: boolean }>,
                    isDrop: boolean,
                    align: "center" | "left" | "right"
                ) => {
                    const tx = align === "left" ? "-88%" : align === "right" ? "-12%" : "-50%"
                    const dotHtml = dots
                        .map(
                            (d) =>
                                `<span style="width:6px;height:6px;border-radius:${d.isDrop ? "2px" : "99px"};background:${d.color};display:inline-block;"></span>`
                        )
                        .join("")
                    const mainColor = dots[0]?.color || "#3a3af4"
                    return ym.templateLayoutFactory.createClass(
                        `<div style="position:relative;transform:translate(-50%,-100%);display:flex;flex-direction:column;align-items:center;pointer-events:none;">
                            <div style="transform:translateX(${tx === "-50%" ? "0" : align === "left" ? "-28%" : "28%"});display:inline-flex;align-items:center;gap:4px;padding:3px 8px 3px 6px;border-radius:999px;background:${isDrop ? "rgba(16,17,20,0.90)" : "rgba(255,255,255,0.95)"};color:${isDrop ? "#ffffff" : "#101114"};font-family:'Inter Tight',system-ui,sans-serif;font-size:10.5px;font-weight:700;white-space:nowrap;box-shadow:0 6px 16px -6px rgba(16,17,24,0.4);border:1px solid ${isDrop ? "rgba(255,255,255,0.22)" : "rgba(16,17,20,0.08)"};">
                                ${dotHtml}
                                <span>${label}</span>
                            </div>
                            <div style="width:1.5px;height:6px;background:${mainColor};"></div>
                            <div style="width:10px;height:10px;border-radius:99px;background:${mainColor};border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,0.35);"></div>
                        </div>`
                    )
                }

                // Aynı veya çok yakın (< 150 m) koordinattaki durakları tek pinde grupla (ör. Y1·Y2 İniş)
                const groups: Array<{ coord: LatLng; items: Stop[] }> = []
                for (const s of stops) {
                    const g = groups.find((x) => haversineKm(x.coord, s.coord) < 0.15)
                    if (g) g.items.push(s)
                    else groups.push({ coord: s.coord, items: [s] })
                }

                groups.forEach((g, idx) => {
                    // Başka bir gruba yakınsa (< 1.8 km) sağa/sola kaydır ki yazılar çakışmasın
                    const nearOther = groups.some((o, oi) => oi !== idx && haversineKm(o.coord, g.coord) < 1.8)
                    const align: "center" | "left" | "right" = nearOther ? (idx % 2 === 0 ? "left" : "right") : "center"
                    const allDrop = g.items.every((x) => x.kind === "drop")
                    const allPick = g.items.every((x) => x.kind === "pickup")
                    const label =
                        g.items.length === 1
                            ? `${g.items[0].shortLabel} ${g.items[0].kind === "pickup" ? "Biniş" : "İniş"}`
                            : allDrop || allPick
                              ? `${g.items.map((x) => x.shortLabel).join("·")} ${allPick ? "Biniş" : "İniş"}`
                              : g.items.map((x) => `${x.shortLabel} ${x.kind === "pickup" ? "B" : "İ"}`).join(" · ")
                    const dots = g.items.map((x) => ({
                        color: PASSENGER_COLORS[x.passenger] || "#3a3af4",
                        isDrop: x.kind === "drop",
                    }))
                    const balloon = g.items.map((x) => `<b>${x.label}</b>: ${x.address}`).join("<br/>")
                    map.geoObjects.add(
                        new ym.Placemark(
                            g.coord,
                            { hintContent: g.items.map((x) => x.label).join(" · "), balloonContent: balloon },
                            { iconLayout: makePin(label, dots, allDrop, align), zIndex: 1200 + idx }
                        )
                    )
                })

                // Önce anında kesikli çizgi (yedek), ardından her ardışık durak çiftini ayrı sorgulayıp birleştir
                let routeLine = new ym.Polyline(
                    stops.map((s) => s.coord),
                    {},
                    { strokeColor: "#3a3af4", strokeWidth: 4, strokeOpacity: 0.55, strokeStyle: "dash" }
                )
                map.geoObjects.add(routeLine)

                const fit = () => {
                    try {
                        map.container.fitToViewport()
                        const bounds = map.geoObjects.getBounds()
                        if (bounds) map.setBounds(bounds, { checkZoomRange: true, zoomMargin: 52 })
                    } catch {}
                }
                fit()
                setTimeout(fit, 460)

                if (stops.length >= 2) {
                    try {
                        // Her ardışık 2 durak arasını ayrı ayrı sorgula (2 veya 3 yolcu = 4–6 durak) ve tek rotada birleştir
                        const legs = await Promise.all(
                            stops.slice(0, -1).map(async (fromStop, idx) => {
                                const toStop = stops[idx + 1]
                                try {
                                    const url = `https://router.project-osrm.org/route/v1/driving/${fromStop.coord[1]},${fromStop.coord[0]};${toStop.coord[1]},${toStop.coord[0]}?overview=full&geometries=geojson`
                                    const res = await fetch(url)
                                    if (res.ok) {
                                        const data = await res.json()
                                        const pts: [number, number][] = data?.routes?.[0]?.geometry?.coordinates?.map((c: [number, number]) => [c[1], c[0]])
                                        if (pts && pts.length > 1) return pts
                                    }
                                } catch {}
                                return [fromStop.coord, toStop.coord] as [number, number][]
                            })
                        )
                        if (!cancelled) {
                            const merged: [number, number][] = []
                            legs.forEach((pts, idx) => {
                                merged.push(...(idx === 0 ? pts : pts.slice(1)))
                            })
                            if (merged.length > 1) {
                                map.geoObjects.remove(routeLine)
                                routeLine = new ym.Polyline(
                                    merged,
                                    {},
                                    { strokeColor: "#3a3af4", strokeWidth: 5, strokeOpacity: 0.92 }
                                )
                                map.geoObjects.add(routeLine)
                                fit()
                            }
                        }
                    } catch {}
                }
            })
        }
        init()
        return () => {
            cancelled = true
            try { mapRef.current?.destroy() } catch {}
            mapRef.current = null
        }
    }, [key])

    return (
        <div style={{ width: "100%", height: showList ? undefined : "100%" }}>
            <div ref={ref} style={{ width: "100%", height, borderRadius: radius, overflow: "hidden", background: "#e9e8e3" }} />
            {showList && <ol style={{ listStyle: "none", margin: "10px 0 0", padding: 0, display: "flex", flexDirection: "column", gap: 6 }}>
                {stops.map((s, i) => (
                    <li key={i} style={{ display: "flex", alignItems: "center", gap: 9, fontSize: 12 }}>
                        <span style={{ width: 22, height: 22, flex: "none", display: "grid", placeItems: "center", borderRadius: s.kind === "pickup" ? 99 : 6, background: PASSENGER_COLORS[s.passenger], color: "#fff", fontWeight: 800, fontSize: 11 }}>{i + 1}</span>
                        <span style={{ fontWeight: 750, color: PASSENGER_COLORS[s.passenger], whiteSpace: "nowrap" }}>{s.label}</span>
                        <span style={{ color: "#555966", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{s.address}</span>
                    </li>
                ))}
            </ol>}
        </div>
    )
}

// ---------- Ana ekrandaki "Haritadan Konum Seç" kartıyla aynı tasarım (pt-* buzlu cam) ----------
const SANS = "'Inter Tight', 'Inter', system-ui, sans-serif"
const MONO = "'JetBrains Mono', ui-monospace, monospace"
const INK = "#101114"
const ACCENT = "#3A3AF4"
const PT_CSS = `
  @keyframes ptFade { from { opacity: 0 } to { opacity: 1 } }
  @keyframes ptIn { from { opacity: 0; transform: translateY(14px) scale(.98) } to { opacity: 1; transform: none } }
  @keyframes ptMapExpand { 0% { opacity: 0; transform: scale(0.66) translateY(-10px); border-radius: 36px; } 100% { opacity: 1; transform: scale(1) translateY(0); } }
  @keyframes ptPulse { 0% { box-shadow: 0 0 0 0 rgba(34,197,94,.55) } 100% { box-shadow: 0 0 0 7px rgba(34,197,94,0) } }
  .pt-map-card { transform-origin: 50% 42%; animation: ptMapExpand .42s cubic-bezier(0.16, 1, 0.3, 1) both !important; will-change: transform, opacity; scrollbar-width: none; -ms-overflow-style: none; }
  .pt-map-card::-webkit-scrollbar { display: none; }
  .pt-overlay { position: fixed; inset: 0; z-index: 9999; display: flex; align-items: center; justify-content: center; padding: 16px;
    background: radial-gradient(120% 90% at 50% 10%, rgba(241,239,234,0.06), rgba(16,17,20,0.38));
    backdrop-filter: blur(6px) saturate(120%); -webkit-backdrop-filter: blur(6px) saturate(120%); animation: ptFade .25s ease-out both; }
  .pt-card { position: relative; isolation: isolate; overflow: hidden; width: 100%; max-width: 440px; box-sizing: border-box; padding: 22px; border-radius: 30px;
    font-family: ${SANS}; color: ${INK};
    background: linear-gradient(155deg, rgba(255,255,255,0.74) 0%, rgba(247,247,250,0.52) 48%, rgba(236,237,243,0.44) 100%);
    backdrop-filter: blur(40px) saturate(190%) brightness(1.04); -webkit-backdrop-filter: blur(40px) saturate(190%) brightness(1.04);
    border: 1px solid rgba(255,255,255,0.78);
    box-shadow: 0 40px 100px -24px rgba(16,17,24,0.45), 0 12px 30px -12px rgba(16,17,24,0.18), 0 0 0 0.5px rgba(16,17,20,0.08), inset 0 1px 0 rgba(255,255,255,0.95), inset 0 -1px 0 rgba(255,255,255,0.35);
    animation: ptIn .45s cubic-bezier(.2,.8,.2,1) both; }
  .pt-card::after { content: ""; position: absolute; inset: 0 0 52% 0; z-index: -1; pointer-events: none; background: linear-gradient(180deg, rgba(255,255,255,0.5), rgba(255,255,255,0)); }
  .pt-glow { position: absolute; z-index: -1; pointer-events: none; width: 300px; height: 300px; top: -150px; right: -110px; border-radius: 50%; background: radial-gradient(circle, rgba(58,58,244,0.22), rgba(58,58,244,0) 65%); }
  .pt-close { position: absolute; top: 16px; right: 16px; z-index: 2; width: 32px; height: 32px; border-radius: 999px; padding: 0; display: grid; place-items: center; cursor: pointer;
    background: rgba(255,255,255,0.5); border: 1px solid rgba(255,255,255,0.85); box-shadow: inset 0 1px 0 #fff, 0 2px 8px rgba(16,17,20,0.08); transition: transform .3s cubic-bezier(.2,.8,.2,1), background .2s; }
  .pt-close:hover { background: rgba(255,255,255,0.88); transform: rotate(90deg) }
  .pt-ic { width: 46px; height: 46px; flex: none; border-radius: 15px; display: grid; place-items: center; color: ${ACCENT};
    background: linear-gradient(160deg, rgba(255,255,255,0.9), rgba(58,58,244,0.10)); border: 1px solid rgba(255,255,255,0.9); box-shadow: inset 0 1px 0 #fff, 0 6px 16px -6px rgba(58,58,244,0.35); }
  .pt-eyebrow { display: flex; align-items: center; gap: 7px; font-family: ${MONO}; font-size: 11px; color: #5B5D66; letter-spacing: 0.01em; }
  .pt-live { width: 7px; height: 7px; border-radius: 99px; background: #22c55e; flex: none; animation: ptPulse 1.6s ease-out infinite; }
  .pt-tile { display: block; border-radius: 18px; background: rgba(255,255,255,0.5); border: 1px solid rgba(255,255,255,0.88);
    box-shadow: inset 0 1px 0 rgba(255,255,255,0.95), 0 1px 2px rgba(16,17,20,0.04), 0 8px 20px -14px rgba(16,17,20,0.18); }
  .pt-label { font-size: 10.5px; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: #6B6D75; }
  @media (prefers-reduced-motion: reduce) { .pt-overlay, .pt-card, .pt-live, .pt-map-card { animation: none !important; } }
`

export function RouteMapModal({
    stops,
    km,
    fares,
    title,
    subtitle,
    footer,
    onClose,
}: {
    stops: Stop[]
    km: number
    fares?: PassengerFare[]
    title?: string
    subtitle?: string
    footer?: React.ReactNode
    onClose: () => void
}) {
    const [narrow, setNarrow] = React.useState(() => typeof window !== "undefined" && window.innerWidth < 640)
    React.useEffect(() => {
        const onResize = () => setNarrow(window.innerWidth < 640)
        const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose()
        window.addEventListener("resize", onResize)
        window.addEventListener("keydown", onKey)
        return () => {
            window.removeEventListener("resize", onResize)
            window.removeEventListener("keydown", onKey)
        }
    }, [onClose])

    return (
        <div className="pt-overlay" role="dialog" aria-modal="true" aria-label="Rotayı haritada gör" style={narrow ? { padding: 0, alignItems: "stretch" } : undefined} onClick={onClose}>
            <style>{PT_CSS}</style>
            <div
                className="pt-card pt-map-card"
                style={
                    narrow
                        ? { width: "100vw", maxWidth: "100vw", height: "100dvh", borderRadius: 0, padding: "16px 14px 16px", display: "flex", flexDirection: "column", background: "rgba(248, 247, 244, 0.96)", backdropFilter: "none", WebkitBackdropFilter: "none", overflowY: "auto" }
                        : { maxWidth: 540, padding: 22, maxHeight: "calc(100dvh - 32px)", overflowY: "auto" }
                }
                onClick={(e) => e.stopPropagation()}
            >
                {!narrow && <span className="pt-glow" aria-hidden="true" />}
                <button type="button" className="pt-close" aria-label="Kapat" style={narrow ? { top: 14, right: 14, width: 38, height: 38 } : undefined} onClick={onClose}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#101114" strokeWidth="2.4" strokeLinecap="round"><path d="M18 6L6 18M6 6l12 12" /></svg>
                </button>

                <div style={{ display: "flex", alignItems: "center", gap: 12, paddingRight: 44, flexShrink: 0 }}>
                    <span className="pt-ic" style={{ width: 46, height: 46 }}>
                        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                            <circle cx="6" cy="18" r="2.2" /><circle cx="18" cy="6" r="2.2" /><path d="M8 17h5a3 3 0 0 0 0-6h-2a3 3 0 0 1 0-6h5" />
                        </svg>
                    </span>
                    <div style={{ minWidth: 0 }}>
                        <div className="pt-eyebrow" style={{ fontSize: 11.5 }}><span className="pt-live" />{subtitle || "Paylaşımlı yolculuk rotası"}</div>
                        <div style={{ fontSize: 20, fontWeight: 700, letterSpacing: "-0.03em", marginTop: 2 }}>{title || "Rotayı Haritada Gör"}</div>
                    </div>
                </div>

                <div style={{ marginTop: 14, flex: narrow ? 1 : "none", height: narrow ? "auto" : 290, minHeight: narrow ? 260 : 290, borderRadius: 20, overflow: "hidden", border: "1px solid rgba(16,17,20,0.12)", boxShadow: "0 10px 26px -14px rgba(16,17,24,0.22)", position: "relative" }}>
                    <SharedRouteMap stops={stops} height="100%" showList={false} radius={0} />
                </div>

                <div className="pt-tile" style={{ marginTop: 12, padding: "6px 14px", flexShrink: 0 }}>
                    {stops.map((s, i) => (
                        <div key={i} style={{ display: "flex", alignItems: "center", gap: 12, padding: "9px 0", borderTop: i ? "1px solid rgba(16,17,20,0.06)" : "none" }}>
                            <span style={{ width: 24, height: 24, flex: "none", display: "grid", placeItems: "center", borderRadius: s.kind === "pickup" ? 99 : 7, background: PASSENGER_COLORS[s.passenger], color: "#fff", fontWeight: 800, fontSize: 11.5, fontFamily: MONO }}>{i + 1}</span>
                            <div style={{ minWidth: 0, flex: 1 }}>
                                <div className="pt-label" style={{ color: PASSENGER_COLORS[s.passenger] }}>{s.label}</div>
                                <div style={{ fontSize: 14, fontWeight: 600, letterSpacing: "-0.015em", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{s.address}</div>
                            </div>
                        </div>
                    ))}
                </div>

                {footer ? (
                    <div style={{ marginTop: 12, flexShrink: 0 }}>{footer}</div>
                ) : (
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginTop: 12, flexShrink: 0 }}>
                        <div>
                            <div className="pt-label">Toplam mesafe</div>
                            <div style={{ fontFamily: MONO, fontSize: 20, fontWeight: 600, letterSpacing: "-0.03em" }}>~{km} km · {stops.length} durak</div>
                        </div>
                        <a href={googleMapsRouteUrl(stops)} target="_blank" rel="noreferrer" style={{ display: "inline-flex", alignItems: "center", gap: 8, padding: "12px 16px", borderRadius: 14, background: ACCENT, color: "#fff", fontSize: 13.5, fontWeight: 700, textDecoration: "none", boxShadow: "0 12px 28px -10px rgba(58,58,244,0.6), inset 0 1px 0 rgba(255,255,255,0.35)" }}>
                            Şoför için rotayı aç ↗
                        </a>
                    </div>
                )}
            </div>
        </div>
    )
}
