using System.Globalization;
using System.Text.Json;
using Microsoft.Win32;

namespace EpubReader;

public sealed class LangPack
{
    public string Code { get; set; } = "";
    public string Name { get; set; } = "";
    public bool Rtl { get; set; }
    public Dictionary<string, string> Text { get; set; } = [];
}

/// <summary>表示言語。lang フォルダの JSON を exe に埋め込んで使う。言語を増やすときは JSON を1つ足すだけでよい。</summary>
public static class Lang
{
    static readonly Dictionary<string, LangPack> packs = new(StringComparer.OrdinalIgnoreCase);
    public static LangPack Current { get; private set; }

    static Lang()
    {
        var asm = typeof(Lang).Assembly;
        foreach (var n in asm.GetManifestResourceNames().Where(n => n.StartsWith("lang/")))
        {
            using var s = asm.GetManifestResourceStream(n)!;
            var p = JsonSerializer.Deserialize<LangPack>(s, new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
            packs[p.Code] = p;
        }
        Current = Auto();
    }

    public static string T(string key) => Current.Text.GetValueOrDefault(key) ?? packs["en"].Text.GetValueOrDefault(key) ?? key;

    /// code が空なら PC の言語に合わせる
    public static void Set(string? code) => Current = !string.IsNullOrEmpty(code) && packs.TryGetValue(code, out var p) ? p : Auto();

    /// 画面へ渡す内容
    public static object Pack() => new
    {
        Current.Code, Current.Rtl, Current.Text, Auto = Auto().Name,
        List = packs.Values.OrderBy(p => p.Name, StringComparer.InvariantCultureIgnoreCase).Select(p => new { p.Code, p.Name }),
    };

    static LangPack Auto() => Match(Preferred());

    /// 優先順に見て、最初に対応している言語を選ぶ。どれもなければ英語
    public static LangPack Match(IEnumerable<string> tags) => tags.Select(Find).FirstOrDefault(p => p != null) ?? packs["en"];

    static LangPack? Find(string tag)
    {
        var t = tag.Replace('_', '-').ToLowerInvariant();
        var head = t.Split('-')[0];
        if (head is "zh" or "yue") head = t.Contains("hant") || t.Contains("-tw") || t.Contains("-hk") || t.Contains("-mo") || head == "yue" && !t.Contains("hans") ? "zh-Hant" : "zh-Hans";
        head = head switch { "no" or "nn" => "nb", "iw" => "he", "in" => "id", "prs" => "fa", _ => head };
        return packs.GetValueOrDefault(t) ?? packs.GetValueOrDefault(head);
    }

    // Windows の設定「優先する言語」の順。取れないときは表示言語
    static IEnumerable<string> Preferred()
    {
        string[] list = [];
        try
        {
            using var k = Registry.CurrentUser.OpenSubKey(@"Control Panel\International\User Profile");
            list = k?.GetValue("Languages") as string[] ?? [];
        }
        catch (Exception e) when (e is System.Security.SecurityException or IOException or UnauthorizedAccessException) { }
        return list.Append(CultureInfo.CurrentUICulture.Name);
    }
}
