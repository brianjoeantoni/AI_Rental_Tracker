$ErrorActionPreference = 'Stop'
$taskName = 'AI Rental Tracker Collector'
$projectRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$collectorPath = Join-Path $projectRoot 'backend\monitor.py'
$pythonPath = (Get-Command python.exe -ErrorAction Stop).Source
$pythonwPath = Join-Path (Split-Path -Parent $pythonPath) 'pythonw.exe'
$executable = if (Test-Path -LiteralPath $pythonwPath) { $pythonwPath } else { $pythonPath }

$action = New-ScheduledTaskAction -Execute $executable -Argument ('"' + $collectorPath + '" collect') -WorkingDirectory $projectRoot
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 15) -RepetitionDuration (New-TimeSpan -Days 3650)
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 5)

Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Description 'Records Clore 5070 Ti listings, active order prices, and Salad earnings every 15 minutes.' -Force | Out-Null
Write-Host "Installed '$taskName'. It runs every 15 minutes while this Windows user can run scheduled tasks."
Write-Host "Database: $(Join-Path $projectRoot 'data\monitor.sqlite3')"
