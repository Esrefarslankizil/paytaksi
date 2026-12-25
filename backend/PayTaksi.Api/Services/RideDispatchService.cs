using PayTaksi.Api.Data;
using PayTaksi.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace PayTaksi.Api.Services;

/// <summary>Çağrı dağıtımı: sıralı (round-robin) sürücü seçimi, red/zaman aşımı yönlendirmesi, iptal ve tamamlama.</summary>
public class RideDispatchService
{
    private readonly AppDbContext _db;
    private readonly WhatsAppService _wa;

    public const int DriverResponseSeconds = 120;     // sürücü bu sürede cevap vermezse sıradakine geçer
    public const int PickupTimeoutMinutes = 40;       // kabul sonrası yolcuya ulaşılamazsa iptal
    public const int ScheduledLeadMinutes = 20;       // randevuya bu kadar dakika kala sürücüye otomatik düşer
    public const double PickupRadiusMeters = 120;     // alınış noktasına bu kadar yaklaşınca yolcu bindi sayılır
    public const double DestinationRadiusMeters = 150; // varışa bu kadar yaklaşınca yolculuk otomatik tamamlanır

    public RideDispatchService(AppDbContext db, WhatsAppService wa)
    {
        _db = db;
        _wa = wa;
    }

    public static HashSet<int> TriedSet(RideRequest r) =>
        r.TriedDriverIds.Split(',', StringSplitOptions.RemoveEmptyEntries)
            .Select(s => int.TryParse(s, out var i) ? i : 0).Where(i => i > 0).ToHashSet();

    private static void MarkTried(RideRequest r, int? driverId)
    {
        if (driverId is null) return;
        var set = TriedSet(r);
        if (set.Add(driverId.Value)) r.TriedDriverIds = string.Join(',', set);
    }

    /// <summary>Sırası gelen sürücüyü seçer: aktif, meşgul olmayan, bu çağrıda denenmemiş, en uzun süredir çağrı almamış olan.</summary>
    private async Task<Driver?> PickNextAsync(RideRequest ride)
    {
        var now = DateTime.Now;
        var tried = TriedSet(ride);
        return (await _db.Drivers.ToListAsync())
            .Where(d => !tried.Contains(d.Id) && d.IsActiveAt(now))
            .OrderBy(d => d.LastDispatchedAt ?? DateTime.MinValue)
            .ThenBy(d => d.Id)
            .FirstOrDefault();
    }

    /// <summary>Çağrıyı sıradaki (veya müşterinin seçtiği) sürücüye gönderir; kimse yoksa müşteriye "hizmet veremiyoruz" mesajı atar.</summary>
    public async Task<(Driver? driver, WhatsAppSendResult? wa)> DispatchAsync(RideRequest ride, int? preferredDriverId = null)
    {
        Driver? next = null;
        if (preferredDriverId.HasValue)
        {
            var tried = TriedSet(ride);
            var chosen = await _db.Drivers.FirstOrDefaultAsync(d => d.Id == preferredDriverId.Value && d.IsEnabled);
            if (chosen is not null && !tried.Contains(chosen.Id))
                next = chosen;
        }
        next ??= await PickNextAsync(ride);
        if (next is null)
        {
            await FailNoServiceAsync(ride);
            return (null, null);
        }

        var now = DateTime.Now;
        ride.AssignedDriverId = next.Id;
        ride.Status = RideStatus.Pending;
        ride.DispatchedAt = now;
        next.LastDispatchedAt = now;
        await _db.SaveChangesAsync();

        var wa = await _wa.SendRideRequestAsync(next, ride);
        ride.WhatsAppSent = wa.Sent;
        await _db.SaveChangesAsync();
        return (next, wa);
    }

    /// <summary>Aynı yöne giden açık bir paylaşımlı çağrı varsa aynı taksi/grupta eşleştirir.</summary>
    public async Task<(Driver? driver, WhatsAppSendResult? wa)?> TryMatchSharedAsync(RideRequest ride)
    {
        if (!ride.IsShared || !ride.PickupLat.HasValue || !ride.PickupLng.HasValue || !ride.DestinationLat.HasValue || !ride.DestinationLng.HasValue)
            return null;

        var since = DateTime.Now.AddMinutes(-15);
        var candidates = await _db.RideRequests
            .Include(r => r.AssignedDriver)
            .Where(r => r.Id != ride.Id && r.IsShared && r.AssignedDriverId != null && r.CreatedAt >= since &&
                        (r.Status == RideStatus.Pending || r.Status == RideStatus.Active))
            .ToListAsync();

        var match = candidates.FirstOrDefault(c =>
            c.PickupLat.HasValue && c.PickupLng.HasValue && c.DestinationLat.HasValue && c.DestinationLng.HasValue &&
            c.PassengerCount + ride.PassengerCount <= 3 &&
            DistanceMeters(ride.PickupLat.Value, ride.PickupLng.Value, c.PickupLat.Value, c.PickupLng.Value) <= 1500 &&
            DistanceMeters(ride.DestinationLat.Value, ride.DestinationLng.Value, c.DestinationLat.Value, c.DestinationLng.Value) <= 2000);

        if (match?.AssignedDriver is null) return null;

        var groupId = string.IsNullOrEmpty(match.SharedGroupId) ? Guid.NewGuid().ToString("N")[..8] : match.SharedGroupId;
        match.SharedGroupId = groupId;
        ride.SharedGroupId = groupId;
        ride.AssignedDriverId = match.AssignedDriverId;
        ride.Status = RideStatus.Pending;
        ride.DispatchedAt = DateTime.Now;
        await _db.SaveChangesAsync();

        var wa = await _wa.SendRideRequestAsync(match.AssignedDriver, ride);
        ride.WhatsAppSent = wa.Sent;
        await _db.SaveChangesAsync();
        return (match.AssignedDriver, wa);
    }

    /// <summary>Sürücü reddetti veya cevap vermedi: sıradakine yönlendir.</summary>
    public async Task<(Driver? driver, WhatsAppSendResult? wa)> DeclineAndRedispatchAsync(RideRequest ride)
    {
        MarkTried(ride, ride.AssignedDriverId);
        return await DispatchAsync(ride);
    }

    public async Task FailNoServiceAsync(RideRequest ride)
    {
        ride.Status = RideStatus.NoService;
        ride.AssignedDriverId = null;
        ride.CompletedAt = DateTime.Now;
        await _db.SaveChangesAsync();
        await _wa.SendNoServiceToCustomerAsync(ride.CustomerPhone);
    }

    public async Task CancelAsync(RideRequest ride, string reason)
    {
        ride.Status = RideStatus.Cancelled;
        ride.CancelReason = reason;
        ride.CompletedAt = DateTime.Now;
        if (ride.AssignedDriver is not null) ride.AssignedDriver.IsBusy = false;
        await _db.SaveChangesAsync();
    }

    public const int AutoCompleteAfterPickupMinutes = 60;

    public async Task CompleteAsync(RideRequest ride)
    {
        ride.Status = RideStatus.Completed;
        ride.CompletedAt = DateTime.Now;
        ride.PickedUpAt ??= ride.AcceptedAt ?? DateTime.Now;
        if (ride.AssignedDriver is not null) ride.AssignedDriver.IsBusy = false;
        var shouldSendRating = !ride.RatingLinkSent && !string.IsNullOrWhiteSpace(ride.CustomerPhone);
        if (shouldSendRating) ride.RatingLinkSent = true;
        await _db.SaveChangesAsync();

        if (shouldSendRating)
            await _wa.SendRatingLinkToCustomerAsync(ride);
    }

    public static double DistanceMeters(double lat1, double lng1, double lat2, double lng2)
    {
        const double R = 6371000;
        double dLat = (lat2 - lat1) * Math.PI / 180, dLng = (lng2 - lng1) * Math.PI / 180;
        double a = Math.Sin(dLat / 2) * Math.Sin(dLat / 2) +
                   Math.Cos(lat1 * Math.PI / 180) * Math.Cos(lat2 * Math.PI / 180) * Math.Sin(dLng / 2) * Math.Sin(dLng / 2);
        return R * 2 * Math.Atan2(Math.Sqrt(a), Math.Sqrt(1 - a));
    }

    /// <summary>Sürücü konumu geldiğinde: alınışa varınca yolcu bindi, varışa varınca otomatik tamamla.</summary>
    public async Task ApplyDriverLocationAsync(RideRequest ride, double lat, double lng)
    {
        ride.DriverLat = lat;
        ride.DriverLng = lng;
        ride.DriverLocationAt = DateTime.Now;

        if (ride.Status == RideStatus.Active)
        {
            if (ride.PickedUpAt is null && ride.PickupLat.HasValue && ride.PickupLng.HasValue &&
                DistanceMeters(lat, lng, ride.PickupLat.Value, ride.PickupLng.Value) <= PickupRadiusMeters)
            {
                ride.PickedUpAt = DateTime.Now;
            }
            else if (ride.PickedUpAt is not null && ride.DestinationLat.HasValue && ride.DestinationLng.HasValue &&
                     DistanceMeters(lat, lng, ride.DestinationLat.Value, ride.DestinationLng.Value) <= DestinationRadiusMeters)
            {
                await CompleteAsync(ride);
                return;
            }
        }
        await _db.SaveChangesAsync();
    }
}

/// <summary>Arka plan: cevap vermeyen sürücüyü atlar, yolcuya ulaşamayan yolculukları iptal eder.</summary>
public class RideWatchdogService : BackgroundService
{
    private readonly IServiceScopeFactory _scopes;
    private readonly ILogger<RideWatchdogService> _log;

    public RideWatchdogService(IServiceScopeFactory scopes, ILogger<RideWatchdogService> log)
    {
        _scopes = scopes;
        _log = log;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            try { await Task.Delay(TimeSpan.FromSeconds(15), stoppingToken); } catch { break; }
            try
            {
                using var scope = _scopes.CreateScope();
                var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
                var dispatch = scope.ServiceProvider.GetRequiredService<RideDispatchService>();
                var now = DateTime.Now;

                // Randevu saatine 20 dk kalan çağrıları otomatik olarak sıradaki sürücüye ilet
                var dueScheduled = await db.RideRequests
                    .Where(r => r.Status == RideStatus.Scheduled && r.ScheduledAt != null)
                    .ToListAsync(stoppingToken);
                foreach (var r in dueScheduled.Where(r => r.ScheduledAt!.Value <= now.AddMinutes(RideDispatchService.ScheduledLeadMinutes)))
                    await dispatch.DispatchAsync(r);

                var pending = await db.RideRequests.Include(r => r.AssignedDriver)
                    .Where(r => r.Status == RideStatus.Pending).ToListAsync(stoppingToken);
                foreach (var r in pending.Where(r => r.DispatchedAt.HasValue &&
                             (now - r.DispatchedAt.Value).TotalSeconds > RideDispatchService.DriverResponseSeconds))
                    await dispatch.DeclineAndRedispatchAsync(r);

                var active = await db.RideRequests.Include(r => r.AssignedDriver)
                    .Where(r => r.Status == RideStatus.Active && r.PickedUpAt == null).ToListAsync(stoppingToken);
                foreach (var r in active.Where(r => r.AcceptedAt.HasValue &&
                             (now - r.AcceptedAt.Value).TotalMinutes > RideDispatchService.PickupTimeoutMinutes))
                    await dispatch.CancelAsync(r, "Müşteriye ulaşılamadı (süre doldu)");

                // Müşteri alındıktan 1 saat (60 dk) sonra yolculuğu otomatik tamamla ve müşteriye puanlama linki gönder
                var pickedUpActive = await db.RideRequests.Include(r => r.AssignedDriver)
                    .Where(r => r.Status == RideStatus.Active && r.PickedUpAt != null).ToListAsync(stoppingToken);
                foreach (var r in pickedUpActive.Where(r => (now - r.PickedUpAt!.Value).TotalMinutes >= RideDispatchService.AutoCompleteAfterPickupMinutes))
                    await dispatch.CompleteAsync(r);

                // Randevulu yolculuklarda sürücü bitirmeyi unutursa randevu saatinden 1 saat sonra otomatik bitir + puanlama mesajı at
                var wa = scope.ServiceProvider.GetRequiredService<WhatsAppService>();
                var approvedAps = await db.SharedAppointments.Include(a => a.AssignedDriver)
                    .Where(a => a.Status == AppointmentStatus.DriverApproved).ToListAsync(stoppingToken);
                foreach (var ap in approvedAps.Where(a => (now - a.ScheduledAt).TotalMinutes >= 60 && (!a.DriverApprovedAt.HasValue || (now - a.DriverApprovedAt.Value).TotalMinutes >= 60)))
                {
                    ap.Status = AppointmentStatus.Completed;
                    ap.CompletedAt = now;
                    if (ap.AssignedDriver is not null) ap.AssignedDriver.IsBusy = false;
                    await db.SaveChangesAsync(stoppingToken);
                    var driverLabel = ap.AssignedDriver is not null ? $"{ap.AssignedDriver.FullName} ({ap.AssignedDriver.Plate})" : "PayTaksi sürücümüz";
                    var rateMsg = $"🚕 *PayTaksi Yolculuğunuz Tamamlandı!*\nSürücümüz *{driverLabel}* ile yaptığınız yolculuk sona erdi. Lütfen yolculuğunuzu ve sürücümüzü puanlayın ⭐";
                    await wa.SendTextAsync(ap.CreatorPhone, rateMsg, "Otomatik puanlama");
                    foreach (var line in ap.JoinedPassengers.Split('\n', StringSplitOptions.RemoveEmptyEntries))
                    {
                        var parts = line.Split('|');
                        if (parts.Length >= 2) await wa.SendTextAsync(parts[1], rateMsg, "Otomatik puanlama");
                    }
                }
            }
            catch (Exception ex)
            {
                _log.LogError(ex, "Ride watchdog hatası");
            }
        }
    }
}
