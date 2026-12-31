package net.officefloor.bootstrap;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.io.InputStream;
import java.net.ConnectException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.http.HttpClient;
import java.net.http.HttpConnectTimeoutException;
import java.net.http.HttpTimeoutException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyStore;
import java.time.Duration;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;

import javax.net.ssl.KeyManagerFactory;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManagerFactory;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import com.sun.net.httpserver.HttpsConfigurator;
import com.sun.net.httpserver.HttpsServer;

/**
 * Tests trying a download, and the setup instructions, again, against a server
 * over HTTPS.
 */
public class RetryTest {

	private static final String FILE = "the file";

	/** Connection closed part way through the file. */
	private static final int DROPPED = -1;

	private static final List<Duration> WAITS = List.of(Duration.ofMillis(1), Duration.ofMillis(1),
			Duration.ofMillis(1));

	@TempDir
	private static Path keys;

	private static SSLContext ssl;

	@TempDir
	private Path downloads;

	private final Deque<Integer> answers = new ArrayDeque<>();

	private final AtomicInteger requests = new AtomicInteger();

	private final List<String> progress = new ArrayList<>();

	private HttpsServer server;

	private String url;

	@BeforeAll
	public static void createKey() throws Exception {
		Path store = keys.resolve("server.p12");
		char[] password = "changeit".toCharArray();
		Process keytool = new ProcessBuilder(Path.of(System.getProperty("java.home"), "bin", "keytool").toString(),
				"-genkeypair", "-alias", "server", "-keyalg", "EC", "-dname", "CN=localhost", "-ext",
				"SAN=dns:localhost", "-storetype", "PKCS12", "-keystore", store.toString(), "-storepass",
				new String(password)).redirectErrorStream(true).start();
		String said = new String(keytool.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
		assertEquals(0, keytool.waitFor(), said);
		KeyStore key = KeyStore.getInstance("PKCS12");
		try (InputStream input = Files.newInputStream(store)) {
			key.load(input, password);
		}
		KeyManagerFactory keyManagers = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm());
		keyManagers.init(key, password);
		KeyStore trusted = KeyStore.getInstance("PKCS12");
		trusted.load(null, null);
		trusted.setCertificateEntry("server", key.getCertificate("server"));
		TrustManagerFactory trustManagers = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
		trustManagers.init(trusted);
		ssl = SSLContext.getInstance("TLS");
		ssl.init(keyManagers.getKeyManagers(), trustManagers.getTrustManagers(), null);
	}

	@BeforeEach
	public void startServer() throws Exception {
		this.server = HttpsServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
		this.server.setHttpsConfigurator(new HttpsConfigurator(ssl));
		this.server.createContext("/", (exchange) -> {
			this.requests.incrementAndGet();
			int answer = this.answers.isEmpty() ? 200 : this.answers.poll();
			byte[] file = FILE.getBytes(StandardCharsets.UTF_8);
			if (answer == DROPPED) {
				exchange.sendResponseHeaders(200, file.length);
				exchange.getResponseBody().write(file, 0, 3);
				exchange.getResponseBody().flush();
				throw new IOException("Dropped for the test");
			}
			exchange.sendResponseHeaders(answer, file.length);
			exchange.getResponseBody().write(file);
			exchange.close();
		});
		this.server.start();
		this.url = "https://localhost:" + this.server.getAddress().getPort() + "/file";
	}

	@AfterEach
	public void stopServer() {
		this.server.stop(0);
	}

	private static HttpClient client() {
		return HttpClient.newBuilder().sslContext(ssl).version(HttpClient.Version.HTTP_1_1).build();
	}

	private String download(String sha256) throws Exception {
		return Files.readString(
				Downloader.https(this.downloads, client(), WAITS).download(this.url, List.of("localhost"), sha256,
						(bytes, total) -> this.progress.add(bytes + "/" + total)));
	}

	private String failure(String sha256) {
		return assertThrows(Downloader.DownloadException.class, () -> this.download(sha256)).getMessage();
	}

	/**
	 * A server briefly unavailable, then a connection dropped part way, then the
	 * whole file.
	 */
	@Test
	public void downloadedOnceFaultsPass() throws Exception {
		this.answers.addAll(List.of(503, DROPPED));
		assertEquals(FILE, this.download(""));
		assertEquals(3, this.requests.get());
		assertEquals("0/8", this.progress.get(0));
		assertEquals(2, this.progress.stream().filter("0/8"::equals).count(), "Trying again starts from the beginning");
		assertEquals("8/8", this.progress.getLast());
	}

	@Test
	public void downloadFailsAfterThreeMoreTries() {
		this.answers.addAll(List.of(503, 503, 503, 503));
		assertEquals(this.url + " answered 503", this.failure(""));
		assertEquals(4, this.requests.get());
	}

	@Test
	public void missingFileNotTriedAgain() {
		this.answers.add(404);
		assertEquals(this.url + " answered 404", this.failure(""));
		assertEquals(1, this.requests.get());
	}

	/** What is not the file expected is never followed, nor asked for again. */
	@Test
	public void otherFileNotTriedAgain() {
		assertEquals(this.url + " is not the file expected, as its SHA 256 differs", this.failure("0".repeat(64)));
		assertEquals(1, this.requests.get());
	}

	@Test
	public void setupInstructionsReadOnceFaultsPass() throws Exception {
		this.answers.addAll(List.of(502, DROPPED));
		assertEquals(FILE, ConfigurationSource.https(client(), WAITS).fetch(this.url));
		assertEquals(3, this.requests.get());
	}

	/** Not connected, the copy kept from before is used without a wait. */
	@Test
	public void whatIsLikelyToPass() {
		for (int status : new int[] { 408, 429, 500, 503 }) {
			assertTrue(Retry.isPassing(new Retry.AnswerException(this.url, status)), String.valueOf(status));
		}
		for (int status : new int[] { 401, 403, 404, 410 }) {
			assertFalse(Retry.isPassing(new Retry.AnswerException(this.url, status)), String.valueOf(status));
		}
		assertTrue(Retry.isPassing(new ConnectException("refused")));
		assertTrue(Retry.isPassing(new HttpConnectTimeoutException("slow")));
		assertFalse(Retry.isPassing(new HttpTimeoutException("never answered")));
		assertFalse(Retry.isPassingConnected(new ConnectException("refused")));
		assertFalse(Retry.isPassingConnected(new HttpConnectTimeoutException("slow")));
		assertTrue(Retry.isPassingConnected(new IOException("dropped")));
	}

}
