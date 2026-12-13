using Novcic.Core;
namespace Novcic.Tests;

public partial class ProductTests
{
    [Fact]
    public void SpotBasisIncludesBothFeesAndMarksMissingLots()
    {
        var trades = new Trade[] {
            new() { BuyerId = alice, Quantity = 2, Price = 100, BuyerFee = .02m },
            new() { SellerId = alice, Quantity = .99m, Price = 200, SellerFee = .2m },
            new() { SellerId = alice, Quantity = 1, Price = 200, SellerFee = .2m }
        };
        var result = TradingService.SpotResults(trades, alice).ToList();
        Assert.Equal(97.8m, result[0].Net);
        Assert.Null(result[1].Net);
    }
    [Fact]
    public async Task InvestingAndTransfersPreserveAccountEquity()
    {
        await using var db = Db();
        var service = new TradingService(db);
        var before = await service.ValueAccount(alice);
        await Cmd(alice, "supply", new SupplyRequest("USDT", 100), s => s.SupplyFunds(alice, new("USDT",100)));
        await Transfer(alice, "USDT", 100);
        var after = await service.ValueAccount(alice);
        Assert.Equal(6000000m, before.Equity);
        Assert.Equal(before.Equity, after.Equity);
        Assert.Equal(0m, after.Earn);
    }
}
