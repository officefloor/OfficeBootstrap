package net.officefloor.bootstrap;

import java.time.Duration;
import java.util.Locale;

/**
 * <p>
 * The full name of the person running this program, as their computer knows
 * it, so OfficeAssistant can say who asked for each change.
 * <p>
 * It is given only to OfficeAssistant's container, on this computer, and is
 * removed from any message for the person's AI.
 */
public final class FullName {

	/**
	 * Longest to wait for the system to give the name.
	 */
	private static final Duration TIMEOUT = Duration.ofSeconds(10);

	/**
	 * Longest name kept.
	 */
	private static final int MAX_LENGTH = 100;

	/**
	 * Obtains the person's full name.
	 *
	 * @param commands {@link CommandRunner}.
	 * @param osName   Name of the system, as <code>os.name</code>.
	 * @param login    Person's login on the computer.
	 * @return Full name, or the login when the system gives no name.
	 */
	public static String read(CommandRunner commands, String osName, String login) {
		String os = osName.toLowerCase(Locale.ROOT);
		String name;
		if (os.contains("win")) {
			name = output(commands.run(TIMEOUT, "powershell", "-NoProfile", "-NonInteractive", "-Command",
					"([adsi]\"WinNT://$env:USERDOMAIN/$env:USERNAME,user\").FullName"));
		} else if (os.contains("mac")) {
			name = output(commands.run(TIMEOUT, "id", "-F"));
		} else {
			name = fromPasswd(output(commands.run(TIMEOUT, "getent", "passwd", login)));
		}
		return clean(name, login);
	}

	/**
	 * Obtains the name from a line of <code>/etc/passwd</code>: the first part of
	 * its fifth field, as further parts hold such as a room or telephone.
	 *
	 * @param line Line, or <code>null</code>.
	 * @return Name, or <code>null</code>.
	 */
	static String fromPasswd(String line) {
		if (line == null) {
			return null;
		}
		String[] fields = line.split(":", -1);
		if (fields.length < 5) {
			return null;
		}
		return fields[4].split(",", -1)[0];
	}

	/**
	 * Keeps a name that is plain text, else the login.
	 *
	 * @param name  Name, or <code>null</code>.
	 * @param login Login.
	 * @return Name to use.
	 */
	static String clean(String name, String login) {
		if (name == null) {
			return login;
		}
		String trimmed = name.strip();
		if (trimmed.isEmpty() || (trimmed.length() > MAX_LENGTH)
				|| trimmed.chars().anyMatch((character) -> Character.isISOControl(character))) {
			return login;
		}
		return trimmed;
	}

	private static String output(CommandRunner.Result result) {
		if (!result.isSuccess()) {
			return null;
		}
		// The first line, as Windows ends lines with a carriage return too
		return result.output().strip().split("\\R", 2)[0];
	}

	/**
	 * All access via static methods.
	 */
	private FullName() {
	}

}
