using System.IO.Pipes;
using System.Security.Cryptography;
using System.Text;

namespace EpubReader;

static class Program
{
    [STAThread]
    static void Main(string[] args)
    {
        // 細工された本で正規表現の処理が終わらなくなるのを防ぐ(全体の既定の制限時間)
        AppDomain.CurrentDomain.SetData("REGEX_DEFAULT_MATCH_TIMEOUT", TimeSpan.FromSeconds(1));
        ApplicationConfiguration.Initialize();
        var data = Path.Combine(Path.GetDirectoryName(Environment.ProcessPath)!, "data");
        var user = Path.Combine(data, "user");
        string? script = null;
#if TESTHOOK
        data = Environment.GetEnvironmentVariable("EPUBREADER_DATA")!;
        user = Environment.GetEnvironmentVariable("EPUBREADER_USER")!;
        script = Environment.GetEnvironmentVariable("EPUBREADER_SCRIPT");
#endif
        if (!File.Exists(Path.Combine(data, "web", "index.html")))
        {
            MessageBox.Show("data フォルダが見つかりません。\n\nZIPファイルをすべて解凍(展開)してから、解凍先の EpubReader.exe を起動してください。",
                "EPUBリーダー", MessageBoxButtons.OK, MessageBoxIcon.Warning);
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
