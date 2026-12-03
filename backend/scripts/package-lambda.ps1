
$ErrorActionPreference = 'Stop'

$repo = (Resolve-Path "$PSScriptRoot\..\..").Path
$output = Join-Path $env:USERPROFILE 'Downloads\CareerLink-deploy'
$stage = Join-Path ([System.IO.Path]::GetTempPath()) (
    'careerlink-' + [guid]::NewGuid().ToString('N')
)

$timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$zip = Join-Path $output "careerlink-backend-$timestamp.zip"

try {
    # Node.jsのバージョンを確認する。
    $major = node -p "process.versions.node.split('.')[0]"

    if ($LASTEXITCODE -ne 0 -or $major -ne '24') {
        throw 'Node.js 24.x が必要です。'
    }

    New-Item -ItemType Directory -Force -Path $stage | Out-Null
    New-Item -ItemType Directory -Force -Path $output | Out-Null

    # 実行に必要なGit管理対象ファイルだけを取得する。
    $files = git -C $repo ls-files -- backend

    if ($LASTEXITCODE -ne 0) {
        throw 'Gitファイル一覧の取得に失敗しました。'
    }

    $runtimeFiles = $files | Where-Object {
        $_ -match '^backend/(lambda\.js|app\.js|package\.json|package-lock\.json)$' -or
        $_ -match '^backend/(authorization|common|db|handlers|services|repositories)/.+\.(js|cjs|mjs|json)$'
    }

    foreach ($file in $runtimeFiles) {
        $relative = $file.Substring('backend/'.Length)
        $destination = Join-Path $stage $relative

        New-Item -ItemType Directory -Force `
            -Path (Split-Path $destination) | Out-Null

        Copy-Item -LiteralPath (Join-Path $repo $file) `
            -Destination $destination
    }

    # RDS用CA証明書を同梱する。
    $cert = Join-Path $repo 'backend/certs/ap-northeast-1-bundle.pem'

    if (-not (Test-Path $cert -PathType Leaf)) {
        throw 'RDS用CA証明書がありません。'
    }

    New-Item -ItemType Directory -Force `
        -Path "$stage/certs" | Out-Null

    Copy-Item $cert "$stage/certs/"

    Push-Location $stage

    try {
        # 本番実行用の依存ライブラリをインストールする。
        npm.cmd ci --omit=dev

        if ($LASTEXITCODE -ne 0) {
            throw 'npm ci に失敗しました。'
        }

        # Linux用Lambdaとの非互換を防ぐ。
        $nativeModules = Get-ChildItem `
            -Path node_modules -Recurse -Filter '*.node' -File

        if ($nativeModules) {
            throw 'ネイティブ依存があります。Linux環境でのビルドが必要です。'
        }

        # Lambdaハンドラを読み込めることを確認する。
        node -e "if (typeof require('./lambda.js').handler !== 'function') process.exit(1)"

        if ($LASTEXITCODE -ne 0) {
            throw 'Lambdaハンドラの読み込みに失敗しました。'
        }

        # 遅延読み込みされる活動記録モジュールを確認する。
        node -e "import('./common/recordInput.mjs').catch(e => { console.error(e); process.exitCode = 1; })"

        if ($LASTEXITCODE -ne 0) {
            throw '活動記録モジュールの読み込みに失敗しました。'
        }

        # ZIP直下に実行ファイルを配置する。
        $entries = @(Get-ChildItem -Force | Select-Object -ExpandProperty Name)

        tar.exe -a -cf $zip @entries

        if ($LASTEXITCODE -ne 0) {
            throw 'ZIPファイルの作成に失敗しました。'
        }
    }
    finally {
        Pop-Location
    }

    # ZIP内部の必須ファイルを確認する。
    $archiveEntries = tar.exe -tf $zip

    if ($LASTEXITCODE -ne 0) {
        throw 'ZIPファイルの検証に失敗しました。'
    }

    $required = @(
        'lambda.js',
        'app.js',
        'package.json',
        'package-lock.json',
        'db/pool.js',
        'certs/ap-northeast-1-bundle.pem'
    )

    foreach ($file in $required) {
        if ($archiveEntries -notcontains $file) {
            throw "ZIP内に必須ファイルがありません: $file"
        }
    }

    Write-Host "`nPackage created successfully." -ForegroundColor Green

    Get-Item $zip
    Get-FileHash $zip -Algorithm SHA256
}
finally {
    if (Test-Path $stage) {
        Remove-Item -LiteralPath $stage -Recurse -Force
    }
}
