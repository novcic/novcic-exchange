using Microsoft.EntityFrameworkCore;

namespace Novcic.Core;

public class Valuation
{
    public Guid UserId { get; set; }
    public DateTime Time { get; set; }
    public decimal Btc { get; set; }
    public decimal Usdt { get; set; }
    public decimal? Index { get; set; }
    public decimal? Equity { get; set; }
    public decimal? Unrealized { get; set; }
    public decimal? Earn { get; set; }
    public decimal? Amm { get; set; }
}
public record Outcome(DateTime Time, string Product, string Instrument, decimal? Net, decimal Fee, decimal Volume, long Seconds);
public record FillSummary(DateTime Time, string Instrument, decimal Volume, decimal Fee, string FeeAsset);

public partial class TradingService
{
    public async Task<Valuation> ValueAccount(Guid user)
    {
        var risk = await Risk(user);
        var wallets = await db.Wallets.AsNoTracking().Where(w => w.UserId == user).ToListAsync();
        decimal Balance(string asset) => wallets.Where(w => w.Asset == asset).Sum(w => w.Available + w.Locked);
        decimal? Value(string asset, decimal amount) => amount == 0 || asset == "USDT" ? amount :
            risk.PriceFresh ? amount * risk.IndexPrice : null;
        var lp = await LiquidityPerformance(user);
        var data = new Valuation { UserId = user, Time = DateTime.UtcNow, Btc = Balance("BTC"), Usdt = Balance("USDT"),
            Index = risk.PriceFresh ? risk.IndexPrice : null, Amm = lp.PnlUsd, Earn = 0,
            Unrealized = risk.PriceFresh ? risk.UnrealizedPnl : null };
        data.Equity = data.Usdt + Value("BTC", data.Btc) + risk.RealizedCash + data.Unrealized + lp.CurrentValueUsd;
        data.Equity += await db.BinaryTickets.Where(t => t.UserId == user && t.SettledAt == null).SumAsync(t => t.Stake);
        var pending = db.LiquidityOperations.Where(o => o.UserId == user && o.Kind == "Deposit" && o.Status == "Pending").Select(o => o.Id);
        foreach (var w in await db.Wallets.Where(w => pending.Contains(w.UserId)).ToListAsync())
            data.Equity += Value(w.Asset, w.Available + w.Locked);
        foreach (var loan in await db.Loans.Where(l => l.UserId == user && l.Status == "Active").ToListAsync())
            data.Equity += Value(loan.CollateralAsset, loan.Collateral) - Value(loan.Asset, loan.Principal + loan.Interest);
        foreach (var asset in Assets)
        {
            var pool = await db.LendingPools.FindAsync(asset);
            var supply = await db.Supplies.FindAsync(user, asset);
            var principal = pool != null && pool.Shares > 0 && supply != null
                ? Down(supply.Shares * (pool.Cash + pool.Debt - pool.Reserves) / pool.Shares) : 0;
            var flows = await db.Ledger.Where(x => x.UserId == user && x.Asset == asset &&
                (x.Reason == "Earn subscription" || x.Reason == "Earn redemption")).SumAsync(x => x.AvailableDelta);
            data.Earn += Value(asset, principal + flows);
            data.Equity += Value(asset, principal);
        }
        return data;
    }

    public static IEnumerable<Outcome> SpotResults(IEnumerable<Trade> trades, Guid user)
    {
        decimal quantity = 0, cost = 0;
        foreach (var t in trades)
        {
            var amount = decimal.Round(t.Price * t.Quantity, 8);
            if (t.BuyerId == user)
            {
                if (!t.BuyerFee.HasValue) { quantity = cost = 0; continue; }
                quantity += t.Quantity - t.BuyerFee.Value;
                cost += amount;
                continue;
            }
            decimal? basis = quantity >= t.Quantity && quantity > 0 ? cost * t.Quantity / quantity : null;
            cost -= basis ?? cost;
            quantity = Math.Max(0, quantity - t.Quantity);
            yield return new(t.CreatedAt, "Spot", t.InstrumentId, amount - basis - t.SellerFee, t.SellerFee ?? 0, amount, 0);
        }
    }

    public async Task<object> Insights(Guid user, DateOnly? from, DateOnly? to)
    {
        if (from > to || to == DateOnly.MaxValue) throw new RuleException("Invalid date range.");
        var start = (from ?? DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-29))).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
        var end = (to ?? DateOnly.FromDateTime(DateTime.UtcNow)).AddDays(1).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc);
        if (end <= start || (end - start).TotalDays > 366) throw new RuleException("Select 1 to 366 UTC days.");
        await using var tx = await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.RepeatableRead);
        var trades = await db.Trades.AsNoTracking().Where(t => (t.BuyerId == user || t.SellerId == user)
            && t.CreatedAt < end && (t.InstrumentId == "BTCUSDT" || t.CreatedAt >= start)).OrderBy(t => t.Sequence).ToListAsync();
        var fills = trades.Where(t => t.CreatedAt >= start).Select(t => new FillSummary(t.CreatedAt, t.InstrumentId,
            t.Quantity * t.Price, (t.BuyerId == user ? t.BuyerFee : t.SellerFee) ?? 0,
            (t.BuyerId == user ? t.BuyerFeeAsset : t.SellerFeeAsset) ?? "Unknown")).ToList();
        var outcomes = SpotResults(trades.Where(t => t.InstrumentId == "BTCUSDT"), user).Where(t => t.Time >= start).ToList();
        foreach (var row in await db.PnlLifecycles.AsNoTracking().Where(x => x.UserId == user && x.ClosedAt >= start && x.ClosedAt < end).ToListAsync())
        {
            var fee = row.OpeningFee + row.ClosingFee;
            outcomes.Add(new(row.ClosedAt!.Value, row.Kind, row.InstrumentId,
                row.Verified ? row.Direction * (row.ExitNotional - row.EntryNotional) - fee + row.Funding : null,
                fee, row.ExitNotional, (long)(row.ClosedAt.Value - row.OpenedAt).TotalSeconds));
        }
        foreach (var t in await db.BinaryTickets.Where(t => t.UserId == user && t.SettledAt >= start && t.SettledAt < end).ToListAsync())
            outcomes.Add(new(t.SettledAt!.Value, "Binary", "BTC Up/Down", t.Payout - t.Stake, 0, t.Stake, 300));
        var values = await db.Valuations.AsNoTracking().Where(v => v.UserId == user && v.Time >= start && v.Time < end).OrderBy(v => v.Time).ToListAsync();
        var current = await ValueAccount(user);
        if (current.Time >= start && current.Time < end) values.Add(current);
        var ledger = await db.Ledger.AsNoTracking().Where(l => l.UserId == user && l.CreatedAt < end).OrderBy(l => l.Id).ToListAsync();
        decimal btc = 0, usdt = 0;
        var history = new List<Valuation>();
        var cutoff = values.FirstOrDefault()?.Time ?? end;
        foreach (var day in ledger.Where(l => l.CreatedAt < cutoff).GroupBy(l => l.CreatedAt.Date))
        {
            foreach (var l in day)
                if (l.Asset == "BTC") btc += l.AvailableDelta + l.LockedDelta;
                else usdt += l.AvailableDelta + l.LockedDelta;
            if (day.Key >= start) history.Add(new Valuation { UserId = user, Time = day.Last().CreatedAt, Btc = btc, Usdt = usdt });
        }
        history.AddRange(values);
        return new { current, history, fills, outcomes = outcomes.OrderBy(x => x.Time),
            transactions = ledger.Where(l => l.CreatedAt >= start).Reverse().ToList() };
    }
}
