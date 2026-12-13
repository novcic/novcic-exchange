using System.Globalization;
using System.Text.Json;
using Novcic.Core;

namespace Novcic.Matching;

public sealed class BinaryFeed(IHttpClientFactory clients, IConfiguration config, ILogger<BinaryFeed> log) : BackgroundService
{
    private volatile SpotPrint[] latest = [];
    private volatile SpotPrint[] chart = [];
    public SpotPrint[] Trades => latest;
    public SpotPrint[] Chart => chart;
    public decimal Reserve { get; } = config.GetValue("BinaryReserve", 100000m);

    public static SpotPrint[] Parse(JsonElement json)
    {
        if (json.GetProperty("retCode").GetInt32() != 0 || json.GetProperty("result").GetProperty("category").GetString() != "spot")
            throw new FormatException("Wrong Bybit feed.");
        var rows = json.GetProperty("result").GetProperty("list").EnumerateArray().Select(t =>
        {
            var price = decimal.Parse(t.GetProperty("price").GetString()!, CultureInfo.InvariantCulture);
            var time = DateTimeOffset.FromUnixTimeMilliseconds(long.Parse(t.GetProperty("time").GetString()!)).UtcDateTime;
            var id = t.GetProperty("execId").GetString();
            if (t.GetProperty("symbol").GetString() != "BTCUSDT" || price <= 0 || string.IsNullOrEmpty(id) || time > DateTime.UtcNow)
                throw new FormatException("Invalid spot print.");
            return new SpotPrint(id, time, price);
        }).ToArray();
        if (rows.Length == 0 || rows.Zip(rows.Skip(1)).Any(pair => pair.First.Time < pair.Second.Time))
            throw new FormatException("Missing or unordered trade history.");
        return rows;
    }

    protected override async Task ExecuteAsync(CancellationToken stop)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(1));
        using var client = clients.CreateClient();
        client.Timeout = TimeSpan.FromSeconds(4);
        while (await timer.WaitForNextTickAsync(stop))
        {
            try
            {
                var url = (config["BybitUrl"] ?? "https://api.bybit.com") + "/v5/market/recent-trade?category=spot&symbol=BTCUSDT&limit=60";
                var batch = Parse(await client.GetFromJsonAsync<JsonElement>(url, stop));
                if (latest.Length > 0 && batch[0].Time < latest[0].Time) continue;
                latest = batch;
                chart = batch.Concat(chart).Where(t => t.Time >= DateTime.UtcNow.AddMinutes(-6))
                    .DistinctBy(t => t.Time.Ticks / TimeSpan.TicksPerSecond).OrderBy(t => t.Time).ToArray();
            }
            catch (Exception ex) when (!stop.IsCancellationRequested)
            {
                log.LogWarning(ex, "Bybit spot feed unavailable");
            }
        }
    }
}
