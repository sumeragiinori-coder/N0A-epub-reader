using System.Runtime.InteropServices;
using System.Text;

namespace EpubReader;

/// Local: フォントを1つに特定できる名前(PostScript 名とフルネーム)
public record FontFace(string[] Local, bool Bold, bool Italic);
/// Name は設定に保存する名前、Label は画面に出す名前(日本語名があれば日本語)
public record FontName(string Name, string Label, List<FontFace> Faces);

/// <summary>
/// このPCで使えるフォントの一覧。表示エンジンと同じ DirectWrite から取るので、
/// ユーザー個人用に入れたフォントや OpenType(CFF) も漏れない。
/// DirectWrite は「Arial Black」などの太さ違いを親の名前にまとめるため、Windows で見慣れた個別の名前に分け直す。
/// </summary>
public static class Fonts
{
    const int Win32FamilyNames = 11, FullName = 16, PostScriptName = 17;

    public static List<FontName> List()
    {
        DWriteCreateFactory(0, typeof(IFactory).GUID, out var factory);
        factory.GetSystemFontCollection(out var fonts, true);
        var found = new List<(string Name, string Label, string[] Local, int Weight, bool Italic)>();
        for (uint i = 0; i < fonts.GetFontFamilyCount(); i++)
            try
            {
                fonts.GetFontFamily(i, out var family);
                family.GetFamilyNames(out var parent);
                for (uint j = 0; j < family.GetFontCount(); j++)
                {
                    family.GetFont(j, out var font);
                    if (font.GetSimulations() != 0) continue; // 機械的に太らせた・傾けただけのもの
                    var names = Info(font, Win32FamilyNames) ?? parent;
                    var name = Get(names, "en-us") ?? Get(names, null)!;
                    string[] local = [.. new[] { PostScriptName, FullName }.Select(id => Info(font, id))
                        .OfType<IStrings>().Select(x => Get(x, "en-us") ?? Get(x, null)!).Distinct()];
                    found.Add((name, Get(names, "ja-jp") ?? name, local, font.GetWeight(), font.GetStyle() != 0));
                }
            }
            catch (COMException) { } // 壊れたフォントは飛ばす
        return [.. found.GroupBy(f => f.Name).Select(g =>
        {
            var thin = g.Min(f => f.Weight);
            return new FontName(g.Key, g.First().Label, [.. g.Select(f => new FontFace(f.Local, f.Weight > thin, f.Italic))]);
        }).OrderBy(f => f.Label, StringComparer.CurrentCultureIgnoreCase)];
    }

    static IStrings? Info(IFont font, int id)
    {
        font.GetInformationalStrings(id, out var strings, out var exists);
        return exists ? strings : null;
    }

    static string? Get(IStrings names, string? locale)
    {
        uint index = 0;
        if (locale != null)
        {
            names.FindLocaleName(locale, out index, out var exists);
            if (!exists) return null;
        }
        names.GetStringLength(index, out var length);
        var text = new StringBuilder((int)length + 1);
        names.GetString(index, text, length + 1);
        return text.ToString();
    }

    [DllImport("dwrite.dll", PreserveSig = false)]
    static extern void DWriteCreateFactory(int type, in Guid iid, out IFactory factory);

    // メソッドの並び順は dwrite.h の定義と同じでなければならない
    [ComImport, Guid("b859ee5a-d838-4b5b-a2e8-1adc7d93db48"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IFactory
    {
        void GetSystemFontCollection(out ICollection fonts, [MarshalAs(UnmanagedType.Bool)] bool checkForUpdates);
    }

    [ComImport, Guid("a84cee02-3eea-4eee-a827-87c1a02a0fcc"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface ICollection
    {
        [PreserveSig] uint GetFontFamilyCount();
        void GetFontFamily(uint index, out IFamily family);
    }

    [ComImport, Guid("da20d8ef-812a-4c43-9802-62ec4abd7add"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IFamily
    {
        void GetFontCollection(out IntPtr fonts);
        [PreserveSig] uint GetFontCount();
        void GetFont(uint index, out IFont font);
        void GetFamilyNames(out IStrings names);
    }

    [ComImport, Guid("acd16696-8c14-4f5d-877e-fe3fc1d32737"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IFont
    {
        void GetFontFamily(out IntPtr family);
        [PreserveSig] int GetWeight();
        [PreserveSig] int GetStretch();
        [PreserveSig] int GetStyle();
        [PreserveSig] int IsSymbolFont();
        void GetFaceNames(out IntPtr names);
        void GetInformationalStrings(int id, out IStrings? strings, [MarshalAs(UnmanagedType.Bool)] out bool exists);
        [PreserveSig] int GetSimulations();
    }

    [ComImport, Guid("08256209-099a-4b34-b86d-c22b110e7771"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IStrings
    {
        [PreserveSig] uint GetCount();
        void FindLocaleName([MarshalAs(UnmanagedType.LPWStr)] string locale, out uint index, [MarshalAs(UnmanagedType.Bool)] out bool exists);
        void GetLocaleNameLength(uint index, out uint length);
        void GetLocaleName(uint index, [MarshalAs(UnmanagedType.LPWStr)] StringBuilder name, uint size);
        void GetStringLength(uint index, out uint length);
        void GetString(uint index, [MarshalAs(UnmanagedType.LPWStr)] StringBuilder text, uint size);
    }
}
