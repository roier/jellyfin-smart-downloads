using System;
using System.IO;
using System.Text;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using MediaBrowser.Controller;
using MediaBrowser.Controller.Plugins;

namespace Jellyfin.Plugin.SmartDownloads.Services;

/// <summary>
/// Registers the index.html request-time injection filter in Jellyfin's ASP.NET Core pipeline.
/// </summary>
public class PluginServiceRegistrator : IPluginServiceRegistrator
{
    public void RegisterServices(IServiceCollection serviceCollection, IServerApplicationHost applicationHost)
    {
        serviceCollection.AddTransient<IStartupFilter, SmartDownloadsStartupFilter>();
    }
}

public class SmartDownloadsStartupFilter : IStartupFilter
{
    public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next)
    {
        return app =>
        {
            app.UseMiddleware<IndexHtmlInjectionMiddleware>();
            next(app);
        };
    }
}

public class IndexHtmlInjectionMiddleware
{
    private readonly RequestDelegate _next;

    public IndexHtmlInjectionMiddleware(RequestDelegate next)
    {
        _next = next;
    }

    public async Task InvokeAsync(HttpContext context)
    {
        var cfg = Plugin.Instance?.Configuration;
        if (cfg is null || !cfg.EnableAutoInjection || !IsWebIndexRequest(context.Request))
        {
            await _next(context).ConfigureAwait(false);
            return;
        }

        // Request uncompressed response from downstream static file middleware so we can safely inject
        var originalAcceptEncoding = context.Request.Headers.AcceptEncoding;
        context.Request.Headers.Remove("Accept-Encoding");

        var originalBody = context.Response.Body;
        using var memStream = new MemoryStream();
        context.Response.Body = memStream;

        try
        {
            await _next(context).ConfigureAwait(false);

            memStream.Position = 0;
            var contentType = context.Response.ContentType ?? string.Empty;
            if (context.Response.StatusCode == StatusCodes.Status200OK
                && contentType.Contains("text/html", StringComparison.OrdinalIgnoreCase))
            {
                using var reader = new StreamReader(memStream, Encoding.UTF8, detectEncodingFromByteOrderMarks: true, leaveOpen: true);
                var html = await reader.ReadToEndAsync().ConfigureAwait(false);

                if (!html.Contains("jfsd-plugin-loader", StringComparison.OrdinalIgnoreCase)
                    && html.Contains("</body>", StringComparison.OrdinalIgnoreCase))
                {
                    var version = Uri.EscapeDataString(Plugin.Instance?.Version?.ToString() ?? "1.0.0");
                    var basePath = context.Request.PathBase.HasValue ? context.Request.PathBase.Value.TrimEnd('/') : string.Empty;
                    var snippet =
                        $"<link id=\"jfsd-styles\" rel=\"stylesheet\" href=\"{basePath}/SmartDownloads/assets/styles.css?v={version}\">" +
                        $"<script id=\"jfsd-plugin-loader\" type=\"module\" src=\"{basePath}/SmartDownloads/assets/app.js?v={version}\"></script>";

                    var idx = html.LastIndexOf("</body>", StringComparison.OrdinalIgnoreCase);
                    html = html.Insert(idx, snippet);

                    var bytes = Encoding.UTF8.GetBytes(html);
                    context.Response.ContentLength = bytes.Length;
                    context.Response.Body = originalBody;
                    await originalBody.WriteAsync(bytes).ConfigureAwait(false);
                    return;
                }
            }

            memStream.Position = 0;
            context.Response.Body = originalBody;
            await memStream.CopyToAsync(originalBody).ConfigureAwait(false);
        }
        finally
        {
            context.Response.Body = originalBody;
            if (originalAcceptEncoding.Count > 0)
            {
                context.Request.Headers.AcceptEncoding = originalAcceptEncoding;
            }
        }
    }

    private static bool IsWebIndexRequest(HttpRequest request)
    {
        if (!HttpMethods.IsGet(request.Method))
        {
            return false;
        }

        var path = request.Path.Value ?? string.Empty;
        return path.Equals("/web/index.html", StringComparison.OrdinalIgnoreCase)
            || path.Equals("/web/", StringComparison.OrdinalIgnoreCase)
            || path.Equals("/web", StringComparison.OrdinalIgnoreCase);
    }
}
