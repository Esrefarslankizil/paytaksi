import * as React from "react"

const ink = "#17191f"
const muted = "#6B6D75"
const green = "#15803d"
const accent = "#3a3af4"

function getApiUrl() {
    const envUrl = (import.meta as any).env?.VITE_API_URL
    if (envUrl) return String(envUrl).replace(/\/$/, "")
    const h = window.location.hostname
    if (h === "localhost" || h.startsWith("10.") || h.startsWith("192.168.") || h.startsWith("127.")) return `http://${h}:5080`
    return "https://api.paytaksi.com.tr"
}

type Info = {
    id: number
    from: string
    to: string
    scheduledAt: string
    capacity: number
    filled: number
    city: string
    createdBy: string
    status: string
    driver?: { fullName: string; plate: string } | null
}

/** Sürücünün WhatsApp'tan gelen linkle randevuyu onayladığı sayfa: /randevu-onay?id=..&d=..&t=.. */
export default function AppointmentAcceptPage() {
    const q = new URLSearchParams(window.location.search)
    const id = q.get("id") || ""
    const driverId = Number(q.get("d") || 0)
    const token = q.get("t") || ""
    const [info, setInfo] = React.useState<Info | null>(null)
    const [mine, setMine] = React.useState(false)
    const [err, setErr] = React.useState<string | null>(null)
    const [busy, setBusy] = React.useState(false)
    const [done, setDone] = React.useState(false)
    const [completed, setCompleted] = React.useState(false)

    React.useEffect(() => {
        fetch(`${getApiUrl()}/api/appointments/${id}/accept-info?d=${driverId}&t=${encodeURIComponent(token)}`)
            .then(async (r) => {
                const data = await r.json().catch(() => null)
                if (!r.ok) throw new Error(data?.message || "Link geçersiz.")
                setInfo(data.appointment)
                setMine(!!data.alreadyMine)
            })
            .catch((e) => setErr(e.message))
    }, [])

    const accept = async () => {
        setBusy(true)
        setErr(null)
        try {
            const r = await fetch(`${getApiUrl()}/api/appointments/${id}/accept`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ driverId, token }),
            })
            const data = await r.json().catch(() => null)
            if (!r.ok) throw new Error(data?.message || "Onaylanamadı.")
            setInfo(data)
            setDone(true)
        } catch (e: any) {
            setErr(e.message)
        } finally {
            setBusy(false)
        }
    }

    const complete = async () => {
        setBusy(true)
        setErr(null)
        try {
            const r = await fetch(`${getApiUrl()}/api/appointments/${id}/complete`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ driverId, token }),
            })
            const data = await r.json().catch(() => null)
            if (!r.ok) throw new Error(data?.message || "Yolculuk bitirilemedi.")
            setInfo(data)
            setCompleted(true)
        } catch (e: any) {
            setErr(e.message)
        } finally {
            setBusy(false)
        }
    }

    const takenByOther = info && info.driver && !mine && !done
    const isCompleted = completed || info?.status === "Tamamlandı"
    const approved = done || mine
    const when = info ? new Date(info.scheduledAt).toLocaleString("tr-TR", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }) : ""

    return (
        <main style={{ minHeight: "100dvh", display: "grid", placeItems: "center", padding: 18, fontFamily: "Inter, -apple-system, sans-serif", color: ink,
            background: "radial-gradient(800px 480px at 10% -10%, rgba(58,58,244,.13), transparent 60%), radial-gradient(700px 460px at 100% 0%, rgba(14,138,95,.10), transparent 60%), #f4f4f7" }}>
            <section style={{ width: "min(440px, 100%)", padding: 22, borderRadius: 26, background: "rgba(255,255,255,.78)", border: "1px solid rgba(255,255,255,.95)",
                backdropFilter: "blur(20px)", boxShadow: "inset 0 1px 0 #fff, 0 24px 60px -24px rgba(16,17,20,.35)", display: "flex", flexDirection: "column", gap: 14 }}>
                <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: ".08em", textTransform: "uppercase", color: accent }}>PayTaksi · Sürücü randevu onayı</div>
                {!info && !err && <div style={{ color: muted }}>Yükleniyor…</div>}
                {info && (
                    <>
                        <h1 style={{ margin: 0, fontSize: 22, letterSpacing: "-.03em" }}>{info.from} → {info.to}</h1>
                        <div style={{ display: "grid", gap: 8 }}>
                            {[
                                ["Zaman", when],
                                ["İl", info.city],
                                ["Tür", info.capacity <= 1 ? "1 kişilik (özel)" : `${info.capacity} kişilik paylaşımlı · ${info.filled}/${info.capacity} dolu`],
                                ["Müşteri", info.createdBy],
                            ].map(([k, v]) => (
                                <div key={k} style={{ display: "flex", justifyContent: "space-between", gap: 10, padding: "10px 12px", borderRadius: 14, background: "rgba(247,247,251,.9)", border: "1px solid rgba(16,17,20,.05)", fontSize: 13.5 }}>
                                    <span style={{ color: muted, fontWeight: 600 }}>{k}</span>
                                    <strong style={{ textAlign: "right" }}>{v}</strong>
                                </div>
                            ))}
                        </div>
                        {isCompleted && (
                            <div style={{ padding: "13px 15px", borderRadius: 16, background: "rgba(22,163,74,.09)", border: "1px solid rgba(22,163,74,.22)", color: "#14532d", fontSize: 13.5, lineHeight: 1.5 }}>
                                🏁 Yolculuk tamamlandı. Yeni yolcu alabilirsiniz; müşteriye puanlama mesajı gönderildi.
                            </div>
                        )}
                        {approved && !isCompleted && (
                            <>
                                <div style={{ padding: "13px 15px", borderRadius: 16, background: "rgba(22,163,74,.09)", border: "1px solid rgba(22,163,74,.22)", color: "#14532d", fontSize: 13.5, lineHeight: 1.5 }}>
                                    ✅ Randevuyu onayladınız. Müşteriye “Sürücümüz onayladı” mesajı gönderildi. Yolculuk bitince aşağıdan kapatabilirsiniz (bitirilmezse 1 saat sonra otomatik tamamlanır).
                                </div>
                                <button type="button" onClick={complete} disabled={busy}
                                    style={{ padding: "15px 16px", border: 0, borderRadius: 16, background: `linear-gradient(145deg,#5151ff,${accent})`, color: "#fff", fontSize: 15, fontWeight: 750, cursor: "pointer", opacity: busy ? .6 : 1,
                                        boxShadow: "0 12px 24px -12px rgba(58,58,244,.65), inset 0 1px 0 rgba(255,255,255,.25)" }}>
                                    {busy ? "Bitiriliyor…" : "Yolculuğu Bitir (Yeni Yolcu Al)"}
                                </button>
                            </>
                        )}
                        {takenByOther && (
                            <div style={{ padding: "13px 15px", borderRadius: 16, background: "rgba(185,28,28,.07)", border: "1px solid rgba(185,28,28,.2)", color: "#7f1d1d", fontSize: 13.5 }}>
                                Bu randevuyu başka bir sürücü onayladı.
                            </div>
                        )}
                        {!approved && !takenByOther && info.status !== "İptal Edildi" && (
                            <button type="button" onClick={accept} disabled={busy}
                                style={{ padding: "15px 16px", border: 0, borderRadius: 16, background: `linear-gradient(145deg,#22a35a,${green})`, color: "#fff", fontSize: 15, fontWeight: 750, cursor: "pointer", opacity: busy ? .6 : 1,
                                    boxShadow: "0 12px 24px -12px rgba(21,128,61,.7), inset 0 1px 0 rgba(255,255,255,.25)" }}>
                                {busy ? "Onaylanıyor…" : "Randevuyu onayla"}
                            </button>
                        )}
                        {info.status === "İptal Edildi" && <div style={{ color: "#b91c1c", fontWeight: 650 }}>Bu randevu iptal edilmiş.</div>}
                    </>
                )}
                {err && <div style={{ color: "#b91c1c", fontWeight: 650, fontSize: 13.5 }}>{err}</div>}
            </section>
        </main>
    )
}
