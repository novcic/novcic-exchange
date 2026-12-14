using Microsoft.EntityFrameworkCore;
using Novcic.Core;
namespace Novcic.Tests;

public partial class ProductTests
{
    [Theory]
    [InlineData("Up", 101, 190)]
    [InlineData("Down", 99, 190)]
    [InlineData("Up", 99, 0)]
    [InlineData("Down", 101, 0)]
    [InlineData("Up", 100, 100)]
    public async Task BinaryBoundary(string side, int close, int payout)
    {
        var request = new BinaryRequest(side, 100);
        var key = Guid.NewGuid().ToString();
        Task<string> Buy() => Cmd(alice, "binary", request,
            s => s.OpenBinary(alice, request, new("a", DateTime.UtcNow, 100), 90), key);
        Assert.Equal(await Buy(), await Buy());
        await Assert.ThrowsAsync<RuleException>(() => Cmd(bob, "binary", request,
            s => s.OpenBinary(bob, request, new("b", DateTime.UtcNow, 100), 90)));
        await using var db = Db();
        var ticket = await db.BinaryTickets.SingleAsync();
        Assert.Equal(TimeSpan.FromMinutes(5), ticket.ExpiresAt - ticket.OpenedAt);
        var service = new TradingService(db);
        await service.SettleBinary(ticket.ExpiresAt, []);
        Assert.Null(ticket.Payout);
        SpotPrint[] trades = [new("next",ticket.ExpiresAt.AddMilliseconds(1),1), new("last",ticket.ExpiresAt,close)];
        await service.SettleBinary(ticket.ExpiresAt.AddSeconds(1), trades);
        await db.SaveChangesAsync();
        await service.SettleBinary(ticket.ExpiresAt.AddSeconds(2), trades);
        await db.SaveChangesAsync();
        Assert.Equal(9900 + payout, await Available(alice, "USDT"));
        var pool = await db.BinaryPools.SingleAsync();
        Assert.Equal(0, pool.Reserved);
        Assert.Equal(190 - payout, pool.Cash);
        Assert.Equal(0, await db.Journal.Where(x => x.ReferenceId == ticket.Reference).SumAsync(x => x.Delta));
    }

    [Fact]
    public async Task SeparateFeedWindowsCannotBridgeAnOutage()
    {
        var request = new BinaryRequest("Down", 10.01m);
        await Cmd(alice, "binary", request, s => s.OpenBinary(alice, request, new("entry", DateTime.UtcNow, 100), 90));
        await using var db = Db();
        var ticket = await db.BinaryTickets.SingleAsync();
        var svc = new TradingService(db);
        var before = new SpotPrint("before", ticket.ExpiresAt.AddMilliseconds(-1), 99);
        var after = new SpotPrint("after", ticket.ExpiresAt.AddMilliseconds(1), 101);
        await svc.SettleBinary(ticket.ExpiresAt.AddSeconds(1), [after], [before]);
        Assert.Null(ticket.Payout);
        await svc.SettleBinary(ticket.ExpiresAt.AddSeconds(2), [after], [after, before]);
        await db.SaveChangesAsync();
        Assert.Equal(19.019m, ticket.Payout);
        Assert.Equal(10009.009m, await Available(alice, "USDT"));
        Assert.Equal(0, (await db.BinaryPools.SingleAsync()).Reserved);
    }

    [Fact]
    public async Task BinaryRefundAfterMissingHistory()
    {
        var request = new BinaryRequest("Up", 5);
        await Assert.ThrowsAsync<RuleException>(() => Cmd(alice, "binary", request,
            s => s.OpenBinary(alice, request, new("old", DateTime.UtcNow.AddSeconds(-10), 100), 90)));
        await Cmd(alice, "binary", request, s => s.OpenBinary(alice, request, new("new", DateTime.UtcNow, 100), 90));
        await using var db = Db();
        await new TradingService(db).SettleBinary(DateTime.UtcNow.AddMinutes(21), []);
        await db.SaveChangesAsync();
        Assert.Equal("Refunded", (await db.BinaryTickets.SingleAsync()).Status);
        Assert.Equal(10000, await Available(alice, "USDT"));
    }
}
