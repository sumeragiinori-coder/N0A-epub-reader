using System.Diagnostics;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace EpubReader;

public sealed class MainForm : Form
{
    static string AppName => Lang.T("app");
    const string Origin = "https://reader.example"; // 実在しない内部用アドレス。通信はすべてアプリ内で処理する
    const string Csp = "default-src 'self' data: blob: 'unsafe-inline'; script-src 'none'; object-src 'none'; frame-src 'none'; form-action 'none'";
    static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    readonly string data;
    readonly Store store;
    readonly string? script;
    readonly System.Windows.Forms.Timer flush = new() { Interval = 800 };
    WebView2 web = new();
    Epub? book;
    string? startPath, currentPath;
    bool loaded, fullscreen, wasMax;
    Rectangle normal;

    public MainForm(string data, Store store, string? startPath, string? script)
    {
        (this.data, this.store, this.startPath, this.script) = (data, store, startPath, script);
        Text = AppName;
        Icon = Icon.ExtractAssociatedIcon(Environment.ProcessPath!);
        BackColor = Color.FromArgb(0xFB, 0xFC, 0xFF);
        MinimumSize = new Size(640, 480);
        StartPosition = FormStartPosition.CenterScreen;
        ClientSize = new Size(1180, 800);
        RestoreWindow();
        flush.Tick += (_, _) => { if (store.HasPending) store.Flush(); };
        flush.Start();
        Load += async (_, _) => await Start();
    }

    void RestoreWindow()
    {
        if (store.Load("window.json") is not JsonObject w) return;
        try
        {
            var r = new Rectangle((int)w["x"]!, (int)w["y"]!, (int)w["w"]!, (int)w["h"]!);
            if (Screen.AllScreens.Any(s => Rectangle.Intersect(s.WorkingArea, r) is { Width: > 200, Height: > 100 }))
            {
                StartPosition = FormStartPosition.Manual;
                Bounds = r;
            }
            if ((bool)w["max"]!) WindowState = FormWindowState.Maximized;
        }
        catch (Exception e) when (e is ArgumentNullException or NullReferenceException or InvalidOperationException or FormatException) { }
    }

    async Task Start()
    {
        try
        {
            web.Dock = DockStyle.Fill;
            web.DefaultBackgroundColor = BackColor;
            Controls.Add(web);
            await web.EnsureCoreWebView2Async(await CoreWebView2Environment.CreateAsync(null, Path.Combine(store.Dir, "cache")));
        }
        catch (WebView2RuntimeNotFoundException)
        {
            if (MessageBox.Show(Lang.T("webview"),
                AppName, MessageBoxButtons.YesNo, MessageBoxIcon.Information) == DialogResult.Yes)
                OpenExternal("https://developer.microsoft.com/microsoft-edge/webview2/");
            Close();
            return;
        }
        catch (Exception e)
        {
            store.Log(e.ToString());
            MessageBox.Show(Lang.T("eStart") + "\n\n" + e.Message, AppName, MessageBoxButtons.OK, MessageBoxIcon.Error);
            Close();
            return;
        }
        var c = web.CoreWebView2;
        var s = c.Settings;
        s.AreDefaultContextMenusEnabled = s.IsStatusBarEnabled = s.IsZoomControlEnabled = false;
        s.AreBrowserAcceleratorKeysEnabled = s.IsPinchZoomEnabled = s.IsSwipeNavigationEnabled = false;
        s.IsGeneralAutofillEnabled = s.IsPasswordAutosaveEnabled = s.AreDevToolsEnabled = false;
        c.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All, CoreWebView2WebResourceRequestSourceKinds.All);
        c.WebResourceRequested += OnResource;
        c.WebMessageReceived += OnMessage;
        c.NewWindowRequested += (_, e) => e.Handled = true;
        c.NavigationStarting += (_, e) => e.Cancel = !e.Uri.StartsWith(Origin + "/app/");
        c.FrameNavigationStarting += (_, e) => e.Cancel = !e.Uri.StartsWith(Origin + "/book/") && e.Uri != "about:blank";
        c.ProcessFailed += OnProcessFailed;
        c.Navigate(Origin + "/app/index.html");
    }

    // 表示エンジンが落ちても、開いていた本と位置に自動で戻る
    void OnProcessFailed(object? sender, CoreWebView2ProcessFailedEventArgs e)
    {
        store.Log($"ProcessFailed {e.ProcessFailedKind} {e.Reason}");
        store.Flush();
        var browser = e.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited;
        if (!browser && e.ProcessFailedKind != CoreWebView2ProcessFailedKind.RenderProcessExited) return;
        startPath = currentPath;
        BeginInvoke(async () =>
        {
            if (!browser) { web.CoreWebView2.Reload(); return; }
            Controls.Remove(web);
            web.Dispose();
            web = new WebView2();
            await Start();
        });
    }

    async void OnResource(object? sender, CoreWebView2WebResourceRequestedEventArgs e)
    {
        var uri = new Uri(e.Request.Uri);
        if (uri.Scheme is "data" or "blob") return;
        var env = web.CoreWebView2.Environment;
        var deferral = e.GetDeferral();
        (byte[] Data, string Type)? res = null;
        var b = book;
        var headers = "Cache-Control: no-store\nX-Content-Type-Options: nosniff";
        try
        {
            var path = Uri.UnescapeDataString(uri.AbsolutePath);
            if (uri.GetLeftPart(UriPartial.Authority) != Origin) path = ""; // 本の中からの外部通信は遮断する
            if (path.StartsWith("/app/")) res = LocalFile(Path.Combine(data, "web"), path[5..]);
            else if (path.StartsWith("/cover/")) res = LocalFile(Path.Combine(store.Dir, "covers"), path[7..]);
            else if (b != null && path.StartsWith($"/book/{b.Token}/"))
            {
                headers += "\nContent-Security-Policy: " + Csp;
                res = await Task.Run(() => b.Get(path[(b.Token.Length + 7)..], uri.Query == "?wrap"));
                // めくる動きでは同じページをいくつも表示する。画像などは読み込み直さずに使い回す(アドレスは本を開くたびに変わる)
                if (res is { } x && !x.Type.Contains("html")) headers = headers.Replace("no-store", "max-age=3600");
            }
        }
        catch (Exception x) { store.Log($"{uri.AbsolutePath}: {x.Message}"); }
        try
        {
            e.Response = res is { } r
                ? env.CreateWebResourceResponse(new MemoryStream(r.Data), 200, "OK", headers + "\nContent-Type: " + r.Type)
                : env.CreateWebResourceResponse(null, 404, "Not Found", "");
            deferral.Complete();
        }
        catch (Exception x) when (x is InvalidOperationException or COMException) { }
    }

    static (byte[], string)? LocalFile(string root, string rel)
    {
        var f = Path.GetFullPath(Path.Combine(root, rel));
        if (!f.StartsWith(Path.GetFullPath(root) + Path.DirectorySeparatorChar) || !File.Exists(f)) return null;
        return (File.ReadAllBytes(f), Path.GetExtension(f) switch
        {
            ".html" => "text/html; charset=utf-8",
            ".css" => "text/css; charset=utf-8",
            ".js" => "text/javascript; charset=utf-8",
            ".jpg" => "image/jpeg",
            _ => "application/octet-stream",
        });
    }

    void Post(object o) => web.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(o, Json));

    async void OnMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        var m = JsonNode.Parse(e.WebMessageAsJson)!.AsObject();
        var rpc = (int?)m["rpc"];
        object? result = null;
        string? error = null;
        try
        {
            switch ((string?)m["type"])
            {
                case "init":
                    loaded = true;
                    // 本を開いたまま閉じていたら、その本の続きから始める
                    if (startPath == null && (string?)store.Load("session.json")?["path"] is { } last && File.Exists(last)) startPath = last;
                    result = new { settings = store.Load("settings.json"), library = Library(), start = startPath, lang = Lang.Pack() };
                    startPath = null;
                    if (script != null) _ = web.CoreWebView2.ExecuteScriptAsync(File.ReadAllText(script));
                    break;
                case "dialog":
                    using (var d = new OpenFileDialog { Filter = $"EPUB (*.epub)|*.epub|{Lang.T("allFiles")}|*.*", Title = Lang.T("open") })
                        result = d.ShowDialog(this) == DialogResult.OK ? d.FileName : null;
                    break;
                case "drop": result = e.AdditionalObjects.OfType<CoreWebView2File>().FirstOrDefault()?.Path; break;
                case "open": result = await OpenBook((string)m["path"]!); break;
                case "close": CloseBook(); SaveSession(); result = Library(); break;
                case "lang":
                    Lang.Set((string?)m["value"]);
                    Text = book == null ? AppName : $"{book.Title} - {AppName}";
                    result = Lang.Pack();
                    break;
                case "library": result = Library(); break;
                case "save": SaveBook(m["state"]!.DeepClone(), (string)m["id"]!); break;
                case "settings": store.Save("settings.json", m["value"]!.DeepClone()); break;
                case "forget":
                    var lib = Library();
                    foreach (var x in lib.Where(x => (string?)x!["id"] == (string?)m["id"]).ToList()) lib.Remove(x);
                    store.Save("library.json", lib);
                    result = lib;
                    break;
                case "external":
                    var url = (string)m["url"]!;
                    if (MessageBox.Show(this, Lang.T("external") + "\n\n" + url, AppName, MessageBoxButtons.YesNo) == DialogResult.Yes) OpenExternal(url);
                    break;
                case "fonts": result = await Task.Run(Fonts.List); break;
                case "fullscreen": Fullscreen((bool)m["on"]!); break;
                case "log": store.Log("UI: " + (string?)m["text"]); break;
#if TESTHOOK
                case "shot":
                    using (var f = File.Create(Path.Combine(store.Dir, (string)m["name"]! + ".png")))
                        await web.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, f);
                    break;
                case "match": result = Lang.Match(m["tags"]!.AsArray().Select(x => (string)x!)).Code; break;
                case "size": ClientSize = new Size((int)m["w"]!, (int)m["h"]!); break;
                case "cdp": await web.CoreWebView2.CallDevToolsProtocolMethodAsync((string)m["method"]!, m["args"]!.ToJsonString()); break;
                case "done":
                    File.WriteAllText(Path.Combine(store.Dir, "result.json"), m["result"]!.ToJsonString(new() { WriteIndented = true, Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping }));
                    Close();
                    return;
#endif
            }
        }
        catch (EpubException x) { error = x.Message; }
        catch (Exception x) when (x is FileNotFoundException or DirectoryNotFoundException) { error = Lang.T("eMissing"); }
        catch (Exception x) { store.Log(x.ToString()); error = Lang.T("eFail") + "\n" + x.Message; }
        if (rpc != null && !IsDisposed) Post(new { rpc, result, error });
    }

    JsonArray Library() => store.Load("library.json") as JsonArray ?? [];

    void CloseBook()
    {
        book?.Dispose();
        (book, currentPath) = (null, null);
        store.Flush();
        Text = AppName;
    }

    async Task<object> OpenBook(string path)
    {
        var b = await Task.Run(() => new Epub(path));
        CloseBook();
        (book, currentPath) = (b, path);
        SaveSession();
        Text = $"{b.Title} - {AppName}";
        var cover = await Task.Run(() => SaveCover(b));
        var lib = Library();
        var old = lib.FirstOrDefault(x => (string?)x!["id"] == b.Id);
        if (old != null) lib.Remove(old);
        lib.Insert(0, new JsonObject
        {
            ["id"] = b.Id, ["path"] = path, ["title"] = b.Title, ["author"] = b.Author,
            ["publisher"] = b.Publisher, ["cover"] = cover, ["progress"] = old?["progress"]?.DeepClone() ?? 0,
            ["pages"] = old?["pages"]?.DeepClone(), ["size"] = new FileInfo(path).Length, ["last"] = DateTime.UtcNow.ToString("o"),
        });
        store.Save("library.json", lib);
        return new { b.Id, b.Title, b.Author, b.Dir, b.Sections, b.Toc, Base = $"/book/{b.Token}/", State = store.Load($"books/{b.Id}.json") };
    }

    void SaveSession() => store.Save("session.json", new JsonObject { ["path"] = currentPath });

    void SaveBook(JsonNode state, string id)
    {
        store.Save($"books/{id}.json", state);
        var lib = Library();
        if (lib.FirstOrDefault(x => (string?)x!["id"] == id) is not { } x) return;
        x["progress"] = state["progress"]?.DeepClone();
        if (state["pages"] is { } pages) x["pages"] = pages.DeepClone();
        x["last"] = DateTime.UtcNow.ToString("o");
        store.Save("library.json", lib);
    }

    bool SaveCover(Epub b)
    {
        var f = Path.Combine(store.Dir, "covers", b.Id + ".jpg");
        if (File.Exists(f)) return true;
        try
        {
            if (b.ReadCover() is not { } bytes) return false;
            using var src = Image.FromStream(new MemoryStream(bytes));
            int h = 360, w = Math.Max(1, src.Width * h / src.Height);
            using var dst = new Bitmap(w, h);
            using (var g = Graphics.FromImage(dst))
            {
                g.Clear(Color.White);
                g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                g.DrawImage(src, 0, 0, w, h);
            }
            Directory.CreateDirectory(Path.GetDirectoryName(f)!);
            dst.Save(f, ImageFormat.Jpeg);
            return true;
        }
        catch (Exception x) when (x is ArgumentException or IOException or ExternalException or OutOfMemoryException) { return false; }
    }

    static void OpenExternal(string url)
    {
        if (Uri.TryCreate(url, UriKind.Absolute, out var u) && u.Scheme is "http" or "https" or "mailto")
            Process.Start(new ProcessStartInfo(u!.AbsoluteUri) { UseShellExecute = true });
    }

    void Fullscreen(bool on)
    {
        if (on == fullscreen) return;
        if (on)
        {
            wasMax = WindowState == FormWindowState.Maximized;
            normal = wasMax ? RestoreBounds : Bounds;
            var screen = Screen.FromControl(this).Bounds;
            WindowState = FormWindowState.Normal;
            FormBorderStyle = FormBorderStyle.None;
            Bounds = screen;
        }
        else
        {
            FormBorderStyle = FormBorderStyle.Sizable;
            Bounds = normal;
            if (wasMax) WindowState = FormWindowState.Maximized;
        }
        fullscreen = on;
    }

    public void OpenFromOutside(string path)
    {
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        Activate();
        if (path == "") return;
        if (loaded) Post(new { ev = "open", path }); else startPath = path;
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        var max = fullscreen ? wasMax : WindowState == FormWindowState.Maximized;
        var r = fullscreen ? normal : WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
        store.Save("window.json", new JsonObject { ["x"] = r.X, ["y"] = r.Y, ["w"] = r.Width, ["h"] = r.Height, ["max"] = max });
        store.Flush();
        base.OnFormClosing(e);
    }
}
