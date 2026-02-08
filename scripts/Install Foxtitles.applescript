-- Installer wrapper for designers.
-- Builds an app with an icon that runs INSTALL.command from the same folder.

on run
	try
		set mePath to POSIX path of (path to me)
		-- When compiled as an app, `path to me` points at ".../Install Foxtitles.app"
		-- which lives next to INSTALL.command in the release folder.
		set releaseDir to do shell script "dirname " & quoted form of mePath
		set installScript to releaseDir & "/INSTALL.command"

		do shell script "test -f " & quoted form of installScript

		-- Run installer and capture output for debugging.
		do shell script "bash " & quoted form of installScript
		display dialog "Foxtitles installed.\n\nNext steps in After Effects:\n1) Enable: Preferences -> Scripting & Expressions -> Allow Scripts to Write Files and Access Network\n2) Window -> Foxtitles\n3) Click Process" buttons {"OK"} default button "OK"
	on error errText number errNum
		display dialog "Install failed (" & errNum & "):\n\n" & errText buttons {"OK"} default button "OK" with icon stop
	end try
end run

