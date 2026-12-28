using System.Reflection;
using System.Text.Encodings.Web;
using DeltaBoard.Server;
using Serilog;

// Logging
Log.Logger = new LoggerConfiguration()
    .Enrich.FromLogContext()
    .WriteTo.Console()
    .CreateLogger();

// Crash + log handling
try
{
    RunApp(args);
}
catch (Exception ex)
{
    Log.Fatal(ex, "Server terminated unexpectedly");
}
finally
{
    Log.CloseAndFlush();
}

static void RunApp(string[] args)
{
    var builder = WebApplication.CreateBuilder(args);
    builder.Host.UseSerilog();
    builder.Services.AddSingleton<BoardHub>();

    var app = builder.Build();
    // Serilog
    app.UseSerilogRequestLogging();
    // WS
    app.UseWebSockets();
    var version = Assembly.GetExecutingAssembly()
        .GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion ?? "unknown version";
    // Relative module imports inherit the versioned path, unlike a query string.
    var assetPath = $"/assets/{version}";
    app.UseStaticFiles(assetPath);
    app.UseStaticFiles(new StaticFileOptions
    {
        OnPrepareResponse = context => context.Context.Response.Headers.CacheControl = "no-cache"
    });

    var indexHtml = File.ReadAllText(Path.Combine(app.Environment.WebRootPath, "index.html"))
        .Replace("{{ASSETS}}", assetPath)
        .Replace("{{FOOTER}}", RenderFooter(app.Configuration, version));
    var swJs = File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "sw.js"))
        .Replace("{{ASSETS}}", assetPath)
        .Replace("{{VERSION}}", version);

    Task ServeIndex(HttpContext context)
    {
        context.Response.ContentType = "text/html";
        context.Response.Headers.CacheControl = "no-cache";
        return context.Response.WriteAsync(indexHtml);
    }

    app.MapGet("/", ServeIndex);
    app.MapGet("/index.html", ServeIndex);
    app.MapGet("/board/{boardId}", ServeIndex);

    // Service worker (version-stamped, must not be cached by browser)
    app.MapGet("/sw.js", context =>
    {
        context.Response.ContentType = "application/javascript";
        context.Response.Headers.CacheControl = "no-cache";
        return context.Response.WriteAsync(swJs);
    });

    // WS endpoint
    app.Map("/board/{boardId}/ws", async (HttpContext context, BoardHub hub, IHostApplicationLifetime lifetime, string boardId) =>
    {
        if (!context.WebSockets.IsWebSocketRequest)
        {
            context.Response.StatusCode = StatusCodes.Status400BadRequest;
            return;
        }

        // Link request abort with application shutdown for fast cleanup
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(
            context.RequestAborted,
            lifetime.ApplicationStopping);

        using var webSocket = await context.WebSockets.AcceptWebSocketAsync();
        await hub.HandleConnection(boardId, webSocket, cts.Token);
    });

    // Health check
    app.MapGet("/health", () => "OK");

    // 404 fallback
    app.MapFallback(async context =>
    {
        context.Response.StatusCode = StatusCodes.Status404NotFound;
        context.Response.ContentType = "text/html";
        await context.Response.SendFileAsync(
            Path.Combine(app.Environment.WebRootPath, "404.html"));
    });

    // Run
    app.Run();
}

static string RenderFooter(IConfiguration configuration, string version)
{
    const string code = """<a href="https://github.com/yoannchaudet/delta-board" target="_blank" rel="noopener">Code</a>""";
    const string license = """<a href="https://github.com/yoannchaudet/delta-board/blob/main/LICENSE" target="_blank" rel="noopener">MIT License</a>""";

    if (configuration["Build:Commit"] is not { Length: > 0 } commit)
        return $"""
            <p>&copy; 2026 <a href="https://mavensoul.studio" target="_blank" rel="noopener">Maven Soul Studio</a>.
                {code} licensed under the {license}. <span class="app-version">&middot; {HtmlEncoder.Default.Encode(version)}</span></p>
            """;

    if (commit.Length != 40 || !commit.All(char.IsAsciiHexDigit))
        throw new InvalidOperationException("Build:Commit must be a full Git commit SHA.");

    var buildTime = configuration["Build:Time"];
    var clock = string.IsNullOrEmpty(buildTime) ? "" : $"""
        <span title="Build time">
            <svg viewBox="0 0 24 24" role="img" aria-label="Build time">
                <circle cx="12" cy="12" r="9"/>
                <path d="M12 7v5l3 2"/>
            </svg>
            {HtmlEncoder.Default.Encode(buildTime)}
        </span>
        """;
    return $"""
        <details class="attribution">
            <summary>&copy; 2026 Maven Soul Studio</summary>
            <div class="attribution-details">
                <p><a href="https://mavensoul.studio" target="_blank" rel="noopener">Studio</a> &middot; {code} &middot; {license}</p>
                <div class="revision" role="group" aria-label="Build information">
                    <a href="https://github.com/yoannchaudet/delta-board/commit/{commit}" target="_blank" rel="noopener"
                       title="Commit" aria-label="View commit {commit[..7]} on GitHub">{commit[..7]}</a>
                    {clock}
                </div>
            </div>
        </details>
        """;
}

// Make Program accessible for integration tests
public partial class Program;
