<#
  Runs the Ledger tests in headless Chrome (or Edge) and prints the results. Exits with 0 when every test passes.

    powershell -ExecutionPolicy Bypass -File tests\run.ps1
    powershell -ExecutionPolicy Bypass -File tests\run.ps1 -Open   # watch them run in your own browser instead

  It serves the app on http://127.0.0.1:8765 (an address used only for testing) and runs the browser with a new,
  empty profile that is deleted afterwards, so the tests never see or change real books.
#>
param([int]$Port = 8765, [switch]$Open, [switch]$Crawl, [string]$Only = "")
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$url = "http://127.0.0.1:$Port/tests/" + $(if ($Crawl) { "?suite=crawl" } elseif ($Only) { "?only=" + [uri]::EscapeDataString($Only) } else { "" })

$server = Start-Job -ArgumentList $root, $Port -ScriptBlock {
  param($root, $port)
  $types = @{".html"="text/html; charset=utf-8"; ".js"="text/javascript; charset=utf-8"; ".css"="text/css; charset=utf-8";
             ".json"="application/json"; ".svg"="image/svg+xml"; ".png"="image/png"; ".ico"="image/x-icon"; ".webmanifest"="application/manifest+json"}
  $l = New-Object System.Net.HttpListener
  $l.Prefixes.Add("http://127.0.0.1:$port/")
  $l.Start()
  while ($l.IsListening) {
    $c = $l.GetContext()
    $p = [Uri]::UnescapeDataString($c.Request.Url.AbsolutePath.TrimStart('/'))
    if ($p -eq "" -or $p.EndsWith("/")) { $p += "index.html" }
    $f = [IO.Path]::GetFullPath((Join-Path $root $p))
    if ($f.StartsWith($root) -and (Test-Path $f -PathType Leaf)) {
      $b = [IO.File]::ReadAllBytes($f)
      $t = $types[[IO.Path]::GetExtension($f).ToLower()]
      if ($t) { $c.Response.ContentType = $t }
      $c.Response.Headers.Add("Cache-Control", "no-store")
      $c.Response.OutputStream.Write($b, 0, $b.Length)
    } else { $c.Response.StatusCode = 404 }
    $c.Response.Close()
  }
}

try {
  $up = $false
  for ($i = 0; $i -lt 50 -and -not $up; $i++) {
    try { Invoke-WebRequest -UseBasicParsing -Uri $url -TimeoutSec 2 | Out-Null; $up = $true } catch { Start-Sleep -Milliseconds 200 }
  }
  if (-not $up) { Receive-Job $server | Out-Host; throw "The test server didn't start on port $Port. Is something else using it? Try -Port 8899." }

  if ($Open) {
    Start-Process $url
    Read-Host "The tests are running in your browser. Press Enter here to stop the test server"
    exit 0
  }

  $browser = @(
    "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
    "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
    "$env:LocalAppData\Google\Chrome\Application\chrome.exe",
    "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"
  ) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
  if (-not $browser) { throw "Couldn't find Chrome or Edge. Run with -Open to use your own browser." }

  $profileDir = Join-Path $env:TEMP ("ledger-tests-" + [guid]::NewGuid().ToString("N"))
  # Chrome writes harmless warnings to stderr, which Windows PowerShell would otherwise turn into a stopping error.
  $ErrorActionPreference = "Continue"
  $dom = & $browser --headless=new --disable-gpu --no-first-run --no-default-browser-check "--user-data-dir=$profileDir" --virtual-time-budget=120000 --dump-dom $url 2>$null | Out-String
  Remove-Item -Recurse -Force $profileDir -ErrorAction SilentlyContinue

  $m = [regex]::Match($dom, '(?s)<pre id="results">(.*?)</pre>')
  $text = if ($m.Success) { [Net.WebUtility]::HtmlDecode($m.Groups[1].Value).Trim() } else { "" }
  if (-not $text) { Write-Host "The tests didn't report back. Run with -Open to see what happened in the browser."; exit 1 }
  foreach ($line in $text -split "`n") {
    $color = if ($line -match '^FAIL|RESULT: FAIL|^\s{6}') { "Red" } elseif ($line -match '^PASS|RESULT: PASS') { "Green" } else { "Gray" }
    Write-Host $line -ForegroundColor $color
  }
  if ($text -match 'RESULT: PASS') { exit 0 } else { exit 1 }
}
finally {
  Stop-Job $server -ErrorAction SilentlyContinue
  Remove-Job $server -Force -ErrorAction SilentlyContinue
}
