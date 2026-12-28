using System;
using System.Runtime.InteropServices;

public static class ScenotionFolderPicker {
    [Flags]
    private enum Options : uint {
        PickFolders = 0x20,
        ForceFileSystem = 0x40,
        DontAddToRecent = 0x02000000
    }

    [ComImport, Guid("DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7")]
    private class FileOpenDialog {}

    [ComImport, Guid("42F85136-DB7E-439C-85F1-E4075D135FC8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IFileDialog {
        [PreserveSig] int Show(IntPtr owner);
        void SetFileTypes(uint count, IntPtr filters);
        void SetFileTypeIndex(uint index);
        void GetFileTypeIndex(out uint index);
        void Advise(IntPtr events, out uint cookie);
        void Unadvise(uint cookie);
        void SetOptions(Options options);
        void GetOptions(out Options options);
        void SetDefaultFolder(IShellItem item);
        void SetFolder(IShellItem item);
        void GetFolder(out IShellItem item);
        void GetCurrentSelection(out IShellItem item);
        void SetFileName([MarshalAs(UnmanagedType.LPWStr)] string name);
        void GetFileName([MarshalAs(UnmanagedType.LPWStr)] out string name);
        void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string title);
        void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string label);
        void SetFileNameLabel([MarshalAs(UnmanagedType.LPWStr)] string label);
        void GetResult(out IShellItem item);
    }

    [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IShellItem {
        void BindToHandler(IntPtr context, ref Guid handler, ref Guid iid, out IntPtr result);
        void GetParent(out IShellItem item);
        void GetDisplayName(uint format, [MarshalAs(UnmanagedType.LPWStr)] out string name);
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    private static extern int SHCreateItemFromParsingName(string path, IntPtr context, ref Guid iid, out IShellItem item);

    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();

    [STAThread]
    public static int Main() {
        try {
            Console.OutputEncoding = new System.Text.UTF8Encoding(false);
            Console.Write(Show(
                Environment.GetEnvironmentVariable("SCENOTION_PICKER_START"),
                Environment.GetEnvironmentVariable("SCENOTION_PICKER_TITLE")));
            return 0;
        } catch (Exception error) {
            Console.Error.WriteLine(error.Message);
            return 1;
        }
    }

    private static string Show(string initialFolder, string title) {
        if (GetForegroundWindow() == IntPtr.Zero) {
            throw new InvalidOperationException("No interactive window is available for the folder picker.");
        }

        var dialog = (IFileDialog)new FileOpenDialog();
        IShellItem initial = null;
        IShellItem selected = null;
        try {
            Options options;
            dialog.GetOptions(out options);
            if (String.IsNullOrEmpty(Environment.GetEnvironmentVariable("SCENOTION_PICKER_MEDIA"))) {
                options |= Options.PickFolders;
            }
            dialog.SetOptions(options | Options.ForceFileSystem | Options.DontAddToRecent);
            dialog.SetTitle(title);

            var shellItem = typeof(IShellItem).GUID;
            if (!String.IsNullOrEmpty(initialFolder) &&
                SHCreateItemFromParsingName(initialFolder, IntPtr.Zero, ref shellItem, out initial) >= 0) {
                dialog.SetFolder(initial);
            }

            int result = dialog.Show(IntPtr.Zero);
            const int canceled = unchecked((int)0x800704C7);
            if (result == canceled) return String.Empty;
            Marshal.ThrowExceptionForHR(result);

            dialog.GetResult(out selected);
            const uint fileSystemPath = 0x80058000;
            string folder;
            selected.GetDisplayName(fileSystemPath, out folder);
            return folder;
        } finally {
            if (selected != null) Marshal.ReleaseComObject(selected);
            if (initial != null) Marshal.ReleaseComObject(initial);
            Marshal.ReleaseComObject(dialog);
        }
    }
}
