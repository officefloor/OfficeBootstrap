package net.officefloor.bootstrap;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;

/**
 * Checks whether an address answers, such as OfficeAssistant once started.
 */
@FunctionalInterface
public interface Readiness {

	/**
	 * Checks once whether the address answers with success.
	 *
	 * @param url Address.
	 * @return <code>true</code> if answering.
	 */
	boolean isAnswering(String url);

	/**
	 * Creates the {@link Readiness} asking over HTTP.
	 *
	 * @return {@link Readiness}.
	 */
	static Readiness http() {
		HttpClient client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build();
		return (url) -> {
			try {
				URI uri = URI.create(url);

				// A port, such as xpra
				if ("tcp".equals(uri.getScheme())) {
					try (java.net.Socket socket = new java.net.Socket()) {
						socket.connect(new java.net.InetSocketAddress(uri.getHost(), uri.getPort()), 1000);
						return true;
					}
				}

				// An address answering
				HttpRequest request = HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(5)).GET().build();
				return client.send(request, HttpResponse.BodyHandlers.discarding()).statusCode() == 200;
			} catch (Exception ex) {
				// Not answering yet
				if (ex instanceof InterruptedException) {
					Thread.currentThread().interrupt();
				}
				return false;
			}
		};
	}

}
