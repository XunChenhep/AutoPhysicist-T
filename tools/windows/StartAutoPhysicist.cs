using System;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;

internal static class StartAutoPhysicist
{
    [STAThread]
    private static int Main()
    {
        string projectRoot = AppDomain.CurrentDomain.BaseDirectory;
        string script = Path.Combine(projectRoot, "start_autophysicist.bat");
        if (!File.Exists(script))
        {
            return ShowError("Extract the complete AutoPhysicist archive and launch it from the extracted folder.");
        }

        try
        {
            var start = new ProcessStartInfo
            {
                FileName = script,
                WorkingDirectory = projectRoot,
                UseShellExecute = true,
                WindowStyle = ProcessWindowStyle.Normal
            };
            using (Process.Start(start))
            {
                return 0;
            }
        }
        catch (Win32Exception error)
        {
            return ShowError(error.Message);
        }
    }

    private static int ShowError(string message)
    {
        MessageBox.Show(message, "AutoPhysicist", MessageBoxButtons.OK, MessageBoxIcon.Error);
        return 1;
    }
}
