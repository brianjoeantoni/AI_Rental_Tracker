$ErrorActionPreference = 'Stop'
$taskName = 'AI Rental Tracker Collector'
$task = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if ($task) {
    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
    Write-Host "Removed '$taskName'. The SQLite database was kept."
} else {
    Write-Host "'$taskName' is not installed."
}
