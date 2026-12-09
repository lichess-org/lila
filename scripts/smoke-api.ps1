[CmdletBinding()]
param(
    [string]$BaseUrl = 'http://localhost:8080',
    [string]$UserName = 'demo001',
    [int]$TimeoutSec = 20
)

$ErrorActionPreference = 'Stop'
$base = $BaseUrl.TrimEnd('/')

if ([string]::IsNullOrWhiteSpace($base)) {
    throw 'BaseUrl must not be empty.'
}
if ([string]::IsNullOrWhiteSpace($UserName)) {
    throw 'UserName must not be empty.'
}

$checks = @(
    @{ Name = 'Tournaments'; Path = '/api/tournament' },
    @{ Name = 'Daily puzzle'; Path = '/api/puzzle/daily' },
    @{ Name = 'Next puzzle'; Path = '/api/puzzle/next' },
    @{ Name = 'User profile'; Path = '/api/user/' + [Uri]::EscapeDataString($UserName) }
)

$failed = 0

foreach ($check in $checks) {
    $url = $base + $check.Path

    try {
        $response = Invoke-WebRequest `
            -Uri $url `
            -UseBasicParsing `
            -Headers @{ Accept = 'application/json' } `
            -TimeoutSec $TimeoutSec

        $status = [int]$response.StatusCode
        if ($status -lt 200 -or $status -ge 300) {
            throw "HTTP $status"
        }

        $content = [string]$response.Content
        if ([string]::IsNullOrWhiteSpace($content)) {
            throw 'Empty response.'
        }

        # API checks should fail if a successful response is not valid JSON.
        $null = $content | ConvertFrom-Json

        $shortResponse = ($content -replace '\s+', ' ').Trim()
        if ($shortResponse.Length -gt 240) {
            $shortResponse = $shortResponse.Substring(0, 240) + '...'
        }

        Write-Host "[OK] $($check.Name) GET $($check.Path) HTTP $status $shortResponse"
    }
    catch {
        $failed++
        Write-Host "[FAIL] $($check.Name) GET $($check.Path) $($_.Exception.Message)"
    }
}

if ($failed -gt 0) {
    Write-Host "$failed check(s) failed."
    exit 1
}

Write-Host 'All API checks passed.'
exit 0
