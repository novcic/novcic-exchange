using Microsoft.EntityFrameworkCore;
using Novcic.Core;

namespace Novcic.Matching;

public class ValuationWorker(IServiceScopeFactory scopes, ILogger<ValuationWorker> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stop)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(5));
        do
        {
            try
            {
                using var scope = scopes.CreateScope();
                var db = scope.ServiceProvider.GetRequiredService<ExchangeDb>();
                var hour = DateTime.UtcNow;
                hour = hour.Date.AddHours(hour.Hour);
                var users = await db.Users.AsNoTracking().Where(u => db.Wallets.Any(w => w.UserId == u.Id)
                    && !db.Valuations.Any(v => v.UserId == u.Id && v.Time >= hour && v.Time < hour.AddHours(1))).Select(u => u.Id).ToListAsync(stop);
                foreach (var user in users)
                {
                    using var item = scopes.CreateScope();
                    var store = item.ServiceProvider.GetRequiredService<ExchangeDb>();
                    await using var tx = await store.Database.BeginTransactionAsync(System.Data.IsolationLevel.RepeatableRead, stop);
                    var value = await item.ServiceProvider.GetRequiredService<TradingService>().ValueAccount(user);
                    if (value.Index == null) continue;
                    // Store the observation instant. Never backdate a new user's first balance to the hour.
                    if (value.Time >= hour.AddHours(1)) break;
                    store.Valuations.Add(value);
                    await store.SaveChangesAsync(stop);
                    await tx.CommitAsync(stop);
                }
            }
            catch (Exception e) when (!stop.IsCancellationRequested) { log.LogWarning(e, "Account valuation deferred"); }
        } while (await timer.WaitForNextTickAsync(stop));
    }
}
