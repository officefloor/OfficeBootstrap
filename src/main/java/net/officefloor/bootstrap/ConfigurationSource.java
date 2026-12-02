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

/**
 * <p>
 * Obtains the configuration: from its address, or from a file given with
 * <code>--config</code> for trying changes locally.
 * <p>
 * The last configuration read from its address is kept, and used when the
 * internet is not available.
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
	 * Creates the {@link Fetcher} over HTTPS.
	 *
	 * @return {@link Fetcher}.
	 */
	public static Fetcher https() {
		HttpClient client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(15))
				.followRedirects(HttpClient.Redirect.NORMAL).build();
		return (url) -> {
			try {
				HttpResponse<String> response = client.send(
						HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(30)).GET().build(),
						HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
				if (response.statusCode() != 200) {
					throw new IOException(url + " answered " + response.statusCode());
				}
				return response.body();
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
	 * @return {@link Loaded}.
	 * @throws StepFailure If not available.
	 */
	public static Loaded load(String location, Fetcher fetcher, Path home) throws StepFailure {
		String step = "Read the setup instructions";

		// A file, for trying changes locally
		if (!location.contains("://")) {
			Path file = Path.of(location);
			try {
				return new Loaded(Files.readString(file, StandardCharsets.UTF_8), file.toAbsolutePath().toString(),
						false);
			} catch (IOException ex) {
				throw new StepFailure(step, "Could not read " + file + ": " + ex.getMessage());
			}
		}
		if (!location.startsWith("https://")) {
			throw new StepFailure(step, "Setup instructions are only read over HTTPS: " + location);
		}

		// From its address, keeping a copy
		Path kept = UserSettings.folder(home).resolve(UserSettings.CONFIGURATION_FILE);
		try {
			String json = fetcher.fetch(location);
			Configuration.read(json);
			try {
				Files.createDirectories(kept.getParent());
				Files.writeString(kept, json, StandardCharsets.UTF_8);
			} catch (IOException ex) {
				// Only the copy for later is lost
			}
			return new Loaded(json, location, false);
		} catch (IOException | Configuration.ConfigurationException ex) {
			if (Files.isRegularFile(kept)) {
				try {
					return new Loaded(Files.readString(kept, StandardCharsets.UTF_8), kept.toString(), true);
				} catch (IOException readFailure) {
					// Fall through to the failure
				}
			}
			throw new StepFailure(step, "Could not get the setup instructions from " + location + ": "
					+ ex.getMessage() + ". Check this computer is connected to the internet.");
		}
	}

	/**
	 * All access via static methods.
	 */
	private ConfigurationSource() {
	}

}
