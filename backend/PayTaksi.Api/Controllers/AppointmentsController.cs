using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using PayTaksi.Api.Data;
using PayTaksi.Api.Models;
using PayTaksi.Api.Services;

namespace PayTaksi.Api.Controllers;

public record CreateAppointmentDto(
    string From, string To,
    double? FromLat, double? FromLng, double? ToLat, double? ToLng,
    DateTime ScheduledAt, int Capacity,
    string? CreatorName, string CreatorPhone, string? City = null, int? PreferredDriverId = null);

public record UpdateAppointmentDto(
    string OwnerToken, string From, string To,
    double? FromLat, double? FromLng, double? ToLat, double? ToLng,
    DateTime ScheduledAt, int Capacity);

public record OwnerTokenDto(string OwnerToken);
public record AcceptAppointmentDto(int DriverId, string Token);
public record JoinAppointmentDto(string? Name, string Phone, int Seats = 1);

/// <summary>
/// Randevular sayfası akışı:
/// 1) Müşteri randevu oluşturur  -> admin + aynı ildeki uygun sürücülere WhatsApp
/// 2) Sürücü onay linkine basar   -> müşteriye "Sürücümüz onayladı" + admine bilgi
/// 3) Başka müşteri katılır       -> oluşturana, sürücüye ve admine "Müşteri katıldı"
/// </summary>
[ApiController]
[Route("api/appointments")]
public class AppointmentsController : ControllerBase
{
    private readonly AppDbContext _db;
    private readonly WhatsAppService _wa;
    private readonly IConfiguration _config;

    public AppointmentsController(AppDbContext db, WhatsAppService wa, IConfiguration config)
    {
        _db = db;
        _wa = wa;
        _config = config;
    }

    // Hizmet verilen iller (merkez koordinatları). Yeni il eklemek için listeye satır eklemek yeterli.
    private static readonly (string Name, double Lat, double Lng)[] Cities =
    {
        ("Elazığ", 38.6748, 39.2225),
        ("Malatya", 38.3552, 38.3095),
        ("Diyarbakır", 37.9144, 40.2306),
        ("Tunceli", 39.1062, 39.5483),
        ("Bingöl", 38.8847, 40.4939),
        ("Erzincan", 39.7500, 39.5000),
        ("Adıyaman", 37.7648, 38.2786),
    };

    private static string ResolveCity(double? lat, double? lng, string? hint)
    {
        if (lat.HasValue && lng.HasValue)
        {
            var nearest = Cities
                .Select(c => (c.Name, Km: RideDispatchService.DistanceMeters(lat.Value, lng.Value, c.Lat, c.Lng) / 1000.0))
                .OrderBy(x => x.Km)
                .First();
            if (nearest.Km <= 80) return nearest.Name;
        }
        if (!string.IsNullOrWhiteSpace(hint))
        {
            var h = hint.Trim().ToLower(new System.Globalization.CultureInfo("tr-TR"));
            var hit = Cities.FirstOrDefault(c => h.Contains(c.Name.ToLower(new System.Globalization.CultureInfo("tr-TR"))));
            if (hit.Name is not null) return hit.Name;
        }
        return "Elazığ";
    }

    private static string Sign(SharedAppointment ap, int driverId)
    {
        using var h = new HMACSHA256(Encoding.UTF8.GetBytes(ap.AcceptSecret));
        return Convert.ToHexString(h.ComputeHash(Encoding.UTF8.GetBytes($"{ap.Id}:{driverId}")))[..24].ToLowerInvariant();
    }

    private string SiteUrl => (_config["Site:BaseUrl"] ?? "https://paytaksi.com.tr").TrimEnd('/');
    private string? AdminPhone => _config["WhatsApp:AdminPhone"];

    private static string Seats(int capacity) => capacity <= 1 ? "1 kişilik (özel)" : $"{capacity} kişilik (paylaşımlı)";

    private static IEnumerable<(string Name, string Phone, int Seats)> ParseJoined(string raw) =>
        raw.Split('\n', StringSplitOptions.RemoveEmptyEntries)
           .Select(l => l.Split('|'))
           .Where(p => p.Length >= 2)
           .Select(p => (p[0], p[1], p.Length > 2 && int.TryParse(p[2], out var s) ? s : 1));

    private static object ToPublic(SharedAppointment a) => new
    {
        a.Id,
        from = a.FromAddress,
        to = a.ToAddress,
        a.FromLat, a.FromLng, a.ToLat, a.ToLng,
        a.ScheduledAt,
        a.Capacity,
        a.Filled,
        a.City,
        createdBy = a.CreatorName,
        a.Status,
        driver = a.AssignedDriver is null ? null : new { a.AssignedDriver.FullName, a.AssignedDriver.Plate },
    };

    /// <summary>Katılmaya açık randevular (il filtresi opsiyonel).</summary>
    [HttpGet]
    public async Task<IActionResult> List([FromQuery] string? city)
    {
        var now = DateTime.Now;
        var q = _db.SharedAppointments.Include(a => a.AssignedDriver)
            .Where(a => a.Status != AppointmentStatus.Cancelled && a.ScheduledAt > now.AddMinutes(-30));
        if (!string.IsNullOrWhiteSpace(city)) q = q.Where(a => a.City == city);
        var list = await q.OrderBy(a => a.ScheduledAt).Take(100).ToListAsync();
        return Ok(list.Select(ToPublic));
    }

    [HttpPost]
    public async Task<IActionResult> Create(CreateAppointmentDto dto)
    {
        if (string.IsNullOrWhiteSpace(dto.From) || string.IsNullOrWhiteSpace(dto.To))
            return BadRequest(new { message = "Nereden ve nereye bilgisi zorunludur." });
        var phone = WhatsAppService.NormalizePhone(dto.CreatorPhone ?? "");
        if (phone.Length < 12)
            return BadRequest(new { message = "Bilgilendirme mesajları için geçerli bir telefon numarası girin." });
        var now = DateTime.Now;
        if (dto.ScheduledAt < now.AddMinutes(-1) || dto.ScheduledAt > now.AddDays(7))
            return BadRequest(new { message = "Randevu en fazla 7 gün sonrası için oluşturulabilir." });

        var ap = new SharedAppointment
        {
            FromAddress = dto.From.Trim(),
            ToAddress = dto.To.Trim(),
            FromLat = dto.FromLat, FromLng = dto.FromLng, ToLat = dto.ToLat, ToLng = dto.ToLng,
            ScheduledAt = dto.ScheduledAt,
            Capacity = Math.Clamp(dto.Capacity, 1, 3),
            Filled = 1,
            City = ResolveCity(dto.FromLat, dto.FromLng, dto.City ?? dto.From),
            CreatorName = string.IsNullOrWhiteSpace(dto.CreatorName) ? "PayTaksi yolcusu" : dto.CreatorName.Trim(),
            CreatorPhone = phone,
        };
        _db.SharedAppointments.Add(ap);
        await _db.SaveChangesAsync();

        // Müşteri belirli bir sürücü seçtiyse önce ona, yoksa aynı ildeki uygun sürücülere bildir
        List<Driver> drivers;
        if (dto.PreferredDriverId.HasValue)
        {
            var pref = await _db.Drivers.FirstOrDefaultAsync(d => d.Id == dto.PreferredDriverId.Value && d.IsEnabled);
            drivers = pref is not null
                ? new List<Driver> { pref }
                : (await _db.Drivers.Where(d => d.IsEnabled && d.City == ap.City).ToListAsync())
                    .Where(d => !d.PausedUntil.HasValue || d.PausedUntil.Value <= now).ToList();
        }
        else
        {
            drivers = (await _db.Drivers.Where(d => d.IsEnabled && d.City == ap.City).ToListAsync())
                .Where(d => !d.PausedUntil.HasValue || d.PausedUntil.Value <= now).ToList();
        }

        var when = ap.ScheduledAt.ToString("dd.MM.yyyy HH:mm");
        foreach (var d in drivers)
        {
            var link = $"{SiteUrl}/randevu-onay?id={ap.Id}&d={d.Id}&t={Sign(ap, d.Id)}";
            var prefLine = dto.PreferredDriverId == d.Id ? "⭐ *Müşteri sizi özellikle seçti!*\n" : "";
            var text = prefLine + string.Join("\n", new[]
            {
                $"🗓️ *Yeni PayTaksi Randevusu* · {ap.City}",
                $"📍 *Alış:* {ap.FromAddress}",
                $"🏁 *Varış:* {ap.ToAddress}",
                $"⏰ *Zaman:* {when}",
                $"👥 *Tür:* {Seats(ap.Capacity)}",
                $"✅ *Onaylamak için:* {link}",
            });
            await _wa.SendTextAsync(d.Phone, text, "Sürücü randevu");
        }

        await _wa.SendTextAsync(AdminPhone, string.Join("\n", new[]
        {
            $"🗓️ *Yeni randevu oluşturuldu* · {ap.City}",
            $"👤 {ap.CreatorName} ({ap.CreatorPhone})",
            $"📍 {ap.FromAddress} → {ap.ToAddress}",
            $"⏰ {when} · {Seats(ap.Capacity)}",
            $"📣 Bildirim giden sürücü sayısı: {drivers.Count}",
        }), "Admin randevu");

        await _wa.SendTextAsync(ap.CreatorPhone, ap.Capacity <= 1
            ? $"PayTaksi: {when} tarihli randevunuz alındı. 10 dakika içinde bir şoför atayacağız; şoförünüz atandığında size mesajla bilgi vereceğiz."
            : $"PayTaksi: {when} tarihli {ap.Capacity} kişilik paylaşımlı randevunuz yayında. Yolculuğunuza başka bir yolcu katıldığında size mesajla bilgi vereceğiz.",
            "Müşteri randevu");

        return Ok(new { appointment = ToPublic(ap), ownerToken = ap.OwnerToken, notifiedDrivers = drivers.Count });
    }

    [HttpPut("{id:int}")]
    public async Task<IActionResult> Update(int id, UpdateAppointmentDto dto)
    {
        var ap = await _db.SharedAppointments.FindAsync(id);
        if (ap is null) return NotFound();
        if (ap.OwnerToken != dto.OwnerToken) return Forbid();
        ap.FromAddress = dto.From.Trim();
        ap.ToAddress = dto.To.Trim();
        ap.FromLat = dto.FromLat; ap.FromLng = dto.FromLng; ap.ToLat = dto.ToLat; ap.ToLng = dto.ToLng;
        ap.ScheduledAt = dto.ScheduledAt;
        ap.Capacity = Math.Clamp(Math.Max(dto.Capacity, ap.Filled), 1, 3);
        ap.City = ResolveCity(ap.FromLat, ap.FromLng, ap.FromAddress);
        await _db.SaveChangesAsync();
        return Ok(ToPublic(ap));
    }

    [HttpPost("{id:int}/delete")]
    public async Task<IActionResult> Delete(int id, OwnerTokenDto dto)
    {
        var ap = await _db.SharedAppointments.Include(a => a.AssignedDriver).FirstOrDefaultAsync(a => a.Id == id);
        if (ap is null) return NotFound();
        if (ap.OwnerToken != dto.OwnerToken) return Forbid();
        ap.Status = AppointmentStatus.Cancelled;
        await _db.SaveChangesAsync();
        var msg = $"PayTaksi: {ap.ScheduledAt:dd.MM HH:mm} tarihli {ap.FromAddress} → {ap.ToAddress} randevusu müşteri tarafından iptal edildi.";
        await _wa.SendTextAsync(AdminPhone, msg, "Admin iptal");
        if (ap.AssignedDriver is not null) await _wa.SendTextAsync(ap.AssignedDriver.Phone, msg, "Sürücü iptal");
        return Ok();
    }

    /// <summary>Sürücü onay sayfasının randevu özetini göstermesi için.</summary>
    [HttpGet("{id:int}/accept-info")]
    public async Task<IActionResult> AcceptInfo(int id, [FromQuery] int d, [FromQuery] string t)
    {
        var ap = await _db.SharedAppointments.Include(a => a.AssignedDriver).FirstOrDefaultAsync(a => a.Id == id);
        if (ap is null || t != Sign(ap, d)) return NotFound(new { message = "Geçersiz veya süresi dolmuş link." });
        return Ok(new { appointment = ToPublic(ap), alreadyMine = ap.AssignedDriverId == d });
    }

    [HttpPost("{id:int}/accept")]
    public async Task<IActionResult> Accept(int id, AcceptAppointmentDto dto)
    {
        var ap = await _db.SharedAppointments.Include(a => a.AssignedDriver).FirstOrDefaultAsync(a => a.Id == id);
        if (ap is null || dto.Token != Sign(ap, dto.DriverId)) return NotFound(new { message = "Geçersiz link." });
        if (ap.Status == AppointmentStatus.Cancelled) return Conflict(new { message = "Bu randevu iptal edilmiş." });
        if (ap.AssignedDriverId.HasValue && ap.AssignedDriverId != dto.DriverId)
            return Conflict(new { message = "Bu randevuyu başka bir sürücü onayladı." });
        var driver = await _db.Drivers.FindAsync(dto.DriverId);
        if (driver is null) return NotFound(new { message = "Sürücü bulunamadı." });
        if (ap.AssignedDriverId == dto.DriverId) return Ok(ToPublic(ap));

        ap.AssignedDriverId = driver.Id;
        ap.AssignedDriver = driver;
        ap.Status = AppointmentStatus.DriverApproved;
        ap.DriverApprovedAt = DateTime.Now;
        await _db.SaveChangesAsync();

        var when = ap.ScheduledAt.ToString("dd.MM HH:mm");
        var customerMsg = $"PayTaksi: Sürücümüz randevunuzu onayladı ✅\n🚖 {driver.FullName} · {driver.Plate}\n📍 {ap.FromAddress} → {ap.ToAddress}\n⏰ {when}";
        await _wa.SendTextAsync(ap.CreatorPhone, customerMsg, "Müşteri sürücü onayı");
        foreach (var p in ParseJoined(ap.JoinedPassengers))
            await _wa.SendTextAsync(p.Phone, customerMsg, "Katılımcı sürücü onayı");
        await _wa.SendTextAsync(AdminPhone,
            $"✅ Randevu #{ap.Id} sürücü tarafından onaylandı: {driver.FullName} ({driver.Plate})\n{ap.FromAddress} → {ap.ToAddress} · {when}",
            "Admin sürücü onayı");

        return Ok(ToPublic(ap));
    }

    /// <summary>Sürücü randevulu yolculuğu bitirdiğinde çağrılır; sürücü müsait olur, müşterilere puanlama mesajı gider.</summary>
    [HttpPost("{id:int}/complete")]
    public async Task<IActionResult> Complete(int id, AcceptAppointmentDto dto)
    {
        var ap = await _db.SharedAppointments.Include(a => a.AssignedDriver).FirstOrDefaultAsync(a => a.Id == id);
        if (ap is null || dto.Token != Sign(ap, dto.DriverId)) return NotFound(new { message = "Geçersiz link." });
        if (ap.AssignedDriverId != dto.DriverId) return Forbid();
        if (ap.Status == AppointmentStatus.Completed) return Ok(ToPublic(ap));

        ap.Status = AppointmentStatus.Completed;
        ap.CompletedAt = DateTime.Now;
        if (ap.AssignedDriver is not null) ap.AssignedDriver.IsBusy = false;
        await _db.SaveChangesAsync();

        var driverLabel = ap.AssignedDriver is not null ? $"{ap.AssignedDriver.FullName} ({ap.AssignedDriver.Plate})" : "PayTaksi sürücümüz";
        var rateMsg = $"🚕 *PayTaksi Yolculuğunuz Tamamlandı!*\nSürücümüz *{driverLabel}* ile yaptığınız yolculuk sona erdi. Lütfen yolculuğunuzu ve sürücümüzü puanlayın ⭐";
        await _wa.SendTextAsync(ap.CreatorPhone, rateMsg, "Müşteri puanlama");
        foreach (var p in ParseJoined(ap.JoinedPassengers))
            await _wa.SendTextAsync(p.Phone, rateMsg, "Katılımcı puanlama");
        await _wa.SendTextAsync(AdminPhone, $"🏁 Randevu #{ap.Id} tamamlandı ({driverLabel}).", "Admin tamamlandı");

        return Ok(ToPublic(ap));
    }

    [HttpPost("{id:int}/join")]
    public async Task<IActionResult> Join(int id, JoinAppointmentDto dto)
    {
        var ap = await _db.SharedAppointments.Include(a => a.AssignedDriver).FirstOrDefaultAsync(a => a.Id == id);
        if (ap is null || ap.Status == AppointmentStatus.Cancelled) return NotFound(new { message = "Randevu bulunamadı." });
        var phone = WhatsAppService.NormalizePhone(dto.Phone ?? "");
        if (phone.Length < 12) return BadRequest(new { message = "Geçerli bir telefon numarası girin." });
        if (phone == ap.CreatorPhone) return BadRequest(new { message = "Kendi oluşturduğunuz randevuya katılamazsınız." });
        var seats = Math.Clamp(dto.Seats, 1, 2);
        if (ap.Filled + seats > ap.Capacity) return Conflict(new { message = "Bu randevuda yeterli boş koltuk kalmadı." });

        var name = string.IsNullOrWhiteSpace(dto.Name) ? "Yolcu" : dto.Name.Trim().Replace("|", " ");
        ap.Filled += seats;
        ap.JoinedPassengers += $"{name}|{phone}|{seats}\n";
        await _db.SaveChangesAsync();

        var when = ap.ScheduledAt.ToString("dd.MM HH:mm");
        var joinedMsg = $"PayTaksi: Yolculuğunuza yeni bir müşteri katıldı 👥\n👤 *Katılan:* {name} ({seats} koltuk)\n📍 {ap.FromAddress} → {ap.ToAddress} · {when}\nDoluluk: {ap.Filled}/{ap.Capacity} kişi";
        await _wa.SendTextAsync(ap.CreatorPhone, joinedMsg, "Müşteri katıldı");
        foreach (var p in ParseJoined(ap.JoinedPassengers).Where(p => p.Phone != phone))
            await _wa.SendTextAsync(p.Phone, joinedMsg, "Katılımcıya bilgi");
        if (ap.AssignedDriver is not null)
            await _wa.SendTextAsync(ap.AssignedDriver.Phone, $"PayTaksi: Randevu #{ap.Id} yolculuğuna yeni müşteri katıldı ({name}, {seats} koltuk). Doluluk {ap.Filled}/{ap.Capacity}.", "Sürücüye katılım");
        await _wa.SendTextAsync(AdminPhone, $"👥 Randevu #{ap.Id} katılım: {name} ({phone}) · {seats} koltuk · {ap.Filled}/{ap.Capacity}", "Admin katılım");
        await _wa.SendTextAsync(phone,
            ap.AssignedDriver is not null
                ? $"PayTaksi: {when} tarihli yolculuğa katıldınız ✅ Sürücünüz: {ap.AssignedDriver.FullName} · {ap.AssignedDriver.Plate}"
                : $"PayTaksi: {when} tarihli yolculuğa katıldınız ✅ Sürücü onayladığında size mesajla bilgi vereceğiz.",
            "Katılan müşteri");

        return Ok(ToPublic(ap));
    }
}
