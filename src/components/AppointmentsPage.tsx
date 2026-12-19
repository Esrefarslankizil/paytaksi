import * as React from "react"
import SharedRouteMap, { RouteMapModal, calculateSharedFares, findBestSharedMatches, googleMapsRouteUrl, planSharedStops, type Passenger } from "./SharedRouteMap"

type Appointment = {
    id: string
    from: string
    to: string
    time: string
    isShared: boolean
    capacity: number
    filled: number
    discount: number
    price: number
    createdBy?: string
    fromLat?: number
    fromLng?: number
    toLat?: number
    toLng?: number
    ts?: number
    passengers?: Passenger[]
}

const STORAGE_KEY = "pt_scheduled_rides_v3"
const MY_ROUTE_KEY = "pt_my_route_v1"
const JOINED_KEY = "pt_joined_rides_v1"
const ink = "#17191f"
const muted = "#737782"
const accent = "#3a3af4"
const green = "#0e8a5f"

const sampleAppointments: Appointment[] = [
    {
        id: "seed-4",
        from: "Çaydaçıra Mahallesi",
        to: "Elazığ Havalimanı",
        time: "Yarın · 07:30",
        fromLat: 38.6615,
        fromLng: 39.166,
        toLat: 38.6069,
        toLng: 39.2914,
        isShared: true,
        capacity: 3,
        filled: 2,
        discount: 60,
        price: 130,
        createdBy: "Burak Şahin",
        passengers: [
            { name: "Zeynep Arslan", from: "Elazığ Merkez", to: "Elazığ Havalimanı", fromCoord: [38.6748, 39.2225], toCoord: [38.6069, 39.2914] },
        ],
    },
    {
        id: "seed-1",
        from: "Elazığ Merkez",
        to: "Elazığ Havalimanı",
        time: "Yarın · 18:30",
        fromLat: 38.6748,
        fromLng: 39.2225,
        toLat: 38.6069,
        toLng: 39.2914,
        isShared: true,
        capacity: 2,
        filled: 1,
        discount: 40,
        price: 210,
        createdBy: "Elif Yılmaz",
    },
    {
        id: "seed-2",
        from: "Fethi Sekin Şehir Hastanesi",
        to: "Elysium Park AVM",
        time: "Yarın · 19:15",
        fromLat: 38.6742,
        fromLng: 39.2598,
        toLat: 38.6688,
        toLng: 39.1932,
        isShared: true,
        capacity: 3,
        filled: 2,
        discount: 60,
        price: 120,
        createdBy: "Mert Kaya",
        passengers: [
            { name: "Caner Yıldız", from: "Elazığ Merkez (Çarşı)", to: "Elysium Park AVM", fromCoord: [38.6748, 39.2225], toCoord: [38.6688, 39.1932] },
        ],
    },
    {
        id: "seed-3",
        from: "Fırat Üniversitesi",
        to: "Elazığ Otogar",
        time: "Yarın · 08:00",
        fromLat: 38.679,
        fromLng: 39.2025,
        toLat: 38.6615,
        toLng: 39.2475,
        isShared: true,
        capacity: 3,
        filled: 1,
        discount: 60,
        price: 110,
        createdBy: "Ayşe Demir",
    },
]

const ELAZIG_STOPS: Array<{ name: string; coord: [number, number] }> = [
    { name: "Çaydaçıra Mahallesi", coord: [38.6615, 39.166] },
    { name: "Abdullahpaşa Mahallesi", coord: [38.6628, 39.178] },
    { name: "Elazığ Merkez (Çarşı)", coord: [38.6748, 39.2225] },
    { name: "Elazığ Havalimanı", coord: [38.6069, 39.2914] },
    { name: "Fethi Sekin Şehir Hastanesi", coord: [38.6742, 39.2598] },
    { name: "Elysium Park AVM", coord: [38.6688, 39.1932] },
    { name: "Fırat Üniversitesi", coord: [38.679, 39.2025] },
    { name: "Elazığ Otogar", coord: [38.6615, 39.2475] },
]

function toLocalInput(d: Date) {
    const pad = (n: number) => String(n).padStart(2, "0")
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function guessCoord(name: string, fallback: [number, number]): [number, number] {
    const q = name.trim().toLocaleLowerCase("tr-TR")
    const hit = ELAZIG_STOPS.find((s) => s.name.toLocaleLowerCase("tr-TR").includes(q) || q.includes(s.name.split(" ")[0].toLocaleLowerCase("tr-TR")))
    return hit ? hit.coord : fallback
}

function hasCoords(r: Appointment) {
    return r.fromLat != null && r.fromLng != null && r.toLat != null && r.toLng != null
}

/** Randevudaki mevcut yolcular (oluşturan + katılanlar; 2-3 yolcu) */
function ridePassengers(r: Appointment): Passenger[] {
    if (!hasCoords(r)) return []
    const owner: Passenger = { name: r.createdBy || "Yolcu 1", from: r.from, to: r.to, fromCoord: [r.fromLat!, r.fromLng!], toCoord: [r.toLat!, r.toLng!] }
    const seed = sampleAppointments.find((s) => s.id === r.id)
    const extra = r.passengers?.length ? r.passengers : seed?.passengers || []
    return [owner, ...extra].slice(0, 3)
}

/** Ana sayfada girilen Nereden → Nereye rotası (katılan yolcunun kendi durakları) */
function readMyRoute(): Passenger | null {
    try {
        const r = JSON.parse(localStorage.getItem(MY_ROUTE_KEY) || "null")
        if (
            r &&
            r.valid === true &&
            typeof r.from === "string" &&
            r.from.trim().length > 0 &&
            typeof r.to === "string" &&
            r.to.trim().length > 0 &&
            Array.isArray(r.fromCoord) &&
            r.fromCoord.length === 2 &&
            Array.isArray(r.toCoord) &&
            r.toCoord.length === 2
        ) {
            return { name: "Siz", isMe: true, from: r.from.trim(), to: r.to.trim(), fromCoord: r.fromCoord, toCoord: r.toCoord }
        }
    } catch {}
    return null
}

function RoutePreview({ passengers, height }: { passengers: Passenger[]; height?: number }) {
    if (!passengers.length) return <p style={{ fontSize: 12, color: muted }}>Bu randevu için konum bilgisi yok.</p>
    const { stops, km } = planSharedStops(passengers)
    return (
        <div style={{ marginTop: 12 }}>
            <SharedRouteMap stops={stops} height={height} />
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginTop: 10, fontSize: 11.5, color: muted }}>
                <span>Toplam yaklaşık <b style={{ color: ink }}>{km} km</b> · {stops.length} durak</span>
                <a href={googleMapsRouteUrl(stops)} target="_blank" rel="noreferrer" style={{ color: accent, fontWeight: 700, textDecoration: "none" }}>Şoför için rotayı aç ↗</a>
            </div>
        </div>
    )
}

function readAppointments(): Appointment[] {
    try {
        const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null")
        if (Array.isArray(parsed)) return parsed.filter((item) => item && item.id && item.from && item.to)
    } catch {}
    return sampleAppointments
}

function appointmentDate(time: string): Date | null {
    if (time.startsWith("Bugün") || time.startsWith("Yarın")) return null
    const parsed = new Date(time.replace(" · ", "T"))
    return Number.isNaN(parsed.getTime()) ? null : parsed
}

function dayLabel(time: string): "Bugün" | "Yarın" | "Diğer" {
    if (time.startsWith("Bugün")) return "Bugün"
    if (time.startsWith("Yarın")) return "Yarın"
    const date = appointmentDate(time)
    if (!date) return "Diğer"
    const today = new Date()
    const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1)
    if (date.toDateString() === today.toDateString()) return "Bugün"
    if (date.toDateString() === tomorrow.toDateString()) return "Yarın"
    return "Diğer"
}

function displayTime(time: string): string {
    if (time.startsWith("Bugün") || time.startsWith("Yarın")) return time
    const date = appointmentDate(time)
    if (!date) return time
    const label = dayLabel(time)
    const clock = date.toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" })
    if (label !== "Diğer") return `${label} · ${clock}`
    return `${date.toLocaleDateString("tr-TR", { day: "numeric", month: "short" })} · ${clock}`
}

function Icon({ name, size = 18 }: { name: "arrow" | "search" | "clock" | "pin" | "users" | "check" | "close"; size?: number }) {
    const common = { width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const }
    if (name === "arrow") return <svg {...common}><path d="M5 12h14M13 6l6 6-6 6" /></svg>
    if (name === "search") return <svg {...common}><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 4.5 4.5" /></svg>
    if (name === "clock") return <svg {...common}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
    if (name === "pin") return <svg {...common}><path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z" /><circle cx="12" cy="10" r="2.5" /></svg>
    if (name === "users") return <svg {...common}><path d="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M10 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM20 8v6M23 11h-6" /></svg>
    if (name === "check") return <svg {...common}><path d="m5 12 4 4L19 6" /></svg>
    return <svg {...common}><path d="m18 6-12 12M6 6l12 12" /></svg>
}

function PersonSeat({ filled }: { filled: boolean }) {
    return <svg aria-hidden="true" width="19" height="20" viewBox="0 0 20 22" fill="none" style={{ color: filled ? green : "#d5d7dd" }}>
        <circle cx="10" cy="5.5" r="4" fill="currentColor" />
        <path d="M2.5 20v-2.3A6.2 6.2 0 0 1 8.7 11.5h2.6a6.2 6.2 0 0 1 6.2 6.2V20H2.5Z" fill="currentColor" />
    </svg>
}

export default function AppointmentsPage() {
    const [appointments, setAppointments] = React.useState<Appointment[]>(readAppointments)
    const [query, setQuery] = React.useState("")
    const [day, setDay] = React.useState<"Tümü" | "Bugün" | "Yarın">("Tümü")
    const [selected, setSelected] = React.useState<Appointment | null>(null)
    const [openMapId, setOpenMapId] = React.useState<string | null>(null)
    const myRoute = React.useMemo(readMyRoute, [])
    React.useEffect(() => {
        if (!myRoute) {
            window.location.replace("/?needRoute=1")
        }
    }, [myRoute])
    const [createOpen, setCreateOpen] = React.useState(false)
    const [createFrom, setCreateFrom] = React.useState(() => myRoute?.from || "Elazığ Merkez (Çarşı)")
    const [createTo, setCreateTo] = React.useState(() => myRoute?.to || "Elazığ Havalimanı")
    const [createTime, setCreateTime] = React.useState(() => {
        const d = new Date(Date.now() + 2 * 60 * 60 * 1000)
        d.setMinutes(Math.ceil(d.getMinutes() / 15) * 15, 0, 0)
        return toLocalInput(d)
    })
    const [createCapacity, setCreateCapacity] = React.useState<2 | 3>(3)
    const [createErr, setCreateErr] = React.useState<string | null>(null)
    const [createdNotice, setCreatedNotice] = React.useState<string | null>(null)
    const [partySize, setPartySize] = React.useState(1)
    const [joinedIds, setJoinedIds] = React.useState<string[]>(() => {
        try {
            const parsed = JSON.parse(localStorage.getItem(JOINED_KEY) || "[]")
            return Array.isArray(parsed) ? parsed : []
        } catch { return [] }
    })

    const filteredRaw = appointments.filter((ride) => {
        const text = `${ride.from} ${ride.to}`.toLocaleLowerCase("tr-TR")
        const matchesQuery = text.includes(query.trim().toLocaleLowerCase("tr-TR"))
        const matchesDay = day === "Tümü" || dayLabel(ride.time) === day
        return matchesQuery && matchesDay && ride.isShared && ride.filled < ride.capacity
    })

    // Kullanıcının girdiği rotaya göre en verimli + en ucuz yol üstü eşleşmeleri bul ve üste sırala
    const matchList = React.useMemo(
        () => (myRoute ? findBestSharedMatches(myRoute.fromCoord, myRoute.toCoord, filteredRaw, myRoute.from, myRoute.to) : []),
        [myRoute, filteredRaw]
    )
    const matchMap = React.useMemo(() => new Map(matchList.map((m) => [m.ride.id, m])), [matchList])
    const filtered = React.useMemo(
        () => [...filteredRaw].sort((a, b) => (matchMap.get(b.id)?.score ?? -1) - (matchMap.get(a.id)?.score ?? -1)),
        [filteredRaw, matchMap]
    )
    const bestMatch = matchList[0] || null

    const handleCreateAppointment = (e: React.FormEvent) => {
        e.preventDefault()
        setCreateErr(null)
        const from = createFrom.trim()
        const to = createTo.trim()
        if (!from || !to) {
            setCreateErr("Lütfen nereden ve nereye bilgilerini girin.")
            return
        }
        const ts = new Date(createTime).getTime()
        const nowMs = Date.now()
        const maxMs = nowMs + 7 * 24 * 60 * 60 * 1000
        if (!createTime || Number.isNaN(ts) || ts < nowMs - 60000) {
            setCreateErr("Lütfen gelecekte geçerli bir tarih ve saat seçin.")
            return
        }
        if (ts > maxMs) {
            setCreateErr("En fazla 1 hafta (7 gün) sonrasına randevu oluşturabilirsiniz.")
            return
        }
        const fromCoord = myRoute && myRoute.from === from ? myRoute.fromCoord : guessCoord(from, [38.6748, 39.2225])
        const toCoord = myRoute && myRoute.to === to ? myRoute.toCoord : guessCoord(to, [38.6069, 39.2914])
        const newAp: Appointment = {
            id: `u-${Date.now()}`,
            from,
            to,
            time: createTime.replace("T", " · "),
            ts,
            fromLat: fromCoord[0],
            fromLng: fromCoord[1],
            toLat: toCoord[0],
            toLng: toCoord[1],
            isShared: true,
            capacity: createCapacity,
            filled: 1,
            discount: createCapacity === 3 ? 60 : 40,
            price: 150,
            createdBy: "Siz",
        }
        const updated = [newAp, ...appointments]
        setAppointments(updated)
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(updated))
        } catch {}
        setCreateOpen(false)
        setCreatedNotice("Randevunuz oluşturuldu! Yolculuğunuza başka bir müşteri eklendiğinde size mesajla anında bilgi vereceğiz.")
    }

    const confirmJoin = () => {
        if (!selected) return
        const me: Passenger = myRoute
            ? { ...myRoute, name: "Siz", isMe: true }
            : { name: "Siz", isMe: true, from: selected.from, to: selected.to, fromCoord: [selected.fromLat ?? 38.6748, selected.fromLng ?? 39.2225], toCoord: [selected.toLat ?? 38.6069, selected.toLng ?? 39.2914] }
        const updated = appointments.map((ride) => ride.id === selected.id ? { ...ride, filled: Math.min(ride.capacity, ride.filled + partySize), passengers: [...(ride.passengers || []), me] } : ride)
        const nextJoined = [...new Set([...joinedIds, selected.id])]
        setAppointments(updated)
        setJoinedIds(nextJoined)
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(updated))
            localStorage.setItem(JOINED_KEY, JSON.stringify(nextJoined))
        } catch {}
        setSelected(null)
        setPartySize(1)
    }

    if (!myRoute) return null

    return (
        <main className="appointments-page">
            <style>{`
                * { box-sizing: border-box; }
                .appointments-page { min-height: 100dvh; background: #f5f4f0; color: ${ink}; font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
                .ap-nav { height: 76px; display:flex; align-items:center; justify-content:space-between; max-width:1180px; margin:0 auto; padding:0 28px; }
                .ap-brand { display:flex; align-items:center; gap:10px; color:${ink}; text-decoration:none; font-size:19px; font-weight:800; letter-spacing:-.055em; }
                .ap-brand-mark { width:34px; height:34px; border-radius:12px; display:grid; place-items:center; background:${accent}; color:#fff; box-shadow:0 6px 16px #3a3af433; }
                .ap-back { display:flex; align-items:center; gap:8px; border:1px solid #17191f16; background:#ffffffa8; color:${ink}; border-radius:999px; padding:10px 15px; font-size:13px; font-weight:650; cursor:pointer; }
                .ap-content { max-width:1180px; margin:0 auto; padding:30px 28px 80px; }
                .ap-hero { position:relative; overflow:hidden; padding:36px 40px; border-radius:26px; color:#fff; background:linear-gradient(115deg,#191a25 0%,#282844 54%,#3939e8 130%); box-shadow:0 20px 50px #1c1b2d20; }
                .ap-hero:after { content:""; position:absolute; width:320px; height:320px; right:-55px; top:-165px; border-radius:50%; border:1px solid #ffffff17; box-shadow:0 0 0 38px #ffffff08,0 0 0 78px #ffffff05; }
                .ap-eyebrow { display:inline-flex; align-items:center; gap:8px; color:#c9c9ff; font-size:11px; text-transform:uppercase; letter-spacing:.12em; font-weight:750; }
                .ap-eyebrow i { width:7px; height:7px; border-radius:50%; background:#6ee7b7; box-shadow:0 0 12px #6ee7b7; }
                .ap-hero h1 { position:relative; z-index:1; max-width:600px; margin:12px 0 9px; font-size:clamp(30px,4vw,46px); line-height:1.04; letter-spacing:-.055em; }
                .ap-hero p { position:relative; z-index:1; max-width:560px; margin:0; color:#d2d2e0; font-size:15px; line-height:1.65; }
                .ap-hero-tag { position:absolute; z-index:1; right:38px; bottom:34px; display:flex; align-items:center; gap:9px; padding:10px 13px; border:1px solid #ffffff24; border-radius:14px; background:#ffffff12; backdrop-filter:blur(14px); font-size:12px; font-weight:650; }
                .ap-toolbar { display:flex; align-items:center; justify-content:space-between; gap:16px; margin:28px 0 18px; }
                .ap-filters { display:flex; gap:6px; padding:5px; border:1px solid #17191f0c; border-radius:999px; background:#eae9e5; }
                .ap-filter { border:0; border-radius:999px; padding:9px 16px; color:${muted}; background:transparent; font-size:12px; font-weight:700; cursor:pointer; }
                .ap-filter.active { color:${ink}; background:white; box-shadow:0 2px 8px #17191f12; }
                .ap-search { width:min(310px,40vw); display:flex; align-items:center; gap:9px; padding:0 14px; height:43px; border:1px solid #17191f12; border-radius:13px; background:#fff; color:#858894; }
                .ap-search input { width:100%; border:0; outline:0; background:transparent; color:${ink}; font:inherit; font-size:13px; }
                .ap-count { margin:0 0 12px; color:${muted}; font-size:12px; }
                .ap-grid { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:14px; }
                .ap-card { position:relative; padding:21px 21px 17px; border:1px solid #17191f0c; border-radius:20px; background:#fff; box-shadow:0 8px 24px #17191f08; transition:transform .18s ease,box-shadow .18s ease; }
                .ap-card:hover { transform:translateY(-2px); box-shadow:0 14px 30px #17191f10; }
                .ap-card-top { display:flex; align-items:center; justify-content:space-between; gap:8px; }
                .ap-badge { display:inline-flex; align-items:center; gap:6px; padding:6px 9px; border-radius:999px; color:${green}; background:#e8f6ef; font-size:10px; font-weight:800; letter-spacing:.015em; }
                .ap-badge-dot { width:6px; height:6px; border-radius:50%; background:${green}; }
                .ap-time { display:flex; align-items:center; gap:6px; color:#555966; font-size:12px; font-weight:650; }
                .ap-route { display:grid; grid-template-columns:20px minmax(0,1fr); gap:11px; margin:19px 0 17px; }
                .ap-route-line { display:flex; flex-direction:column; align-items:center; padding:5px 0; }
                .ap-route-line b { width:9px; height:9px; border:2px solid ${accent}; border-radius:50%; background:white; }
                .ap-route-line b:last-child { width:9px; height:9px; border-color:${green}; border-radius:2px; transform:rotate(45deg); }
                .ap-route-line i { flex:1; min-height:25px; width:1px; border-left:1px dashed #bfc1ca; }
                .ap-stop small { display:block; margin-bottom:3px; color:#989ba4; font-size:10px; font-weight:750; text-transform:uppercase; letter-spacing:.09em; }
                .ap-stop strong { display:block; overflow:hidden; color:${ink}; font-size:14px; line-height:1.35; text-overflow:ellipsis; white-space:nowrap; }
                .ap-stop + .ap-stop { margin-top:14px; }
                .ap-card-bottom { display:flex; align-items:center; justify-content:space-between; gap:12px; padding-top:14px; border-top:1px solid #17191f0c; }
                .ap-owner { display:flex; align-items:center; gap:8px; margin-top:13px; color:#737782; font-size:11px; }
                .ap-owner-avatar { width:25px; height:25px; display:grid; place-items:center; border-radius:50%; color:${accent}; background:#eeeeff; font-size:10px; font-weight:800; }
                .ap-owner strong { margin-left:3px; color:${ink}; font-size:11px; font-weight:700; }
                .ap-seats { display:flex; align-items:center; gap:8px; color:#656976; font-size:11px; font-weight:650; }
                .ap-seat-icons { display:flex; align-items:center; gap:3px; }
                .ap-price { display:flex; align-items:baseline; gap:5px; color:${ink}; font-size:21px; font-weight:800; letter-spacing:-.05em; }
                .ap-price small { color:#888b95; font-size:10px; font-weight:600; letter-spacing:0; }
                .ap-join { display:flex; align-items:center; justify-content:center; gap:8px; min-width:112px; padding:11px 15px; border:0; border-radius:12px; background:${accent}; color:white; font-size:12px; font-weight:750; cursor:pointer; box-shadow:0 5px 13px #3a3af42e; transition:filter .15s ease,transform .15s ease; }
                .ap-join:hover { filter:brightness(1.06); transform:translateY(-1px); }
                .ap-join:disabled { background:#e7e7ed; color:#777985; box-shadow:none; cursor:default; }
                .ap-empty { grid-column:1/-1; padding:55px 22px; border:1px dashed #17191f24; border-radius:20px; text-align:center; background:#ffffff80; }
                .ap-empty-mark { width:46px; height:46px; margin:0 auto 12px; display:grid; place-items:center; border-radius:15px; color:${accent}; background:#ededff; }
                .ap-empty h3 { margin:0 0 6px; font-size:17px; letter-spacing:-.03em; }
                .ap-empty p { margin:0; color:${muted}; font-size:13px; }
                .ap-note { display:flex; align-items:flex-start; gap:10px; margin-top:18px; padding:13px 15px; border:1px solid #3a3af41a; border-radius:14px; background:#f0f0ff; color:#585b72; font-size:11px; line-height:1.55; }
                .ap-note strong { color:${ink}; }
                .ap-overlay { position:fixed; z-index:20; inset:0; display:grid; place-items:center; padding:20px; background:#17191f70; backdrop-filter:blur(5px); }
                .ap-dialog { width:min(480px,100%); max-height:calc(100dvh - 40px); overflow-y:auto; padding:24px; border:1px solid #ffffffa0; border-radius:22px; background:#fff; box-shadow:0 24px 80px #10111a40; }
                .ap-dialog-top { display:flex; align-items:flex-start; justify-content:space-between; gap:14px; }
                .ap-dialog h2 { margin:0; font-size:21px; letter-spacing:-.045em; }
                .ap-dialog p { margin:6px 0 0; color:${muted}; font-size:12px; line-height:1.55; }
                .ap-close { display:grid; place-items:center; width:34px; height:34px; border:0; border-radius:11px; background:#f2f2f4; color:#5f626b; cursor:pointer; }
                .ap-dialog-route { margin:18px 0; padding:13px; border:1px solid #17191f0c; border-radius:13px; background:#fafaf9; font-size:12px; font-weight:700; line-height:1.7; }
                .ap-stepper { display:flex; align-items:center; justify-content:space-between; padding:13px 0; border-top:1px solid #17191f0c; border-bottom:1px solid #17191f0c; color:${muted}; font-size:12px; font-weight:650; }
                .ap-stepper-controls { display:flex; align-items:center; gap:13px; color:${ink}; }
                .ap-stepper-controls button { width:29px; height:29px; border:1px solid #17191f15; border-radius:10px; background:white; color:${ink}; font-size:17px; cursor:pointer; }
                .ap-dialog-price { display:flex; justify-content:space-between; align-items:center; margin:16px 0; color:${muted}; font-size:12px; }
                .ap-dialog-price strong { color:${ink}; font-size:20px; letter-spacing:-.04em; }
                .ap-dialog-cta { display:flex; width:100%; justify-content:center; align-items:center; gap:8px; padding:13px; border:0; border-radius:12px; background:${green}; color:white; font-size:13px; font-weight:750; cursor:pointer; }
                .ap-disclaimer { margin:11px 0 0 !important; text-align:center; font-size:10px !important; }
                @media(max-width:700px) { .ap-nav{height:64px;padding:0 17px}.ap-brand{font-size:17px}.ap-content{padding:18px 16px 50px}.ap-hero{padding:27px 23px 77px;border-radius:21px}.ap-hero-tag{left:22px;right:auto;bottom:20px}.ap-toolbar{align-items:stretch;flex-direction:column}.ap-search{width:100%}.ap-grid{grid-template-columns:1fr}.ap-card{padding:18px}.ap-filter{padding:9px 13px}.ap-count{margin-top:1px} }
                @media(prefers-reduced-motion:reduce){.ap-card,.ap-join{transition:none}}
            `}</style>

            <header className="ap-nav">
                <a href="/" className="ap-brand"><span className="ap-brand-mark"><Icon name="pin" size={19} /></span>paytaksi</a>
                <button className="ap-back" onClick={() => { window.location.href = "/" }}><span aria-hidden="true">←</span> Ana sayfaya dön</button>
            </header>

            <section className="ap-content">
                <div className="ap-hero">
                    <div className="ap-eyebrow"><i /> Paylaşımlı yolculuklar</div>
                    <h1>Aynı yöne gidenlerle<br />yolculuğunu paylaş.</h1>
                    <p>Elazığ’da oluşturulmuş randevulara katıl, yolculuk ücretini paylaş. Sana uygun güzergâhı ve saati seçmen yeterli.</p>
                    <div className="ap-hero-tag"><Icon name="users" size={17} /> Yolculuk başına %60’a kadar indirim</div>
                </div>

                <div className="ap-toolbar">
                    <div className="ap-filters" role="tablist" aria-label="Randevu tarih filtresi">
                        {(["Tümü", "Bugün", "Yarın"] as const).map((value) => <button key={value} role="tab" aria-selected={day === value} className={`ap-filter ${day === value ? "active" : ""}`} onClick={() => setDay(value)}>{value}</button>)}
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                        <label className="ap-search"><Icon name="search" size={17} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Güzergâhta ara" aria-label="Güzergâhta ara" /></label>
                        <button
                            type="button"
                            className="ap-join"
                            style={{ height: 43, padding: "0 18px", borderRadius: 13 }}
                            onClick={() => { setCreateErr(null); setCreateOpen(true) }}
                        >
                            + Randevu oluştur
                        </button>
                    </div>
                </div>

                {createdNotice && (
                    <div
                        role="status"
                        style={{
                            marginBottom: 16,
                            padding: "14px 16px",
                            borderRadius: 16,
                            border: "1.5px solid rgba(14,138,95,0.38)",
                            background: "rgba(14,138,95,0.10)",
                            color: "#0b6b49",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 12,
                            fontSize: 13,
                            fontWeight: 650,
                        }}
                    >
                        <span style={{ display: "flex", alignItems: "center", gap: 9 }}>
                            <Icon name="check" size={18} />
                            {createdNotice}
                        </span>
                        <button
                            type="button"
                            aria-label="Bildirimi kapat"
                            onClick={() => setCreatedNotice(null)}
                            style={{ border: 0, background: "transparent", color: "#0b6b49", cursor: "pointer", padding: 4 }}
                        >
                            <Icon name="close" size={16} />
                        </button>
                    </div>
                )}

                {bestMatch && (
                    <div
                        style={{
                            marginBottom: 16,
                            padding: "16px 18px",
                            borderRadius: 20,
                            border: "1.5px solid rgba(14,138,95,0.38)",
                            background: "linear-gradient(135deg, rgba(14,138,95,0.11), rgba(255,255,255,0.92))",
                            display: "flex",
                            flexWrap: "wrap",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 12,
                            boxShadow: "0 10px 26px rgba(14,138,95,0.10)",
                        }}
                    >
                        <div style={{ minWidth: 220, flex: 1 }}>
                            <div style={{ display: "inline-flex", alignItems: "center", gap: 8, fontSize: 11, fontWeight: 800, color: green, letterSpacing: ".03em", textTransform: "uppercase" }}>
                                <span style={{ padding: "3px 9px", borderRadius: 999, background: green, color: "#fff" }}>
                                    {bestMatch.tag} · -%{bestMatch.savingsPct}
                                </span>
                                <span>Sizin rotanız için en verimli öneri · +{bestMatch.extraMin} dk</span>
                            </div>
                            <div style={{ fontSize: 16, fontWeight: 800, color: ink, marginTop: 6, letterSpacing: "-.02em" }}>
                                {bestMatch.ride.from} → {bestMatch.ride.to}
                            </div>
                            <div style={{ fontSize: 12.5, color: muted, marginTop: 3 }}>
                                {displayTime(bestMatch.ride.time)} · {bestMatch.ride.filled}/{bestMatch.ride.capacity} kişi · Ücret katılım ekranında hesaplanır
                            </div>
                        </div>
                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                            <button
                                type="button"
                                onClick={() => setOpenMapId(bestMatch.ride.id)}
                                style={{ padding: "10px 14px", borderRadius: 12, border: "1px solid #17191f18", background: "#fff", color: ink, fontSize: 12, fontWeight: 700, cursor: "pointer" }}
                            >
                                Rotayı gör
                            </button>
                            <button
                                type="button"
                                className="ap-join"
                                disabled={joinedIds.includes(bestMatch.ride.id)}
                                onClick={() => { setSelected(bestMatch.ride); setPartySize(1) }}
                            >
                                {joinedIds.includes(bestMatch.ride.id) ? <><Icon name="check" size={16} /> Katıldınız</> : <>Yolculuğa katıl <Icon name="arrow" size={15} /></>}
                            </button>
                        </div>
                    </div>
                )}

                <p className="ap-count">{filtered.length} katılmaya açık randevu</p>
                <div className="ap-grid">
                    {filtered.length ? filtered.map((ride) => {
                        const available = ride.capacity - ride.filled
                        const joined = joinedIds.includes(ride.id)
                        const matched = matchMap.get(ride.id)
                        const pax = ridePassengers(ride)
                        const planned = pax.length ? planSharedStops(pax) : null
                        const calc = planned ? calculateSharedFares(pax, planned.km, ride.capacity) : null
                        const displayPrice = matched?.sharedFare ?? calc?.fares[0]?.sharedFare ?? ride.price
                        const displaySolo = matched?.soloFare ?? calc?.fares[0]?.soloFare
                        const displayDiscount = matched?.savingsPct ?? calc?.fares[0]?.savingsPct ?? ride.discount
                        return <article className="ap-card" key={ride.id} style={matched ? { borderColor: "rgba(14,138,95,0.35)" } : undefined}>
                            <div className="ap-card-top">
                                <span className="ap-badge"><i className="ap-badge-dot" /> {matched ? `${matched.tag.toUpperCase()} · %${displayDiscount} İNDİRİM` : `PAYLAŞIMLI · %${displayDiscount} İNDİRİM`}</span>
                                <span className="ap-time"><Icon name="clock" size={15} /> {displayTime(ride.time)}</span>
                            </div>
                            <div className="ap-route">
                                <div className="ap-route-line"><b /><i /><b /></div>
                                <div>
                                    <div className="ap-stop"><small>Nereden</small><strong title={ride.from}>{ride.from}</strong></div>
                                    <div className="ap-stop"><small>Nereye</small><strong title={ride.to}>{ride.to}</strong></div>
                                </div>
                            </div>
                            <div className="ap-card-bottom">
                                <div>
                                    <div className="ap-seats" aria-label={`${ride.filled} / ${ride.capacity} kişi dolu`}>
                                        <span className="ap-seat-icons">{Array.from({ length: Math.max(1, Math.min(ride.capacity, 3)) }, (_, index) => <PersonSeat key={index} filled={index < ride.filled} />)}</span>
                                        <span>{ride.filled} / {ride.capacity} kişi</span>
                                    </div>
                                    <div style={{ fontSize: 11.5, color: muted, marginTop: 4 }}>
                                        Ücret katılımda rotanıza göre hesaplanır
                                    </div>
                                </div>
                                <button className="ap-join" disabled={joined} onClick={() => { setSelected(ride); setPartySize(1) }}>
                                    {joined ? <><Icon name="check" size={16} /> Katıldınız</> : <>Yolculuğa katıl <Icon name="arrow" size={15} /></>}
                                </button>
                            </div>
                            <div className="ap-owner"><span className="ap-owner-avatar">{(ride.createdBy || "P").trim().charAt(0).toLocaleUpperCase("tr-TR")}</span><span>Randevuyu oluşturan <strong>{ride.createdBy || "PayTaksi yolcusu"}</strong></span>
                                {hasCoords(ride) && <button onClick={() => setOpenMapId(ride.id)} style={{ marginLeft: "auto", border: 0, background: "none", color: accent, fontWeight: 700, fontSize: 11.5, cursor: "pointer" }}>Rotayı haritada gör</button>}
                            </div>
                        </article>
                    }) : <div className="ap-empty"><div className="ap-empty-mark"><Icon name="search" size={21} /></div><h3>Uygun randevu bulamadık</h3><p>Başka bir gün seçebilir veya farklı bir güzergâh arayabilirsin.</p></div>}
                </div>

                <div className="ap-note"><span style={{ color: accent }}><Icon name="users" size={17} /></span><span><strong>Nasıl çalışır?</strong> Randevudaki boş koltuklardan sana uygun olanı seç. Ücretin yolculuk başlamadan önce kişi başı gösterilir.</span></div>
            </section>

            {createOpen && (() => {
                const fromCoord = myRoute && myRoute.from === createFrom.trim() ? myRoute.fromCoord : guessCoord(createFrom, [38.6748, 39.2225])
                const toCoord = myRoute && myRoute.to === createTo.trim() ? myRoute.toCoord : guessCoord(createTo, [38.6069, 39.2914])
                const previewPax: Passenger[] = [
                    { name: "Siz", isMe: true, from: createFrom || "Nereden", to: createTo || "Nereye", fromCoord, toCoord },
                ]
                const planned = planSharedStops(previewPax)
                return (
                    <RouteMapModal
                        stops={planned.stops}
                        km={planned.km}
                        title="Randevu oluştur"
                        subtitle={`En fazla 7 gün · ~${planned.km} km`}
                        onClose={() => setCreateOpen(false)}
                        footer={
                            <form onSubmit={handleCreateAppointment} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                                <datalist id="elazig-stops-list">
                                    {ELAZIG_STOPS.map((s) => <option key={s.name} value={s.name} />)}
                                </datalist>
                                <div className="pt-tile" style={{ padding: "8px 12px", display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                                    <label style={{ display: "flex", flexDirection: "column", gap: 3, minWidth: 0 }}>
                                        <span className="pt-label">Nereden</span>
                                        <input
                                            list="elazig-stops-list"
                                            value={createFrom}
                                            onChange={(e) => setCreateFrom(e.target.value)}
                                            placeholder="Örn. Çaydaçıra"
                                            style={{ border: 0, outline: "none", background: "transparent", font: "inherit", fontSize: 13.5, fontWeight: 650, color: ink, width: "100%" }}
                                        />
                                    </label>
                                    <label style={{ display: "flex", flexDirection: "column", gap: 3, minWidth: 0, borderLeft: "1px solid rgba(16,17,20,0.08)", paddingLeft: 10 }}>
                                        <span className="pt-label">Nereye</span>
                                        <input
                                            list="elazig-stops-list"
                                            value={createTo}
                                            onChange={(e) => setCreateTo(e.target.value)}
                                            placeholder="Örn. Havalimanı"
                                            style={{ border: 0, outline: "none", background: "transparent", font: "inherit", fontSize: 13.5, fontWeight: 650, color: ink, width: "100%" }}
                                        />
                                    </label>
                                </div>
                                <label className="pt-tile" style={{ padding: "9px 12px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                                    <span className="pt-label">Tarih / Saat (max 7 gün)</span>
                                    <input
                                        type="datetime-local"
                                        value={createTime}
                                        min={toLocalInput(new Date())}
                                        max={toLocalInput(new Date(Date.now() + 7 * 24 * 60 * 60 * 1000))}
                                        onChange={(e) => setCreateTime(e.target.value)}
                                        style={{ border: 0, outline: "none", background: "transparent", fontFamily: "'JetBrains Mono', ui-monospace, monospace", fontSize: 13, fontWeight: 600, color: ink }}
                                    />
                                </label>
                                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                                    {([2, 3] as const).map((cap) => (
                                        <button
                                            key={cap}
                                            type="button"
                                            onClick={() => setCreateCapacity(cap)}
                                            style={{
                                                padding: "9px 10px",
                                                borderRadius: 13,
                                                border: createCapacity === cap ? `1.5px solid ${green}` : "1px solid rgba(16,17,20,0.10)",
                                                background: createCapacity === cap ? "rgba(14,138,95,0.12)" : "rgba(255,255,255,0.72)",
                                                color: createCapacity === cap ? green : ink,
                                                fontWeight: 700,
                                                fontSize: 12.5,
                                                cursor: "pointer",
                                            }}
                                        >
                                            {cap} Kişilik (%{cap === 3 ? 60 : 40}'a kadar)
                                        </button>
                                    ))}
                                </div>
                                {createErr && <div style={{ fontSize: 12, fontWeight: 650, color: "#b91c1c" }}>{createErr}</div>}
                                <button type="submit" className="ap-dialog-cta" style={{ borderRadius: 14, padding: "14px 16px", fontSize: 14 }}>
                                    <Icon name="check" size={17} /> Randevu oluştur
                                </button>
                                <div style={{ textAlign: "center", fontSize: 11, color: muted }}>
                                    Yolculuğunuza başka bir müşteri eklendiğinde size mesajla bilgi vereceğiz.
                                </div>
                            </form>
                        }
                    />
                )
            })()}
            {(() => {
                const ride = appointments.find((r) => r.id === openMapId)
                if (!ride) return null
                const pax = ridePassengers(ride)
                const { stops, km } = planSharedStops(pax)
                const { fares } = calculateSharedFares(pax, km, ride.capacity)
                return <RouteMapModal stops={stops} km={km} fares={fares} title={`${ride.from} → ${ride.to}`} subtitle={`${displayTime(ride.time)} · ${ride.filled}/${ride.capacity} kişi`} onClose={() => setOpenMapId(null)} />
            })()}
            {selected && (() => {
                const basePax = ridePassengers(selected)
                const withMe = myRoute ? [...basePax, myRoute].slice(0, 3) : basePax
                const planned = withMe.length ? planSharedStops(withMe) : { stops: [], km: 0 }
                const calc = withMe.length ? calculateSharedFares(withMe, planned.km, selected.capacity) : null
                const myFareObj = calc ? (myRoute ? calc.fares[calc.fares.length - 1] : calc.fares[0]) : null
                const unitPrice = myFareObj?.sharedFare ?? selected.price
                return (
                    <RouteMapModal
                        stops={planned.stops}
                        km={planned.km}
                        title="Randevuya katıl"
                        subtitle={`${displayTime(selected.time)} · ${selected.filled}/${selected.capacity} kişi · ~${planned.km} km`}
                        onClose={() => setSelected(null)}
                        footer={
                            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                                <div className="pt-tile" style={{ padding: "10px 14px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                                    <span style={{ fontSize: 12.5, fontWeight: 650, color: muted }}>Katılacak kişi sayısı</span>
                                    <div className="ap-stepper-controls">
                                        <button type="button" aria-label="Kişi sayısını azalt" onClick={() => setPartySize(Math.max(1, partySize - 1))}>−</button>
                                        <strong>{partySize}</strong>
                                        <button type="button" aria-label="Kişi sayısını artır" onClick={() => setPartySize(Math.min(selected.capacity - selected.filled, partySize + 1))}>+</button>
                                    </div>
                                </div>
                                <div className="pt-tile" style={{ padding: "11px 14px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                                    <div>
                                        <div className="pt-label">Sizin ücretiniz</div>
                                        {myFareObj && (
                                            <div style={{ fontSize: 11.5, color: green, fontWeight: 700, marginTop: 2 }}>
                                                Normal {myFareObj.soloFare * partySize} TL yerine %{myFareObj.savingsPct} indirimli
                                            </div>
                                        )}
                                    </div>
                                    <strong style={{ fontFamily: "'JetBrains Mono', ui-monospace, monospace", fontSize: 22, fontWeight: 700, letterSpacing: "-.03em", color: ink }}>
                                        {unitPrice * partySize} TL
                                    </strong>
                                </div>
                                <button type="button" className="ap-dialog-cta" style={{ borderRadius: 14, padding: "14px 16px", fontSize: 14 }} onClick={confirmJoin}>
                                    <Icon name="check" size={17} /> Katılımı onayla · {unitPrice * partySize} TL
                                </button>
                            </div>
                        }
                    />
                )
            })()}
        </main>
    )
}
