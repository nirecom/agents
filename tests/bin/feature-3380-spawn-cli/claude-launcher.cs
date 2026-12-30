// Windows form of the `claude` stub (#3380): runs `node <claude-stub.js> <args as given>`.
// Both paths come from claude.conf next to the exe (line 1 node, line 2 the stub). The tail of the
// command line is passed on verbatim, so the stub sees the caller's own quoting. A job object takes
// node down with this process, so a caller's timeout leaves nothing running.
using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;

static class ClaudeStubLauncher
{
    static int Main()
    {
        string exe = System.Reflection.Assembly.GetEntryAssembly().Location;
        string[] conf = File.ReadAllLines(Path.Combine(Path.GetDirectoryName(exe), "claude.conf"));
        var psi = new ProcessStartInfo(conf[0], "\"" + conf[1] + "\" " + Tail(Environment.CommandLine));
        psi.UseShellExecute = false;
        using (Process p = Process.Start(psi))
        {
            KillWithMe(p);
            p.WaitForExit();
            return p.ExitCode;
        }
    }

    static string Tail(string line)
    {
        int i = 0;
        if (line.Length > 0 && line[0] == '"')
        {
            i = line.IndexOf('"', 1);
            i = i < 0 ? line.Length : i + 1;
        }
        else
        {
            while (i < line.Length && line[i] != ' ' && line[i] != '\t') i++;
        }
        return line.Substring(i).TrimStart(' ', '\t');
    }

    [StructLayout(LayoutKind.Sequential)]
    struct BasicLimit
    {
        public long PerProcessUserTimeLimit, PerJobUserTimeLimit;
        public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass, SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct ExtendedLimit
    {
        public BasicLimit Basic;
        public ulong ReadOps, WriteOps, OtherOps, ReadBytes, WriteBytes, OtherBytes;
        public UIntPtr ProcessMemoryLimit, TotalMemoryLimit, PeakProcessMemoryUsed, PeakTotalMemoryUsed;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    static extern IntPtr CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32.dll")]
    static extern bool SetInformationJobObject(IntPtr jobObject,int infoClass, ref ExtendedLimit info, uint size);
    [DllImport("kernel32.dll")]
    static extern bool AssignProcessToJobObject(IntPtr jobObject,IntPtr process);

    static void KillWithMe(Process child)
    {
        IntPtr jobObject = CreateJobObject(IntPtr.Zero, null);
        if (jobObject == IntPtr.Zero) return;
        var info = new ExtendedLimit();
        info.Basic.LimitFlags = 0x2000;
        if (SetInformationJobObject(jobObject,9, ref info, (uint)Marshal.SizeOf(typeof(ExtendedLimit))))
            AssignProcessToJobObject(jobObject,child.Handle);
    }
}
