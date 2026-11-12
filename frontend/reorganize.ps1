
$ErrorActionPreference = "Stop"

$frontendPath = (Resolve-Path -LiteralPath $PSScriptRoot).Path
$sourcePath = Join-Path $frontendPath "src"

if (!(Test-Path -LiteralPath $sourcePath -PathType Container)) {
    throw "The script must be located in the frontend directory."
}

Write-Host "Starting frontend reorganization..." -ForegroundColor Cyan

$folders = @(
    "src\components",
    "src\hooks",
    "src\services",
    "src\utils",
    "src\types",
    "src\styles"
)

foreach ($folder in $folders) {
    $fullPath = Join-Path $frontendPath $folder

    if (!(Test-Path -LiteralPath $fullPath)) {
        New-Item -ItemType Directory -Path $fullPath -Force | Out-Null
        Write-Host "Created: $folder" -ForegroundColor Green
    }
}

$allMoves = @(
    @{ From = "DebugPanel.tsx"; To = "src\components\DebugPanel.tsx" },
    @{ From = "useAssistant.ts"; To = "src\hooks\useAssistant.ts" },
    @{ From = "useAssistantChat.ts"; To = "src\hooks\useAssistantChat.ts" },
    @{ From = "provider.ts"; To = "src\services\provider.ts" },
    @{ From = "mockProvider.ts"; To = "src\services\mockProvider.ts" },
    @{ From = "strings.ts"; To = "src\utils\strings.ts" },
    @{ From = "types.ts"; To = "src\types\types.ts" },
    @{ From = "public\AppLayout.tsx"; To = "src\components\AppLayout.tsx" },
    @{ From = "public\AppSidebar.tsx"; To = "src\components\AppSidebar.tsx" },
    @{ From = "public\InputOrbs.tsx"; To = "src\components\InputOrbs.tsx" },
    @{ From = "public\Sidebar.tsx"; To = "src\components\Sidebar.tsx" },
    @{ From = "public\main.css"; To = "src\styles\main.css" },
    @{ From = "src\Assistant.tsx"; To = "src\components\Assistant.tsx" },
    @{ From = "src\Message.tsx"; To = "src\components\Message.tsx" },
    @{ From = "src\api.ts"; To = "src\services\api.ts" }
)

$completedMoves = New-Object System.Collections.Generic.List[object]

foreach ($move in $allMoves) {
    $src = Join-Path $frontendPath $move.From
    $dst = Join-Path $frontendPath $move.To

    if (Test-Path -LiteralPath $src -PathType Leaf) {
        if (Test-Path -LiteralPath $dst) {
            Write-Host "Skipped: destination already exists: $($move.To)" -ForegroundColor DarkYellow
            continue
        }

        $destinationDirectory = Split-Path -Path $dst -Parent

        if (!(Test-Path -LiteralPath $destinationDirectory)) {
            New-Item -ItemType Directory -Path $destinationDirectory -Force | Out-Null
        }

        Move-Item -LiteralPath $src -Destination $dst

        $completedMoves.Add([PSCustomObject]@{
            Old = $move.From.Replace("\", "/")
            New = $move.To.Replace("\", "/")
        })

        Write-Host "$($move.From) -> $($move.To)" -ForegroundColor Green
    }
    elseif (Test-Path -LiteralPath $dst -PathType Leaf) {
        $completedMoves.Add([PSCustomObject]@{
            Old = $move.From.Replace("\", "/")
            New = $move.To.Replace("\", "/")
        })

        Write-Host "Already moved: $($move.To)" -ForegroundColor DarkGray
    }
    else {
        Write-Host "Not found: $($move.From)" -ForegroundColor DarkYellow
    }
}

function Get-RelativeImport {
    param(
        [string]$FromFile,
        [string]$ToFile
    )

    $fromDir = Split-Path -Path $FromFile -Parent

    if ([string]::IsNullOrWhiteSpace($fromDir)) {
        $fromDir = "."
    }

    $fromNormalized = $fromDir.Replace("\", "/")
    $toNormalized = $ToFile.Replace("\", "/")

    $toNoExt = [System.IO.Path]::ChangeExtension($toNormalized, $null)

    $fromParts = @($fromNormalized -split "/" | Where-Object { $_ -ne "" -and $_ -ne "." })
    $toParts = @($toNoExt -split "/" | Where-Object { $_ -ne "" -and $_ -ne "." })

    $common = 0
    $limit = [Math]::Min($fromParts.Count, $toParts.Count)

    while ($common -lt $limit -and $fromParts[$common] -eq $toParts[$common]) {
        $common++
    }

    $segments = @()

    for ($i = $common; $i -lt $fromParts.Count; $i++) {
        $segments += ".."
    }

    for ($i = $common; $i -lt $toParts.Count; $i++) {
        $segments += $toParts[$i]
    }

    $result = $segments -join "/"

    if ([string]::IsNullOrEmpty($result)) {
        return "./"
    }

    if (!$result.StartsWith("../")) {
        $result = "./" + $result
    }

    return $result
}

function Get-ProjectSourceFiles {
    param([string]$Directory)

    $extensions = @(
        ".ts",
        ".tsx",
        ".js",
        ".jsx",
        ".mjs",
        ".cjs",
        ".css",
        ".html"
    )

    foreach ($entry in Get-ChildItem -LiteralPath $Directory -Force) {
        if ($entry.PSIsContainer) {
            if ($entry.Name -ne "node_modules" -and $entry.Name -ne ".git") {
                Get-ProjectSourceFiles -Directory $entry.FullName
            }
        }
        elseif ($extensions -contains $entry.Extension.ToLowerInvariant()) {
            $entry
        }
    }
}

function Get-RelativeProjectPath {
    param([string]$FullPath)

    $relative = $FullPath.Substring($frontendPath.Length)
    $relative = $relative -replace '^[\\/]+', ''
    return $relative.Replace("\", "/")
}

Write-Host "Updating import paths..." -ForegroundColor Cyan

$sourceFiles = @(Get-ProjectSourceFiles -Directory $frontendPath)
$quoteClass = '[' + [char]34 + [char]39 + ']'
$utf8NoBom = [System.Text.UTF8Encoding]::new($false)

foreach ($file in $sourceFiles) {
    $content = Get-Content -LiteralPath $file.FullName -Raw -Encoding UTF8
    $originalContent = $content

    $fileRelPath = Get-RelativeProjectPath -FullPath $file.FullName
    $oldSourcePath = $fileRelPath

    $sourceMove = $completedMoves | Where-Object {
        $_.New -eq $fileRelPath
    } | Select-Object -First 1

    if ($null -ne $sourceMove) {
        $oldSourcePath = $sourceMove.Old
    }

    foreach ($move in $completedMoves) {
        $oldImport = Get-RelativeImport -FromFile $oldSourcePath -ToFile $move.Old
        $newImport = Get-RelativeImport -FromFile $fileRelPath -ToFile $move.New

        if ($oldImport -eq $newImport) {
            continue
        }

        $pathPattern = [regex]::Escape($oldImport)

        $pattern = '(?<prefix>(?:\b(?:from\s*|import\s*(?:\(\s*)?|require\s*\(\s*|url\(\s*)|@import\s*))(?<quote>' +
            $quoteClass +
            ')(?<path>' +
            $pathPattern +
            ')(?<extension>\.(?:ts|tsx|js|jsx|mjs|cjs|css))?(?<quote2>' +
            $quoteClass +
            ')'

        $replacement = '${prefix}${quote}' + $newImport + '${extension}${quote2}'

        $content = [regex]::Replace($content, $pattern, $replacement)
    }

    if ($content -ne $originalContent) {
        [System.IO.File]::WriteAllText(
            $file.FullName,
            $content,
            $utf8NoBom
        )

        Write-Host "Updated: $fileRelPath" -ForegroundColor Green
    }
}

Write-Host ""
Write-Host "Frontend reorganization completed." -ForegroundColor Cyan
Write-Host ""
Write-Host "Created structure:" -ForegroundColor Yellow
Write-Host "src/"
Write-Host "  components/"
Write-Host "  hooks/"
Write-Host "  services/"
Write-Host "  utils/"
Write-Host "  types/"
Write-Host "  styles/"
Write-Host ""
Write-Host "Next step: run npm run build" -ForegroundColor Magenta
