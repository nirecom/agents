# list-windows.ps1 — one line per live process whose command line carries $env:FIND_TOKEN, then LISTED.
# Asks the kernel for each command line: Win32_Process takes 3 s a time, and WMI cancels it under load.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class ProcessQuery {
    const int QueryLimitedInformation = 0x1000, BasicInformation = 0, CommandLineInformation = 60;
    [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(int access, bool inherit, int pid);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr handle, int kind, IntPtr data, int size, out int needed);

    // Null for a process that ended or belongs to someone else.
    static T Query<T>(int pid, int kind, int size, Func<IntPtr, T> read) where T : class {
        IntPtr handle = OpenProcess(QueryLimitedInformation, false, pid);
        if (handle == IntPtr.Zero) return null;
        IntPtr data = Marshal.AllocHGlobal(size);
        try {
            int needed;
            return NtQueryInformationProcess(handle, kind, data, size, out needed) == 0 ? read(data) : null;
        } finally { Marshal.FreeHGlobal(data); CloseHandle(handle); }
    }
    // A UNICODE_STRING, its text behind it: at most 64 KB and the header.
    public static string CommandLine(int pid) {
        return Query(pid, CommandLineInformation, 65536 + 64, d => Marshal.PtrToStringUni(Marshal.ReadIntPtr(d, IntPtr.Size), (ushort)Marshal.ReadInt16(d) / 2));
    }
    // The last of the six pointer-sized fields.
    public static string Parent(int pid) {
        return Query(pid, BasicInformation, 6 * IntPtr.Size, d => Marshal.ReadIntPtr(d, 5 * IntPtr.Size).ToString());
    }
}
'@

if (-not [ProcessQuery]::CommandLine($PID)) { throw 'cannot read even the own command line' }
foreach ($process in [System.Diagnostics.Process]::GetProcesses()) {
    $line = [ProcessQuery]::CommandLine($process.Id)
    if (-not $line -or -not $line.Contains($env:FIND_TOKEN)) { continue }
    $age = try { [math]::Round(((Get-Date) - $process.StartTime).TotalSeconds, 1) } catch { '?' }
    "w$($process.Id)`tppid=$([ProcessQuery]::Parent($process.Id)) age=${age}s $($line -replace '\s+', ' ')"
}
'LISTED'
