using MediaBrowser.Model.Plugins;

namespace Jellyfin.Plugin.SmartDownloads.Configuration;

/// <summary>
/// Server-wide defaults for Jellyfin Web Smart Downloads.
/// </summary>
public class PluginConfiguration : BasePluginConfiguration
{
    /// <summary>
    /// Automatically inject the Smart Downloads client module into Jellyfin Web index.html.
    /// </summary>
    public bool EnableAutoInjection { get; set; } = true;

    /// <summary>
    /// Default local browser storage quota in gigabytes (users can adjust per browser).
    /// </summary>
    public int DefaultQuotaGb { get; set; } = 20;

    /// <summary>
    /// HTTP Range chunk size in megabytes for resumable downloads.
    /// </summary>
    public int ChunkSizeMb { get; set; } = 6;

    /// <summary>
    /// Automatically fetch a browser-compatible Opus stereo companion track for Dolby/AC3/DTS files.
    /// </summary>
    public bool EnableCompatAudio { get; set; } = true;

    /// <summary>
    /// Default UI language ("auto", "en", or "es").
    /// </summary>
    public string DefaultLanguage { get; set; } = "auto";
}
