package net.officefloor.bootstrap;

import java.io.IOException;
import java.io.InputStream;
import java.util.Properties;

/**
 * Version of this program, written in while building.
 */
public final class Version {

	/**
	 * Version shown when it could not be read.
	 */
	public static final String UNKNOWN = "unknown";

	/**
	 * Resource holding the version.
	 */
	private static final String RESOURCE = "version.properties";

	/**
	 * Obtains the version of this program.
	 *
	 * @return Version of this program, or {@link #UNKNOWN}.
	 */
	public static String get() {
		try (InputStream input = Version.class.getResourceAsStream(RESOURCE)) {
			if (input == null) {
				return UNKNOWN;
			}
			Properties properties = new Properties();
			properties.load(input);
			return properties.getProperty("version", UNKNOWN);
		} catch (IOException ex) {
			return UNKNOWN;
		}
	}

	/**
	 * All access via static methods.
	 */
	private Version() {
	}

}
