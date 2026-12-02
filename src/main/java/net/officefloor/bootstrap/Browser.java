package net.officefloor.bootstrap;

import java.time.Duration;
import java.util.Locale;

/**
 * Opens an address in the person's own default browser.
 */
public final class Browser {

	/**
	 * Longest to wait for the browser to be asked.
	 */
	private static final Duration TIMEOUT = Duration.ofSeconds(30);

	/**
	 * Obtains the command opening the address on the system.
	 *
	 * @param osName Name of the system, as <code>os.name</code>.
	 * @param url    Address to open.
	 * @return Command.
	 */
	public static String[] openCommand(String osName, String url) {
		String os = osName.toLowerCase(Locale.ROOT);
		if (os.contains("win")) {
			return new String[] { "rundll32", "url.dll,FileProtocolHandler", url };
		} else if (os.contains("mac")) {
			return new String[] { "open", url };
		} else {
			return new String[] { "xdg-open", url };
		}
	}

	/**
	 * Opens the address.
	 *
	 * @param commands {@link CommandRunner}.
	 * @param osName   Name of the system, as <code>os.name</code>.
	 * @param url      Address to open.
	 * @return <code>true</code> if the browser was asked to open it.
	 */
	public static boolean open(CommandRunner commands, String osName, String url) {
		return commands.run(TIMEOUT, openCommand(osName, url)).isSuccess();
	}

	/**
	 * All access via static methods.
	 */
	private Browser() {
	}

}
