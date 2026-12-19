using System.IO.Pipes;
using System.Security.Cryptography;
using System.Text;

namespace EpubReader;

/// <summary>Microsoft Store 版(MSIX)ではアプリのフォルダに書けないので、Windows がアプリごとに用意する場所へ保存する</summary>
static class Packaged
{
    [System.Runtime.InteropServices.DllImport("kernel32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)]
    static extern int GetCurrentPackageFamilyName(ref int length, StringBuilder? name);

    public static string? DataFolder()
    {
        int n = 0;
        const int NoPackage = 15700;
        if (GetCurrentPackageFamilyName(ref n, null) == NoPackage || n == 0) return null;
        var name = new StringBuilder(n);
        return GetCurrentPackageFamilyName(ref n, name) != 0 ? null
            : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Packages", name.ToString(), "LocalState");
    }
}

static class Program
{
    [STAThread]
    static void Main(string[] args)
    {
        // 細工された本で正規表現の処理が終わらなくなるのを防ぐ(全体の既定の制限時間)
        AppDomain.CurrentDomain.SetData("REGEX_DEFAULT_MATCH_TIMEOUT", TimeSpan.FromSeconds(1));
        ApplicationConfiguration.Initialize();
        var data = Path.Combine(Path.GetDirectoryName(Environment.ProcessPath)!, "data");
        var user = Packaged.DataFolder() ?? Path.Combine(data, "user");
        string? script = null;
#if TESTHOOK
        data = Environment.GetEnvironmentVariable("EPUBREADER_DATA")!;
        user = Environment.GetEnvironmentVariable("EPUBREADER_USER")!;
        script = Environment.GetEnvironmentVariable("EPUBREADER_SCRIPT");
#endif
        if (!File.Exists(Path.Combine(data, "web", "index.html")))
        {
            MessageBox.Show(Lang.T("eData"), Lang.T("app"), MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return;
        }

        // 同じ記録ファイルを2つの窓で取り合わないよう、起動は1つにまとめる
        var name = "EpubReader-" + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(user.ToLowerInvariant())))[..16];
        using var mutex = new Mutex(true, name, out var first);
        var file = args.FirstOrDefault(File.Exists) is { } a ? Path.GetFullPath(a) : null;
        if (!first)
        {
            try
            {
                using var c = new NamedPipeClientStream(".", name, PipeDirection.Out);
                c.Connect(3000);
                using var w = new StreamWriter(c);
                w.Write(file ?? "");
            }
            catch (Exception e) when (e is TimeoutException or IOException) { }
            return;
        }

        var store = new Store(user);
        Lang.Set((string?)store.Load("settings.json")?["lang"]);
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
        Application.ThreadException += (_, e) => store.Log(e.Exception.ToString());
        var form = new MainForm(data, store, file, script);
        _ = Listen(name, form);
        Application.Run(form);
    }

    static async Task Listen(string name, MainForm form)
    {
        while (true)
            try
            {
                using var s = new NamedPipeServerStream(name, PipeDirection.In, 1, PipeTransmissionMode.Byte,
                    PipeOptions.Asynchronous | PipeOptions.CurrentUserOnly);
                await s.WaitForConnectionAsync().ConfigureAwait(false);
                using var r = new StreamReader(s);
                var path = await r.ReadToEndAsync().ConfigureAwait(false);
                form.BeginInvoke(() => form.OpenFromOutside(path));
            }
            catch (Exception e) when (e is IOException or InvalidOperationException) { await Task.Delay(200).ConfigureAwait(false); }
    }
}
