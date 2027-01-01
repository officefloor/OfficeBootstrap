# Runs the whole setup on a real Windows computer, with the real Docker and xpra,
# as a person starting from one scenario. Run by .github/workflows/windows-setup.yml.
#
#   ./e2e/windows/setup.ps1 -Scenario <name> -Program <exe> -Key <private.pem>
#
# It installs and removes Docker, WSL and xpra, so only for a throwaway computer.
#
#   no-docker            Needs a restart, then carries on after it to Office Assistant running
#   no-wsl               WSL is missing, so is added
#   docker-for-everyone  Docker was installed for everyone: used, then damaged and left alone
#   not-administrator    The person's account is not an administrator
#   stops                Virtualisation is off, then Windows' permission is not given

param(
	[Parameter(Mandatory)][ValidateSet('no-docker', 'no-wsl', 'docker-for-everyone', 'not-administrator', 'stops')][string]$Scenario,
	[Parameter(Mandatory)][string]$Program,
	[Parameter(Mandatory)][string]$Key,
	[string]$Configuration = "$PSScriptRoot/../../site/configuration.json"
)
$ErrorActionPreference = 'Stop'
if (-not $env:GITHUB_ACTIONS) { throw 'Only for a throwaway computer, as it removes Docker and WSL' }

$work = 'C:\windows-setup'
New-Item -ItemType Directory -Force $work | Out-Null
icacls $work /grant '*S-1-1-0:(OI)(CI)F' | Out-Null
Copy-Item $Program "$work\officebootstrap.exe"
$raw = Get-Content $Configuration -Raw
$everyone = 'C:\Program Files\Docker\Docker\resources\bin'
$registered = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\Docker Desktop'
$runOnce = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\RunOnce'
$script:failures = @()

function Check([string]$What, [bool]$Passed) {
	if ($Passed) { "  passed: $What" } else { "  FAILED: $What"; $script:failures += $What }
}

# Writes a configuration signed as the program expects, never leaving the key beside it
function Write-Configuration([string]$Name, [string]$Text) {
	$file = "$work\$Name.json"
	[IO.File]::WriteAllText($file, $Text)
	& openssl pkeyutl -sign -rawin -inkey $Key -in $file -out "$file.bin"
	if ($LASTEXITCODE -ne 0) { throw "$Name was not signed" }
	[IO.File]::WriteAllText("$file.sig", [Convert]::ToBase64String([IO.File]::ReadAllBytes("$file.bin")))
	Remove-Item "$file.bin"
}

# The configuration, with what the check before Docker sees of this computer replaced
function Get-Seeing([string]$Seen) {
	$text = $raw
	foreach ($check in '$ErrorActionPreference = ''Stop''; $version =', '$ErrorActionPreference = ''Stop''; $log =') {
		if (-not $text.Contains($check)) { throw 'The check before Docker is not in the configuration' }
		$text = $text.Replace($check, "$Seen $check")
	}
	$text
}

# Runs the program with the answers typed, as the administrator or the person given
function Invoke-Program([string]$Name, [string[]]$Answers, [pscredential]$Person) {
	[IO.File]::WriteAllText("$work\answers.txt", ($Answers -join "`r`n") + "`r`n")
	Remove-Item "$work\status.txt", "$work\said.txt" -ErrorAction SilentlyContinue
	# The status is written after naming the file, as 0> would be read as redirecting
	@('@echo off', "cd /d $work",
		"officebootstrap.exe --console --config $Name.json < answers.txt > said.txt 2>&1",
		'>status.txt echo %ERRORLEVEL%') | Set-Content -Encoding ascii "$work\go.cmd"
	if ($Person) {
		Start-Process cmd.exe -ArgumentList "/c $work\go.cmd" -Credential $Person -LoadUserProfile -UseNewEnvironment -WorkingDirectory $work
	} else {
		Start-Process cmd.exe -ArgumentList "/c $work\go.cmd"
	}
	$until = (Get-Date).AddMinutes(20)
	while (-not (Test-Path "$work\status.txt") -and (Get-Date) -lt $until) { Start-Sleep 2 }
	Start-Sleep 1
	$script:said = (Get-Content "$work\said.txt" -Raw -ErrorAction SilentlyContinue) ?? ''
	$script:status = if (Test-Path "$work\status.txt") { [int](Get-Content "$work\status.txt") } else { 'still running' }
	Write-Host "----- $Name ($($Person ? $Person.UserName : 'administrator')) ended with $($script:status), saying:"
	Write-Host $script:said
	Write-Host '-----'
}

# Installs what is there before the setup, never waiting forever for it
function Install([string]$File, [string[]]$Arguments) {
	Write-Host "Installing $File"
	$setup = Start-Process $File -ArgumentList $Arguments -PassThru
	$null = $setup.Handle
	if (-not $setup.WaitForExit(300000)) { throw "$File did not end within 5 minutes" }
	if ($setup.ExitCode -ne 0) { throw "$File ended with $($setup.ExitCode)" }
}

function Install-ForEveryone {
	$address = [regex]::Match($raw, 'https://desktop\.docker\.com/win/main/amd64/[^"]+').Value
	curl.exe -sSL --fail --retry 5 --retry-all-errors -o "$work\before.exe" $address
	Install "$work\before.exe" @('install', '--quiet', '--accept-license', '--backend=wsl-2')
}

# An account that is not an administrator
function New-Person {
	$password = ConvertTo-SecureString ('Aa1!' + [guid]::NewGuid().ToString('N')) -AsPlainText -Force
	New-LocalUser -Name person -Password $password | Out-Null
	Add-LocalGroupMember -SID S-1-5-32-545 -Member person
	[pscredential]::new('person', $password)
}

function Test-Running([string]$Docker) {
	Check 'the setup finished' ($script:status -eq 0)
	Check 'it says Office Assistant is ready' ($script:said.Contains('Office Assistant is ready'))
	if ($Docker) {
		$running = (& $Docker ps --format '{{.Names}}') -join ' '
		Check "both containers run, being $running" ($running -match 'officeassistant-ai' -and $running -match 'officeassistant( |$)')
	}
	Check 'its page answers' ((curl.exe -sS -o NUL -w '%{http_code}' http://localhost:7878/) -eq '200')
	Check 'the xpra client runs' ($null -ne (Get-Process | Where-Object ProcessName -match '^xpra'))
}

# As a home computer: GitHub's has Docker for Windows containers
Stop-Service docker -Force -ErrorAction SilentlyContinue
sc.exe delete docker | Out-Null
Get-Command docker -All -ErrorAction SilentlyContinue | ForEach-Object { Remove-Item $_.Source -Force }
$mine = "$env:LOCALAPPDATA\Programs\DockerDesktop\resources\bin\docker.exe"
$whole = @('yes', '1') * 40
Write-Configuration 'published' $raw

switch ($Scenario) {
	'no-docker' {
		# Windows has not yet started what WSL needs, and the person is not ready to restart
		Write-Configuration 'restart' (Get-Seeing 'function Get-Service { };')
		Invoke-Program 'restart' @('yes', '1', 'yes', 'no')
		Check 'it ends waiting for a restart' ($script:status -eq 4)
		Check 'it asks to restart' ($script:said.Contains('Restart now?'))
		Check 'Windows opens it again on signing in' ((Get-ItemProperty $runOnce -ErrorAction SilentlyContinue).OfficeAssistant -eq "`"$work\officebootstrap.exe`"")
		Check 'Docker is not yet installed' (-not (Test-Path $mine))
		Remove-ItemProperty $runOnce -Name OfficeAssistant -ErrorAction SilentlyContinue

		# Opened again after it
		Invoke-Program 'published' $whole
		Check 'it carries on without asking to install Docker again' (-not $script:said.Contains('Install Docker now?'))
		Test-Running $mine
	}
	'no-wsl' {
		wsl.exe --uninstall | Out-Null
		$lxss = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Lxss\MSI'
		Check 'WSL is missing before' (-not (Get-ItemProperty $lxss -ErrorAction SilentlyContinue).Version)
		Invoke-Program 'published' $whole
		Check 'WSL is added' ([bool](Get-ItemProperty $lxss -ErrorAction SilentlyContinue).Version)
		Test-Running $mine
	}
	'docker-for-everyone' {
		Install-ForEveryone
		# As the setup leaves it, so Docker opens no window of its own
		New-Item -ItemType Directory -Force "$env:APPDATA\Docker" | Out-Null
		'{"DisplayedOnboarding":true,"OpenUIOnStartupDisabled":true}' | Set-Content "$env:APPDATA\Docker\settings-store.json"
		Invoke-Program 'published' $whole
		Check 'it does not ask to install Docker' (-not $script:said.Contains('Install Docker now?'))
		Test-Running "$everyone\docker.exe"
		Check 'Docker is not installed again for the person' (-not (Test-Path $mine))

		# Damaged, so it does not start. It may hold someone's work, so is left alone
		& "$everyone\docker.exe" desktop stop
		Start-Sleep 5
		Remove-Item -Recurse -Force $everyone
		Invoke-Program 'published' $whole
		Check 'it stops' ($script:status -eq 1)
		Check 'it says Docker is there but does not start' ($script:said.Contains('for everyone who uses it, but it does not start'))
		Check 'it gives the message for the AI' ($script:said.Contains('Paste the message below into your AI'))
		Check 'Docker for everyone is left as it was' (Test-Path $registered)
		Check 'Docker is not installed beside it' (-not (Test-Path $mine))
	}
	'not-administrator' {
		# xpra is for everyone, so needs an administrator, whose password this person
		# would ask for. Nobody can type it here, so it is there already
		$address = [regex]::Match($raw, 'https://xpra\.org/dists/windows/[^"]+').Value
		curl.exe -sSL --fail --retry 5 --retry-all-errors -o "$work\xpra-setup.exe" $address
		# Named as the setup names it. As xpra.exe it never ended
		Install "$work\xpra-setup.exe" @('/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/SP-')
		Invoke-Program 'published' $whole -Person (New-Person)
		Check 'Docker is installed for that person' (Test-Path 'C:\Users\person\AppData\Local\Programs\DockerDesktop\resources\bin\docker.exe')
		Check 'Docker is not for the administrator' (-not (Test-Path $mine))
		Test-Running
	}
	'stops' {
		Write-Configuration 'off' (Get-Seeing 'function Get-CimInstance { [pscustomobject]@{ HypervisorPresent = $false; VirtualizationFirmwareEnabled = $false } };')
		Invoke-Program 'off' @('yes', '1', 'yes', 'no')
		# Publishing the configuration tests the newest program released, which may be
		# from before the guide, so says only what is wrong
		if ($script:said -match 'Office Assistant 0\.2\.[012]\s') {
			Check 'it stops' ($script:status -eq 1)
			Check 'it says virtualisation is off' ($script:said.Contains('virtualisation is turned off'))
		} else {
			Check 'it stops, as the person said not now' ($script:status -eq 2)
			Check 'it shows how to turn virtualisation on' ($script:said.Contains('called virtualisation') -and $script:said.Contains('On your computer:'))
			Check 'it offers to restart into the settings' ($script:said.Contains('Restart and open the settings?'))
		}
		Check 'nothing is downloaded first' (-not (Test-Path "$HOME\.officeassistant\downloads\download-*.tmp"))

		# Windows does not add WSL, here as it is asked for what it does not know
		Write-Configuration 'not-added' (Get-Seeing 'function Get-ItemProperty { };').Replace('--install --no-distribution', '--not-an-option')
		Invoke-Program 'not-added' @('yes', '1', 'yes')
		Check 'it stops as WSL was not added' ($script:status -eq 1)
		Check 'it gives the reason Windows gave' ($script:said -match 'wsl\.exe --not-an-option ended with' -and $script:said -match 'Output \(last [2-9]')

		# Adding WSL needs permission, which Windows is told to refuse this person
		# without asking, as pressing No does
		Set-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System' -Name ConsentPromptBehaviorUser -Value 0
		Write-Configuration 'refused' (Get-Seeing 'function Get-ItemProperty { };')
		Invoke-Program 'refused' @('yes', '1', 'yes', 'yes') -Person (New-Person)
		Check 'it stops without permission' ($script:status -eq 1)
		Check 'it says Windows was not given permission' ($script:said.Contains('Windows was not given permission'))
		Check 'Docker is not installed' (-not (Test-Path $mine) -and -not (Test-Path 'C:\Users\person\AppData\Local\Programs\DockerDesktop'))
	}
}

if ($script:failures) { "$Scenario failed: $($script:failures -join ', ')"; exit 1 }
"$Scenario passed"
exit 0
