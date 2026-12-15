# Node/Python 없이 이 컴퓨터에서 바로 열어 보는 간단한 정적 파일 서버.
# ES 모듈은 파일을 더블클릭(file://)해서는 열리지 않으므로 이 스크립트로 띄운 뒤 접속하세요.
#   사용법: powershell -ExecutionPolicy Bypass -File .\serve.ps1 [포트]
#   그다음 브라우저에서 http://localhost:8700 접속
#   (다른 앱의 테스트 서버(8000번)와 겹치지 않도록 골든벨은 8700번을 기본으로 쓴다)
#
# 학생 기기(휴대폰/태블릿)에서도 들어오게 하려면 Vercel 같은 곳에 배포한 주소를 쓰세요.
# (README.md 의 "배포하기" 참고)

param(
    [int]$Port = 8700
)

$root = [System.IO.Path]::GetFullPath($PSScriptRoot)
$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://localhost:$Port/")
$listener.Start()

$mime = @{
    ".html"  = "text/html; charset=utf-8"
    ".css"   = "text/css; charset=utf-8"
    ".js"    = "application/javascript; charset=utf-8"
    ".mjs"   = "application/javascript; charset=utf-8"
    ".json"  = "application/json; charset=utf-8"
    ".txt"   = "text/plain; charset=utf-8"
    ".md"    = "text/plain; charset=utf-8"
    ".png"   = "image/png"
    ".jpg"   = "image/jpeg"
    ".svg"   = "image/svg+xml"
    ".ico"   = "image/x-icon"
    ".woff2" = "font/woff2"
    ".bcmap" = "application/octet-stream"
}

Write-Host "도전! 골든벨: http://localhost:$Port  (끝내려면 Ctrl+C)"

try {
    while ($listener.IsListening) {
        $context = $listener.GetContext()
        $request = $context.Request
        $response = $context.Response
        try {
            $path = [System.Uri]::UnescapeDataString($request.Url.AbsolutePath)
            if ($path -eq "/") { $path = "/index.html" }
            $filePath = [System.IO.Path]::GetFullPath((Join-Path $root ($path.TrimStart("/") -replace "/", "\")))
            # 확장자 없는 주소(/play)도 .html로 찾아 준다 (Vercel cleanUrls와 같은 동작)
            if (-not (Test-Path $filePath -PathType Leaf) -and (Test-Path "$filePath.html" -PathType Leaf)) { $filePath = "$filePath.html" }

            if ($filePath.StartsWith($root, [StringComparison]::OrdinalIgnoreCase) -and (Test-Path $filePath -PathType Leaf)) {
                $ext = [System.IO.Path]::GetExtension($filePath).ToLower()
                $contentType = $mime[$ext]
                if (-not $contentType) { $contentType = "application/octet-stream" }
                $bytes = [System.IO.File]::ReadAllBytes($filePath)
                $response.ContentType = $contentType
                $response.Headers.Add("Cache-Control", "no-cache")
                $response.ContentLength64 = $bytes.Length
                $response.OutputStream.Write($bytes, 0, $bytes.Length)
            } else {
                $response.StatusCode = 404
                $notFound = [System.Text.Encoding]::UTF8.GetBytes("404 Not Found: $path")
                $response.OutputStream.Write($notFound, 0, $notFound.Length)
            }
        } catch {
            # 브라우저가 요청 도중 연결을 끊는 등의 오류로 서버가 멈추지 않게 한다
        } finally {
            try { $response.OutputStream.Close() } catch {}
        }
    }
} finally {
    $listener.Stop()
}
