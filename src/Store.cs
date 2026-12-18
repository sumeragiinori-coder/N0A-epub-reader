using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace EpubReader;

/// <summary>
/// 読書記録の保存。書き込みは「一時ファイル → 置き換え」で行い、直前の版を .bak に残す。
/// 電源断などで本体が壊れても、.bak から復旧できる。
/// </summary>
public sealed class Store(string dir)
{
    static readonly JsonSerializerOptions Options = new() { WriteIndented = true, Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };
    readonly Dictionary<string, string> pending = [];

    public string Dir { get; } = dir;
    public bool HasPending => pending.Count > 0;

    public JsonNode? Load(string name)
    {
        if (pending.TryGetValue(name, out var p)) return JsonNode.Parse(p);
        var f = Path.Combine(Dir, name);
        foreach (var x in new[] { f, f + ".bak" })
            try { if (File.Exists(x) && JsonNode.Parse(File.ReadAllText(x)) is { } n) return n; }
            catch (Exception e) when (e is JsonException or IOException) { Log($"{x}: {e.Message}"); }
        return null;
    }

    /// 頻繁なページ送りでも負荷にならないよう、まとめて Flush で書く
    public void Save(string name, JsonNode value) => pending[name] = value.ToJsonString(Options);

    public void Flush()
    {
        foreach (var (name, text) in pending.ToList())
            try
            {
                var f = Path.Combine(Dir, name);
                Directory.CreateDirectory(Path.GetDirectoryName(f)!);
                using (var s = new FileStream(f + ".tmp", FileMode.Create, FileAccess.Write))
                {
                    s.Write(Encoding.UTF8.GetBytes(text));
                    s.Flush(true);
                }
                if (File.Exists(f)) File.Replace(f + ".tmp", f, Readable(f) ? f + ".bak" : null);
                else File.Move(f + ".tmp", f);
                pending.Remove(name);
            }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException) { Log($"保存失敗 {name}: {e.Message}"); }
    }

    // 壊れた本体で正常な .bak を上書きしないための確認
    static bool Readable(string f)
    {
        try { return JsonNode.Parse(File.ReadAllText(f)) != null; }
        catch (Exception e) when (e is JsonException or IOException) { return false; }
    }

    public void Log(string m)
    {
        try { Directory.CreateDirectory(Dir); File.AppendAllText(Path.Combine(Dir, "error.log"), FormattableString.Invariant($"{DateTime.Now:yyyy-MM-dd HH:mm:ss} {m}\n")); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
    }
}
