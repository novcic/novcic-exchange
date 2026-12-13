using System.Net.WebSockets;
using System.Globalization;
using System.Text.Json;
using Novcic.Core;

namespace Novcic.Matching;

public sealed class BinaryFeed(IHttpClientFactory clients, IConfiguration config, ILogger<BinaryFeed> log) : BackgroundService
{
    private volatile SpotPrint[] latest = [];
    private volatile SpotPrint[] chart = [];
    private volatile SpotPrint[] stream = [];
    public SpotPrint[] Trades
    {
        get
        {
            var live = stream;
            var recent = latest;
            if (live.Length == 0) return recent;
            if (recent.Length == 0 || live[0].Time >= recent[0].Time) return live;
            return recent;
        }
    }
    public SpotPrint[] Stream => stream;
    public SpotPrint[] Recent => latest;
    public SpotPrint[] Chart
    {
        get
        {
            var snapshot = chart;
            var trade = Trades.FirstOrDefault();
            if (trade == null || snapshot.Length > 0 && trade.Time <= snapshot[^1].Time) return snapshot;
            // A successful stream update is immediately visible even if REST is stalled.
            return snapshot.Where(p => p.Time.Ticks / TimeSpan.TicksPerSecond < trade.Time.Ticks / TimeSpan.TicksPerSecond
                && p.Time >= DateTime.UtcNow.AddMinutes(-6)).Append(trade).ToArray();
        }
    }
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

    protected override Task ExecuteAsync(CancellationToken stop) => Task.WhenAll(Poll(stop), Subscribe(stop));

    private async Task Subscribe(CancellationToken stop)
    {
        if (config["BybitUrl"] != null) return;
        while (!stop.IsCancellationRequested)
        {
            try
            {
                using var socket = new ClientWebSocket();
                socket.Options.KeepAliveInterval = TimeSpan.FromSeconds(15);
                await socket.ConnectAsync(new Uri("wss://stream.bybit.com/v5/public/spot"), stop);
                await socket.SendAsync("""{"op":"subscribe","args":["publicTrade.BTCUSDT"]}"""u8.ToArray(),
                    WebSocketMessageType.Text, true, stop);
                var buffer = new byte[1024 * 1024];
                // A new connection starts a new evidence window. Never bridge a disconnected interval.
                var history = new Queue<SpotPrint>();
                while (socket.State == WebSocketState.Open)
                {
                    using var timeout = CancellationTokenSource.CreateLinkedTokenSource(stop);
                    timeout.CancelAfter(TimeSpan.FromSeconds(30));
                    int length = 0;
                    ValueWebSocketReceiveResult part;
                    do
                    {
                        if (length == buffer.Length) throw new FormatException("Oversized trade update");
                        part = await socket.ReceiveAsync(buffer.AsMemory(length), timeout.Token);
                        if (part.MessageType != WebSocketMessageType.Text) throw new FormatException("Feed closed");
                        length += part.Count;
                    } while (!part.EndOfMessage);
                    using var doc = JsonDocument.Parse(buffer.AsMemory(0, length));
                    var root = doc.RootElement;
                    if (!root.TryGetProperty("topic", out var topic) || topic.GetString() != "publicTrade.BTCUSDT") continue;
                    foreach (var t in root.GetProperty("data").EnumerateArray())
                    {
                        var price = decimal.Parse(t.GetProperty("p").GetString()!, CultureInfo.InvariantCulture);
                        var time = DateTimeOffset.FromUnixTimeMilliseconds(t.GetProperty("T").GetInt64()).UtcDateTime;
                        var id = t.GetProperty("i").GetString();
                        if (price <= 0 || string.IsNullOrEmpty(id) || t.GetProperty("s").GetString() != "BTCUSDT"
                            || time > DateTime.UtcNow.AddSeconds(1)) throw new FormatException("Bad spot trade");
                        history.Enqueue(new SpotPrint(id, time, price));
                    }
                    while (history.Count > 20000 || history.TryPeek(out var first) && first.Time < DateTime.UtcNow.AddSeconds(-45))
                        history.Dequeue();
                    stream = history.Reverse().OrderByDescending(t => t.Time).ToArray();
                }
            }
            catch (Exception ex) when (!stop.IsCancellationRequested)
            {
                log.LogWarning(ex, "Reconnecting Bybit spot stream");
                await Task.Delay(2000, stop);
            }
        }
    }

    private async Task Poll(CancellationToken stop)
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
                if (latest.Length == 0 || batch[0].Time >= latest[0].Time) latest = batch;
            }
            catch (Exception ex) when (!stop.IsCancellationRequested)
            {
                log.LogWarning(ex, "Bybit spot feed unavailable");
            }
            chart = Trades.Concat(chart).Where(t => t.Time >= DateTime.UtcNow.AddMinutes(-6))
                .DistinctBy(t => t.Time.Ticks / TimeSpan.TicksPerSecond).OrderBy(t => t.Time).ToArray();
        }
    }
}
