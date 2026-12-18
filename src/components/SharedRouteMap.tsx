import * as React from "react"

// Paylaşımlı yolculuk rota planlayıcı + Yandex harita önizlemesi.
// Her yolcunun biniş noktası kendi inişinden önce gelmek şartıyla tüm durak sıralamaları denenir,
// toplam yolu en kısa olan sıralama seçilir (en fazla 3 yolcu = 6 durak → 720 permütasyon, anlık).

export type LatLng = [number, number]
export type Passenger = { name: string; from: string; to: string; fromCoord: LatLng; toCoord: LatLng }
export type Stop = { kind: "pickup" | "drop"; passenger: number; label: string; address: string; coord: LatLng }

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
        all.push({ kind: "pickup", passenger: i, label: `${i + 1}. Yolcu Biniş`, address: p.from, coord: p.fromCoord })
        all.push({ kind: "drop", passenger: i, label: `${i + 1}. Yolcu İniş`, address: p.to, coord: p.toCoord })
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

/** Şoför için tüm durakları sırasıyla açan Google Haritalar yol tarifi linki */
export function googleMapsRouteUrl(stops: Stop[]) {
    const f = (c: LatLng) => `${c[0]},${c[1]}`
    const origin = f(stops[0].coord)
    const dest = f(stops[stops.length - 1].coord)
    const way = stops.slice(1, -1).map((s) => f(s.coord)).join("|")
    return `https://www.google.com/maps/dir/?api=1&origin=${origin}&destination=${dest}${way ? `&waypoints=${encodeURIComponent(way)}` : ""}&travelmode=driving`
}

export default function SharedRouteMap({ stops, height = 240 }: { stops: Stop[]; height?: number }) {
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
            ym.ready(() => {
                if (cancelled || !ref.current) return
                try { mapRef.current?.destroy() } catch {}
                const map = new ym.Map(ref.current, { center: stops[0].coord, zoom: 13, controls: ["zoomControl"] }, { suppressMapOpenBlock: true })
                mapRef.current = map

                // Gerçek yol rotası (duraklar sırasıyla)
                const route = new ym.multiRouter.MultiRoute(
                    { referencePoints: stops.map((s) => s.coord), params: { routingMode: "auto" } },
                    { wayPointVisible: false, routeActiveStrokeColor: "#3a3af4", routeActiveStrokeWidth: 5, boundsAutoApply: true }
                )
                map.geoObjects.add(route)

                // Numaralı, yolcuya göre renkli durak etiketleri
                stops.forEach((s, i) => {
                    map.geoObjects.add(
                        new ym.Placemark(
                            s.coord,
                            { iconContent: `${i + 1} · ${s.label}`, hintContent: s.address, balloonContent: `<b>${s.label}</b><br/>${s.address}` },
                            { preset: s.kind === "pickup" ? "islands#blueStretchyIcon" : "islands#greenStretchyIcon", iconColor: PASSENGER_COLORS[s.passenger] || "#3a3af4" }
                        )
                    )
                })
                const bounds = map.geoObjects.getBounds()
                if (bounds) map.setBounds(bounds, { checkZoomRange: true, zoomMargin: 40 })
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
        <div>
            <div ref={ref} style={{ width: "100%", height, borderRadius: 14, overflow: "hidden", background: "#e9e8e3" }} />
            <ol style={{ listStyle: "none", margin: "10px 0 0", padding: 0, display: "flex", flexDirection: "column", gap: 6 }}>
                {stops.map((s, i) => (
                    <li key={i} style={{ display: "flex", alignItems: "center", gap: 9, fontSize: 12 }}>
                        <span style={{ width: 22, height: 22, flex: "none", display: "grid", placeItems: "center", borderRadius: s.kind === "pickup" ? 99 : 6, background: PASSENGER_COLORS[s.passenger], color: "#fff", fontWeight: 800, fontSize: 11 }}>{i + 1}</span>
                        <span style={{ fontWeight: 750, color: PASSENGER_COLORS[s.passenger], whiteSpace: "nowrap" }}>{s.label}</span>
                        <span style={{ color: "#555966", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{s.address}</span>
                    </li>
                ))}
            </ol>
        </div>
    )
}
