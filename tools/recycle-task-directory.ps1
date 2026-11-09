param([Parameter(Mandatory)][string]$Target)
$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Runtime.InteropServices;

public static class TaskRecycleBin
{
    [ComImport, Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IShellItem
    {
        void BindToHandler(IntPtr context, ref Guid handler, ref Guid iid, [MarshalAs(UnmanagedType.Interface)] out ITransferSource transfer);
    }

    [ComImport, Guid("00adb003-bde9-45c6-8e29-d09f9353e108"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface ITransferSource
    {
        // The five preceding slots are unused.
        void Advise();
        void Unadvise();
        void SetProperties();
        void OpenItem();
        void MoveItem();
        [PreserveSig]
        int RecycleItem(IShellItem source, IShellItem bin, uint flags, out IShellItem recycled);
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
    private static extern void SHCreateItemFromParsingName(string path, IntPtr context, ref Guid iid, out IShellItem item);

    [DllImport("shell32.dll", PreserveSig = false)]
    private static extern void SHGetKnownFolderItem(ref Guid folder, uint flags, IntPtr token, ref Guid iid, out IShellItem item);

    public static void Recycle(string path)
    {
        DirectoryInfo directory = new DirectoryInfo(path);
        for (DirectoryInfo part = directory; part != null; part = part.Parent)
        {
            if ((part.Attributes & (FileAttributes.Directory | FileAttributes.ReparsePoint)) != FileAttributes.Directory)
                throw new IOException("Only ordinary local directories can be recycled.");
        }
        if (directory.Parent == null || new DriveInfo(directory.Root.FullName).DriveType != DriveType.Fixed)
            throw new IOException("The directory is not on a fixed local drive.");
        Guid itemId = typeof(IShellItem).GUID;
        Guid transferId = typeof(ITransferSource).GUID;
        Guid transferHandler = new Guid("d5e346a1-f753-4932-b403-4574800e2498");
        Guid binId = new Guid("b7534046-3ecb-4c18-be4e-64cd4cb7d6ac");
        IShellItem parent, item, bin, recycled;
        ITransferSource transfer;
        SHCreateItemFromParsingName(directory.Parent.FullName, IntPtr.Zero, ref itemId, out parent);
        SHCreateItemFromParsingName(directory.FullName, IntPtr.Zero, ref itemId, out item);
        SHGetKnownFolderItem(ref binId, 0, IntPtr.Zero, ref itemId, out bin);
        parent.BindToHandler(IntPtr.Zero, ref transferHandler, ref transferId, out transfer);
        int status = transfer.RecycleItem(item, bin, 0, out recycled);
        Marshal.ThrowExceptionForHR(status);
        if (recycled == null || Directory.Exists(directory.FullName))
            throw new IOException("Windows did not confirm a Recycle Bin entry (status 0x" + status.ToString("X8") + ").");
    }
}
'@
[TaskRecycleBin]::Recycle($Target)
