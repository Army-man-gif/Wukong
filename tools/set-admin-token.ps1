# Right-click -> Run with PowerShell (or double-click tools\set-admin-token.cmd)
<#
  Makes a new admin token for community submissions and puts it everywhere it's needed:
    1. Supabase (private.admin_token), through the set_admin_token function in supabase/setup.sql
    2. The GitHub secret SUPABASE_ADMIN_TOKEN, through the GitHub CLI (gh), which it installs
       with winget and signs in to if needed
    3. Your clipboard, so you can paste it into the Admin tab (and your password manager)

  Easiest: download it, right-click it > Run with PowerShell, paste your Supabase service_role key
  when asked (Project Settings > API), and it does the rest. It works on its own, outside the repo.
  Or double-click tools\set-admin-token.cmd, or from a terminal:
    powershell -ExecutionPolicy Bypass -File tools\set-admin-token.ps1 [-ServiceRoleKey "..."]

  It asks for the key unless -ServiceRoleKey or SUPABASE_SERVICE_ROLE_KEY is given.
  The key is only used for this one request and never saved.

  Options:
    -Token "..."      use your own token instead of a random one (24+ characters)
    -SupabaseUrl ...  default: read from js/config.js, or the Wukong project if that isn't there
    -GitHubRepo ...   default: Army-man-gif/Wukong
    -SkipGitHub       don't touch the GitHub secret
    -NoPause          don't wait for Enter at the end (it waits only when run with no arguments)
#>
param(
  [string]$SupabaseUrl,
  [string]$ServiceRoleKey = $env:SUPABASE_SERVICE_ROLE_KEY,
  [string]$Token,
  [string]$GitHubRepo = "Army-man-gif/Wukong",
  [switch]$SkipGitHub,
  [switch]$NoPause
)
$ErrorActionPreference = "Stop"
# Let this run even where scripts are blocked (this window only; nothing is changed for good).
try { Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass -Force -ErrorAction Stop } catch { }
# Double-clicked / Run with PowerShell: keep the window open at the end so you can read it.
$pauseAtEnd = (-not $NoPause) -and ($PSBoundParameters.Count -eq 0)
$repo = Split-Path -Parent $PSScriptRoot
Write-Host "set-admin-token (version 5, 6 Dec 2026)" -ForegroundColor DarkGray

try {

# --- Supabase URL: js/config.js if we're in the repo, else the Wukong project ---
if (-not $SupabaseUrl) {
  $configPath = if ($repo) { Join-Path $repo "js\config.js" } else { "" }
  if ($configPath -and (Test-Path $configPath)) {
    $m = [regex]::Match((Get-Content -Raw -Path $configPath), 'SUPABASE_URL:\s*"([^"]+)"')
    if ($m.Success) { $SupabaseUrl = $m.Groups[1].Value }
  }
  if (-not $SupabaseUrl) { $SupabaseUrl = "https://hscmmjdxenkdfsgbtshj.supabase.co" }
}
$SupabaseUrl = ($SupabaseUrl.TrimEnd("/") -replace "/rest/v1$", "")

# --- token ---
if (-not $Token) {
  $bytes = New-Object byte[] 32
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  $Token = -join ($bytes | ForEach-Object { $_.ToString("x2") })
}
if ($Token.Length -lt 24) { throw "The token must be at least 24 characters." }
$body = @{ new_token = $Token } | ConvertTo-Json

# --- 1. Supabase: ask for the service_role key, and ask again if Supabase rejects it ---
while ($true) {
  if (-not $ServiceRoleKey) {
    $secure = Read-Host "Supabase service_role key (Project Settings > API)" -AsSecureString
    $ServiceRoleKey = "$([Runtime.InteropServices.Marshal]::PtrToStringAuto(
      [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)))".Trim()
    if (-not $ServiceRoleKey) { Write-Host "  Nothing was pasted. Try again." -ForegroundColor Red; continue }
  }

  Write-Host "Saving the token in Supabase ($SupabaseUrl)..."
  $headers = @{ apikey = $ServiceRoleKey; Authorization = "Bearer $ServiceRoleKey" }
  try {
    Invoke-RestMethod -Method Post -Uri "$SupabaseUrl/rest/v1/rpc/set_admin_token" -Headers $headers `
      -ContentType "application/json" -Body $body | Out-Null
    Write-Host "  Saved." -ForegroundColor Green
    break
  } catch {
    $msg = "$($_.ErrorDetails.Message)"
    $status = 0
    try { $status = [int]$_.Exception.Response.StatusCode } catch { }
    if ($msg -match "Invalid API key|invalid JWT|JWSError|No API key" -or $status -eq 401) {
      Write-Host "  Supabase rejected that service_role key: it isn't a valid key for this project." -ForegroundColor Red
      Write-Host "  Copy the service_role (secret) key from Project Settings > API and paste it again."
    } elseif ($msg -match "permission denied|42501" -or $status -eq 403) {
      Write-Host "  Supabase accepted the key but it isn't the service_role key (it looks like the anon/public one)." -ForegroundColor Red
      Write-Host "  Use the service_role (secret) key from Project Settings > API."
    } elseif ($msg -match "set_admin_token|PGRST202" -or $status -eq 404) {
      throw "Supabase doesn't have set_admin_token yet. Run supabase/setup.sql in the SQL Editor once, then try again."
    } else {
      throw "Supabase refused it: $msg $($_.Exception.Message)"
    }
    $ServiceRoleKey = $null
  }
}

# --- 2. GitHub secret ---
function Test-GhSignedIn {
  $out = (& gh auth status 2>&1 | Out-String)
  return ($LASTEXITCODE -eq 0) -and ($out -notmatch "not logged in")
}
if (-not $SkipGitHub) {
 # gh writes to stderr when it's not signed in; with "Stop" Windows PowerShell treats that as a
 # fatal error, so relax it here. Nothing in this section can stop the script: the token is saved.
 $ErrorActionPreference = "Continue"
 try {
  # Install the GitHub CLI if it's missing, and sign in if needed.
  if (-not (Get-Command gh -ErrorAction SilentlyContinue)) {
    if (Get-Command winget -ErrorAction SilentlyContinue) {
      Write-Host "Installing the GitHub CLI (gh)..."
      winget install --id GitHub.cli -e --silent --accept-source-agreements --accept-package-agreements
      # winget doesn't refresh PATH for this window, so add gh's usual folders by hand.
      $env:Path = [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" +
                  [Environment]::GetEnvironmentVariable("Path", "User") + ";" +
                  "$env:ProgramFiles\GitHub CLI;$env:LOCALAPPDATA\Programs\GitHub CLI"
    } else {
      Write-Warning "winget isn't available, so gh can't be installed automatically. Get it from https://cli.github.com"
    }
  }
  if ((Get-Command gh -ErrorAction SilentlyContinue)) {
    if (-not (Test-GhSignedIn)) {
      Write-Host ""
      Write-Host "Sign in to GitHub so the script can update the secret." -ForegroundColor Yellow
      Write-Host "Copy the one-time code it shows, press Enter, and approve it in the browser."
      while ($true) {
        gh auth login --hostname github.com --git-protocol https --web
        if (Test-GhSignedIn) { break }
        Write-Host "  GitHub sign-in didn't finish (the code wasn't approved, or the browser was closed)." -ForegroundColor Red
        $again = Read-Host "  Try signing in to GitHub again? (Y/n)"
        if ($again -match "^n") { throw "GitHub sign-in was skipped" }
      }
    }
  }
  if (Get-Command gh -ErrorAction SilentlyContinue) {
    Write-Host "Updating the GitHub secret SUPABASE_ADMIN_TOKEN..."
    try {
      $Token | gh secret set SUPABASE_ADMIN_TOKEN --repo $GitHubRepo
      if ($LASTEXITCODE -ne 0) { throw "gh secret set failed" }
      Write-Host "  Updated." -ForegroundColor Green
    } catch {
      Write-Warning "Couldn't update the GitHub secret ($_). Set SUPABASE_ADMIN_TOKEN by hand: repo Settings > Secrets and variables > Actions."
    }
  } else {
    Write-Warning "GitHub CLI (gh) couldn't be installed. Update the secret by hand: repo Settings > Secrets and variables > Actions > SUPABASE_ADMIN_TOKEN, and paste the token."
  }
 } catch {
  Write-Warning "Couldn't update the GitHub secret ($($_.Exception.Message)). Set SUPABASE_ADMIN_TOKEN by hand: repo Settings > Secrets and variables > Actions, and paste the token below."
 }
 $ErrorActionPreference = "Stop"
}

# --- 3. Clipboard ---
try { Set-Clipboard -Value $Token; $clip = $true } catch { $clip = $false }
Write-Host ""
Write-Host "New admin token:" -ForegroundColor Yellow
Write-Host $Token
if ($clip) { Write-Host "(Copied to your clipboard.)" }
Write-Host ""
Write-Host "Next: save it in your password manager. On the site, Admin > Forget token, then paste the new one."

} catch {
  Write-Host ""
  Write-Host "Error: $($_.Exception.Message)" -ForegroundColor Red
  if ($pauseAtEnd) { Read-Host "Press Enter to close" | Out-Null }
  exit 1
}
if ($pauseAtEnd) { Write-Host ""; Read-Host "Press Enter to close" | Out-Null }
