package net.officefloor.bootstrap;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;

/**
 * <p>
 * Obtains the configuration: from its address, or from a file given with
 * <code>--config</code> for trying changes locally.
 * <p>
 * A configuration read from its address is followed only if signed by the
 * {@link ConfigurationKey} built into this program. The last one is kept with
 * its signature, and used when the internet is not available.
 */
public final class ConfigurationSource {

	/**
	 * Text of a configuration and where it came from.
	 *
	 * @param json     JSON of the configuration.
	 * @param location Where it came from, for messages.
	 * @param isCached Whether the kept copy, as the address could not be read.
	 */
	public record Loaded(String json, String location, boolean isCached) {
	}

	/**
	 * Reads the text at an address.
	 */
	@FunctionalInterface
	public interface Fetcher {

		/**
		 * Reads the text.
		 *
		 * @param url Address.
		 * @return Text.
		 * @throws IOException If not read.
		 */
		String fetch(String url) throws IOException;
	}

	/**
	 * Creates the {@link Fetcher} over HTTPS, trying again when what went wrong is
	 * likely to pass.
	 *
	 * @return {@link Fetcher}.
	 */
	public static Fetcher https() {
		return https(HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(15))
				.followRedirects(HttpClient.Redirect.NORMAL).build(), Retry.WAITS);
	}

	/**
	 * Creates the {@link Fetcher} over HTTPS.
	 *
	 * @param client {@link HttpClient}.
	 * @param waits  Wait before each further try.
	 * @return {@link Fetcher}.
	 */
	static Fetcher https(HttpClient client, List<Duration> waits) {
		return (url) -> {
			try {
				return Retry.<String, IOException>run(waits, Retry::isPassingConnected, () -> {
					HttpResponse<String> response = client.send(
							HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(30)).GET().build(),
							HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
					if (response.statusCode() != 200) {
						throw new Retry.AnswerException(url, response.statusCode());
					}
					return response.body();
				});
			} catch (InterruptedException ex) {
				Thread.currentThread().interrupt();
				throw new IOException("Stopped reading " + url);
			}
		};
	}

	/**
	 * Loads the configuration.
	 *
	 * @param location Address over HTTPS, or a file.
	 * @param fetcher  {@link Fetcher}.
	 * @param home     Person's home, where the last copy is kept.
	 * @param key      {@link ConfigurationKey} an address must be signed by, or
	 *                 <code>null</code> if this program was built without one.
	 * @return {@link Loaded}.
	 * @throws StepFailure If not available, not signed, or this program must be
	 *                     replaced by the newest.
	 */
	public static Loaded load(String location, Fetcher fetcher, Path home, ConfigurationKey key) throws StepFailure {
		boolean isFile = !location.contains("://");
		if (!isFile && !location.startsWith("https://")) {
			throw new StepFailure(STEP, "Setup instructions are only read over HTTPS: " + location);
		}
		if (key == null) {
			throw new StepFailure(STEP, "This Office Assistant was built without the key that checks its setup "
					+ "instructions, so it can not follow any.");
		}

		// A file, for trying changes locally, is checked as an address is
		Fetcher reader = isFile ? (file) -> Files.readString(Path.of(file), StandardCharsets.UTF_8) : fetcher;
		String shown = isFile ? Path.of(location).toAbsolutePath().toString() : location;
		String json;
		try {
			json = reader.fetch(location);
		} catch (IOException ex) {
			if (isFile) {
				throw new StepFailure(STEP, "Could not read " + location + ": " + ex.getMessage());
			}
			return kept(location, home, key, ex.getMessage() + ". Check this computer is connected to the internet.");
		}

		// Only ever asks for the newest program, so needs no signature
		if (ConfigurationKey.isUpgrade(json)) {
			throw new StepFailure(STEP, "This Office Assistant has been replaced. Download the newest Office Assistant from "
					+ ConfigurationKey.DOWNLOAD + ", then run it.");
		}

		// Followed only if signed by this program's key
		String signature;
		try {
			signature = reader.fetch(location + ConfigurationKey.SIGNATURE_SUFFIX);
		} catch (IOException ex) {
			String reason = "its signature could not be read: " + ex.getMessage();
			if (isFile) {
				throw new StepFailure(STEP, "Could not follow " + shown + ", as " + reason);
			}
			return kept(location, home, key, reason);
		}
		if (!key.isSigned(json, signature)) {
			String reason = "they are not signed by Office Assistant, so are not followed";
			if (isFile) {
				throw new StepFailure(STEP, "Could not follow " + shown + ", as " + reason);
			}
			return kept(location, home, key, reason);
		}
		if (isFile) {
			return new Loaded(json, shown, false);
		}
		try {
			Configuration.read(json);
		} catch (Configuration.ConfigurationException ex) {
			return kept(location, home, key, ex.getMessage());
		}

		// Kept with its signature, for when the internet is not available
		Path folder = UserSettings.folder(home);
		try {
			Files.createDirectories(folder);
			Files.writeString(folder.resolve(UserSettings.CONFIGURATION_FILE), json, StandardCharsets.UTF_8);
			Files.writeString(folder.resolve(UserSettings.CONFIGURATION_FILE + ConfigurationKey.SIGNATURE_SUFFIX),
					signature.strip(), StandardCharsets.UTF_8);
		} catch (IOException ex) {
			// Only the copy for later is lost
		}
		return new Loaded(json, location, false);
	}

	/**
	 * Step, in plain words.
	 */
	private static final String STEP = "Read the setup instructions";

	/**
	 * Loads the copy kept from last time, checked again as it could have been
	 * changed since.
	 *
	 * @param location Address that could not be followed.
	 * @param home     Person's home.
	 * @param key      {@link ConfigurationKey}.
	 * @param reason   Why the address could not be followed.
	 * @return {@link Loaded}.
	 * @throws StepFailure If there is no signed copy.
	 */
	private static Loaded kept(String location, Path home, ConfigurationKey key, String reason) throws StepFailure {
		Path folder = UserSettings.folder(home);
		Path kept = folder.resolve(UserSettings.CONFIGURATION_FILE);
		Path signature = folder.resolve(UserSettings.CONFIGURATION_FILE + ConfigurationKey.SIGNATURE_SUFFIX);
		if (Files.isRegularFile(kept) && Files.isRegularFile(signature)) {
			try {
				String json = Files.readString(kept, StandardCharsets.UTF_8);
				if (key.isSigned(json, Files.readString(signature, StandardCharsets.UTF_8))) {
					return new Loaded(json, kept.toString(), true);
				}
			} catch (IOException ex) {
				// Fall through to the failure
			}
		}
		throw new StepFailure(STEP, "Could not get the setup instructions from " + location + ": " + reason);
	}

	/**
	 * All access via static methods.
	 */
	private ConfigurationSource() {
	}

}
