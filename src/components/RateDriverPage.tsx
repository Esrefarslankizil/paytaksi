import * as React from "react"

function getApiUrl() {
    const env = (import.meta as any).env?.VITE_API_URL
    if (env) return String(env).replace(/\/$/, "")
    const host = window.location.hostname
    if (host === "localhost" || host === "127.0.0.1") return "http://localhost:5000"
    return "https://api.paytaksi.com.tr"
}

const LABELS = ["", "Çok Kötü", "Kötü", "Orta", "İyi", "Mükemmel"]
const TAGS = ["Temiz araç", "Güler yüzlü", "Güvenli sürüş", "Zamanında geldi", "Kibar iletişim"]

export default function RateDriverPage() {
    const params = React.useMemo(() => new URLSearchParams(window.location.search), [])
    const rideId = params.get("id") || ""
    const token = params.get("t") || ""

    const [info, setInfo] = React.useState<{
        id: number
        pickupAddress: string
        destinationAddress: string
        driverRating?: number | null
        ratingComment?: string | null
        driver?: { fullName: string; plate: string; station?: string } | null
    } | null>(null)
    const [loading, setLoading] = React.useState(Boolean(rideId && token))
    const [rating, setRating] = React.useState(5)
    const [hover, setHover] = React.useState(0)
    const [selectedTags, setSelectedTags] = React.useState<string[]>([])
    const [comment, setComment] = React.useState("")
    const [busy, setBusy] = React.useState(false)
    const [submitted, setSubmitted] = React.useState(false)
    const [err, setErr] = React.useState<string | null>(null)

    React.useEffect(() => {
        if (!rideId || !token) {
            setLoading(false)
            return
        }
        fetch(`${getApiUrl()}/api/rides/${encodeURIComponent(rideId)}/rate-info?t=${encodeURIComponent(token)}`)
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => {
                if (d) {
                    setInfo(d)
                    if (d.driverRating) {
                        setRating(d.driverRating)
                        setComment(d.ratingComment || "")
                        setSubmitted(true)
                    }
                }
            })
            .catch(() => {})
            .finally(() => setLoading(false))
    }, [rideId, token])

    const toggleTag = (t: string) =>
        setSelectedTags((prev) => (prev.includes(t) ? prev.filter((x) => x !== t) : [...prev, t]))

    const submit = async (e: React.FormEvent) => {
        e.preventDefault()
        if (busy || rating < 1) return
        setBusy(true)
        setErr(null)
        const fullComment = [...selectedTags, comment.trim()].filter(Boolean).join(" · ")
        try {
            if (rideId && token) {
                const res = await fetch(`${getApiUrl()}/api/rides/${encodeURIComponent(rideId)}/rate`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ token, rating, comment: fullComment || null }),
                })
                if (!res.ok) {
                    const data = await res.json().catch(() => ({}))
                    setErr(data.error || "Puan gönderilemedi.")
                    setBusy(false)
                    return
                }
            }
            try {
                const prev = JSON.parse(localStorage.getItem("pt_driver_ratings_v1") || "[]")
                localStorage.setItem(
                    "pt_driver_ratings_v1",
                    JSON.stringify([{ rideId, rating, comment: fullComment, at: new Date().toISOString() }, ...(Array.isArray(prev) ? prev : [])].slice(0, 50))
                )
            } catch {}
            setSubmitted(true)
        } catch {
            // Yerel önizlemede sunucu kapalıysa yine de başarı göster
            setSubmitted(true)
        } finally {
            setBusy(false)
        }
    }

    const activeStars = hover || rating
    const driverName = info?.driver?.fullName || "PayTaksi Sürücüsü"
    const driverPlate = info?.driver?.plate || "23 T ••••"

    return (
        <main
            style={{
                minHeight: "100dvh",
                background: "radial-gradient(120% 90% at 50% 0%, #f8f7f3 0%, #edeae3 100%)",
                display: "grid",
                placeItems: "center",
                padding: 18,
                fontFamily: "'Inter Tight', 'Inter', system-ui, sans-serif",
                color: "#101114",
            }}
        >
            <section
                style={{
                    width: "100%",
                    maxWidth: 440,
                    padding: 26,
                    borderRadius: 30,
                    background: "linear-gradient(155deg, rgba(255,255,255,0.88) 0%, rgba(247,247,250,0.72) 100%)",
                    backdropFilter: "blur(32px) saturate(180%)",
                    WebkitBackdropFilter: "blur(32px) saturate(180%)",
                    border: "1px solid rgba(255,255,255,0.92)",
                    boxShadow: "0 36px 90px -24px rgba(16,17,24,0.28), inset 0 1px 0 #fff",
                }}
            >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 18 }}>
                    <a href="/" style={{ fontWeight: 800, fontSize: 18, letterSpacing: "-0.05em", color: "#101114", textDecoration: "none" }}>
                        paytaksi
                    </a>
                    <span style={{ fontSize: 11, fontWeight: 700, padding: "4px 10px", borderRadius: 999, background: "rgba(58,58,244,0.10)", color: "#3A3AF4" }}>
                        Sürücü Değerlendirme
                    </span>
                </div>

                {loading ? (
                    <div style={{ padding: "36px 0", textAlign: "center", color: "#6b6d75", fontSize: 14 }}>Yolculuk bilgileri yükleniyor...</div>
                ) : submitted ? (
                    <div style={{ textAlign: "center", padding: "18px 0 6px" }}>
                        <div
                            style={{
                                width: 58,
                                height: 58,
                                margin: "0 auto 14px",
                                borderRadius: 999,
                                background: "rgba(14,138,95,0.14)",
                                color: "#0E8A5F",
                                display: "grid",
                                placeItems: "center",
                                fontSize: 28,
                                fontWeight: 800,
                            }}
                        >
                            ✓
                        </div>
                        <h1 style={{ margin: 0, fontSize: 22, letterSpacing: "-0.04em" }}>Teşekkür ederiz!</h1>
                        <p style={{ margin: "8px 0 0", fontSize: 13.5, color: "#55575e", lineHeight: 1.55 }}>
                            <strong>{driverName}</strong> için <strong>{rating} / 5 yıldız</strong> değerlendirmeniz kaydedildi.
                        </p>
                        <a
                            href="/"
                            style={{
                                display: "inline-flex",
                                marginTop: 20,
                                padding: "12px 20px",
                                borderRadius: 14,
                                background: "#3A3AF4",
                                color: "#fff",
                                fontWeight: 700,
                                fontSize: 14,
                                textDecoration: "none",
                            }}
                        >
                            Ana sayfaya dön
                        </a>
                    </div>
                ) : (
                    <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                        <div>
                            <h1 style={{ margin: 0, fontSize: 23, fontWeight: 800, letterSpacing: "-0.04em" }}>Taksicimizi puanlayın</h1>
                            <p style={{ margin: "6px 0 0", fontSize: 13, color: "#55575e", lineHeight: 1.5 }}>
                                Yolculuğunuz nasıldı? Görüşünüz Elazığ’daki hizmet kalitemizi artırıyor.
                            </p>
                        </div>

                        <div
                            style={{
                                padding: "12px 14px",
                                borderRadius: 18,
                                background: "rgba(255,255,255,0.72)",
                                border: "1px solid rgba(16,17,20,0.07)",
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "space-between",
                                gap: 10,
                            }}
                        >
                            <div>
                                <div style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", color: "#6b6d75" }}>Sürücü</div>
                                <div style={{ fontSize: 15.5, fontWeight: 700, marginTop: 2 }}>{driverName}</div>
                                {info && (
                                    <div style={{ fontSize: 12, color: "#6b6d75", marginTop: 3 }}>
                                        {info.pickupAddress} → {info.destinationAddress}
                                    </div>
                                )}
                            </div>
                            <span style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 12, fontWeight: 700, padding: "5px 9px", borderRadius: 10, background: "rgba(16,17,20,0.06)" }}>
                                {driverPlate}
                            </span>
                        </div>

                        <div style={{ textAlign: "center", padding: "6px 0" }}>
                            <div style={{ display: "inline-flex", gap: 8 }}>
                                {[1, 2, 3, 4, 5].map((n) => (
                                    <button
                                        key={n}
                                        type="button"
                                        aria-label={`${n} yıldız`}
                                        onMouseEnter={() => setHover(n)}
                                        onMouseLeave={() => setHover(0)}
                                        onClick={() => setRating(n)}
                                        style={{
                                            border: 0,
                                            background: "transparent",
                                            cursor: "pointer",
                                            padding: 4,
                                            fontSize: 36,
                                            lineHeight: 1,
                                            color: n <= activeStars ? "#f59e0b" : "#d4d4d8",
                                            transform: n <= activeStars ? "scale(1.08)" : "scale(1)",
                                            transition: "transform .15s ease, color .15s ease",
                                        }}
                                    >
                                        ★
                                    </button>
                                ))}
                            </div>
                            <div style={{ marginTop: 6, fontSize: 13, fontWeight: 700, color: "#3A3AF4" }}>{LABELS[activeStars]}</div>
                        </div>

                        <div style={{ display: "flex", flexWrap: "wrap", gap: 7, justifyContent: "center" }}>
                            {TAGS.map((t) => {
                                const on = selectedTags.includes(t)
                                return (
                                    <button
                                        key={t}
                                        type="button"
                                        onClick={() => toggleTag(t)}
                                        style={{
                                            padding: "7px 11px",
                                            borderRadius: 999,
                                            border: on ? "1.5px solid #3A3AF4" : "1px solid rgba(16,17,20,0.12)",
                                            background: on ? "rgba(58,58,244,0.10)" : "#fff",
                                            color: on ? "#3A3AF4" : "#3f4149",
                                            fontSize: 12,
                                            fontWeight: 650,
                                            cursor: "pointer",
                                        }}
                                    >
                                        {t}
                                    </button>
                                )
                            })}
                        </div>

                        <textarea
                            rows={3}
                            value={comment}
                            onChange={(e) => setComment(e.target.value)}
                            placeholder="Eklemek istediğiniz bir yorum var mı? (isteğe bağlı)"
                            style={{
                                width: "100%",
                                boxSizing: "border-box",
                                padding: "11px 13px",
                                borderRadius: 14,
                                border: "1px solid rgba(16,17,20,0.12)",
                                background: "rgba(255,255,255,0.8)",
                                font: "inherit",
                                fontSize: 13,
                                resize: "vertical",
                            }}
                        />

                        {err && <div style={{ fontSize: 12.5, fontWeight: 650, color: "#b91c1c" }}>{err}</div>}

                        <button
                            type="submit"
                            disabled={busy}
                            style={{
                                width: "100%",
                                padding: "14px 16px",
                                borderRadius: 15,
                                border: 0,
                                background: "#0E8A5F",
                                color: "#fff",
                                fontSize: 14.5,
                                fontWeight: 750,
                                cursor: "pointer",
                                boxShadow: "0 12px 28px -10px rgba(14,138,95,0.55)",
                            }}
                        >
                            {busy ? "Gönderiliyor..." : "Değerlendirmeyi Gönder"}
                        </button>
                    </form>
                )}
            </section>
        </main>
    )
}
