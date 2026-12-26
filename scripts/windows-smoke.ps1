# Exercise the real installer only on disposable GitHub-hosted Windows runners.
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_KIND -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows') {
  throw 'Requires a disposable GitHub-hosted Windows runner.'
}
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
$target = Join-Path $env:RUNNER_TEMP "Inkspace-$version"
$profile = Join-Path $env:RUNNER_TEMP "profile-$version"
if (Test-Path $target) { throw 'Unexpected pre-existing installation.' }

$setup = Start-Process "release/Inkspace-$version-setup.exe" -ArgumentList "/S /D=$target" -PassThru
if (-not $setup.WaitForExit(120000) -or $setup.ExitCode -ne 0) {
  throw "NSIS installation failed or timed out (exit $($setup.ExitCode))."
}
$expected = (Get-FileHash 'release/win-unpacked/resources/app.asar').Hash
if ((Get-FileHash "$target/resources/app.asar").Hash -ne $expected) {
  throw 'The installed ASAR differs from the packaged application.'
}

$editor = Start-Process "$target/Inkspace.exe" -ArgumentList "--user-data-dir=`"$profile`"" -PassThru
$deadline = (Get-Date).AddSeconds(45)
do {
  Start-Sleep -Milliseconds 250
  $editor.Refresh()
  if ($editor.HasExited) { throw "Early exit $($editor.ExitCode)." }
} until ($editor.MainWindowHandle -ne [IntPtr]::Zero -or (Get-Date) -ge $deadline)
if ($editor.MainWindowHandle -eq [IntPtr]::Zero -or -not $editor.CloseMainWindow() -or -not $editor.WaitForExit(30000)) {
  throw 'The installed editor did not show and close its main window.'
}
Write-Host "Installed Inkspace $version, checked its ASAR, opened the main window and closed it."
