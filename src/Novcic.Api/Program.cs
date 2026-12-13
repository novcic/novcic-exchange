using OpenTelemetry.Metrics;
using System.Security.Claims;
using System.Text;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using Microsoft.IdentityModel.Tokens;
using Novcic.Core;
using Novcic.Api;

if (args.Contains("--healthcheck"))
{
    try { using var client = new HttpClient { Timeout = TimeSpan.FromSeconds(4) }; Environment.ExitCode = (await client.GetAsync("http://localhost:8080/api/health")).IsSuccessStatusCode ? 0 : 1; }
    catch { Environment.ExitCode = 1; }
    return;
}
var builder = WebApplication.CreateBuilder(args);
builder.Services.ConfigureHttpJsonOptions(o => o.SerializerOptions.NumberHandling = Wire.Json.NumberHandling);
builder.Services.AddDbContext<ExchangeDb>(o => o.UseNpgsql(builder.Configuration.GetConnectionString("Exchange") ?? throw new InvalidOperationException("Database connection is required.")));
builder.Services.AddScoped<AuthService>();
builder.Services.AddSingleton<IPasswordHasher<User>, PasswordHasher<User>>();
var jwtKey = builder.Configuration["JwtKey"] ?? throw new InvalidOperationException("JwtKey is required.");
if (jwtKey.Length < 32) throw new InvalidOperationException("JwtKey must be at least 32 characters.");
builder.Services.AddSingleton<ApiKeyCrypto>();
builder.Services.AddAuthentication("ExchangeAuth")
.AddPolicyScheme("ExchangeAuth",null,o=>o.ForwardDefaultSelector=ctx=>ctx.Request.Headers.ContainsKey("X-Api-Key")?"SignedKey":JwtBearerDefaults.AuthenticationScheme)
.AddScheme<AuthenticationSchemeOptions,SignedKeyHandler>("SignedKey",_=>{})
.AddJwtBearer(o => {
    o.MapInboundClaims = false;
    o.Events=new JwtBearerEvents { OnTokenValidated=async c=>{
        var db=c.HttpContext.RequestServices.GetRequiredService<ExchangeDb>();
        if(!Guid.TryParse(c.Principal?.FindFirstValue("sub"),out var id)){c.Fail("Invalid account.");return;}
        var version=await db.Users.Where(u=>u.Id==id).Select(u=>(int?)u.SecurityVersion).SingleOrDefaultAsync();
        if(version==null||!int.TryParse(c.Principal?.FindFirstValue("sv"),out var tokenVersion)||version!=tokenVersion)c.Fail("Session revoked. Sign in again.");
    }};
    o.TokenValidationParameters = new TokenValidationParameters {
        ValidateIssuer = true, ValidIssuer = "novcic", ValidateAudience = true, ValidAudience = "novcic-web",
        ValidateIssuerSigningKey = true, IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(jwtKey)),
        ValidateLifetime = true, ClockSkew = TimeSpan.FromSeconds(10)
    };
});
builder.Services.AddAuthorization(); builder.Services.AddSignalR();
builder.Services.AddHttpClient("matching", c => {
    c.BaseAddress = new Uri(builder.Configuration["MatchingUrl"] ?? "http://localhost:5001");
    c.DefaultRequestHeaders.Add("X-Internal-Key", builder.Configuration["InternalKey"] ?? throw new InvalidOperationException("InternalKey is required."));
    c.Timeout = TimeSpan.FromSeconds(15);
});
builder.Services.AddHostedService<MarketRelay>();
builder.Services.AddHttpClient("custody", c => {
    c.BaseAddress = new Uri(builder.Configuration["CustodyUrl"] ?? "http://custody:8080");
    c.DefaultRequestHeaders.Add("X-Internal-Key", builder.Configuration["InternalKey"]!);
    c.Timeout = TimeSpan.FromSeconds(15);
});
builder.Services.AddRateLimiter(o => {
    o.RejectionStatusCode = 429;
    o.AddPolicy("auth", context => RateLimitPartition.GetFixedWindowLimiter(context.Connection.RemoteIpAddress?.ToString() ?? "local",
        _ => new FixedWindowRateLimiterOptions { PermitLimit = builder.Configuration.GetValue("LoadEnvironment", false) ? 1000 : 30, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 }));
});
builder.Services.AddOpenTelemetry().WithMetrics(m => m
    .AddMeter("Microsoft.AspNetCore.Hosting", "Microsoft.AspNetCore.Http.Connections", "System.Runtime", "Novcic", "Npgsql")
    .AddView("novcic_*_seconds", new ExplicitBucketHistogramConfiguration
    {
        Boundaries = [0.0001, 0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10]
    })
    .AddPrometheusExporter());
var app = builder.Build();
app.UseOpenTelemetryPrometheusScrapingEndpoint();
app.Use(async (context, next) => {
    context.Response.Headers["X-Content-Type-Options"] = "nosniff";
    if (context.Request.Method == "POST" && context.Request.Headers.Origin.FirstOrDefault() is string origin &&
        (!Uri.TryCreate(origin, UriKind.Absolute, out var uri) || uri.Authority != context.Request.Host.Value))
    { context.Response.StatusCode = 403; await context.Response.WriteAsJsonAsync(new { error = "Cross-origin request rejected." }); return; }
    try { await next(); }
    catch (RuleException ex) { context.Response.StatusCode = 400; await context.Response.WriteAsJsonAsync(new { error = ex.Message }); }
    catch (HttpRequestException) { context.Response.StatusCode = 503; await context.Response.WriteAsJsonAsync(new { error = "Trading service is temporarily unavailable. Retry with the same request key." }); }
    catch (TaskCanceledException) when (!context.RequestAborted.IsCancellationRequested)
    { context.Response.StatusCode = 503; await context.Response.WriteAsJsonAsync(new { error = "The request timed out. Retry with the same request key." }); }
});
app.UseRateLimiter(); app.UseAuthentication(); app.UseAuthorization();
app.MapGet("/api/health", async (IHttpClientFactory factory, ExchangeDb db) => {
    var matching = await factory.CreateClient("matching").GetAsync("/health");
    return matching.IsSuccessStatusCode && await db.Database.CanConnectAsync() ? Results.Ok(new { status = "ready" }) : Results.StatusCode(503);
});
app.MapGet("/api/config", (HttpContext ctx, IHttpClientFactory f) => Proxy(ctx, f, "/config"));
app.MapGet("/api/network", (HttpContext ctx, IHttpClientFactory f) => Proxy(ctx, f, "/network", "custody"));
app.MapPost("/api/custody/address", (HttpContext ctx, IHttpClientFactory f) => Proxy(ctx, f, $"/address/{UserId(ctx)}", "custody")).RequireAuthorization();
app.MapGet("/api/custody/history", (HttpContext ctx, IHttpClientFactory f) => Proxy(ctx, f, $"/history/{UserId(ctx)}", "custody")).RequireAuthorization();
app.MapPost("/api/withdraw", (HttpContext ctx, IHttpClientFactory f) => Proxy(ctx, f, $"/withdraw/{UserId(ctx)}")).RequireAuthorization();
app.MapPost("/api/auth/register", async (Registration body, AuthService auth, HttpContext ctx) => await auth.Register(body, ctx)).RequireRateLimiting("auth");
app.MapPost("/api/auth/login", async (Login body, AuthService auth, HttpContext ctx) => await auth.Login(body, ctx)).RequireRateLimiting("auth");
app.MapPost("/api/auth/refresh", async (AuthService auth, HttpContext ctx) => await auth.Refresh(ctx)).RequireRateLimiting("auth");
app.MapPost("/api/auth/logout", async (AuthService auth, HttpContext ctx) => await auth.Logout(ctx));
app.MapGet("/api/auth/me", async (ClaimsPrincipal principal, ExchangeDb db) => {
    var user = await db.Users.FindAsync(Guid.Parse(principal.FindFirstValue("sub")!));
    return user == null ? Results.Unauthorized() : Results.Ok(AuthService.Summary(user));
}).RequireAuthorization();
app.MapGet("/api/pnl-history", (HttpContext ctx, IHttpClientFactory f) => Proxy(ctx, f, $"/pnl-history/{UserId(ctx)}"+ctx.Request.QueryString)).RequireAuthorization();
app.MapGet("/api/market", (HttpContext ctx, IHttpClientFactory f) => Proxy(ctx, f, "/market"+ctx.Request.QueryString));
app.MapGet("/api/products", (HttpContext ctx, IHttpClientFactory f) => Proxy(ctx, f, "/products"));
app.MapGet("/api/candles", (HttpContext ctx, IHttpClientFactory f) => Proxy(ctx, f, "/candles" + ctx.Request.QueryString));
foreach (var route in new[] { "balances", "orders", "trades", "ledger", "portfolio" })
    app.MapGet("/api/" + route, (HttpContext ctx, IHttpClientFactory f) => Proxy(ctx, f, $"/{route}/{UserId(ctx)}")).RequireAuthorization();
foreach (var route in new[] { "position-protection", "stop-closing", "amend-order", "faucet", "transfer", "orders", "leverage", "order-preview", "leverage-preview", "supply", "redeem", "borrow", "repay", "add-collateral", "add-liquidity", "remove-liquidity", "swap", "liquidity-deposit", "liquidity-withdraw", "liquidity-cancel", "dca", "toggle-dca", "settle-cash", "cancel-all" })
    app.MapPost("/api/" + route, (HttpContext ctx, IHttpClientFactory f) => Proxy(ctx, f, $"/{route}/{UserId(ctx)}")).RequireAuthorization();
app.MapPost("/api/orders/{id:guid}/cancel", (Guid id, HttpContext ctx, IHttpClientFactory f) => Proxy(ctx, f, $"/cancel/{UserId(ctx)}/{id}")).RequireAuthorization();
app.MapHub<MarketHub>("/hubs/market");
app.MapGet("/api/binary/market", (HttpContext ctx, IHttpClientFactory f) => Proxy(ctx, f, "/binary/market"));
app.MapGet("/api/binary", (HttpContext ctx, IHttpClientFactory f) => Proxy(ctx, f, $"/binary/{UserId(ctx)}"+ctx.Request.QueryString)).RequireAuthorization();
app.MapPost("/api/binary", (HttpContext ctx, IHttpClientFactory f) => Proxy(ctx, f, $"/binary/{UserId(ctx)}")).RequireAuthorization();
app.MapGet("/api/analytics", (HttpContext ctx, IHttpClientFactory f) => Proxy(ctx, f, $"/analytics/{UserId(ctx)}"+ctx.Request.QueryString)).RequireAuthorization();
app.MapApiKeys();
app.MapProfiles();
app.Run();

static Guid UserId(HttpContext ctx) => Guid.Parse(ctx.User.FindFirstValue("sub")!);
static async Task<IResult> Proxy(HttpContext ctx, IHttpClientFactory factory, string path, string service = "matching")
{
    var body="";
    if(ctx.Request.Method=="POST"){if(ctx.Request.ContentLength>8192)return Results.BadRequest(new {error="Request too large."});body=await new StreamReader(ctx.Request.Body).ReadToEndAsync();}
    if(!await KeyAuthorization.Permit(ctx,body))return Results.Json(new {error="API key does not permit this operation or product."},statusCode:403);
    using var request = new HttpRequestMessage(new HttpMethod(ctx.Request.Method), path);
    if (ctx.Request.Method == "POST")
    {
        if (ctx.Request.ContentLength > 8192) return Results.BadRequest(new { error = "Request too large." });
        request.Content = new StringContent(body, Encoding.UTF8, "application/json");
        request.Headers.TryAddWithoutValidation("Idempotency-Key", ctx.Request.Headers["Idempotency-Key"].ToString());
    }
    if(KeyAuthorization.Allowed(ctx) is { } products)request.Headers.Add("X-Key-Products",string.Join(",",products));
    using var response = await factory.CreateClient(service).SendAsync(request, ctx.RequestAborted);
    var json=await response.Content.ReadAsStringAsync();
    return Results.Content(response.IsSuccessStatusCode?await KeyAuthorization.Filter(ctx,json):json, "application/json", statusCode: (int)response.StatusCode);
}
