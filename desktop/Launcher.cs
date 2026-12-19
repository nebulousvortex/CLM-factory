using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

internal sealed class StudioWindow : Form
{
    const int OpenMessage = 0x8001;
    readonly string root = AppDomain.CurrentDomain.BaseDirectory;
    readonly string data;
    readonly bool autoOpen;
    readonly int requestedPort;
    readonly Label status = new Label { AutoSize = true, Text = "Запуск студии…" };
    readonly Button open = new Button { Text = "Открыть студию", AutoSize = true, Enabled = false };
    readonly Button logs = new Button { Text = "Журнал", AutoSize = true };
    readonly Button stop = new Button { Text = "Остановить", AutoSize = true };
    readonly object logLock = new object();
    StreamWriter writer;
    Process service;
    ProcessJob job;
    string address;
    string logFile;
    volatile bool stopping;
    bool stopped;

    [DllImport("user32.dll")] static extern IntPtr FindWindow(string className, string title);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window, int message, IntPtr w, IntPtr l);

    [STAThread]
    static void Main(string[] args)
    {
        if (!Environment.Is64BitOperatingSystem) { MessageBox.Show("Нужна 64-разрядная Windows 10 или 11.", "CLM Factory"); return; }
        bool created;
        using (var mutex = new Mutex(true, "Local\\CLMFactory.Desktop", out created))
        {
            if (!created)
            {
                IntPtr window = FindWindow(null, "CLM Factory");
                if (window != IntPtr.Zero) { SetForegroundWindow(window); if (Array.IndexOf(args, "--no-browser") < 0) PostMessage(window, OpenMessage, IntPtr.Zero, IntPtr.Zero); }
                return;
            }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            string data = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "CLMFactory");
            bool browser = true;
            int port = 0;
            for (int i = 0; i < args.Length; i++)
            {
                if (args[i] == "--no-browser") browser = false;
                else if (args[i] == "--data-dir" && i + 1 < args.Length) data = Path.GetFullPath(args[++i]);
                else if (args[i] == "--port" && i + 1 < args.Length)
                {
                    if (!int.TryParse(args[++i], out port) || port < 1 || port > 65535)
                    {
                        MessageBox.Show("Укажите порт от 1 до 65535.", "CLM Factory");
                        return;
                    }
                }
                else { MessageBox.Show("Неизвестный параметр запуска.", "CLM Factory"); return; }
            }
            using (var window = new StudioWindow(data, browser, port)) Application.Run(window);
            mutex.ReleaseMutex();
        }
    }

    StudioWindow(string directory, bool browser, int port)
    {
        data = directory; autoOpen = browser; requestedPort = port;
        Text = "CLM Factory";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        Font = SystemFonts.MessageBoxFont;
        AutoScaleDimensions = new SizeF(96, 96);
        AutoScaleMode = AutoScaleMode.Dpi;
        StartPosition = FormStartPosition.CenterScreen;
        ClientSize = new Size(420, 145);
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;
        var layout = new FlowLayoutPanel { Dock = DockStyle.Fill, Padding = new Padding(18), FlowDirection = FlowDirection.TopDown, WrapContents = false };
        status.Margin = new Padding(0, 0, 0, 18);
        layout.Controls.Add(status);
        var buttons = new FlowLayoutPanel { AutoSize = true, WrapContents = false, Margin = new Padding(0) };
        buttons.Controls.Add(open); buttons.Controls.Add(logs); buttons.Controls.Add(stop); layout.Controls.Add(buttons);
        var about = new LinkLabel { Text = "О программе", AutoSize = true, Margin = new Padding(0, 12, 0, 0) };
        about.LinkClicked += delegate { MessageBox.Show("CLM Factory " + Application.ProductVersion + "\nCopyright © 2026 nebulousvortex\n\nСтудия: AGPL-3.0-only. Плеер: MIT.\nИсходный код и лицензии включены в папку программы.\nПрограмма предоставляется без гарантий.", "CLM Factory"); };
        layout.Controls.Add(about); Controls.Add(layout);
        open.Click += delegate { OpenBrowser(); };
        logs.Click += delegate { if (File.Exists(logFile)) Process.Start("notepad.exe", Quote(logFile)); };
        stop.Click += delegate { Close(); };
        Shown += delegate { StartService(); };
        FormClosing += delegate(object sender, FormClosingEventArgs e) { if (!stopped) { e.Cancel = true; StopService(); } };
    }

    static string Quote(string value) { return "\"" + value.Replace("\"", "") + "\""; }
    void Ui(Action action) { if (!IsDisposed && IsHandleCreated) try { BeginInvoke(action); } catch (InvalidOperationException) { } }
    void WriteLog(string text) { lock (logLock) { if (writer != null && text != null) writer.WriteLine(text); } }
    void OpenBrowser() { if (open.Enabled && !stopping) Process.Start(new ProcessStartInfo(address) { UseShellExecute = true }); }

    protected override void WndProc(ref Message message)
    {
        if (message.Msg == OpenMessage) OpenBrowser();
        base.WndProc(ref message);
    }

    void StartService()
    {
        try
        {
            Directory.CreateDirectory(Path.Combine(data, "logs"));
            logFile = Path.Combine(data, "logs", "studio.log");
            writer = new StreamWriter(new FileStream(logFile, FileMode.Create, FileAccess.Write, FileShare.ReadWrite), new UTF8Encoding(false)) { AutoFlush = true };
            var socket = new TcpListener(IPAddress.Loopback, requestedPort); socket.Start();
            int port = ((IPEndPoint)socket.LocalEndpoint).Port; socket.Stop();
            address = "http://127.0.0.1:" + port;
            var info = new ProcessStartInfo(Path.Combine(root, "runtime", "python.exe"), Quote(Path.Combine(root, "server.py")) + " --port " + port + " --control-stdin") {
                WorkingDirectory = root, UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true,
                StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8
            };
            info.EnvironmentVariables["CLM_DATA_DIR"] = Path.Combine(data, "storage");
            info.EnvironmentVariables.Remove("CLM_DATABASE_URL");
            info.EnvironmentVariables["CLM_AUTH_USER"] = "";
            info.EnvironmentVariables["CLM_AUTH_PASSWORD"] = "";
            info.EnvironmentVariables["PYTHONUTF8"] = "1";
            info.EnvironmentVariables["PYTHONUNBUFFERED"] = "1";
            info.EnvironmentVariables["CLM_DESKTOP"] = "1";
            info.EnvironmentVariables["PATH"] = Path.Combine(root, "bin") + ";" + Environment.GetEnvironmentVariable("PATH");
            job = new ProcessJob();
            service = new Process { StartInfo = info };
            service.OutputDataReceived += delegate(object sender, DataReceivedEventArgs e) { WriteLog(e.Data); };
            service.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs e) { WriteLog(e.Data); };
            service.EnableRaisingEvents = true;
            service.Exited += delegate { if (!stopping) Ui(delegate { open.Enabled = false; status.Text = "Студия остановлена. Откройте журнал."; }); };
            service.Start(); job.Assign(service);
            service.BeginOutputReadLine(); service.BeginErrorReadLine();
            ThreadPool.QueueUserWorkItem(delegate {
                var until = DateTime.UtcNow.AddSeconds(60);
                while (!stopping && DateTime.UtcNow < until && !service.HasExited)
                {
                    try
                    {
                        var request = (HttpWebRequest)WebRequest.Create(address + "/api/health"); request.Timeout = 500;
                        using (var response = request.GetResponse()) using (var input = new StreamReader(response.GetResponseStream()))
                            if (input.ReadToEnd().Contains("\"engine\":\"native-pptx\""))
                            {
                                Ui(delegate { status.Text = "Студия работает"; open.Enabled = true; if (autoOpen) OpenBrowser(); });
                                return;
                            }
                    }
                    catch (WebException) { }
                    Thread.Sleep(250);
                }
                if (!stopping) Ui(delegate { status.Text = "Не удалось запустить студию. Откройте журнал."; });
            });
        }
        catch (Exception error) { WriteLog(error.ToString()); status.Text = "Не удалось запустить студию. Откройте журнал."; }
    }

    void StopService()
    {
        if (stopping) return;
        stopping = true; open.Enabled = false; stop.Enabled = false; status.Text = "Остановка…";
        ThreadPool.QueueUserWorkItem(delegate {
            try { if (service != null && !service.HasExited) { service.StandardInput.WriteLine("stop"); service.StandardInput.Close(); service.WaitForExit(8000); } }
            catch (Exception error) { WriteLog(error.Message); }
            finally
            {
                if (job != null) job.Dispose();
                lock (logLock) { if (writer != null) { writer.Dispose(); writer = null; } }
                Ui(delegate { stopped = true; Close(); });
            }
        });
    }
}

internal sealed class ProcessJob : IDisposable
{
    [StructLayout(LayoutKind.Sequential)] struct Basic { public long ProcessTime, JobTime; public uint Flags; public UIntPtr Min, Max; public uint Active; public UIntPtr Affinity; public uint Priority, Scheduling; }
    [StructLayout(LayoutKind.Sequential)] struct Counters { public ulong A, B, C, D, E, F; }
    [StructLayout(LayoutKind.Sequential)] struct Limits { public Basic Basic; public Counters IO; public UIntPtr Process, Job, PeakProcess, PeakJob; }
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr job, int type, ref Limits limits, uint size);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    IntPtr handle;
    public ProcessJob()
    {
        handle = CreateJobObject(IntPtr.Zero, null);
        var limits = new Limits(); limits.Basic.Flags = 0x2000;
        if (handle == IntPtr.Zero || !SetInformationJobObject(handle, 9, ref limits, (uint)Marshal.SizeOf(typeof(Limits))))
        { int error = Marshal.GetLastWin32Error(); Dispose(); throw new System.ComponentModel.Win32Exception(error); }
    }
    public void Assign(Process process) { if (!AssignProcessToJobObject(handle, process.Handle)) { process.Kill(); throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error()); } }
    public void Dispose() { if (handle != IntPtr.Zero) { CloseHandle(handle); handle = IntPtr.Zero; } }
}
