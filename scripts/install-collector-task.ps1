$ErrorActionPreference = 'Stop'
$taskName = 'AI Rental Tracker Collector'
$projectRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$collectorPath = Join-Path $projectRoot 'backend\monitor.py'
$pythonPath = (Get-Command python.exe -ErrorAction Stop).Source
$pythonwPath = Join-Path (Split-Path -Parent $pythonPath) 'pythonw.exe'
$executable = if (Test-Path -LiteralPath $pythonwPath) { $pythonwPath } else { $pythonPath }

$action = New-ScheduledTaskAction -Execute $executable -Argument ('"' + $collectorPath + '" collect') -WorkingDirectory $projectRoot
$now = Get-Date
$firstRun = $now.Date.AddHours($now.Hour).AddMinutes(2)
if ($firstRun -le $now) { $firstRun = $firstRun.AddHours(1) }
$trigger = New-ScheduledTaskTrigger -Once -At $firstRun -RepetitionInterval (New-TimeSpan -Hours 1) -RepetitionDuration (New-TimeSpan -Days 3650)
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 5)

Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Description 'Records desktop RTX Clore listings and active prices hourly, and Salad once daily.' -Force | Out-Null
Write-Host "Installed '$taskName'. It runs hourly while this Windows user can run scheduled tasks."
Write-Host "Database: $(Join-Path $projectRoot 'data\monitor.sqlite3')"
