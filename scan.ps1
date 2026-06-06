param([string]$root)

$ErrorActionPreference = 'SilentlyContinue'

$skip = @('index.html','style.css','app.js','generate.bat','filelist.js','scan.ps1','test_server.py')
$all = @(Get-ChildItem -Path $root -Recurse -File -ErrorAction SilentlyContinue | Where-Object { $skip -notcontains $_.Name -and $_.FullName -notlike "*\explanation\*" })

$items = @($all | ForEach-Object {
    $rel = $_.FullName.Substring($root.Length + 1).Replace('\', '/')
    [PSCustomObject]@{
        path = $rel
        name = $_.Name
        ext = $_.Extension.ToLower()
        size = $_.Length
        modified = $_.LastWriteTime.ToString('yyyy-MM-dd HH:mm:ss')
    }
})

$dt = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'
$rj = $root.Replace('\', '\\')
$json = $items | ConvertTo-Json -Compress
$js = "window.__FILELIST__={version:'1.0',generated:'$dt',rootPath:'$rj',files:$json};"
$outPath = Join-Path $root 'filelist.js'
[System.IO.File]::WriteAllText($outPath, $js, (New-Object System.Text.UTF8Encoding $false))

$fSize = (Get-Item $outPath).Length
Write-Host ''
Write-Host ('  [OK] Scan complete! Total ' + $items.Count + ' files') -ForegroundColor Green
Write-Host ('  [OK] File list saved') -ForegroundColor Green
Write-Host ('  Path: ' + $outPath) -ForegroundColor Cyan
Write-Host ('  Size: ' + $fSize + ' bytes') -ForegroundColor Cyan
