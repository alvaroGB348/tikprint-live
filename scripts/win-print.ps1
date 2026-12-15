param(
    [Parameter(Mandatory = $true)]
    [ValidateSet("list", "raw", "gdi")]
    [string]$Action,

    [string]$PrinterName = "",
    [string]$DataFile = "",
    [string]$JsonFile = ""
)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

if ($Action -eq "list") {
    $printers = @()
    try {
        $wmiPrinters = Get-CimInstance -ClassName Win32_Printer -ErrorAction Stop
        foreach ($p in $wmiPrinters) {
            $printers += [PSCustomObject]@{
                name       = [string]$p.Name
                driverName = [string]$p.DriverName
                portName   = [string]$p.PortName
                isDefault  = [bool]$p.Default
                workOffline = [bool]$p.WorkOffline
            }
        }
    } catch {
        Add-Type -AssemblyName System.Drawing
        $defaultName = (New-Object System.Drawing.Printing.PrinterSettings).PrinterName
        foreach ($name in [System.Drawing.Printing.PrinterSettings]::InstalledPrinters) {
            $printers += [PSCustomObject]@{
                name       = [string]$name
                driverName = ""
                portName   = ""
                isDefault  = ($name -eq $defaultName)
                workOffline = $false
            }
        }
    }
    $json = ConvertTo-Json -InputObject $printers -Depth 3 -Compress
    Write-Output $json
    exit 0
}

if ($Action -eq "raw") {
    if (-not $PrinterName) { throw "PrinterName is required for raw printing." }
    if (-not (Test-Path $DataFile)) { throw "DataFile not found: $DataFile" }

    $code = @"
using System;
using System.IO;
using System.Runtime.InteropServices;

public class RawPrinterHelper {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public class DOCINFOA {
        [MarshalAs(UnmanagedType.LPWStr)] public string pDocName;
        [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile;
        [MarshalAs(UnmanagedType.LPWStr)] public string pDataType;
    }

    [DllImport("winspool.Drv", EntryPoint = "OpenPrinterW", SetLastError = true, CharSet = CharSet.Unicode, ExactSpelling = true)]
    public static extern bool OpenPrinter(string szPrinter, out IntPtr hPrinter, IntPtr pd);

    [DllImport("winspool.Drv", EntryPoint = "ClosePrinter", SetLastError = true, ExactSpelling = true)]
    public static extern bool ClosePrinter(IntPtr hPrinter);

    [DllImport("winspool.Drv", EntryPoint = "StartDocPrinterW", SetLastError = true, CharSet = CharSet.Unicode, ExactSpelling = true)]
    public static extern bool StartDocPrinter(IntPtr hPrinter, int level, [In, MarshalAs(UnmanagedType.LPStruct)] DOCINFOA di);

    [DllImport("winspool.Drv", EntryPoint = "EndDocPrinter", SetLastError = true, ExactSpelling = true)]
    public static extern bool EndDocPrinter(IntPtr hPrinter);

    [DllImport("winspool.Drv", EntryPoint = "StartPagePrinter", SetLastError = true, ExactSpelling = true)]
    public static extern bool StartPagePrinter(IntPtr hPrinter);

    [DllImport("winspool.Drv", EntryPoint = "EndPagePrinter", SetLastError = true, ExactSpelling = true)]
    public static extern bool EndPagePrinter(IntPtr hPrinter);

    [DllImport("winspool.Drv", EntryPoint = "WritePrinter", SetLastError = true, ExactSpelling = true)]
    public static extern bool WritePrinter(IntPtr hPrinter, IntPtr pBytes, int dwCount, out int dwWritten);

    public static void SendFile(string printerName, string filePath) {
        byte[] bytes = File.ReadAllBytes(filePath);
        IntPtr hPrinter;
        if (!OpenPrinter(printerName, out hPrinter, IntPtr.Zero)) {
            throw new Exception("No se pudo abrir la impresora '" + printerName + "' (Win32 error " + Marshal.GetLastWin32Error() + ")");
        }
        try {
            DOCINFOA di = new DOCINFOA();
            di.pDocName = "TikPrint Live Ticket";
            di.pDataType = "RAW";
            if (!StartDocPrinter(hPrinter, 1, di)) {
                throw new Exception("Error en StartDocPrinter (Win32 error " + Marshal.GetLastWin32Error() + ")");
            }
            try {
                if (!StartPagePrinter(hPrinter)) {
                    throw new Exception("Error en StartPagePrinter");
                }
                try {
                    IntPtr pUnmanagedBytes = Marshal.AllocCoTaskMem(bytes.Length);
                    try {
                        Marshal.Copy(bytes, 0, pUnmanagedBytes, bytes.Length);
                        int written = 0;
                        if (!WritePrinter(hPrinter, pUnmanagedBytes, bytes.Length, out written)) {
                            throw new Exception("Error en WritePrinter (Win32 error " + Marshal.GetLastWin32Error() + ")");
                        }
                    } finally {
                        Marshal.FreeCoTaskMem(pUnmanagedBytes);
                    }
                } finally {
                    EndPagePrinter(hPrinter);
                }
            } finally {
                EndDocPrinter(hPrinter);
            }
        } finally {
            ClosePrinter(hPrinter);
        }
    }
}
"@
    Add-Type -TypeDefinition $code -Language CSharp
    [RawPrinterHelper]::SendFile($PrinterName, $DataFile)
    Write-Output "OK"
    exit 0
}

if ($Action -eq "gdi") {
    if (-not $PrinterName) { throw "PrinterName is required for gdi printing." }
    if (-not (Test-Path $JsonFile)) { throw "JsonFile not found: $JsonFile" }

    Add-Type -AssemblyName System.Drawing
    $ticket = Get-Content -Path $JsonFile -Raw -Encoding UTF8 | ConvertFrom-Json

    $paperWidthMm = if ([int]$ticket.paperWidth -eq 58) { 58 } else { 80 }
    # Convert mm to hundredths of an inch (1 inch = 25.4 mm)
    $widthHundredths = [int][Math]::Round(($paperWidthMm / 25.4) * 100)
    $heightHundredths = 550

    $doc = New-Object System.Drawing.Printing.PrintDocument
    $doc.PrinterSettings.PrinterName = $PrinterName
    if (-not $doc.PrinterSettings.IsValid) {
        throw "La impresora '$PrinterName' no es válida o no está instalada."
    }
    $doc.DocumentName = "TikPrint Live #" + $ticket.orderNumber
    $doc.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins(8, 8, 8, 8)
    $doc.DefaultPageSettings.PaperSize = New-Object System.Drawing.Printing.PaperSize("Thermal", $widthHundredths, $heightHundredths)

    $doc.add_PrintPage({
        param($sender, $e)
        $g = $e.Graphics
        $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::SingleBitPerPixelGridFit

        $margin = 8
        $usableW = [Math]::Max(160, [Math]::Min($e.PageBounds.Width - ($margin * 2), $widthHundredths - ($margin * 2)))
        $pos = @{ Y = [float]$margin }

        $scale = if ($paperWidthMm -eq 58) { 0.85 } else { 1.0 }
        $fontHeader = New-Object System.Drawing.Font("Consolas", (11 * $scale), [System.Drawing.FontStyle]::Bold)
        $fontSub    = New-Object System.Drawing.Font("Consolas", (8 * $scale), [System.Drawing.FontStyle]::Regular)
        $fontCode   = New-Object System.Drawing.Font("Consolas", (16 * $scale), [System.Drawing.FontStyle]::Bold)
        $fontBody   = New-Object System.Drawing.Font("Consolas", (9.5 * $scale), [System.Drawing.FontStyle]::Bold)
        $fontSmall  = New-Object System.Drawing.Font("Consolas", (8.5 * $scale), [System.Drawing.FontStyle]::Regular)
        $brush      = [System.Drawing.Brushes]::Black
        $pen        = New-Object System.Drawing.Pen([System.Drawing.Color]::Black, 1)

        $centerFmt = New-Object System.Drawing.StringFormat
        $centerFmt.Alignment = [System.Drawing.StringAlignment]::Center
        $leftFmt = New-Object System.Drawing.StringFormat
        $leftFmt.Alignment = [System.Drawing.StringAlignment]::Near

        $drawBlock = {
            param($text, $font, $fmt, $padBottom)
            if (-not $text) { return }
            $rect = New-Object System.Drawing.RectangleF($margin, $pos.Y, $usableW, 200)
            $size = $g.MeasureString($text, $font, [int]$usableW, $fmt)
            $g.DrawString($text, $font, $brush, $rect, $fmt)
            $pos.Y += $size.Height + $padBottom
        }

        & $drawBlock ([string]$ticket.storeName).ToUpper() $fontHeader $centerFmt 2
        if ($ticket.storeSubtitle) {
            & $drawBlock ([string]$ticket.storeSubtitle) $fontSub $centerFmt 4
        }

        $g.DrawLine($pen, $margin, $pos.Y, $margin + $usableW, $pos.Y)
        $pos.Y += 5

        $metaLine = ("#{0:D3}   {1}" -f [int]$ticket.orderNumber, [string]$ticket.createdAtLocal)
        & $drawBlock $metaLine $fontSmall $centerFmt 4

        $g.DrawLine($pen, $margin, $pos.Y, $margin + $usableW, $pos.Y)
        $pos.Y += 6

        & $drawBlock ([string]$ticket.code).ToUpper() $fontCode $centerFmt 4
        & $drawBlock ([string]$ticket.productName) $fontBody $centerFmt 2

        $variantLine = @($ticket.variant, $ticket.price) | Where-Object { $_ }
        if ($variantLine.Count -gt 0) {
            & $drawBlock ($variantLine -join "  |  ") $fontSmall $centerFmt 6
        }

        # Draw Code128 barcode from module bitstring
        $modules = [string]$ticket.barcodeModules
        if ($modules.Length -gt 0) {
            $barH = 44 * $scale
            $quiet = 8
            $totalMods = $modules.Length + ($quiet * 2)
            $modW = [float]$usableW / [float]$totalMods
            if ($modW -gt 2.2) { $modW = 2.2 }
            $barcodeW = $modules.Length * $modW
            $startX = $margin + (($usableW - $barcodeW) / 2.0)

            for ($i = 0; $i -lt $modules.Length; $i++) {
                if ($modules[$i] -eq '1') {
                    $g.FillRectangle($brush, ($startX + ($i * $modW)), $pos.Y, [Math]::Max($modW, 1.0), $barH)
                }
            }
            $pos.Y += $barH + 2
            & $drawBlock ([string]$ticket.barcodeText) $fontSub $centerFmt 6
        }

        $g.DrawLine($pen, $margin, $pos.Y, $margin + $usableW, $pos.Y)
        $pos.Y += 5

        & $drawBlock ("TIKTOK: @" + ([string]$ticket.username).TrimStart('@')) $fontBody $leftFmt 2
        if ($ticket.nickname -and ($ticket.nickname -ne $ticket.username)) {
            & $drawBlock ("Nombre: " + [string]$ticket.nickname) $fontSmall $leftFmt 2
        }
        if ($ticket.showComment -and $ticket.comment) {
            & $drawBlock ('Comentario: "' + [string]$ticket.comment + '"') $fontSmall $leftFmt 6
        }

        $g.DrawLine($pen, $margin, $pos.Y, $margin + $usableW, $pos.Y)
        $e.HasMorePages = $false
    })

    $doc.Print()
    $doc.Dispose()
    Write-Output "OK"
    exit 0
}
