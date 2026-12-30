# May chu tinh nho cho "Phong phan tich co". Chi nghe tren localhost, khong can cai them gi.
param([int]$Port = 8765, [switch]$NoBrowser)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath($PSScriptRoot).TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
$url = "http://localhost:$Port/"
$types = @{ '.html' = 'text/html; charset=utf-8'; '.js' = 'text/javascript; charset=utf-8'; '.css' = 'text/css; charset=utf-8'; '.json' = 'application/json; charset=utf-8'; '.wasm' = 'application/wasm'; '.txt' = 'text/plain; charset=utf-8' }

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add($url)
try { $listener.Start() }
catch {
  # Cong da duoc dung: neu la app nay dang chay thi chi mo trinh duyet
  $running = $false
  try { $running = (New-Object System.Net.WebClient).DownloadString($url + 'index.html').Contains('v-luyen-tap') } catch { }
  if ($running) { if (-not $NoBrowser) { Start-Process $url }; exit 0 }
  Write-Host "Khong mo duoc cong $Port. Hay dong chuong trinh dang dung cong nay roi thu lai."
  Write-Host $_.Exception.Message
  exit 1
}
Write-Host "App dang chay tai $url"
Write-Host 'Giu cua so nay mo khi dung app. Dong cua so de tat.'
if (-not $NoBrowser) { Start-Process $url }
try {
  while ($listener.IsListening) {
    $task = $listener.GetContextAsync()
    while (-not $task.Wait(300)) { }
    $ctx = $task.Result
    $res = $ctx.Response
    try {
      $rel = [Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath).TrimStart('/')
      if ($rel -eq '') { $rel = 'index.html' }
      $file = [IO.Path]::GetFullPath([IO.Path]::Combine($root, $rel))
      $type = $types[[IO.Path]::GetExtension($file).ToLowerInvariant()]
      if ($type -and $file.StartsWith($root, [StringComparison]::OrdinalIgnoreCase) -and [IO.File]::Exists($file)) {
        $bytes = [IO.File]::ReadAllBytes($file)
        $res.ContentType = $type
        $res.Headers.Add('Cache-Control', 'no-cache')
        $res.ContentLength64 = $bytes.Length
        if ($ctx.Request.HttpMethod -ne 'HEAD') { $res.OutputStream.Write($bytes, 0, $bytes.Length) }
      } else { $res.StatusCode = 404 }
    } catch { try { $res.StatusCode = 500 } catch { } }
    finally { try { $res.Close() } catch { } }
  }
} finally { $listener.Stop() }
