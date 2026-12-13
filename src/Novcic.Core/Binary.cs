using Microsoft.EntityFrameworkCore;

namespace Novcic.Core;

public record BinaryRequest(string Direction, decimal Stake);
public record SpotPrint(string Id, DateTime Time, decimal Price);
public class BinaryPool
{
    public int Id { get; set; } = 1;
    public decimal Cash { get; set; }
    public decimal Reserved { get; set; }
}
public class BinaryTicket
{
    public long Id { get; set; }
    public Guid Reference { get; set; } = Guid.NewGuid();
    public Guid UserId { get; set; }
    public string Direction { get; set; } = "";
    public decimal Stake { get; set; }
    public decimal Entry { get; set; }
    public string EntryTrade { get; set; } = "";
    public DateTime EntryTime { get; set; }
    public DateTime OpenedAt { get; set; }
    public DateTime ExpiresAt { get; set; }
    public decimal? Exit { get; set; }
    public string? ExitTrade { get; set; }
    public DateTime? ExitTime { get; set; }
    public DateTime? SettledAt { get; set; }
    public string Status { get; set; } = "Open";
    public decimal? Payout { get; set; }
}

public partial class TradingService
{
    public async Task<object> OpenBinary(Guid user, BinaryRequest request, SpotPrint? tick, decimal initial)
    {
        var now = DateTime.UtcNow;
        if (tick == null || tick.Price <= 0 || tick.Time > now || now - tick.Time > TimeSpan.FromSeconds(5))
            throw new RuleException("Waiting for a fresh Bybit trade.");
        if (request.Direction is not ("Up" or "Down") || request.Stake is < 1 or > 1000 || decimal.Round(request.Stake, 2) != request.Stake)
            throw new RuleException("Choose Up or Down and stake 1 to 1,000 USDT with at most two decimals.");
        if (await db.BinaryTickets.CountAsync(x => x.UserId == user && x.SettledAt == null) >= 10)
            throw new RuleException("At most ten pending positions are allowed.");
        var pool = await db.BinaryPools.FindAsync(1);
        var ticket = new BinaryTicket
        {
            UserId = user, Direction = request.Direction, Stake = request.Stake, Entry = tick.Price,
            EntryTrade = tick.Id, EntryTime = tick.Time, OpenedAt = now, ExpiresAt = now.AddMinutes(5)
        };
        if (pool == null)
        {
            pool = new BinaryPool { Cash = initial };
            db.BinaryPools.Add(pool);
            SystemPost("binary:sponsor", "USDT", -initial, ticket.Reference);
            SystemPost("binary:pool", "USDT", initial, ticket.Reference);
        }
        if (pool.Cash - pool.Reserved < request.Stake * .9m)
            throw new RuleException("Insufficient sponsored reserve. Try a smaller stake.");
        pool.Reserved += request.Stake * .9m;
        Move(await Wallet(user, "USDT"), -request.Stake, 0, "Binary stake", ticket.Reference);
        SystemPost("binary:escrow", "USDT", request.Stake, ticket.Reference);
        db.BinaryTickets.Add(ticket);
        await db.SaveChangesAsync();
        return ticket;
    }

    // Called within the same transaction and advisory lock as all other financial commands.
    public async Task SettleBinary(DateTime now, IReadOnlyList<SpotPrint> newestFirst, IReadOnlyList<SpotPrint>? recent = null)
    {
        var due = await db.BinaryTickets.Where(x => x.SettledAt == null && x.ExpiresAt <= now).ToListAsync();
        foreach (var ticket in due)
        {
            // Both sides of the boundary must occur in the same contiguous exchange response.
            var tick = newestFirst.Count > 0 && newestFirst[0].Time > ticket.ExpiresAt
                ? newestFirst.FirstOrDefault(t => t.Time <= ticket.ExpiresAt) : null;
            if (tick == null && recent is { Count: > 0 } && recent[0].Time > ticket.ExpiresAt)
                tick = recent.FirstOrDefault(t => t.Time <= ticket.ExpiresAt);
            if (tick == null && now < ticket.ExpiresAt.AddMinutes(15)) continue;
            var pool = await db.BinaryPools.FindAsync(1) ?? throw new InvalidOperationException("Missing reserve");
            var refund = tick == null || tick.Price == ticket.Entry;
            var won = !refund && (tick!.Price > ticket.Entry) == (ticket.Direction == "Up");
            var payout = refund ? ticket.Stake : won ? ticket.Stake * 1.9m : 0m;
            ticket.Status = tick == null ? "Refunded" : refund ? "Tie" : won ? "Won" : "Lost";
            ticket.Exit = tick?.Price;
            ticket.ExitTrade = tick?.Id;
            ticket.ExitTime = tick?.Time;
            ticket.SettledAt = now;
            ticket.Payout = payout;
            pool.Reserved -= ticket.Stake * .9m;
            pool.Cash += ticket.Stake - payout;
            SystemPost("binary:escrow", "USDT", -ticket.Stake, ticket.Reference);
            SystemPost("binary:pool", "USDT", ticket.Stake - payout, ticket.Reference);
            Move(await Wallet(ticket.UserId, "USDT"), payout, 0, "Binary " + ticket.Status, ticket.Reference);
        }
    }
}
