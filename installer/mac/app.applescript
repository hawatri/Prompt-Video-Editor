-- The Mac app: starts the editor, shows it when the Dock icon is clicked, and stops it on Quit. The work is in start.sh.
-- It keeps nothing in script properties: those are saved into the app itself, and that would break its signature.

on starter()
	return quoted form of (POSIX path of (path to me) & "Contents/Resources/start.sh")
end starter

-- the launcher keeps this file while the editor runs
on alive()
	return (do shell script "test -f \"${PVE_DATA:-$HOME/Library/Application Support/PromptVideoEditor}/running.json\" && echo yes || echo no") is "yes"
end alive

on open_editor()
	do shell script starter() & " > /dev/null 2>&1 &"
	repeat 40 times
		if alive() then exit repeat
		delay 0.5
	end repeat
end open_editor

on run
	open_editor()
end run

on reopen
	open_editor()
end reopen

on idle
	-- without it there is nothing left to be the icon of
	if not alive() then quit
	return 5
end idle

on quit
	try
		do shell script starter() & " --quit"
	end try
	continue quit
end quit
