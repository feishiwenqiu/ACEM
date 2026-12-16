<#
  Show which process has (or had) an audio session on which recording/playback endpoint.
  Read-only (Core Audio IAudioSessionManager2). Used to check which microphone QQ really records from.

    powershell -ExecutionPolicy Bypass -File scripts\audio_sessions.ps1 [-Process QQ]
#>
param([string]$Process = "")

Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

[StructLayout(LayoutKind.Sequential)] public struct PROPERTYKEY2 { public Guid fmtid; public int pid; }
[StructLayout(LayoutKind.Sequential)] public struct PROPVARIANT2 { public ushort vt; ushort r1, r2, r3; public IntPtr p; IntPtr p2; }
[Guid("886d8eeb-8cf2-4446-8d02-cdba1dbdcf99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IPropertyStore2 { int GetCount(out int c); int GetAt(int i, out PROPERTYKEY2 k); int GetValue(ref PROPERTYKEY2 k, out PROPVARIANT2 v); }
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice2 { int Activate(ref Guid iid, int ctx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o);
  int OpenPropertyStore(int access, out IPropertyStore2 ps); int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id); int GetState(out int s); }
[Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceCollection2 { int GetCount(out int c); int Item(int i, out IMMDevice2 d); }
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator2 { int EnumAudioEndpoints(int flow, int mask, out IMMDeviceCollection2 c); }
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumerator2 { }
[Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioSessionManager2 { int a(); int b(); int GetSessionEnumerator(out IAudioSessionEnumerator e); }
[Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioSessionEnumerator { int GetCount(out int c); int GetSession(int i, out IAudioSessionControl2 s); }
[Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioSessionControl2 { int GetState(out int s); int GetDisplayName(out IntPtr n); int SetDisplayName(); int GetIconPath(out IntPtr p);
  int SetIconPath(); int GetGroupingParam(out Guid g); int SetGroupingParam(); int RegisterAudioSessionNotification(); int Unreg();
  int GetSessionIdentifier(out IntPtr s); int GetSessionInstanceIdentifier(out IntPtr s); int GetProcessId(out uint pid); }

public class Sess {
  public string Endpoint; public int Flow; public uint Pid; public int State;
  public static List<Sess> List() {
    var r = new List<Sess>(); var en = (IMMDeviceEnumerator2)new MMDeviceEnumerator2();
    for (int flow = 0; flow < 2; flow++) { IMMDeviceCollection2 c; en.EnumAudioEndpoints(flow, 1, out c); int n; c.GetCount(out n);
      for (int i = 0; i < n; i++) { IMMDevice2 d; c.Item(i, out d);
        IPropertyStore2 ps; d.OpenPropertyStore(0, out ps);
        var k = new PROPERTYKEY2 { fmtid = new Guid("a45c254e-df1c-4efd-8020-67d146a850e0"), pid = 14 }; PROPVARIANT2 v; ps.GetValue(ref k, out v);
        string name = Marshal.PtrToStringUni(v.p);
        Guid iid = typeof(IAudioSessionManager2).GUID; object o;
        int hr = d.Activate(ref iid, 23, IntPtr.Zero, out o); if (hr != 0) { r.Add(new Sess { Endpoint = name + " [activate failed 0x" + hr.ToString("X8") + "]", Flow = flow, Pid = 0, State = -1 }); continue; }
        IAudioSessionEnumerator se; ((IAudioSessionManager2)o).GetSessionEnumerator(out se); int m; se.GetCount(out m);
        for (int j = 0; j < m; j++) { IAudioSessionControl2 s; se.GetSession(j, out s); uint pid; s.GetProcessId(out pid); int st; s.GetState(out st);
          r.Add(new Sess { Endpoint = name, Flow = flow, Pid = pid, State = st }); } } }
    return r; }
}
"@

$states = @{0 = 'inactive'; 1 = 'ACTIVE'; 2 = 'expired'; -1 = '?' }
foreach ($s in [Sess]::List()) {
    $pn = try { (Get-Process -Id $s.Pid -ErrorAction Stop).ProcessName } catch { "pid$($s.Pid)" }
    if ($Process -and $pn -notlike "*$Process*") { continue }
    "{0,-9} {1,-45} {2,-14} {3}" -f @('playback', 'recording')[$s.Flow], $s.Endpoint, $pn, $states[$s.State]
}
