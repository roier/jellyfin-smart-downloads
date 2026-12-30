using System;
using System.Collections.Generic;
using System.IO;
using System.Reflection;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;

namespace Jellyfin.Plugin.SmartDownloads.Api;

[ApiController]
[Route("SmartDownloads")]
public class SmartDownloadsController : ControllerBase
{
    private static readonly Dictionary<string, (string Resource, string ContentType)> AssetMap = new(StringComparer.OrdinalIgnoreCase)
    {
        ["styles.css"] = ("Jellyfin.Plugin.SmartDownloads.Web.styles.css", "text/css; charset=utf-8"),
        ["i18n.js"] = ("Jellyfin.Plugin.SmartDownloads.Web.i18n.js", "text/javascript; charset=utf-8"),
        ["db.js"] = ("Jellyfin.Plugin.SmartDownloads.Web.db.js", "text/javascript; charset=utf-8"),
        ["download-worker.js"] = ("Jellyfin.Plugin.SmartDownloads.Web.download-worker.js", "text/javascript; charset=utf-8"),
        ["sw.js"] = ("Jellyfin.Plugin.SmartDownloads.Web.sw.js", "text/javascript; charset=utf-8"),
        ["app.js"] = ("Jellyfin.Plugin.SmartDownloads.Web.app.js", "text/javascript; charset=utf-8")
    };

    /// <summary>
    /// Returns public client defaults for the Smart Downloads web module.
    /// </summary>
    [HttpGet("config")]
    [AllowAnonymous]
    public ActionResult GetClientConfig()
    {
        var cfg = Plugin.Instance?.Configuration;
        var version = Plugin.Instance?.Version?.ToString() ?? "1.0.0";
        return Ok(new
        {
            version,
            defaultQuotaGb = cfg?.DefaultQuotaGb ?? 20,
            chunkSizeMb = cfg?.ChunkSizeMb ?? 6,
            enableCompatAudio = cfg?.EnableCompatAudio ?? true,
            defaultLanguage = cfg?.DefaultLanguage ?? "auto"
        });
    }

    /// <summary>
    /// Serves embedded JavaScript, CSS, and Service Worker assets same-origin from Jellyfin.
    /// </summary>
    [HttpGet("assets/{fileName}")]
    [AllowAnonymous]
    public ActionResult GetAsset([FromRoute] string fileName)
    {
        if (!AssetMap.TryGetValue(fileName, out var entry))
        {
            return NotFound();
        }

        var assembly = Assembly.GetExecutingAssembly();
        using var stream = assembly.GetManifestResourceStream(entry.Resource);
        if (stream is null)
        {
            return NotFound();
        }

        using var reader = new StreamReader(stream);
        var content = reader.ReadToEnd();

        Response.Headers.CacheControl = "public, max-age=3600";
        if (fileName.Equals("sw.js", StringComparison.OrdinalIgnoreCase))
        {
            Response.Headers["Service-Worker-Allowed"] = "/SmartDownloads/";
        }

        return Content(content, entry.ContentType);
    }
}
