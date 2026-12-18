using System.IO.Compression;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Xml;
using System.Xml.Linq;

namespace EpubReader;

public class EpubException(string message) : Exception(message);

public class Section
{
    public string Path { get; set; } = "";
    public string Url { get; set; } = "";
    public int Len { get; set; }
    public bool Image { get; set; }
    public bool Fixed { get; set; }
    public int W { get; set; }
    public int H { get; set; }
    public string Side { get; set; } = "";
}

public class TocItem
{
    public string Label { get; set; } = "";
    public int S { get; set; } = -1;
    public string Frag { get; set; } = "";
    public List<TocItem> Children { get; set; } = [];
}

/// <summary>EPUB を読み取り専用で開き、目次・章・リソースを提供する。</summary>
public sealed partial class Epub : IDisposable
{
    readonly ZipArchive zip;
    readonly object gate = new();
    readonly Dictionary<string, ZipArchiveEntry> entries = new(StringComparer.OrdinalIgnoreCase);
    readonly Dictionary<string, string> types = new(StringComparer.OrdinalIgnoreCase);
    readonly Dictionary<string, string> obfuscated = new(StringComparer.OrdinalIgnoreCase);
    string uid = "";

    public string Id { get; }
    public string Token { get; } = Guid.NewGuid().ToString("N")[..12];
    public string Title { get; private set; } = "";
    public string Author { get; private set; } = "";
    public string Publisher { get; private set; } = "";
    public string Dir { get; private set; } = "";
    public string? CoverPath { get; private set; }
    public List<Section> Sections { get; } = [];
    public List<TocItem> Toc { get; private set; } = [];

    static Epub() => Encoding.RegisterProvider(CodePagesEncodingProvider.Instance);

    public Epub(string file)
    {
        // Delete 共有で開くので、読書中でもファイルの移動や削除を妨げない
        var fs = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        try
        {
            Id = ComputeId(fs);
            fs.Position = 0;
            try { zip = new ZipArchive(fs, ZipArchiveMode.Read); }
            catch (InvalidDataException) { throw new EpubException("EPUBファイルとして読み込めません。ファイルが壊れているか、別の形式です。"); }
            foreach (var e in zip.Entries) entries.TryAdd(e.FullName.Replace('\\', '/').TrimStart('/'), e);
            ReadEncryption();
            ReadPackage(System.IO.Path.GetFileNameWithoutExtension(file));
        }
        catch { zip?.Dispose(); fs.Dispose(); throw; }
    }

    public void Dispose() { lock (gate) zip.Dispose(); }

    /// 内容から作る ID。ファイルを移動・改名しても、しおりが引き継がれる。
    static string ComputeId(FileStream fs)
    {
        const int part = 1 << 18;
        using var h = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        h.AppendData(BitConverter.GetBytes(fs.Length));
        var buf = new byte[part];
        h.AppendData(buf, 0, fs.ReadAtLeast(buf, part, false));
        fs.Position = Math.Max(0, fs.Length - part);
        h.AppendData(buf, 0, fs.ReadAtLeast(buf, part, false));
        return Convert.ToHexString(h.GetHashAndReset())[..24].ToLowerInvariant();
    }

    byte[]? ReadRaw(string path)
    {
        if (!entries.TryGetValue(path, out var e)) return null;
        lock (gate)
        {
            using var s = e.Open();
            using var ms = new MemoryStream((int)Math.Min(e.Length, 1 << 28));
            s.CopyTo(ms);
            return ms.ToArray();
        }
    }

    static IEnumerable<XElement> Els(XContainer? c, string name) =>
        c?.Descendants().Where(x => x.Name.LocalName == name) ?? [];
    static string Attr(XElement? e, string name) =>
        e?.Attributes().FirstOrDefault(a => a.Name.LocalName == name)?.Value.Trim() ?? "";
    static string Clean(string s) => Spaces().Replace(s, " ").Trim();

    const RegexOptions I = RegexOptions.IgnoreCase;
    [GeneratedRegex(@"\s+")] private static partial Regex Spaces();
    [GeneratedRegex(@"&([A-Za-z][A-Za-z0-9]*);")] private static partial Regex Entity();
    [GeneratedRegex(@"^\s*<\?xml[^>]*\?>")] private static partial Regex XmlDecl();
    [GeneratedRegex(@"(?:encoding|charset)\s*=\s*[""']?([\w\-]+)", I)] private static partial Regex Charset();
    [GeneratedRegex(@"(?:src|href)\s*=\s*[""']([^""']+)[""']", I)] private static partial Regex Src();
    [GeneratedRegex(@"<meta\b[^>]*name\s*=\s*[""']viewport[""'][^>]*>", I)] private static partial Regex Viewport();
    [GeneratedRegex(@"<(?!(?:area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr|path|rect|circle|line|image|use|ellipse|polygon|polyline|stop)\b)([a-z][a-z0-9]*)\b((?:[^>""'/]|/(?!>)|""[^""]*""|'[^']*')*)/>", I)] private static partial Regex SelfClose();
    [GeneratedRegex(@"-epub-text-combine\s*:\s*horizontal(\s+\d+)?", I)] private static partial Regex EpubCombine();
    [GeneratedRegex(@"-epub-text-orientation\s*:\s*(vertical-right|rotate-right|sideways-right)", I)] private static partial Regex EpubOrient();
    [GeneratedRegex(@"-epub-(?=(writing-mode|text-orientation|text-combine|text-emphasis|text-align-last|line-break|word-break|hyphens|text-underline-position|ruby-position)[\w-]*\s*:)", I)] private static partial Regex EpubPrefix();

    static string Decode(byte[] b)
    {
        if (b.Length > 1 && (b[0] == 0xFF && b[1] == 0xFE || b[0] == 0xFE && b[1] == 0xFF))
            return (b[0] == 0xFF ? Encoding.Unicode : Encoding.BigEndianUnicode).GetString(b, 2, b.Length - 2);
        var enc = Encoding.UTF8;
        var m = Charset().Match(Encoding.ASCII.GetString(b, 0, Math.Min(b.Length, 1024)));
        if (m.Success && !m.Groups[1].Value.StartsWith("utf", StringComparison.OrdinalIgnoreCase))
            try { enc = Encoding.GetEncoding(m.Groups[1].Value); } catch (ArgumentException) { }
        return enc.GetString(b).TrimStart('\uFEFF');
    }

    static string FixEntities(string s) => Entity().Replace(s, m =>
    {
        if (m.Groups[1].Value is "amp" or "lt" or "gt" or "quot" or "apos") return m.Value;
        var d = WebUtility.HtmlDecode(m.Value);
        return d == m.Value ? "&amp;" + m.Value[1..] : string.Concat(d.EnumerateRunes().Select(r => $"&#{r.Value};"));
    });

    static XDocument ParseXml(string s)
    {
        using var r = XmlReader.Create(new StringReader(XmlDecl().Replace(FixEntities(s), "")),
            new XmlReaderSettings { DtdProcessing = DtdProcessing.Ignore, XmlResolver = null });
        return XDocument.Load(r);
    }

    XDocument? Xml(string path)
    {
        var b = ReadRaw(path);
        if (b == null) return null;
        try { return ParseXml(Decode(b)); } catch (XmlException) { return null; }
    }

    static string Resolve(string basePath, string href)
    {
        var p = Uri.UnescapeDataString(href.Split('#')[0].Split('?')[0]).Replace('\\', '/');
        if (p == "") return basePath;
        var parts = p.StartsWith('/') ? [] : basePath.Split('/').SkipLast(1).ToList();
        foreach (var x in p.Split('/'))
            if (x == "..") { if (parts.Count > 0) parts.RemoveAt(parts.Count - 1); }
            else if (x is not ("." or "")) parts.Add(x);
        return string.Join('/', parts);
    }
    static string Frag(string href) => href.Contains('#') ? Uri.UnescapeDataString(href[(href.IndexOf('#') + 1)..]) : "";

    void ReadEncryption()
    {
        foreach (var d in Els(Xml("META-INF/encryption.xml"), "EncryptedData"))
        {
            var alg = Attr(Els(d, "EncryptionMethod").FirstOrDefault(), "Algorithm");
            var uri = Resolve("", Attr(Els(d, "CipherReference").FirstOrDefault(), "URI"));
            if (alg.Contains("idpf.org") || alg.Contains("ns.adobe.com/pdf/enc")) obfuscated[uri] = alg;
            else throw new EpubException("この本はコピー保護(DRM)付きのため開けません。購入元の専用アプリでお読みください。");
        }
    }

    void ReadPackage(string fallbackTitle)
    {
        var opf = Resolve("", Attr(Els(Xml("META-INF/container.xml"), "rootfile").FirstOrDefault(), "full-path"));
        if (!entries.ContainsKey(opf))
            opf = entries.Keys.FirstOrDefault(k => k.EndsWith(".opf", StringComparison.OrdinalIgnoreCase))
                ?? throw new EpubException("本の構成情報(OPF)が見つかりません。EPUBファイルが壊れている可能性があります。");
        var pkg = Xml(opf)?.Root ?? throw new EpubException("本の構成情報(OPF)を読み取れません。EPUBファイルが壊れている可能性があります。");

        Title = Clean(Els(pkg, "title").FirstOrDefault()?.Value ?? "");
        if (Title == "") Title = fallbackTitle;
        Author = string.Join("、", Els(pkg, "creator").Select(x => Clean(x.Value)).Where(x => x != "").Distinct());
        Publisher = Clean(Els(pkg, "publisher").FirstOrDefault()?.Value ?? "");
        var uidRef = Attr(pkg, "unique-identifier");
        uid = (Els(pkg, "identifier").FirstOrDefault(x => Attr(x, "id") == uidRef) ?? Els(pkg, "identifier").FirstOrDefault())?.Value ?? "";

        var metas = Els(pkg, "meta").ToList();
        bool pre = metas.Any(m => Attr(m, "property") == "rendition:layout" && m.Value.Trim() == "pre-paginated"
            || Attr(m, "name") == "fixed-layout" && Attr(m, "content") == "true");

        var items = new Dictionary<string, (string Path, string Type, string Props)>();
        foreach (var i in Els(pkg, "item"))
        {
            var p = Resolve(opf, Attr(i, "href"));
            items.TryAdd(Attr(i, "id"), (p, Attr(i, "media-type"), Attr(i, "properties")));
            types[p] = Attr(i, "media-type");
        }

        CoverPath = items.Values.FirstOrDefault(i => i.Props.Split(' ').Contains("cover-image")).Path;
        if (CoverPath == null && metas.FirstOrDefault(m => Attr(m, "name") == "cover") is { } cm
            && items.TryGetValue(Attr(cm, "content"), out var ci) && ci.Type.StartsWith("image/")) CoverPath = ci.Path;

        var spine = Els(pkg, "spine").FirstOrDefault();
        Dir = Attr(spine, "page-progression-direction");
        foreach (var r in Els(spine, "itemref"))
        {
            if (!items.TryGetValue(Attr(r, "idref"), out var it) || !entries.ContainsKey(it.Path)) continue;
            var props = Attr(r, "properties");
            var sec = new Section
            {
                Path = it.Path,
                Url = $"/book/{Token}/" + string.Join('/', it.Path.Split('/').Select(Uri.EscapeDataString)),
                Side = props.Contains("spread-left") ? "left" : props.Contains("spread-right") ? "right" : props.Contains("spread-center") ? "center" : "",
                Fixed = props.Contains("layout-pre-paginated") || pre && !props.Contains("layout-reflowable"),
            };
            Inspect(sec, it.Type);
            Sections.Add(sec);
        }
        if (Sections.Count == 0) throw new EpubException("本文が見つかりません。EPUBファイルが壊れている可能性があります。");

        // 固定レイアウトの宣言がなくても、ほぼ全ページが画像1枚なら漫画として扱う
        var images = Sections.Count(s => s.Image);
        if (images >= 8 && images >= Sections.Count * 0.8)
            foreach (var s in Sections.Where(s => s.Image)) s.Fixed = true;

        var ncx = items.GetValueOrDefault(Attr(spine, "toc")).Path
            ?? items.Values.FirstOrDefault(i => i.Type == "application/x-dtbncx+xml").Path;
        var nav = items.Values.FirstOrDefault(i => i.Props.Split(' ').Contains("nav")).Path;
        if (nav != null) Toc = ReadNav(nav);
        if (Toc.Count == 0 && ncx != null)
            Toc = Els(Xml(ncx), "navMap").Take(1).SelectMany(m => ReadNcx(m, ncx)).ToList();
        CoverPath ??= Sections[0].Image ? FirstImage(Sections[0].Path) : null;
    }

    int IndexOf(string path) => Sections.FindIndex(s => s.Path.Equals(path, StringComparison.OrdinalIgnoreCase));

    List<TocItem> ReadNav(string path)
    {
        var navs = Els(Xml(path), "nav").ToList();
        var nav = navs.FirstOrDefault(n => Attr(n, "type").Split(' ').Contains("toc")) ?? navs.FirstOrDefault();
        List<TocItem> Walk(XElement? ol) => ol == null ? [] : ol.Elements().Where(x => x.Name.LocalName == "li").Select(li =>
        {
            var a = li.Elements().FirstOrDefault(x => x.Name.LocalName != "ol");
            var link = a?.DescendantsAndSelf().FirstOrDefault(x => x.Name.LocalName == "a");
            return Item(a == null ? "" : Label(a), path, Attr(link, "href"), Walk(li.Elements().FirstOrDefault(x => x.Name.LocalName == "ol")));
        }).ToList();
        return Walk(Els(nav, "ol").FirstOrDefault());
    }

    // ルビの読みは目次の見出しに混ぜない
    static string Label(XElement e) => Clean(string.Concat(e.DescendantNodes().OfType<XText>()
        .Where(t => !t.Ancestors().Any(a => a.Name.LocalName is "rt" or "rp")).Select(t => t.Value)));

    List<TocItem> ReadNcx(XElement parent, string path) => parent.Elements().Where(x => x.Name.LocalName == "navPoint").Select(p =>
        Item(Clean(Els(p.Elements().FirstOrDefault(x => x.Name.LocalName == "navLabel"), "text").FirstOrDefault()?.Value ?? ""), path,
            Attr(p.Elements().FirstOrDefault(x => x.Name.LocalName == "content"), "src"), ReadNcx(p, path))).ToList();

    TocItem Item(string label, string basePath, string href, List<TocItem> children) => new()
    {
        Label = label == "" ? "(無題)" : label,
        S = href == "" ? -1 : IndexOf(Resolve(basePath, href)),
        Frag = Frag(href),
        Children = children,
    };

    void Inspect(Section s, string type)
    {
        if (type.StartsWith("image/"))
        {
            s.Url += "?wrap"; s.Image = true;
            (s.W, s.H) = ImageSize(s.Path);
            return;
        }
        var html = Decode(ReadRaw(s.Path) ?? []);
        var (text, images) = Scan(html);
        s.Len = WebUtility.HtmlDecode(text).Count(c => !char.IsWhiteSpace(c));
        s.Image = s.Len == 0 && images.Count == 1;
        var vp = Try(() => Viewport().Match(html[..Math.Min(html.Length, 1 << 16)]).Value, "");
        int Dim(string n) => double.TryParse(Regex.Match(vp, n + @"\s*=\s*([\d.]+)").Groups[1].Value, System.Globalization.CultureInfo.InvariantCulture, out var v) ? (int)v : 0;
        (s.W, s.H) = (Dim("width"), Dim("height"));
        if (s.Image && FirstImage(s.Path, images[0]) is { } img && ImageSize(img) is var (w, h) && w > 0 && h > 0) (s.W, s.H) = (w, h);
        if (s.W == 0 || s.H == 0) (s.W, s.H) = (0, 0);
    }

    static T Try<T>(Func<T> f, T fallback)
    {
        try { return f(); } catch (RegexMatchTimeoutException) { return fallback; }
    }

    /// 本文の文字と画像タグを取り出す。細工された本でも、長さに比例する時間で終わる(正規表現を使わない)
    static (string Text, List<string> Images) Scan(string s)
    {
        var text = new StringBuilder();
        var images = new List<string>();
        for (int i = 0; i < s.Length;)
        {
            int lt = s.IndexOf('<', i);
            if (lt < 0) { text.Append(s, i, s.Length - i); break; }
            text.Append(s, i, lt - i);
            int end;
            if (string.CompareOrdinal(s, lt, "<!--", 0, 4) == 0)
            {
                end = s.IndexOf("-->", lt + 4, StringComparison.Ordinal);
                if (end < 0) break;
                i = end + 3;
                continue;
            }
            end = s.IndexOf('>', lt);
            if (end < 0) break;
            i = end + 1;
            int n = lt + 1;
            while (n < end && n - lt < 40 && (char.IsLetterOrDigit(s[n]) || s[n] == ':')) n++;
            var name = s[(lt + 1)..n].ToLowerInvariant();
            if (name is "img" or "image" || name.EndsWith(":image")) images.Add(s[lt..i]);
            else if (name is "head" or "script" or "style" or "title" && s[end - 1] != '/')
            {
                int close = s.IndexOf("</" + name, i, StringComparison.OrdinalIgnoreCase);
                if (close < 0) break;
                i = close;
            }
        }
        return (text.ToString(), images);
    }

    string? FirstImage(string path, string? tag0 = null)
    {
        if (types.GetValueOrDefault(path, "").StartsWith("image/")) return path;
        var tag = tag0 ?? Scan(Decode(ReadRaw(path) ?? [])).Images.FirstOrDefault() ?? "";
        var m = Try(() => Src().Match(tag), Match.Empty);
        return m.Success ? Resolve(path, WebUtility.HtmlDecode(m.Groups[1].Value)) : null;
    }

    /// 画像の先頭だけを読んで寸法を得る(数百ページの漫画でも開くのが遅くならない)
    (int, int) ImageSize(string path)
    {
        if (!entries.TryGetValue(path, out var e)) return (0, 0);
        try
        {
            lock (gate)
            {
                using var s = e.Open();
                using var r = new BinaryReader(s);
                int Be16() { int a = r.ReadByte(); return a << 8 | r.ReadByte(); }
                var head = r.ReadBytes(2);
                if (head[0] == 0x89) { r.ReadBytes(14); Be16(); int w = Be16(); Be16(); return (w, Be16()); }
                if (head[0] == 'G') { r.ReadBytes(4); return (r.ReadUInt16(), r.ReadUInt16()); }
                if (head[0] == 'R')
                {
                    var b = r.ReadBytes(28); // WebP
                    return (char)b[13] switch
                    {
                        'X' => ((b[22] | b[23] << 8 | b[24] << 16) + 1, (b[25] | b[26] << 8 | b[27] << 16) + 1),
                        ' ' => ((b[24] | b[25] << 8) & 0x3FFF, (b[26] | b[27] << 8) & 0x3FFF),
                        'L' => (((b[19] | b[20] << 8) & 0x3FFF) + 1, ((b[20] >> 6 | b[21] << 2 | b[22] << 10) & 0x3FFF) + 1),
                        _ => (0, 0),
                    };
                }
                if (head[0] != 0xFF || head[1] != 0xD8) return (0, 0);
                while (true)
                {
                    while (r.ReadByte() != 0xFF) { }
                    int m; do m = r.ReadByte(); while (m == 0xFF);
                    if (m is 0x01 or >= 0xD0 and <= 0xD9) continue;
                    int len = Be16();
                    if (m is >= 0xC0 and <= 0xCF and not (0xC4 or 0xC8 or 0xCC)) { r.ReadByte(); int h = Be16(); return (Be16(), h); }
                    r.ReadBytes(len - 2);
                }
            }
        }
        catch (Exception x) when (x is EndOfStreamException or IndexOutOfRangeException or InvalidDataException) { return (0, 0); }
    }

    public byte[]? ReadCover() => CoverPath == null ? null : ReadRaw(CoverPath);

    /// 表示用のリソースを返す。壊れた XHTML や古い縦書き CSS はここで補正する。
    public (byte[] Data, string Type)? Get(string path, bool wrap)
    {
        var data = ReadRaw(path);
        if (data == null) return null;
        var type = System.IO.Path.GetExtension(path).ToLowerInvariant() switch
        {
            ".xhtml" or ".html" or ".htm" => "application/xhtml+xml",
            ".css" => "text/css",
            ".svg" => "image/svg+xml",
            ".jpg" or ".jpeg" => "image/jpeg",
            ".png" => "image/png",
            ".gif" => "image/gif",
            ".webp" => "image/webp",
            ".otf" => "font/otf",
            ".ttf" => "font/ttf",
            ".woff" => "font/woff",
            ".woff2" => "font/woff2",
            _ => types.GetValueOrDefault(path, "application/octet-stream"),
        };
        if (type == "text/html") type = "application/xhtml+xml";
        if (obfuscated.TryGetValue(path, out var alg)) Deobfuscate(data, alg);

        if (wrap)
        {
            var name = Uri.EscapeDataString(path.Split('/')[^1]);
            return (Encoding.UTF8.GetBytes($"<!DOCTYPE html><meta charset=\"utf-8\"><body><img src=\"{name}\"></body>"), "text/html; charset=utf-8");
        }
        if (type == "text/css") return (Encoding.UTF8.GetBytes(FixCss(Decode(data))), "text/css; charset=utf-8");
        if (type == "application/xhtml+xml")
        {
            var s = FixCss(Try(() => XmlDecl().Replace(FixEntities(Decode(data)), ""), Decode(data)));
            try
            {
                if (ParseXml(s).Root?.Name.NamespaceName == "http://www.w3.org/1999/xhtml")
                    return (Encoding.UTF8.GetBytes(s), "application/xhtml+xml; charset=utf-8");
            }
            catch (XmlException) { }
            // XML として壊れている場合は、エラー画面にせず寛容な HTML として表示する
            return (Encoding.UTF8.GetBytes(Try(() => SelfClose().Replace(s, "<$1$2></$1>"), s)), "text/html; charset=utf-8");
        }
        return (data, type);
    }

    static string FixCss(string s) => !s.Contains("-epub-") ? s
        : Try(() => EpubPrefix().Replace(EpubOrient().Replace(EpubCombine().Replace(s, "text-combine-upright: all"), m =>
            m.Value.EndsWith("vertical-right", StringComparison.OrdinalIgnoreCase) ? "text-orientation: mixed" : "text-orientation: sideways"), ""), s);

    void Deobfuscate(byte[] data, string alg)
    {
        byte[] key; int len;
        if (alg.Contains("idpf.org")) { key = SHA1.HashData(Encoding.UTF8.GetBytes(Spaces().Replace(uid, ""))); len = 1040; }
        else
        {
            var hex = Regex.Replace(uid, "^urn:uuid:|[^0-9a-fA-F]", "", I);
            if (hex.Length != 32) return;
            key = Convert.FromHexString(hex); len = 1024;
        }
        for (int i = 0; i < Math.Min(len, data.Length); i++) data[i] ^= key[i % key.Length];
    }
}
