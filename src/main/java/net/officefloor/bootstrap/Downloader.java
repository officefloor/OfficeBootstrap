package net.officefloor.bootstrap;

import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;

/**
 * Downloads files, only over HTTPS and only from the hosts allowed for what is
 * being installed.
 */
@FunctionalInterface
public interface Downloader {

	/**
	 * Failure to download.
	 */
	class DownloadException extends Exception {

		private static final long serialVersionUID = 1L;

		/**
		 * Instantiate.
		 *
		 * @param message Message.
		 */
		public DownloadException(String message) {
			super(message);
		}
	}

	/**
	 * Downloads a file.
	 *
	 * @param url          Address of the file.
	 * @param allowedHosts Hosts it may come from, including after redirects.
	 * @param sha256       Expected SHA 256 in hex, or empty to not check.
	 * @return Downloaded file.
	 * @throws DownloadException If not downloaded.
	 */
	Path download(String url, List<String> allowedHosts, String sha256) throws DownloadException;

	/**
	 * Determines whether a host is allowed: the same, or a part of it.
	 *
	 * @param host         Host.
	 * @param allowedHosts Allowed hosts.
	 * @return <code>true</code> if allowed.
	 */
	static boolean isAllowed(String host, List<String> allowedHosts) {
		if (host == null) {
			return false;
		}
		String lower = host.toLowerCase(Locale.ROOT);
		return allowedHosts.stream().map((allowed) -> allowed.toLowerCase(Locale.ROOT))
				.anyMatch((allowed) -> lower.equals(allowed) || lower.endsWith("." + allowed));
	}

	/**
	 * Creates the {@link Downloader} over HTTPS, trying again when what went wrong
	 * is likely to pass.
	 *
	 * @param directory Folder to download into.
	 * @return {@link Downloader}.
	 */
	static Downloader https(Path directory) {
		return https(directory, HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(30))
				.followRedirects(HttpClient.Redirect.NORMAL).build(), Retry.WAITS);
	}

	/**
	 * Creates the {@link Downloader} over HTTPS.
	 *
	 * @param directory Folder to download into.
	 * @param client    {@link HttpClient}.
	 * @param waits     Wait before each further try.
	 * @return {@link Downloader}.
	 */
	static Downloader https(Path directory, HttpClient client, List<Duration> waits) {
		return (url, allowedHosts, sha256) -> {
			URI uri = URI.create(url);
			if (!"https".equals(uri.getScheme())) {
				throw new DownloadException("Only downloads over HTTPS are allowed: " + url);
			}
			if (!isAllowed(uri.getHost(), allowedHosts)) {
				throw new DownloadException(uri.getHost() + " is not allowed for this download");
			}
			try {
				Files.createDirectories(directory);
				Path file = Files.createTempFile(directory, "download-", ".tmp");
				Retry.<Void, DownloadException>run(waits, Retry::isPassing, () -> {
					HttpResponse<InputStream> response = client.send(
							HttpRequest.newBuilder(uri).timeout(Duration.ofMinutes(10)).GET().build(),
							HttpResponse.BodyHandlers.ofInputStream());
					try (InputStream body = response.body()) {
						URI finalUri = response.uri();
						if (!"https".equals(finalUri.getScheme()) || !isAllowed(finalUri.getHost(), allowedHosts)) {
							throw new DownloadException(
									url + " was sent on to " + finalUri.getHost() + ", which is not allowed");
						}
						if (response.statusCode() != 200) {
							throw new Retry.AnswerException(url, response.statusCode());
						}
						Files.copy(body, file, StandardCopyOption.REPLACE_EXISTING);
					}
					return null;
				});
				if ((sha256 != null) && !sha256.isBlank()) {
					String actual = HexFormat.of()
							.formatHex(MessageDigest.getInstance("SHA-256").digest(Files.readAllBytes(file)));
					if (!actual.equalsIgnoreCase(sha256)) {
						Files.deleteIfExists(file);
						throw new DownloadException(url + " is not the file expected, as its SHA 256 differs");
					}
				}
				return file;
			} catch (Retry.AnswerException ex) {
				throw new DownloadException(ex.getMessage());
			} catch (IOException ex) {
				throw new DownloadException("Could not download " + url + ": " + ex.getMessage());
			} catch (InterruptedException ex) {
				Thread.currentThread().interrupt();
				throw new DownloadException("Stopped downloading " + url);
			} catch (java.security.NoSuchAlgorithmException ex) {
				throw new DownloadException("SHA 256 not available");
			}
		};
	}

}
