<#
  List audio endpoints and show / set the Windows default playback and recording devices.
  Uses the Core Audio MMDevice API and the (undocumented but long-stable) IPolicyConfig interface — the same one
  the Sound control panel uses. Nothing is downloaded.

    powershell -ExecutionPolicy Bypass -File scripts\audio_defaults.ps1                    # list + show defaults
    powershell -ExecutionPolicy Bypass -File scripts\audio_defaults.ps1 -Render "Realtek" -Capture "USB MIC"
#>
param([string]$Render = "", [string]$Capture = "")

Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

[StructLayout(LayoutKind.Sequential)] public struct PROPERTYKEY { public Guid fmtid; public int pid; }
[StructLayout(LayoutKind.Sequential)] public struct PROPVARIANT { public ushort vt; ushort r1, r2, r3; public IntPtr p; IntPtr p2; }

[Guid("886d8eeb-8cf2-4446-8d02-cdba1dbdcf99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IPropertyStore { int GetCount(out int c); int GetAt(int i, out PROPERTYKEY k);
  int GetValue(ref PROPERTYKEY k, out PROPVARIANT v); }
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice { int Activate(ref Guid iid, int ctx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o);
  int OpenPropertyStore(int access, out IPropertyStore ps); int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id); int GetState(out int s); }
[Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceCollection { int GetCount(out int c); int Item(int i, out IMMDevice d); }
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator { int EnumAudioEndpoints(int flow, int mask, out IMMDeviceCollection c);
  int GetDefaultAudioEndpoint(int flow, int role, out IMMDevice d); }
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumerator { }
[Guid("f8679f50-850a-41cf-9c72-430f290290c8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IPolicyConfig { int a(); int b(); int c(); int d(); int e(); int f(); int g(); int h(); int i(); int j();
  int SetDefaultEndpoint([MarshalAs(UnmanagedType.LPWStr)] string id, int role); }
[ComImport, Guid("870af99c-171d-4f9e-af0d-e63df40c2bc9")] class CPolicyConfigClient { }

public class AudioEp {
  public string Id, Name; public int Flow;
  static string NameOf(IMMDevice d) {
    IPropertyStore ps; d.OpenPropertyStore(0, out ps);
    var k = new PROPERTYKEY { fmtid = new Guid("a45c254e-df1c-4efd-8020-67d146a850e0"), pid = 14 };
    PROPVARIANT v; ps.GetValue(ref k, out v); return Marshal.PtrToStringUni(v.p); }
  public static List<AudioEp> List() {
    var en = (IMMDeviceEnumerator)new MMDeviceEnumerator(); var r = new List<AudioEp>();
    for (int flow = 0; flow < 2; flow++) { IMMDeviceCollection c; en.EnumAudioEndpoints(flow, 1, out c); int n; c.GetCount(out n);
      for (int i = 0; i < n; i++) { IMMDevice d; c.Item(i, out d); string id; d.GetId(out id);
        r.Add(new AudioEp { Id = id, Name = NameOf(d), Flow = flow }); } }
    return r; }
  public static string DefaultId(int flow, int role) {
    var en = (IMMDeviceEnumerator)new MMDeviceEnumerator(); IMMDevice d;
    if (en.GetDefaultAudioEndpoint(flow, role, out d) != 0) return ""; string id; d.GetId(out id); return id; }
  public static void SetDefault(string id) {
    var pc = (IPolicyConfig)new CPolicyConfigClient();
    for (int role = 0; role < 3; role++) Marshal.ThrowExceptionForHR(pc.SetDefaultEndpoint(id, role)); }
}
"@

function Set-Def([int]$flow, [string]$match) {
    $hits = [AudioEp]::List() | Where-Object { $_.Flow -eq $flow -and $_.Name -like "*$match*" }
    if (@($hits).Count -ne 1) { throw "'$match' matched $(@($hits).Count) endpoints (flow $flow); need exactly one" }
    [AudioEp]::SetDefault($hits.Id); "set default " + @('playback', 'recording')[$flow] + " -> $($hits.Name)"
}
if ($Render) { Set-Def 0 $Render }
if ($Capture) { Set-Def 1 $Capture }

$dr = [AudioEp]::DefaultId(0, 0); $dc = [AudioEp]::DefaultId(1, 0)
foreach ($e in [AudioEp]::List()) {
    $mark = if ($e.Id -eq $dr -or $e.Id -eq $dc) { "*" } else { " " }
    "{0} {1,-9} {2}" -f $mark, @('playback', 'recording')[$e.Flow], $e.Name
}
