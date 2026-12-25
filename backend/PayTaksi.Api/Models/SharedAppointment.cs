namespace PayTaksi.Api.Models;

public static class AppointmentStatus
{
    public const string WaitingDriver = "Sürücü Bekliyor";
    public const string DriverApproved = "Sürücü Onayladı";
    public const string Completed = "Tamamlandı";
    public const string Cancelled = "İptal Edildi";
}

/// <summary>Randevular sayfasından oluşturulan (1-3 kişilik) randevu.</summary>
public class SharedAppointment
{
    public int Id { get; set; }
    public string FromAddress { get; set; } = string.Empty;
    public string ToAddress { get; set; } = string.Empty;
    public double? FromLat { get; set; }
    public double? FromLng { get; set; }
    public double? ToLat { get; set; }
    public double? ToLng { get; set; }
    public DateTime ScheduledAt { get; set; }
    /// <summary>1 = özel, 2-3 = paylaşımlı</summary>
    public int Capacity { get; set; } = 3;
    public int Filled { get; set; } = 1;
    /// <summary>Randevunun bulunduğu il (Elazığ, Malatya ...). Sadece bu ildeki sürücülere bildirim gider.</summary>
    public string City { get; set; } = "Elazığ";
    public string CreatorName { get; set; } = "PayTaksi yolcusu";
    public string CreatorPhone { get; set; } = string.Empty;
    /// <summary>Katılan yolcular: "Ad|Telefon|Koltuk" satırları (\n ile ayrılmış).</summary>
    public string JoinedPassengers { get; set; } = string.Empty;
    public string Status { get; set; } = AppointmentStatus.WaitingDriver;
    public int? AssignedDriverId { get; set; }
    public Driver? AssignedDriver { get; set; }
    public DateTime? DriverApprovedAt { get; set; }
    public DateTime? CompletedAt { get; set; }
    /// <summary>Oluşturan müşterinin randevuyu güncelleme/silme anahtarı.</summary>
    public string OwnerToken { get; set; } = Guid.NewGuid().ToString("N");
    /// <summary>Sürücü onay linklerini imzalamak için gizli anahtar.</summary>
    public string AcceptSecret { get; set; } = Guid.NewGuid().ToString("N");
    public DateTime CreatedAt { get; set; } = DateTime.Now;
}
