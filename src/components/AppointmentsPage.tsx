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

const STORAGE_KEY = "pt_scheduled_rides_v4"
const MY_ROUTE_KEY = "pt_my_route_v1"
const JOINED_KEY = "pt_joined_rides_v1"
const ink = "#17191f"
const muted = "#737782"
const accent = "#3a3af4"
const green = "#0e8a5f"

const sampleAppointments: Appointment[] = []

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
    return [owner, ...(r.passengers || [])].slice(0, 3)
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

const OWNER_TOKENS_KEY = "pt_owner_tokens_v1"
const CONTACT_KEY = "pt_contact_v1"

function getApiUrl() {
    const envUrl = (import.meta as any).env?.VITE_API_URL
    if (envUrl) return String(envUrl).replace(/\/$/, "")
    const h = window.location.hostname
    if (h === "localhost" || h.startsWith("10.") || h.startsWith("192.168.") || h.startsWith("127.")) return `http://${h}:5080`
    return "https://api.paytaksi.com.tr"
}

function readOwnerTokens(): Record<string, string> {
    try {
        const v = JSON.parse(localStorage.getItem(OWNER_TOKENS_KEY) || "{}")
        return v && typeof v === "object" ? v : {}
    } catch { return {} }
}

function readContact(): { name: string; phone: string } {
    try {
        const v = JSON.parse(localStorage.getItem(CONTACT_KEY) || "null")
        if (v && typeof v.phone === "string") return { name: String(v.name || ""), phone: v.phone }
    } catch {}
    return { name: "", phone: "" }
}

function validPhone(p: string) {
    const d = p.replace(/\D/g, "")
    return (d.length === 10 && d.startsWith("5")) || (d.length === 11 && d.startsWith("05")) || (d.length === 12 && d.startsWith("905"))
}

async function apiJson(path: string, init?: RequestInit) {
    const res = await fetch(`${getApiUrl()}${path}`, { ...init, headers: { "Content-Type": "application/json", ...(init?.headers || {}) } })
    const data = await res.json().catch(() => null)
    if (!res.ok) throw new Error((data && data.message) || `Sunucu hatası (${res.status})`)
    return data
}

/** Sunucudaki randevuyu sayfadaki Appointment formatına çevirir */
function fromServer(a: any, ownerTokens: Record<string, string>): Appointment {
    const id = `s-${a.id}`
    const d = new Date(a.scheduledAt)
    return {
        id,
        from: a.from,
        to: a.to,
        time: toLocalInput(d).replace("T", " · "),
        ts: d.getTime(),
        fromLat: a.fromLat ?? undefined,
        fromLng: a.fromLng ?? undefined,
        toLat: a.toLat ?? undefined,
        toLng: a.toLng ?? undefined,
        isShared: a.capacity > 1,
        capacity: a.capacity,
        filled: a.filled,
        discount: a.capacity === 3 ? 60 : a.capacity === 2 ? 40 : 0,
        price: 150,
        createdBy: ownerTokens[id] ? "Siz" : a.createdBy,
    }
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
    const [editingId, setEditingId] = React.useState<string | null>(null)
    const [createFrom, setCreateFrom] = React.useState(() => myRoute?.from || "Elazığ Merkez (Çarşı)")
    const [createTo, setCreateTo] = React.useState(() => myRoute?.to || "Elazığ Havalimanı")
    const [createTime, setCreateTime] = React.useState(() => {
        const d = new Date(Date.now() + 2 * 60 * 60 * 1000)
        d.setMinutes(Math.ceil(d.getMinutes() / 15) * 15, 0, 0)
        return toLocalInput(d)
    })
    const [createCapacity, setCreateCapacity] = React.useState<1 | 2 | 3>(3)
    const [createErr, setCreateErr] = React.useState<string | null>(null)
    const [createdNotice, setCreatedNotice] = React.useState<string | null>(null)
    const [createdModal, setCreatedModal] = React.useState<Appointment | null>(null)
    const [partySize, setPartySize] = React.useState(1)
    const [ownerTokens, setOwnerTokens] = React.useState<Record<string, string>>(readOwnerTokens)
    const [contact, setContact] = React.useState(readContact)
    const [submitting, setSubmitting] = React.useState(false)
    const [joinErr, setJoinErr] = React.useState<string | null>(null)
    const [publicDrivers, setPublicDrivers] = React.useState<Array<{ id: number; fullName: string; plate: string; station: string; rating: number; baseFare?: number | null; perKmFare?: number | null }>>([])
    const [selectedDriverId, setSelectedDriverId] = React.useState<number | null>(null)
    React.useEffect(() => {
        if (!createOpen) return
        fetch(`${getApiUrl()}/api/drivers/public`)
            .then((r) => (r.ok ? r.json() : null))
            .then((list) => { if (Array.isArray(list)) setPublicDrivers(list) })
            .catch(() => {})
    }, [createOpen])
    const saveContact = () => {
        try { localStorage.setItem(CONTACT_KEY, JSON.stringify(contact)) } catch {}
    }

    // Sunucudaki güncel randevuları çek (diğer kullanıcıların randevuları da görünsün)
    React.useEffect(() => {
        let alive = true
        apiJson("/api/appointments")
            .then((list: any[]) => {
                if (!alive || !Array.isArray(list)) return
                const tokens = readOwnerTokens()
                const server = list.map((a) => fromServer(a, tokens))
                setAppointments((prev) => {
                    const prevById = new Map(prev.map((p) => [p.id, p]))
                    const merged = server.map((s) => ({ ...s, passengers: prevById.get(s.id)?.passengers }))
                    const localOnly = prev.filter((p) => !p.id.startsWith("s-"))
                    const next = [...merged, ...localOnly]
                    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)) } catch {}
                    return next
                })
            })
            .catch(() => {})
        return () => { alive = false }
    }, [])
    const [joinedIds, setJoinedIds] = React.useState<string[]>(() => {
        try {
            const parsed = JSON.parse(localStorage.getItem(JOINED_KEY) || "[]")
            return Array.isArray(parsed) ? parsed : []
        } catch { return [] }
    })

    const isOwnRide = (ride: Appointment) => ride.createdBy === "Siz" || ride.id.startsWith("u-") || !!ownerTokens[ride.id]

    const filteredRaw = appointments.filter((ride) => {
        const text = `${ride.from} ${ride.to}`.toLocaleLowerCase("tr-TR")
        const matchesQuery = text.includes(query.trim().toLocaleLowerCase("tr-TR"))
        const matchesDay = day === "Tümü" || dayLabel(ride.time) === day
        return matchesQuery && matchesDay && (isOwnRide(ride) || (ride.isShared && ride.filled < ride.capacity))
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
    const bestMatch = matchList.find((m) => !isOwnRide(m.ride)) || null

    const openEditModal = (ride: Appointment) => {
        setEditingId(ride.id)
        setCreateFrom(ride.from)
        setCreateTo(ride.to)
        const d = appointmentDate(ride.time) || (ride.ts ? new Date(ride.ts) : new Date(Date.now() + 2 * 60 * 60 * 1000))
        setCreateTime(toLocalInput(d))
        setCreateCapacity(ride.capacity === 1 ? 1 : ride.capacity === 2 ? 2 : 3)
        setCreateErr(null)
        setCreateOpen(true)
    }

    const handleDeleteAppointment = async (id: string) => {
        if (id.startsWith("s-")) {
            try {
                await apiJson(`/api/appointments/${id.slice(2)}/delete`, { method: "POST", body: JSON.stringify({ ownerToken: ownerTokens[id] || "" }) })
            } catch (err: any) {
                setCreatedNotice(`Randevu silinemedi: ${err?.message || "bağlantı hatası"}`)
                return
            }
        }
        const updated = appointments.filter((r) => r.id !== id)
        setAppointments(updated)
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(updated))
        } catch {}
        if (openMapId === id) setOpenMapId(null)
        setCreatedNotice("Randevunuz silindi.")
    }

    const handleCreateAppointment = async (e: React.FormEvent) => {
        e.preventDefault()
        if (submitting) return
        setCreateErr(null)
        const from = createFrom.trim()
        const to = createTo.trim()
        if (!from || !to) {
            setCreateErr("Lütfen nereden ve nereye bilgilerini girin.")
            return
        }
        if (!validPhone(contact.phone)) {
            setCreateErr("Bilgilendirme mesajları için geçerli bir cep telefonu girin (örn. 05XX XXX XX XX).")
            return
        }
        saveContact()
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
        if (editingId) {
            if (editingId.startsWith("s-")) {
                setSubmitting(true)
                try {
                    await apiJson(`/api/appointments/${editingId.slice(2)}`, {
                        method: "PUT",
                        body: JSON.stringify({ ownerToken: ownerTokens[editingId] || "", from, to, fromLat: fromCoord[0], fromLng: fromCoord[1], toLat: toCoord[0], toLng: toCoord[1], scheduledAt: `${createTime}:00`, capacity: createCapacity }),
                    })
                } catch (err: any) {
                    setCreateErr(`Güncellenemedi: ${err?.message || "bağlantı hatası"}`)
                    return
                } finally {
                    setSubmitting(false)
                }
            }
            const updated = appointments.map((r) =>
                r.id === editingId
                    ? {
                        ...r,
                        from,
                        to,
                        time: createTime.replace("T", " · "),
                        ts,
                        fromLat: fromCoord[0],
                        fromLng: fromCoord[1],
                        toLat: toCoord[0],
                        toLng: toCoord[1],
                        capacity: createCapacity,
                        isShared: createCapacity > 1,
                        discount: createCapacity === 3 ? 60 : createCapacity === 2 ? 40 : 0,
                    }
                    : r
            )
            setAppointments(updated)
            try {
                localStorage.setItem(STORAGE_KEY, JSON.stringify(updated))
            } catch {}
            setEditingId(null)
            setCreateOpen(false)
            setCreatedNotice("Randevunuz güncellendi.")
            return
        }
        // Sunucuya kaydet -> admin + aynı ildeki sürücülere WhatsApp bildirimi gider
        setSubmitting(true)
        let serverId: string | null = null
        try {
            const res = await apiJson("/api/appointments", {
                method: "POST",
                body: JSON.stringify({
                    from, to,
                    fromLat: fromCoord[0], fromLng: fromCoord[1], toLat: toCoord[0], toLng: toCoord[1],
                    scheduledAt: `${createTime}:00`,
                    capacity: createCapacity,
                    creatorName: contact.name.trim() || null,
                    creatorPhone: contact.phone,
                    preferredDriverId: selectedDriverId,
                }),
            })
            serverId = `s-${res.appointment.id}`
            const nextTokens = { ...ownerTokens, [serverId]: res.ownerToken }
            setOwnerTokens(nextTokens)
            try { localStorage.setItem(OWNER_TOKENS_KEY, JSON.stringify(nextTokens)) } catch {}
        } catch (err: any) {
            // Sunucu kapalı / ulaşılamıyorsa (Failed to fetch) randevuyu yerelde oluştur, kullanıcıyı engelleme
            const offline = err instanceof TypeError
            if (!offline) {
                setCreateErr(`Randevu oluşturulamadı: ${err?.message || "bilinmeyen hata"}`)
                return
            }
            serverId = `u-${Date.now()}`
            setCreatedNotice("Sunucuya şu an ulaşılamıyor; randevunuz bu cihazda kaydedildi ancak admin ve sürücülere WhatsApp bildirimi gönderilemedi.")
        } finally {
            setSubmitting(false)
        }
        const newAp: Appointment = {
            id: serverId,
            from,
            to,
            time: createTime.replace("T", " · "),
            ts,
            fromLat: fromCoord[0],
            fromLng: fromCoord[1],
            toLat: toCoord[0],
            toLng: toCoord[1],
            isShared: createCapacity > 1,
            capacity: createCapacity,
            filled: 1,
            discount: createCapacity === 3 ? 60 : createCapacity === 2 ? 40 : 0,
            price: 150,
            createdBy: "Siz",
        }
        const updated = [newAp, ...appointments]
        setAppointments(updated)
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(updated))
        } catch {}
        setCreateOpen(false)
        setCreatedModal(newAp)
    }

    const confirmJoin = async () => {
        if (!selected || submitting) return
        setJoinErr(null)
        if (selected.id.startsWith("s-")) {
            if (!validPhone(contact.phone)) {
                setJoinErr("Bilgilendirme mesajları için geçerli bir cep telefonu girin.")
                return
            }
            saveContact()
            setSubmitting(true)
            try {
                await apiJson(`/api/appointments/${selected.id.slice(2)}/join`, {
                    method: "POST",
                    body: JSON.stringify({ name: contact.name.trim() || null, phone: contact.phone, seats: partySize }),
                })
            } catch (err: any) {
                setJoinErr(err?.message || "Katılım tamamlanamadı.")
                return
            } finally {
                setSubmitting(false)
            }
        }
        const joinName = contact.name.trim() || "Yolcu"
        const me: Passenger = myRoute
            ? { ...myRoute, name: joinName, isMe: true }
            : { name: joinName, isMe: true, from: selected.from, to: selected.to, fromCoord: [selected.fromLat ?? 38.6748, selected.fromLng ?? 39.2225], toCoord: [selected.toLat ?? 38.6069, selected.toLng ?? 39.2914] }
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
        setCreatedNotice("Yolculuğa katıldınız! Randevu sahibine ve sürücüye bilgi verildi; sürücü onayladığında size mesaj gelecek.")
    }

    const contactTile = (
        <div className="pt-tile" style={{ padding: "8px 12px", display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            <label style={{ display: "flex", flexDirection: "column", gap: 3, minWidth: 0 }}>
                <span className="pt-label">Ad Soyad</span>
                <input value={contact.name} onChange={(e) => setContact({ ...contact, name: e.target.value })} placeholder="Adınız" autoComplete="name"
                    style={{ border: 0, outline: "none", background: "transparent", font: "inherit", fontSize: 13.5, fontWeight: 650, color: ink, width: "100%" }} />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 3, minWidth: 0, borderLeft: "1px solid rgba(16,17,20,0.08)", paddingLeft: 10 }}>
                <span className="pt-label">Cep telefonu</span>
                <input value={contact.phone} onChange={(e) => setContact({ ...contact, phone: e.target.value })} placeholder="05XX XXX XX XX" inputMode="tel" autoComplete="tel"
                    style={{ border: 0, outline: "none", background: "transparent", font: "inherit", fontSize: 13.5, fontWeight: 650, color: ink, width: "100%" }} />
            </label>
        </div>
    )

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
                .pt-ghost { cursor:pointer; transition:background .15s ease, transform .15s ease; }
                .pt-ghost:hover { background:rgba(255,255,255,0.78) !important; }
                .pt-ghost:active { transform:scale(.985); }
                .pt-pill { display:inline-flex; align-items:center; gap:6px; flex:none; padding:7px 12px; border-radius:999px; font-size:12.5px; background:rgba(58,58,244,0.08); border:1px solid rgba(58,58,244,0.16); }
                .pt-pill b { font-family:'JetBrains Mono', ui-monospace, monospace; font-weight:600; color:${accent}; }
                .pt-pill-tag { font-family:'JetBrains Mono', ui-monospace, monospace; font-size:11px; font-weight:700; color:#fff; background:${accent}; padding:3px 7px; border-radius:999px; }
                .ap-disclaimer { margin:11px 0 0 !important; text-align:center; font-size:10px !important; }
                @media(max-width:700px) { .ap-nav{height:64px;padding:0 17px}.ap-brand{font-size:17px}.ap-content{padding:18px 16px 50px}.ap-hero{padding:27px 23px 77px;border-radius:21px}.ap-hero-tag{left:22px;right:auto;bottom:20px}.ap-toolbar{align-items:stretch;flex-direction:column}.ap-search{width:100%}.ap-grid{grid-template-columns:1fr}.ap-card{padding:18px}.ap-filter{padding:9px 13px}.ap-count{margin-top:1px} }
                /* ───── Şık yeniden tasarım (cam / glass dili) ───── */
                .appointments-page { position:relative; isolation:isolate; overflow-x:hidden; background:
                    radial-gradient(900px 520px at 12% -8%, rgba(58,58,244,0.13), transparent 60%),
                    radial-gradient(760px 480px at 100% 4%, rgba(14,138,95,0.10), transparent 60%),
                    linear-gradient(180deg,#f7f7fb 0%,#f2f1ee 100%); }
                .ap-nav { position:sticky; top:0; z-index:15; max-width:none; padding:0 max(28px, calc((100vw - 1180px)/2 + 28px)); background:rgba(247,247,251,0.72); backdrop-filter:saturate(1.6) blur(18px); -webkit-backdrop-filter:saturate(1.6) blur(18px); border-bottom:1px solid rgba(16,17,20,0.06); }
                .ap-brand-mark { background:linear-gradient(145deg,#5151ff,${accent}); box-shadow:0 8px 20px -6px rgba(58,58,244,.55), inset 0 1px 0 rgba(255,255,255,.35); }
                .ap-back { background:rgba(255,255,255,0.7); border:1px solid rgba(255,255,255,0.95); box-shadow:inset 0 1px 0 #fff, 0 1px 2px rgba(16,17,20,.05), 0 6px 16px -10px rgba(16,17,20,.25); transition:transform .15s ease, background .15s ease; }
                .ap-back:hover { background:#fff; transform:translateY(-1px); }
                .ap-hero { padding:42px 44px; border-radius:30px; background:
                    radial-gradient(520px 260px at 92% 120%, rgba(110,231,183,0.28), transparent 60%),
                    radial-gradient(620px 320px at 105% -20%, rgba(99,99,255,0.55), transparent 60%),
                    linear-gradient(120deg,#14151f 0%,#1f2033 55%,#2a2a6b 100%);
                    box-shadow:0 30px 60px -28px rgba(28,27,60,.55), inset 0 1px 0 rgba(255,255,255,.08); }
                .ap-hero h1 { font-weight:800; }
                .ap-hero-tag { border-radius:999px; padding:10px 15px; background:rgba(255,255,255,0.10); box-shadow:inset 0 1px 0 rgba(255,255,255,.18); }
                .ap-filters { background:rgba(255,255,255,0.55); border:1px solid rgba(255,255,255,0.95); box-shadow:inset 0 1px 0 #fff, 0 6px 18px -12px rgba(16,17,20,.25); backdrop-filter:blur(12px); }
                .ap-filter { transition:background .15s ease, color .15s ease; }
                .ap-filter.active { color:#fff; background:${ink}; box-shadow:0 6px 14px -6px rgba(16,17,20,.45); }
                .ap-search { background:rgba(255,255,255,0.7); border:1px solid rgba(255,255,255,0.95); box-shadow:inset 0 1px 0 #fff, 0 6px 18px -12px rgba(16,17,20,.25); border-radius:14px; transition:box-shadow .15s ease; }
                .ap-search:focus-within { box-shadow:0 0 0 3px rgba(58,58,244,.16), inset 0 1px 0 #fff; }
                .ap-count { font-weight:650; letter-spacing:.01em; }
                .ap-card { border-radius:24px; background:rgba(255,255,255,0.72); border:1px solid rgba(255,255,255,0.95); backdrop-filter:blur(14px); -webkit-backdrop-filter:blur(14px);
                    box-shadow:inset 0 1px 0 #fff, 0 1px 2px rgba(16,17,20,.04), 0 18px 40px -26px rgba(16,17,20,.35); }
                .ap-card:hover { transform:translateY(-3px); box-shadow:inset 0 1px 0 #fff, 0 2px 4px rgba(16,17,20,.04), 0 26px 50px -26px rgba(16,17,20,.42); }
                .ap-badge { border:1px solid rgba(14,138,95,.18); background:rgba(14,138,95,.08); }
                .ap-time { padding:5px 10px; border-radius:999px; background:rgba(16,17,20,.04); font-family:'JetBrains Mono', ui-monospace, monospace; font-size:11.5px; }
                .ap-route { padding:14px; border-radius:18px; background:rgba(247,247,251,.8); border:1px solid rgba(16,17,20,.05); }
                .ap-card-bottom { border-top:0; padding-top:4px; }
                .ap-owner { padding-top:12px; border-top:1px dashed rgba(16,17,20,.08); flex-wrap:wrap; }
                .ap-join { border-radius:14px; padding:12px 16px; background:linear-gradient(145deg,#5151ff,${accent}); box-shadow:0 10px 22px -10px rgba(58,58,244,.65), inset 0 1px 0 rgba(255,255,255,.25); }
                .ap-join:disabled { background:rgba(14,138,95,.10); color:${green}; }
                .ap-note { border-radius:18px; background:rgba(255,255,255,.6); border:1px solid rgba(255,255,255,.95); box-shadow:inset 0 1px 0 #fff, 0 10px 24px -18px rgba(16,17,20,.3); font-size:12px; }
                .ap-empty { border-radius:24px; background:rgba(255,255,255,.55); }
                .ap-overlay { z-index:40; background:rgba(16,17,26,.42); backdrop-filter:blur(8px); -webkit-backdrop-filter:blur(8px); animation:apFade .2s ease; }
                .ap-overlay > * { animation:apPop .26s cubic-bezier(.2,.9,.3,1.2); }
                .ap-dialog { border-radius:26px; background:rgba(250,250,252,.94); }
                @keyframes apFade { from{opacity:0} to{opacity:1} }
                @keyframes apPop { from{opacity:0; transform:translateY(14px) scale(.97)} to{opacity:1; transform:none} }
                @keyframes apSheet { from{transform:translateY(100%)} to{transform:none} }

                /* ───── Tablet ───── */
                @media(max-width:960px) { .ap-hero-tag{position:relative;right:auto;bottom:auto;display:inline-flex;margin-top:18px} .ap-hero{padding:34px 30px} }

                /* ───── Telefon ───── */
                @media(max-width:700px) {
                    .ap-nav{height:60px;padding:0 16px}
                    .ap-back{padding:8px 12px;font-size:12px}
                    .ap-content{padding:14px 14px calc(96px + env(safe-area-inset-bottom))}
                    .ap-hero{padding:26px 22px 24px;border-radius:24px}
                    .ap-hero h1{font-size:28px;margin:10px 0 8px}
                    .ap-hero p{font-size:13.5px;line-height:1.6}
                    .ap-hero-tag{position:relative;left:auto;bottom:auto;margin-top:16px;font-size:11.5px}
                    .ap-toolbar{margin:18px 0 14px;gap:10px}
                    .ap-toolbar > div:last-child{display:grid !important;grid-template-columns:1fr;gap:10px !important}
                    .ap-filters{width:100%;justify-content:space-between}
                    .ap-filter{flex:1;padding:10px 0;font-size:12.5px}
                    .ap-search{width:100%;height:46px}
                    .ap-toolbar .ap-join{position:fixed;z-index:14;left:14px;right:14px;bottom:calc(14px + env(safe-area-inset-bottom));height:52px !important;border-radius:16px !important;font-size:14px;box-shadow:0 18px 36px -14px rgba(58,58,244,.75), inset 0 1px 0 rgba(255,255,255,.25)}
                    .ap-grid{gap:12px}
                    .ap-card{padding:16px;border-radius:22px}
                    .ap-card:hover{transform:none}
                    .ap-route{margin:14px 0 12px;padding:12px}
                    .ap-stop strong{white-space:normal;font-size:14px}
                    .ap-card-bottom{flex-direction:column;align-items:stretch;gap:12px}
                    .ap-card-bottom .ap-join{width:100%;padding:13px 16px;font-size:13px}
                    .ap-owner > span:last-child, .ap-owner > button:last-child{margin-left:0 !important;width:100%;justify-content:space-between}
                    .ap-owner > button:last-child{text-align:left;padding:6px 0 0}
                    .ap-overlay{place-items:end center;padding:0}
                    .ap-overlay > *{width:100% !important;max-width:100% !important;border-radius:26px 26px 0 0 !important;padding-bottom:calc(22px + env(safe-area-inset-bottom)) !important;max-height:92dvh;overflow-y:auto;animation:apSheet .3s cubic-bezier(.2,.9,.3,1)}
                }
                @media(prefers-reduced-motion:reduce){.ap-card,.ap-join{transition:none}.ap-overlay,.ap-overlay > *{animation:none}}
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
                            onClick={() => { setEditingId(null); setCreateErr(null); setCreateOpen(true) }}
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
                                {isOwnRide(ride) ? (
                                    <button className="ap-join" onClick={() => setOpenMapId(ride.id)}>
                                        <Icon name="pin" size={15} /> Rotayı haritada gör
                                    </button>
                                ) : (
                                    <button className="ap-join" disabled={joined} onClick={() => { setSelected(ride); setPartySize(1) }}>
                                        {joined ? <><Icon name="check" size={16} /> Katıldınız</> : <>Yolculuğa katıl <Icon name="arrow" size={15} /></>}
                                    </button>
                                )}
                            </div>
                            <div className="ap-owner"><span className="ap-owner-avatar">{(ride.createdBy || "P").trim().charAt(0).toLocaleUpperCase("tr-TR")}</span><span>Randevuyu oluşturan <strong>{ride.createdBy || "PayTaksi yolcusu"}</strong></span>
                                {isOwnRide(ride) ? (
                                    <span style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: 10 }}>
                                        <button type="button" onClick={() => openEditModal(ride)} style={{ border: 0, background: "none", color: accent, fontWeight: 700, fontSize: 11.5, cursor: "pointer" }}>Güncelle</button>
                                        <button type="button" onClick={() => handleDeleteAppointment(ride.id)} style={{ border: 0, background: "none", color: "#b91c1c", fontWeight: 700, fontSize: 11.5, cursor: "pointer" }}>Yolculuğu sil</button>
                                    </span>
                                ) : (
                                    hasCoords(ride) && <button onClick={() => setOpenMapId(ride.id)} style={{ marginLeft: "auto", border: 0, background: "none", color: accent, fontWeight: 700, fontSize: 11.5, cursor: "pointer" }}>Rotayı haritada gör</button>
                                )}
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
                        title={editingId ? "Randevuyu güncelle" : "Randevu oluştur"}
                        subtitle={`En fazla 7 gün · ~${planned.km} km`}
                        onClose={() => { setCreateOpen(false); setEditingId(null) }}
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
                                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
                                    {([1, 2, 3] as const).map((cap) => (
                                        <button
                                            key={cap}
                                            type="button"
                                            onClick={() => setCreateCapacity(cap)}
                                            style={{
                                                padding: "9px 8px",
                                                borderRadius: 13,
                                                border: createCapacity === cap ? `1.5px solid ${green}` : "1px solid rgba(16,17,20,0.10)",
                                                background: createCapacity === cap ? "rgba(14,138,95,0.12)" : "rgba(255,255,255,0.72)",
                                                color: createCapacity === cap ? green : ink,
                                                fontWeight: 700,
                                                fontSize: 12,
                                                cursor: "pointer",
                                            }}
                                        >
                                            {cap === 1 ? "1 Kişilik (Özel)" : `${cap} Kişilik (%${cap === 3 ? 60 : 40})`}
                                        </button>
                                    ))}
                                </div>
                                {contactTile}
                                <div className="pt-tile" style={{ padding: "10px 12px" }}>
                                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 7 }}>
                                        <span className="pt-label">Taksi &amp; Sürücü Seç</span>
                                        <span style={{ fontFamily: "'JetBrains Mono', ui-monospace, monospace", fontSize: 11, fontWeight: 700, color: selectedDriverId ? accent : muted }}>
                                            {selectedDriverId ? `✓ ${publicDrivers.find((d) => d.id === selectedDriverId)?.plate || "Seçildi"}` : "Otomatik"}
                                        </span>
                                    </div>
                                    <div style={{ display: "flex", gap: 7, overflowX: "auto", paddingBottom: 2, scrollbarWidth: "none" }}>
                                        <button
                                            type="button"
                                            onClick={() => setSelectedDriverId(null)}
                                            style={{
                                                flex: "none", padding: "8px 11px", borderRadius: 12, textAlign: "left", cursor: "pointer",
                                                border: selectedDriverId === null ? `1.5px solid ${accent}` : "1px solid rgba(16,17,20,0.10)",
                                                background: selectedDriverId === null ? "rgba(58,58,244,0.10)" : "#fff",
                                                color: selectedDriverId === null ? accent : ink, fontSize: 12, fontWeight: 700,
                                            }}
                                        >
                                            <div>{selectedDriverId === null ? "✓ " : ""}En Yakın</div>
                                            <div style={{ fontSize: 10, opacity: 0.75, fontWeight: 600 }}>Otomatik</div>
                                        </button>
                                        {publicDrivers.map((drv) => {
                                            const active = selectedDriverId === drv.id
                                            return (
                                                <button
                                                    key={drv.id}
                                                    type="button"
                                                    onClick={() => setSelectedDriverId(drv.id)}
                                                    style={{
                                                        flex: "none", padding: "8px 11px", borderRadius: 12, textAlign: "left", cursor: "pointer", minWidth: 145,
                                                        border: active ? `1.5px solid ${accent}` : "1px solid rgba(16,17,20,0.10)",
                                                        background: active ? "rgba(58,58,244,0.10)" : "#fff",
                                                        color: ink,
                                                    }}
                                                >
                                                    <div style={{ display: "flex", justifyContent: "space-between", gap: 6, fontSize: 12, fontWeight: 700, color: active ? accent : ink }}>
                                                        <span>{active ? "✓ " : ""}{drv.fullName}</span>
                                                        <span style={{ color: "#b45309" }}>★ {Number(drv.rating || 5).toFixed(1)}</span>
                                                    </div>
                                                    <div style={{ fontSize: 10.5, color: muted, marginTop: 1 }}>{drv.plate} · {drv.station}</div>
                                                    {(drv.baseFare != null || drv.perKmFare != null) && (
                                                        <div style={{ fontSize: 10, fontWeight: 700, color: green, marginTop: 2 }}>
                                                            {drv.baseFare != null ? `${drv.baseFare} TL` : ""}{drv.baseFare != null && drv.perKmFare != null ? " · " : ""}{drv.perKmFare != null ? `${drv.perKmFare} TL/km` : ""}
                                                        </div>
                                                    )}
                                                </button>
                                            )
                                        })}
                                    </div>
                                </div>
                                {createErr && <div style={{ fontSize: 12, fontWeight: 650, color: "#b91c1c" }}>{createErr}</div>}
                                <button
                                    type="submit"
                                    className="pt-tile pt-ghost"
                                    style={{
                                        width: "100%",
                                        padding: "12px 14px",
                                        display: "flex",
                                        alignItems: "center",
                                        justifyContent: "space-between",
                                        gap: 12,
                                        textAlign: "left",
                                        background: "rgba(255, 255, 255, 0.65)",
                                        border: "1px solid rgba(255, 255, 255, 0.92)",
                                        boxShadow:
                                            "inset 0 1px 0 rgba(255,255,255,0.95), 0 1px 2px rgba(16,17,20,0.05), 0 8px 20px -14px rgba(16,17,20,0.22)",
                                    }}
                                >
                                    <div style={{ display: "flex", alignItems: "center", gap: 11, minWidth: 0 }}>
                                        <span
                                            aria-hidden="true"
                                            style={{
                                                width: 38,
                                                height: 38,
                                                borderRadius: 12,
                                                background: "linear-gradient(145deg, rgba(22, 163, 74, 0.16) 0%, rgba(16, 185, 129, 0.07) 100%)",
                                                border: "1px solid rgba(22, 163, 74, 0.20)",
                                                boxShadow: "0 4px 12px -4px rgba(22, 163, 74, 0.24), inset 0 1px 0 rgba(255, 255, 255, 0.75)",
                                                color: "#15803d",
                                                display: "grid",
                                                placeItems: "center",
                                                flex: "none",
                                            }}
                                        >
                                            <Icon name="check" size={20} />
                                        </span>
                                        <div style={{ minWidth: 0 }}>
                                            <div className="pt-label">Paylaşımlı yolculuk</div>
                                            <div style={{ fontSize: 16, fontWeight: 700, letterSpacing: "-0.02em", color: ink, marginTop: 1 }}>
                                                {editingId ? "Randevuyu güncelle" : "Randevu oluştur"}
                                            </div>
                                        </div>
                                    </div>
                                    <span
                                        className="pt-pill"
                                        style={{
                                            background: "rgba(22, 163, 74, 0.09)",
                                            borderColor: "rgba(22, 163, 74, 0.22)",
                                        }}
                                    >
                                        <b style={{ color: "#15803d" }}>~{planned.km} km</b>
                                        <span className="pt-pill-tag" style={{ background: "#15803d" }}>
                                            {createCapacity} Kişi
                                        </span>
                                    </span>
                                </button>
                                <div style={{ textAlign: "center", fontSize: 11, color: muted }}>
                                    {createCapacity === 1
                                        ? "10 dk içinde şoför atayıp size mesajla bilgi vereceğiz."
                                        : "Yolculuğunuza başka bir yolcu katıldığında size mesajla bilgi vereceğiz."}
                                </div>
                            </form>
                        }
                    />
                )
            })()}
            {createdModal && (
                <div className="ap-overlay" onClick={() => setCreatedModal(null)}>
                    <div
                        role="dialog"
                        aria-modal="true"
                        onClick={(e) => e.stopPropagation()}
                        style={{
                            width: "min(440px, 100%)",
                            padding: 24,
                            borderRadius: 26,
                            background: "rgba(246, 247, 251, 0.92)",
                            backdropFilter: "blur(24px)",
                            WebkitBackdropFilter: "blur(24px)",
                            border: "1px solid rgba(255, 255, 255, 0.92)",
                            boxShadow: "0 24px 70px -16px rgba(16, 17, 20, 0.28), inset 0 1px 0 #fff",
                            display: "flex",
                            flexDirection: "column",
                            gap: 14,
                        }}
                    >
                        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
                            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                                <span
                                    aria-hidden="true"
                                    style={{
                                        width: 46,
                                        height: 46,
                                        borderRadius: 15,
                                        background: "linear-gradient(145deg, rgba(22, 163, 74, 0.18) 0%, rgba(16, 185, 129, 0.08) 100%)",
                                        border: "1px solid rgba(22, 163, 74, 0.24)",
                                        boxShadow: "0 6px 16px -6px rgba(22, 163, 74, 0.30), inset 0 1px 0 rgba(255, 255, 255, 0.8)",
                                        color: "#15803d",
                                        display: "grid",
                                        placeItems: "center",
                                        flex: "none",
                                    }}
                                >
                                    <Icon name="check" size={22} />
                                </span>
                                <div>
                                    <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: ".06em", textTransform: "uppercase", color: "#15803d" }}>
                                        Randevu onaylandı
                                    </div>
                                    <h2 style={{ margin: "2px 0 0", fontSize: 20, fontWeight: 800, letterSpacing: "-.03em", color: ink }}>
                                        Randevunuz oluşturulmuştur
                                    </h2>
                                </div>
                            </div>
                            <button type="button" className="ap-close" aria-label="Kapat" onClick={() => setCreatedModal(null)}>
                                <Icon name="close" size={16} />
                            </button>
                        </div>

                        <div
                            style={{
                                borderRadius: 18,
                                padding: "12px 14px",
                                background: "rgba(255, 255, 255, 0.72)",
                                border: "1px solid rgba(255, 255, 255, 0.92)",
                                boxShadow: "inset 0 1px 0 rgba(255,255,255,0.95), 0 1px 2px rgba(16,17,20,0.04)",
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "space-between",
                                gap: 10,
                            }}
                        >
                            <div style={{ minWidth: 0 }}>
                                <div style={{ fontSize: 10.5, fontWeight: 600, letterSpacing: ".06em", textTransform: "uppercase", color: muted }}>
                                    Güzergâh · {displayTime(createdModal.time)}
                                </div>
                                <div style={{ fontSize: 14.5, fontWeight: 700, color: ink, marginTop: 2 }}>
                                    {createdModal.from} → {createdModal.to}
                                </div>
                            </div>
                            <span className="pt-pill" style={{ background: "rgba(22, 163, 74, 0.09)", borderColor: "rgba(22, 163, 74, 0.22)" }}>
                                <span className="pt-pill-tag" style={{ background: "#15803d" }}>
                                    {createdModal.capacity} Kişilik
                                </span>
                            </span>
                        </div>

                        <div
                            style={{
                                borderRadius: 16,
                                padding: "13px 15px",
                                background: "rgba(22, 163, 74, 0.08)",
                                border: "1px solid rgba(22, 163, 74, 0.20)",
                                color: "#14532d",
                                fontSize: 13.5,
                                lineHeight: 1.55,
                                fontWeight: 500,
                            }}
                        >
                            {createdModal.capacity === 1
                                ? "1 kişilik özel randevunuz alındı. 10 dakika içinde yolculuğunuz için bir şoför atayacağız; şoförünüz atandığında size mesajla anında bilgi vereceğiz."
                                : `${createdModal.capacity} kişilik paylaşımlı randevunuz yayına alındı. Yolculuğunuza başka bir yolcu katıldığında size mesajla anında bilgi vereceğiz.`}
                        </div>

                        <button
                            type="button"
                            className="pt-tile pt-ghost"
                            onClick={() => setCreatedModal(null)}
                            style={{
                                width: "100%",
                                padding: "12px 14px",
                                borderRadius: 16,
                                background: "rgba(255, 255, 255, 0.78)",
                                border: "1px solid rgba(255, 255, 255, 0.95)",
                                boxShadow: "inset 0 1px 0 #fff, 0 2px 6px rgba(16,17,20,0.06)",
                                fontSize: 14.5,
                                fontWeight: 700,
                                color: ink,
                                textAlign: "center",
                            }}
                        >
                            Tamam
                        </button>
                    </div>
                </div>
            )}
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
                        onClose={() => { setSelected(null); setJoinErr(null) }}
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
                                {selected.id.startsWith("s-") && contactTile}
                                {joinErr && <div style={{ fontSize: 12, fontWeight: 650, color: "#b91c1c" }}>{joinErr}</div>}
                                <button type="button" className="ap-dialog-cta" disabled={submitting} style={{ borderRadius: 14, padding: "14px 16px", fontSize: 14, opacity: submitting ? 0.6 : 1 }} onClick={confirmJoin}>
                                    <Icon name="check" size={17} /> {submitting ? "Gönderiliyor…" : `Katılımı onayla · ${unitPrice * partySize} TL`}
                                </button>
                            </div>
                        }
                    />
                )
            })()}
        </main>
    )
}
