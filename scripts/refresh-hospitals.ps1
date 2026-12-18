# Refreshes the hospital waiting-time data from this computer and pushes it to GitHub.
#
# NHS England's firewall answers GitHub's servers with a bot check, so this one import cannot
# run in the GitHub schedule. Instead a Windows scheduled task runs this script every Friday in
# its own copy of the repository, so it never touches the copy you work in.
#
# Set it up once, from your working copy:
#   powershell -ExecutionPolicy Bypass -File scripts\refresh-hospitals.ps1 -Install
# That makes the copy (next to this repository, called rally-hospitals), installs its packages
# and adds the task "Rally hospital data". Its log is refresh-hospitals.log in that copy.
# To remove it: Unregister-ScheduledTask -TaskName 'Rally hospital data'
param(
  [switch]$Install,
  [string]$Target = (Join-Path (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) 'rally-hospitals')
)
$ErrorActionPreference = 'Continue'
$TaskName = 'Rally hospital data'
$Marker = '.git\rally-hospitals-copy' # only a copy made by -Install is ever reset

function Invoke-Native([string]$what, [scriptblock]$command) {
  Write-Log "> $what"
  & $command 2>&1 | ForEach-Object {
    $text = if ($_ -is [System.Management.Automation.ErrorRecord]) { $_.Exception.Message } else { "$_" }
    if ($text.Trim()) { Write-Log "  $text" }
  }
  return $LASTEXITCODE
}
function Write-Log([string]$line) {
  $stamped = "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $line"
  Write-Host $stamped # not Write-Output, which would mix into what Invoke-Native returns
  if ($script:LogFile) { Add-Content -Path $script:LogFile -Value $stamped -Encoding utf8 }
}

if ($Install) {
  $source = Split-Path -Parent $PSScriptRoot
  if (-not (Test-Path $Target)) {
    $url = (git -C $source remote get-url origin)
    if ((Invoke-Native "clone $url" { git clone --quiet $url $Target }) -ne 0) { exit 1 }
  } elseif (Test-Path (Join-Path $Target $Marker)) {
    Invoke-Native 'bring the copy up to date' { git -C $Target fetch --quiet origin main; git -C $Target reset --hard --quiet origin/main } | Out-Null
  }
  New-Item -ItemType File -Force -Path (Join-Path $Target $Marker) | Out-Null
  # Commit under the same name as this working copy. The scheduled task cannot see settings that
  # only exist inside other programs, so store them in the copy itself.
  foreach ($key in 'user.name', 'user.email') {
    $value = git -C $source config $key
    if (-not $value) { $value = @{ 'user.name' = 'rally-data-bot'; 'user.email' = '41898282+github-actions[bot]@users.noreply.github.com' }[$key] }
    git -C $Target config $key "$value"
  }
  Push-Location $Target
  if ((Invoke-Native 'install packages' { npm ci --no-audit --no-fund --loglevel=error }) -ne 0) { Pop-Location; exit 1 }
  (Get-FileHash package-lock.json).Hash | Set-Content -Path '.git\rally-hospitals-lock' -Encoding ascii
  Pop-Location

  $script = Join-Path $Target 'scripts\refresh-hospitals.ps1'
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$script`""
  # NHS England publishes on the second Thursday of the month; checking every Friday finds it the next day.
  $trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Friday -At '10:00'
  # If the computer was off at 10:00, run when it is next on.
  $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -RunOnlyIfNetworkAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 30)
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Force `
    -Description 'Fetches NHS England hospital waiting times for the Rally site and pushes them to GitHub. Set up by scripts\refresh-hospitals.ps1 -Install.' | Out-Null
  Write-Log "Task '$TaskName' runs every Friday at 10:00 from $Target"
  exit 0
}

$repo = Split-Path -Parent $PSScriptRoot
Set-Location $repo
$script:LogFile = Join-Path $repo 'refresh-hospitals.log'
if (-not (Test-Path $Marker)) {
  Write-Log "Refusing to run: $repo is not the copy made by -Install, and this script resets its copy to GitHub's."
  exit 1
}
Write-Log '=== Hospital data refresh'

# Start from exactly what is on GitHub.
if ((Invoke-Native 'fetch' { git fetch --quiet origin main }) -ne 0) { exit 1 }
Invoke-Native 'reset to GitHub' { git reset --hard --quiet origin/main } | Out-Null

# Reinstall packages only when the lock file has changed.
$lockHash = (Get-FileHash package-lock.json).Hash
$lastHash = if (Test-Path '.git\rally-hospitals-lock') { (Get-Content '.git\rally-hospitals-lock' -Raw).Trim() } else { '' }
if ($lockHash -ne $lastHash) {
  if ((Invoke-Native 'install packages' { npm ci --no-audit --no-fund --loglevel=error }) -ne 0) { exit 1 }
  $lockHash | Set-Content -Path '.git\rally-hospitals-lock' -Encoding ascii
}

# A failed import still records the failure in data/source-meta.json, which is committed too.
$importExit = Invoke-Native 'import hospitals' { npm run --silent import:hospitals }

git add data
git diff --cached --quiet
if ($LASTEXITCODE -eq 0) {
  Write-Log 'Nothing changed.'
  exit $importExit
}
$stamp = (Get-Date).ToUniversalTime().ToString("yyyy-MM-dd'T'HH:mm'Z'")
if ((Invoke-Native 'commit' { git commit --quiet -m "data: hospitals refresh $stamp (from the owner's computer)" }) -ne 0) {
  Write-Log 'Could not commit, so nothing was pushed.'
  exit 1
}

# The GitHub schedule pushes too, so pull its commits in and try again if the push is refused.
for ($try = 1; $try -le 3; $try++) {
  if ((Invoke-Native "push (try $try)" { git push --quiet origin HEAD:main }) -eq 0) {
    Write-Log 'Pushed.'
    exit $importExit
  }
  Start-Sleep -Seconds (10 * $try)
  if ((Invoke-Native 'pull' { git pull --rebase --quiet origin main }) -ne 0) {
    Invoke-Native 'abandon rebase' { git rebase --abort } | Out-Null
  }
}
Write-Log 'Could not push. The next run will try again from scratch.'
exit 1
