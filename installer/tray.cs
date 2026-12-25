// PromptVideoEditor.exe: starts the editor without a console window and keeps an icon next to the clock to open and quit it.
// All real work is in app\installer\launch.mjs. Written for the C# 5 compiler that is part of Windows.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Text;
using System.Threading;
using System.Windows.Forms;

static class Tray
{
    static readonly string Here = AppDomain.CurrentDomain.BaseDirectory;
    static readonly string Data = Environment.GetEnvironmentVariable("PVE_DATA") ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "PromptVideoEditor");
    static NotifyIcon icon;
    static ToolStripMenuItem open;
    static Control ui;
    static string wrong;
    static bool quitting;
    static int code;

    static Process Launch(string what, bool window, DataReceivedEventHandler said)
    {
        ProcessStartInfo i = new ProcessStartInfo(Path.Combine(Here, "runtime", "node.exe"), "\"" + Path.Combine(Here, "app", "installer", "launch.mjs") + "\" " + what);
        i.UseShellExecute = false;
        i.CreateNoWindow = !window;
        i.WorkingDirectory = Path.Combine(Here, "app");
        i.RedirectStandardOutput = said != null;
        if (said != null) i.StandardOutputEncoding = Encoding.UTF8;
        Process p = new Process();
        p.StartInfo = i;
        p.EnableRaisingEvents = true;
        if (said != null) p.OutputDataReceived += said;
        p.Start();
        if (said != null) p.BeginOutputReadLine();
        return p;
    }

    [STAThread]
    static int Main(string[] args)
    {
        bool first;
        using (Mutex one = new Mutex(true, "Local\\PromptVideoEditorTray" + Data.ToLowerInvariant().GetHashCode(), out first))
        {
            if (Array.IndexOf(args, "--quit") >= 0) { Process q = Launch("--quit", false, null); q.WaitForExit(25000); return 0; }
            if (!first)
            {
                // The icon is there already: the launcher shows the running copy and ends by itself.
                try { using (Process p = Launch("", false, Ignore)) { p.WaitForExit(200000); return p.HasExited ? p.ExitCode : 1; } } catch (Exception e) { return Broken(e.Message); }
            }
            Application.EnableVisualStyles();
            ui = new Control();
            ui.CreateControl();
            IntPtr handle = ui.Handle;
            ContextMenuStrip menu = new ContextMenuStrip();
            open = new ToolStripMenuItem("Starting…", null, delegate { Try(""); });
            open.Font = new Font(open.Font, FontStyle.Bold);
            open.Enabled = false;
            menu.Items.Add(open);
            menu.Items.Add("Open the projects folder", null, delegate { Try("--folder"); });
            menu.Items.Add("Set up speech and cut-outs…", null, delegate { try { Launch("--setup", true, null); } catch (Exception e) { Broken(e.Message); } });
            menu.Items.Add("Show the log", null, delegate { string log = Path.Combine(Data, "editor.log"); if (File.Exists(log)) Process.Start("notepad.exe", "\"" + log + "\""); });
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("Quit", null, delegate { Quit(); });
            icon = new NotifyIcon();
            icon.Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            icon.Text = "PromptVideoEditor is starting";
            icon.ContextMenuStrip = menu;
            icon.DoubleClick += delegate { if (open.Enabled) Try(""); };
            icon.Visible = true;
            icon.ShowBalloonTip(6000, "PromptVideoEditor", "The editor is starting and opens in your browser. This icon opens and quits it.", ToolTipIcon.None);
            Microsoft.Win32.SystemEvents.SessionEnding += delegate { quitting = true; try { Launch("--quit", false, null).WaitForExit(4000); } catch (Exception) { } };
            Process server;
            try { server = Launch("", false, Said); } catch (Exception e) { icon.Visible = false; return Broken("Its own files could not be started: " + e.Message); }
            bool shared = false;
            server.Exited += delegate
            {
                server.WaitForExit(); // until every line it wrote has arrived
                ui.BeginInvoke((MethodInvoker)delegate
                {
                    // An editor without an icon was running (its icon was lost in a crash): stay as its icon, and leave when it does.
                    if (server.ExitCode == 0 && open.Enabled && !quitting && File.Exists(Path.Combine(Data, "running.json"))) { shared = true; return; }
                    icon.Visible = false;
                    if (!quitting && server.ExitCode != 0) code = Broken(wrong ?? "It stopped with code " + server.ExitCode + ".");
                    Application.ExitThread();
                });
            };
            System.Windows.Forms.Timer look = new System.Windows.Forms.Timer();
            look.Interval = 5000;
            look.Tick += delegate { if (shared && !File.Exists(Path.Combine(Data, "running.json"))) Application.ExitThread(); };
            look.Start();
            Application.Run();
            icon.Visible = false;
            icon.Dispose();
            return code;
        }
    }

    static void Ignore(object s, DataReceivedEventArgs e) { }
    static void Said(object s, DataReceivedEventArgs e)
    {
        string line = e.Data;
        if (line == null) return;
        if (line.StartsWith("@failed ")) wrong = line.Substring(8);
        else if (line.StartsWith("@ready") || line.StartsWith("@already")) ui.BeginInvoke((MethodInvoker)delegate { open.Text = "Open the editor"; open.Enabled = true; icon.Text = "PromptVideoEditor"; });
    }
    static void Try(string what) { try { Launch(what, false, Ignore); } catch (Exception e) { Broken(e.Message); } }
    static void Quit()
    {
        quitting = true;
        icon.Text = "PromptVideoEditor is closing";
        try { Process q = Launch("--quit", false, Ignore); q.Exited += delegate { ui.BeginInvoke((MethodInvoker)delegate { icon.Visible = false; Application.ExitThread(); }); }; } catch (Exception) { Application.ExitThread(); }
    }
    static int Broken(string why)
    {
        if (Environment.GetEnvironmentVariable("PVE_NO_OPEN") == null) MessageBox.Show(why + "\n\nMore is in the log:\n" + Path.Combine(Data, "editor.log"), "PromptVideoEditor could not start", MessageBoxButtons.OK, MessageBoxIcon.Warning);
        return 1;
    }
}
