; The setup program for Windows (Inno Setup 6). Built by installer/build.mjs, which gives Version and Stage.
; It installs for the current user only, so Windows never asks for an administrator.
; The person's work is not in here: projects and library are in %USERPROFILE%\PromptVideoEditor, settings in
; %LOCALAPPDATA%\PromptVideoEditor. Updating never touches either, and removing the editor leaves them where they are.
#ifndef Version
  #error Run installer/build.mjs instead
#endif
#define Name "PromptVideoEditor"

[Setup]
AppId={{6B1E5C0B-7A0D-4C57-9C39-52F0B6E3A9D4}
AppName={#Name}
AppVersion={#Version}
AppPublisher=Fardin Rahaman
WizardStyle=modern
PrivilegesRequired=lowest
DefaultDirName={localappdata}\Programs\{#Name}
DisableProgramGroupPage=yes
DisableDirPage=auto
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.17763
Compression=lzma2/max
SolidCompression=yes
LZMANumBlockThreads=4
SetupIconFile={#Stage}\icon.ico
UninstallDisplayIcon={app}\PromptVideoEditor.exe
UninstallDisplayName={#Name}
InfoBeforeFile={#Stage}\licenses\READ ME.txt
CloseApplications=yes
RestartApplications=no

[Tasks]
Name: desktopicon; Description: "Put an icon on the desktop"; Flags: unchecked

[InstallDelete]
; An update replaces the whole program, so nothing of an old version stays behind. Only the program's own folders.
Type: filesandordirs; Name: "{app}\app"
Type: filesandordirs; Name: "{app}\bin"
Type: filesandordirs; Name: "{app}\runtime"
Type: filesandordirs; Name: "{app}\licenses"

[Files]
Source: "{#Stage}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\{#Name}"; Filename: "{app}\PromptVideoEditor.exe"; WorkingDir: "{app}"
Name: "{autodesktop}\{#Name}"; Filename: "{app}\PromptVideoEditor.exe"; WorkingDir: "{app}"; Tasks: desktopicon

[Run]
Filename: "{app}\PromptVideoEditor.exe"; Description: "Start {#Name}"; Flags: nowait postinstall skipifsilent

[UninstallRun]
Filename: "{app}\PromptVideoEditor.exe"; Parameters: "--quit"; Flags: runhidden waituntilterminated; RunOnceId: "Quit"

[UninstallDelete]
; What the editor fetched or made for itself and can make again. Settings, projects and the library stay.
Type: filesandordirs; Name: "{app}\app"
Type: filesandordirs; Name: "{localappdata}\{#Name}\cache"
Type: filesandordirs; Name: "{localappdata}\{#Name}\browser"
Type: filesandordirs; Name: "{localappdata}\{#Name}\venv"
Type: files; Name: "{localappdata}\{#Name}\editor.log*"
Type: files; Name: "{localappdata}\{#Name}\running.json"

[Code]
// Files in use cannot be replaced: stop a running editor first. It saves everything on the way out.
function PrepareToInstall(var NeedsRestart: Boolean): String;
var Code: Integer;
begin
  if FileExists(ExpandConstant('{app}\PromptVideoEditor.exe')) then
    Exec(ExpandConstant('{app}\PromptVideoEditor.exe'), '--quit', '', SW_HIDE, ewWaitUntilTerminated, Code);
  Result := '';
end;

procedure CurUninstallStepChanged(Step: TUninstallStep);
begin
  if (Step = usPostUninstall) and not UninstallSilent then
    MsgBox('The editor is removed. Your projects are still here:' + #13#10 + GetEnv('USERPROFILE') + '\PromptVideoEditor' + #13#10#13#10 + 'Your settings, with any keys you saved, are in:' + #13#10 + ExpandConstant('{localappdata}\PromptVideoEditor') + #13#10#13#10 + 'Delete those folders yourself if you do not want them any more.', mbInformation, MB_OK);
end;
