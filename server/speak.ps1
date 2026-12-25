# The voices of Windows. Without a file: lists them. With a JSON file of jobs ({ voice, text, out }): speaks each into a WAV file.
# Text only ever arrives through that file, never on a command line. Keep this file plain ASCII.
param([string]$Jobs)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Speech
$modern = $true
try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  [void][Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType = WindowsRuntime]
  [void][Windows.Media.SpeechSynthesis.SpeechSynthesisStream, Windows.Media.SpeechSynthesis, ContentType = WindowsRuntime]
  $asTask = [WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } | Select-Object -First 1
} catch { $modern = $false }

if (-not $Jobs) {
  $list = @()
  if ($modern) { foreach ($v in [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices) { $list += @{ id = 'one:' + $v.Id; name = $v.DisplayName; lang = $v.Language; gender = "$($v.Gender)" } } }
  $s = New-Object System.Speech.Synthesis.SpeechSynthesizer
  foreach ($v in $s.GetInstalledVoices()) { if ($v.Enabled) { $list += @{ id = 'sapi:' + $v.VoiceInfo.Name; name = $v.VoiceInfo.Name; lang = $v.VoiceInfo.Culture.Name; gender = "$($v.VoiceInfo.Gender)" } } }
  ConvertTo-Json -Compress -InputObject @($list)
  exit 0
}

# Assigned first: in Windows PowerShell a list straight from ConvertFrom-Json would loop once over everything.
$todo = [IO.File]::ReadAllText($Jobs, [Text.Encoding]::UTF8) | ConvertFrom-Json
foreach ($j in $todo) {
  if ($j.voice.StartsWith('one:')) {
    $s = New-Object Windows.Media.SpeechSynthesis.SpeechSynthesizer
    $id = $j.voice.Substring(4)
    $v = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices | Where-Object { $_.Id -eq $id } | Select-Object -First 1
    if (-not $v) { throw 'That voice is no longer installed' }
    $s.Voice = $v
    $task = $asTask.MakeGenericMethod([Windows.Media.SpeechSynthesis.SpeechSynthesisStream]).Invoke($null, @($s.SynthesizeTextToStreamAsync([string]$j.text)))
    [void]$task.Wait(-1)
    $in = [IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($task.Result)
    $out = [IO.File]::Create($j.out)
    try { $in.CopyTo($out) } finally { $out.Dispose(); $in.Dispose() }
  } else {
    $s = New-Object System.Speech.Synthesis.SpeechSynthesizer
    try { $s.SelectVoice($j.voice.Substring(5)); $s.SetOutputToWaveFile($j.out); $s.Speak([string]$j.text) } finally { $s.Dispose() }
  }
}
