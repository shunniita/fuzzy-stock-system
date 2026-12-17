[CmdletBinding()]
param(
    [ValidateRange(0, 65535)]
    [int]$Port = 4180,

    [switch]$NoBrowser,

    # 配布物の自動テスト専用。通常の起動では指定しない。
    [switch]$Once
)

$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath($PSScriptRoot)
$rootPrefix = $root.TrimEnd([IO.Path]::DirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
$settingsPath = Join-Path (Split-Path -Parent $root) 'local-settings.txt'

function Read-ConfiguredPort {
    if (-not (Test-Path -LiteralPath $settingsPath -PathType Leaf)) {
        return 4180
    }

    $settings = @(
        Get-Content -LiteralPath $settingsPath -Encoding UTF8 |
        ForEach-Object { $_.Trim() } |
        Where-Object { $_ -ne '' -and -not $_.StartsWith('#') }
    )
    if ($settings.Count -ne 1 -or $settings[0] -notmatch '^port\s*=\s*([0-9]{1,5})$') {
        throw 'port=数字 の行を1行だけ指定してください。'
    }

    $configuredPort = [int]$Matches[1]
    if ($configuredPort -lt 1024 -or $configuredPort -gt 65535) {
        throw 'ポートは1024～65535の範囲で指定してください。'
    }
    return $configuredPort
}

if (-not $PSBoundParameters.ContainsKey('Port')) {
    try {
        $Port = Read-ConfiguredPort
    }
    catch {
        Write-Host 'FS_SETTINGS_INVALID'
        Write-Host 'local-settings.txt の内容が正しくありません。'
        Write-Host $_.Exception.Message
        Write-Host '設定を直してから、start-local.cmd をもう一度ダブルクリックしてください。'
        exit 3
    }
}

$listener = New-Object Net.Sockets.TcpListener([Net.IPAddress]::Loopback, $Port)

$mimeTypes = @{
    '.css'   = 'text/css; charset=utf-8'
    '.html'  = 'text/html; charset=utf-8'
    '.ico'   = 'image/x-icon'
    '.js'    = 'text/javascript; charset=utf-8'
    '.json'  = 'application/json; charset=utf-8'
    '.map'   = 'application/json; charset=utf-8'
    '.md'    = 'text/markdown; charset=utf-8'
    '.mjs'   = 'text/javascript; charset=utf-8'
    '.png'   = 'image/png'
    '.svg'   = 'image/svg+xml; charset=utf-8'
    '.txt'   = 'text/plain; charset=utf-8'
    '.woff2' = 'font/woff2'
}

function Write-HttpResponse {
    param(
        [Parameter(Mandatory = $true)] [IO.Stream]$Stream,
        [Parameter(Mandatory = $true)] [int]$StatusCode,
        [Parameter(Mandatory = $true)] [string]$Reason,
        [Parameter(Mandatory = $true)] [byte[]]$Body,
        [string]$ContentType = 'text/plain; charset=utf-8',
        [switch]$HeadOnly,
        [switch]$KeepAlive,
        [string[]]$ExtraHeaders = @()
    )

    $connection = if ($KeepAlive) { @('Connection: keep-alive', 'Keep-Alive: timeout=5') } else { @('Connection: close') }
    $lines = @(
        "HTTP/1.1 $StatusCode $Reason"
        "Content-Type: $ContentType"
        "Content-Length: $($Body.Length)"
        'Cache-Control: no-store'
        'X-Content-Type-Options: nosniff'
    ) + $connection + $ExtraHeaders + @('', '')
    $header = [Text.Encoding]::ASCII.GetBytes(($lines -join "`r`n"))
    $Stream.Write($header, 0, $header.Length)
    if (-not $HeadOnly -and $Body.Length -gt 0) {
        # 64KBを超える本体を一度に書くと、並列に読まれたときに65,280バイトで接続が切れることがある（2026-10-09に実測）。分けて書く。
        for ($offset = 0; $offset -lt $Body.Length; $offset += 8192) {
            $Stream.Write($Body, $offset, [Math]::Min(8192, $Body.Length - $offset))
        }
    }
    $Stream.Flush()
}

function Write-TextResponse {
    param(
        [Parameter(Mandatory = $true)] [IO.Stream]$Stream,
        [Parameter(Mandatory = $true)] [int]$StatusCode,
        [Parameter(Mandatory = $true)] [string]$Reason,
        [Parameter(Mandatory = $true)] [string]$Message,
        [switch]$HeadOnly,
        [switch]$KeepAlive,
        [string[]]$ExtraHeaders = @()
    )

    $body = [Text.Encoding]::UTF8.GetBytes($Message)
    Write-HttpResponse -Stream $Stream -StatusCode $StatusCode -Reason $Reason -Body $body `
        -ContentType 'text/plain; charset=utf-8' -HeadOnly:$HeadOnly -KeepAlive:$KeepAlive -ExtraHeaders $ExtraHeaders
}

function Handle-Request {
    param(
        [Parameter(Mandatory = $true)] [Net.Sockets.TcpClient]$Client,
        # 待機リストで読み切った要求ヘッダー。-Onceでは空で、ここで読む。
        [string]$Header
    )

    $stream = $Client.GetStream()
    if ($Header) {
        $headerLines = $Header -split "`r?`n"
        $requestLine = $headerLines[0]
        $fieldLines = @($headerLines | Select-Object -Skip 1 | Where-Object { $_.Length -gt 0 })
    }
    else {
        $stream.ReadTimeout = 5000
        $reader = New-Object IO.StreamReader($stream, [Text.Encoding]::ASCII, $false, 1024, $true)
        $requestLine = $reader.ReadLine()
        $fieldLines = @()
        if (-not [string]::IsNullOrWhiteSpace($requestLine) -and $requestLine.Length -le 8192) {
            $headerSize = $requestLine.Length
            while ($true) {
                $line = $reader.ReadLine()
                if ($null -eq $line -or $line.Length -eq 0) { break }
                $fieldLines += $line
                $headerSize += $line.Length
                if ($headerSize -gt 32768) {
                    Write-TextResponse -Stream $stream -StatusCode 431 -Reason 'Request Header Fields Too Large' -Message 'Headers too large.'
                    return $false
                }
            }
        }
    }
    if ([string]::IsNullOrWhiteSpace($requestLine) -or $requestLine.Length -gt 8192) {
        Write-TextResponse -Stream $stream -StatusCode 400 -Reason 'Bad Request' -Message 'Bad request.'
        return $false
    }

    $parts = $requestLine.Split(' ')
    if ($parts.Length -ne 3) {
        Write-TextResponse -Stream $stream -StatusCode 400 -Reason 'Bad Request' -Message 'Bad request.'
        return $false
    }

    $method = $parts[0].ToUpperInvariant()
    $headOnly = $method -eq 'HEAD'
    if ($method -ne 'GET' -and -not $headOnly) {
        Write-TextResponse -Stream $stream -StatusCode 405 -Reason 'Method Not Allowed' -Message 'Only GET and HEAD are supported.' `
            -ExtraHeaders @('Allow: GET, HEAD')
        return $false
    }

    # 本体の付いた要求は読み残しが次の要求と混ざるので、応答後に閉じる。
    $keepAlive = -not $Once -and $parts[2] -eq 'HTTP/1.1' -and -not ($fieldLines | Where-Object {
            $_ -match '^\s*Connection\s*:.*\bclose\b' -or $_ -match '^\s*Transfer-Encoding\s*:' -or ($_ -match '^\s*Content-Length\s*:' -and $_ -notmatch '^\s*Content-Length\s*:\s*0+\s*$')
        })

    try {
        $requestPath = $parts[1].Split('?')[0]
        $decodedPath = [Uri]::UnescapeDataString($requestPath)
    }
    catch {
        Write-TextResponse -Stream $stream -StatusCode 400 -Reason 'Bad Request' -Message 'Invalid URL.' -HeadOnly:$headOnly -KeepAlive:$keepAlive
        return $keepAlive
    }

    if ($decodedPath.IndexOf([char]0) -ge 0 -or $decodedPath.Contains(':')) {
        Write-TextResponse -Stream $stream -StatusCode 400 -Reason 'Bad Request' -Message 'Invalid path.' -HeadOnly:$headOnly -KeepAlive:$keepAlive
        return $keepAlive
    }

    $relativePath = $decodedPath.TrimStart('/').Replace('/', [IO.Path]::DirectorySeparatorChar)
    try {
        $candidate = [IO.Path]::GetFullPath((Join-Path $root $relativePath))
    }
    catch {
        Write-TextResponse -Stream $stream -StatusCode 400 -Reason 'Bad Request' -Message 'Invalid path.' -HeadOnly:$headOnly -KeepAlive:$keepAlive
        return $keepAlive
    }

    if ($candidate -ne $root -and -not $candidate.StartsWith($rootPrefix, [StringComparison]::OrdinalIgnoreCase)) {
        Write-TextResponse -Stream $stream -StatusCode 403 -Reason 'Forbidden' -Message 'Access denied.' -HeadOnly:$headOnly -KeepAlive:$keepAlive
        return $keepAlive
    }

    if (Test-Path -LiteralPath $candidate -PathType Container) {
        $candidate = Join-Path $candidate 'index.html'
    }
    if (-not (Test-Path -LiteralPath $candidate -PathType Leaf)) {
        Write-TextResponse -Stream $stream -StatusCode 404 -Reason 'Not Found' -Message 'Not found.' -HeadOnly:$headOnly -KeepAlive:$keepAlive
        return $keepAlive
    }

    $extension = [IO.Path]::GetExtension($candidate).ToLowerInvariant()
    if (-not $mimeTypes.ContainsKey($extension)) {
        Write-TextResponse -Stream $stream -StatusCode 415 -Reason 'Unsupported Media Type' -Message 'This file type is not served.' -HeadOnly:$headOnly -KeepAlive:$keepAlive
        return $keepAlive
    }

    $body = [IO.File]::ReadAllBytes($candidate)
    Write-HttpResponse -Stream $stream -StatusCode 200 -Reason 'OK' -Body $body `
        -ContentType $mimeTypes[$extension] -HeadOnly:$headOnly -KeepAlive:$keepAlive
    return $keepAlive
}

$waitingClients = New-Object Collections.ArrayList
try {
    try {
        $listener.Start()
    }
    catch [Net.Sockets.SocketException] {
        $socketFailure = $_.Exception.GetBaseException()
        if ($socketFailure.SocketErrorCode -eq [Net.Sockets.SocketError]::AddressAlreadyInUse) {
            Write-Host "FS_PORT_IN_USE $Port"
            Write-Host "ポート $Port は、すでに別のアプリで使われています。"
            Write-Host '起動済みのfuzzy-stock-systemの黒い画面を閉じるか、local-settings.txt でポートを変えてから、もう一度お試しください。'
            exit 2
        }
        Write-Host "FS_SERVER_START_FAILED $($socketFailure.NativeErrorCode) $($socketFailure.SocketErrorCode)"
        Write-Host 'ローカル配信を開始できませんでした。'
        Write-Host "エラー番号: $($socketFailure.NativeErrorCode)"
        Write-Host $socketFailure.Message
        if ($socketFailure.SocketErrorCode -eq [Net.Sockets.SocketError]::AccessDenied) {
            Write-Host 'local-settings.txt でポートを変えると直る場合があります。変更しても起動しない場合は、端末の管理担当者へ確認してください。'
        }
        else {
            Write-Host 'この画面の内容を控え、端末の管理担当者へ確認してください。'
        }
        exit 5
    }

    $actualPort = ([Net.IPEndPoint]$listener.LocalEndpoint).Port
    $url = "http://127.0.0.1:$actualPort/"
    Write-Host "FS_SERVER_READY $url"
    Write-Host 'fuzzy-stock-system（この端末のブラウザーに保存）を起動しました。'
    Write-Host "使用ポート: $actualPort（設定ファイル: local-settings.txt）"
    Write-Host "ブラウザーが開かない場合は、次のURLを開いてください: $url"
    Write-Host 'この黒い画面を閉じると配信を終了します。記録は同じアドレス・ブラウザー・プロファイルで再表示できます。復元用バックアップは、画面から保存したファイルを各自で保管してください。'

    if (-not $NoBrowser) {
        try {
            Start-Process $url
        }
        catch {
            Write-Host 'ブラウザーを自動で開けませんでした。上に表示されたURLを開いてください。'
        }
    }

    do {
        if ($Once) {
            $client = $listener.AcceptTcpClient()
        }
        else {
            # ブラウザーの先行接続は要求を送らないことがある。ヘッダーが揃うまで
            # 保留し、別の接続のCSSや起動moduleの配信を止めない。
            # 応答後も接続を保持して再利用させる。Windows上のChromiumは新しい接続を張るときに
            # まれにOSエラー10055で失敗するため、接続の数そのものを減らす（BOOT_NOBUF_ROOT_CAUSE_20261211.md）。
            $maxWaiting = 64
            if ($waitingClients.Count -eq 0) {
                [void]$waitingClients.Add(@{ Client = $listener.AcceptTcpClient(); IdleSince = [DateTime]::UtcNow; HeaderSince = $null; Seen = 0; Reused = $false })
            }
            while ($listener.Pending()) {
                if ($waitingClients.Count -ge $maxWaiting) {
                    $evicted = $false
                    for ($j = 0; $j -lt $waitingClients.Count; $j++) {
                        $candidate = $waitingClients[$j]
                        $evict = $false
                        try {
                            if ($candidate.Reused -and $null -eq $candidate.HeaderSince -and $candidate.Client.Client.Available -eq 0) { $evict = $true }
                        }
                        catch { $evict = $true }
                        if ($evict) {
                            $candidate.Client.Close()
                            $waitingClients.RemoveAt($j)
                            $evicted = $true
                            break
                        }
                    }
                    # 要求が届いている接続や受付直後の接続は保護し、空きができるまで新規受付を保留する。
                    if (-not $evicted) { break }
                }
                $accepted = $listener.AcceptTcpClient()
                [void]$waitingClients.Add(@{ Client = $accepted; IdleSince = [DateTime]::UtcNow; HeaderSince = $null; Seen = 0; Reused = $false })
            }
            $client = $null
            $header = $null
            # 古い接続から見る。要求の揃った接続は期限を過ぎていても応答し、閉じるのは
            # 未使用のまま5秒過ぎた接続と、ヘッダーの受信開始から5秒過ぎた接続だけにする。
            $i = 0
            while ($i -lt $waitingClients.Count) {
                $entry = $waitingClients[$i]
                $socket = $entry.Client.Client
                $drop = $false
                try {
                    $now = [DateTime]::UtcNow
                    $readable = $socket.Poll(0, [Net.Sockets.SelectMode]::SelectRead)
                    $available = $socket.Available
                    $closed = $readable -and $available -eq 0
                    $idleExpired = ($now - $entry.IdleSince).TotalSeconds -ge 5
                    if ($closed -or ($available -eq 0 -and $idleExpired)) { $drop = $true }
                    elseif ($available -gt 0) {
                        if ($null -eq $entry.HeaderSince) { $entry.HeaderSince = $now }
                        if ($null -eq $client) {
                            $buffer = New-Object byte[] ([Math]::Min($available, 32769))
                            $count = $socket.Receive($buffer, 0, $buffer.Length, [Net.Sockets.SocketFlags]::Peek)
                            $peeked = [Text.Encoding]::ASCII.GetString($buffer, 0, $count)
                            $ends = @(@($peeked.IndexOf("`r`n`r`n"), 4), @($peeked.IndexOf("`n`n"), 2)) | Where-Object { $_[0] -ge 0 } |
                                ForEach-Object { $_[0] + $_[1] } | Sort-Object
                            if ($ends) {
                                # 保持した接続では次の要求が続けて届くので、このヘッダーの分だけを読み取る。
                                $length = @($ends)[0]
                                $read = 0
                                while ($read -lt $length) {
                                    $received = $socket.Receive($buffer, $read, $length - $read, [Net.Sockets.SocketFlags]::None)
                                    if ($received -le 0) { throw 'connection closed while reading the header' }
                                    $read += $received
                                }
                                $header = [Text.Encoding]::ASCII.GetString($buffer, 0, $length)
                                $client = $entry.Client
                                $waitingClients.RemoveAt($i)
                                continue
                            }
                            $entry.Seen = $available
                            if ($count -ge 32769) {
                                Write-TextResponse -Stream $entry.Client.GetStream() -StatusCode 431 -Reason 'Request Header Fields Too Large' -Message 'Headers too large.'
                                $drop = $true
                            }
                            elseif (($now - $entry.HeaderSince).TotalSeconds -ge 5) { $drop = $true }
                        }
                    }
                }
                catch { $drop = $true }
                if ($drop) {
                    $entry.Client.Close()
                    $waitingClients.RemoveAt($i)
                    continue
                }
                $i++
            }
            if ($null -eq $client) {
                # 新しい接続か、データの届いた接続まで待つ。ヘッダーが途中の接続は読み残しで
                # 常に読み取り可能と出るので選択から外し、短い間隔で見直す。
                $watch = New-Object Collections.ArrayList
                $canAccept = $waitingClients.Count -lt $maxWaiting
                $partial = $false
                foreach ($entry in $waitingClients) {
                    try {
                        $avail = $entry.Client.Client.Available
                        if (-not $canAccept -and $entry.Reused -and $null -eq $entry.HeaderSince -and $avail -eq 0) { $canAccept = $true }
                        if ($entry.Seen -gt 0 -and $avail -eq $entry.Seen) { $partial = $true }
                        else { [void]$watch.Add($entry.Client.Client) }
                    }
                    catch { $partial = $true }
                }
                if ($canAccept) { [void]$watch.Add($listener.Server) }
                if ($watch.Count -eq 0) {
                    Start-Sleep -Milliseconds 10
                    continue
                }
                try { [Net.Sockets.Socket]::Select($watch, $null, $null, $(if ($partial) { 10000 } else { 250000 })) }
                catch { Start-Sleep -Milliseconds 10 }
                continue
            }
        }
        $keepAlive = $false
        try {
            $keepAlive = Handle-Request -Client $client -Header $header
        }
        catch {
            $keepAlive = $false
            try {
                Write-TextResponse -Stream $client.GetStream() -StatusCode 500 -Reason 'Internal Server Error' -Message 'Server error.'
            }
            catch { }
        }
        finally {
            if ($keepAlive -eq $true) { [void]$waitingClients.Add(@{ Client = $client; IdleSince = [DateTime]::UtcNow; HeaderSince = $null; Seen = 0; Reused = $true }) }
            else { $client.Close() }
        }
    } while (-not $Once)
}
finally {
    foreach ($entry in $waitingClients) { $entry.Client.Close() }
    $listener.Stop()
}
