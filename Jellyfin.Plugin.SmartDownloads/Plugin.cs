using System;
using System.Collections.Generic;
using System.Globalization;
using Jellyfin.Plugin.SmartDownloads.Configuration;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Common.Plugins;
using MediaBrowser.Model.Plugins;
using MediaBrowser.Model.Serialization;

namespace Jellyfin.Plugin.SmartDownloads;

/// <summary>
/// Jellyfin Smart Downloads plugin entrypoint.
/// Provides offline resumable OPFS/IndexedDB downloads, automatic rolling TV series rules,
/// and an integrated offline HTML5 cinema player inside Jellyfin Web.
/// </summary>
public class Plugin : BasePlugin<PluginConfiguration>, IHasWebPages
{
    public Plugin(IApplicationPaths applicationPaths, IXmlSerializer xmlSerializer)
        : base(applicationPaths, xmlSerializer)
    {
        Instance = this;
    }

    public static Plugin? Instance { get; private set; }

    public override string Name => "Smart Downloads";

    public override Guid Id => Guid.Parse("7a3c9e12-4b8d-4f6a-9c2e-8f1d5a7b3e90");

    public override string Description =>
        "Offline resumable downloads, Netflix-style Smart Downloads rules for TV series, and an integrated offline player inside Jellyfin Web.";

    public IEnumerable<PluginPageInfo> GetPages()
    {
        return new[]
        {
            new PluginPageInfo
            {
                Name = Name,
                EmbeddedResourcePath = string.Format(
                    CultureInfo.InvariantCulture,
                    "{0}.Configuration.configPage.html",
                    GetType().Namespace)
            }
        };
    }
}
