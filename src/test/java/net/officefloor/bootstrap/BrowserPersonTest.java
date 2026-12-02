package net.officefloor.bootstrap;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/**
 * Tests the {@link BrowserPerson}, as its page would use it.
 */
public class BrowserPersonTest {

	private final HttpClient client = HttpClient.newHttpClient();

	private BrowserPerson person;

	@BeforeEach
	public void start() throws Exception {
		this.person = new BrowserPerson();
	}

	@AfterEach
	public void stop() {
		this.person.close();
	}

	private HttpResponse<byte[]> get(String url) throws Exception {
		return this.client.send(HttpRequest.newBuilder(URI.create(url)).GET().build(),
				HttpResponse.BodyHandlers.ofByteArray());
	}

	@SuppressWarnings("unchecked")
	private Map<String, Object> state() throws Exception {
		HttpResponse<byte[]> response = this.get(this.person.getUrl() + "state");
		assertEquals(200, response.statusCode());
		return (Map<String, Object>) Json.read(new String(response.body()));
	}

	private int answer(String body, String origin) throws Exception {
		HttpRequest.Builder request = HttpRequest.newBuilder(URI.create(this.person.getUrl() + "answer"))
				.header("Content-Type", "application/json").POST(HttpRequest.BodyPublishers.ofString(body));
		if (origin != null) {
			request.header("Origin", origin);
		}
		return this.client.send(request.build(), HttpResponse.BodyHandlers.discarding()).statusCode();
	}

	private int again(String origin) throws Exception {
		HttpRequest.Builder request = HttpRequest.newBuilder(URI.create(this.person.getUrl() + "again"))
				.POST(HttpRequest.BodyPublishers.noBody());
		if (origin != null) {
			request.header("Origin", origin);
		}
		return this.client.send(request.build(), HttpResponse.BodyHandlers.discarding()).statusCode();
	}

	private String origin() {
		return this.person.getUrl().substring(0, this.person.getUrl().indexOf('/', "http://".length()));
	}

	private Map<?, ?> waitForQuestion() throws Exception {
		for (int i = 0; i < 100; i++) {
			Object question = this.state().get("question");
			if (question instanceof Map<?, ?> map) {
				return map;
			}
			Thread.sleep(20);
		}
		throw new AssertionError("No question asked");
	}

	@Test
	public void onlyOnThisComputerWithSecret() throws Exception {
		assertTrue(this.person.getUrl().matches("http://127\\.0\\.0\\.1:\\d+/[0-9a-f]{32}/"), this.person.getUrl());
		String withoutSecret = this.origin() + "/state";
		assertEquals(404, this.get(withoutSecret).statusCode());
	}

	@Test
	public void servesPage() throws Exception {
		HttpResponse<byte[]> page = this.get(this.person.getUrl());
		assertEquals(200, page.statusCode());
		assertTrue(new String(page.body()).contains("<title>OfficeAssistant</title>"));
		assertEquals("no-store", page.headers().firstValue("Cache-Control").orElse(""));

		HttpResponse<byte[]> banner = this.get(this.person.getUrl() + "officefloor-banner.png");
		assertEquals(200, banner.statusCode());
		try (InputStream expected = BrowserPerson.class.getResourceAsStream("officefloor-banner.png")) {
			assertArrayEquals(expected.readAllBytes(), banner.body(), "Image served as it is");
		}
	}

	@Test
	public void progress() throws Exception {
		this.person.heading("Installing what OfficeAssistant needs");
		this.person.tell("Installing Podman.");
		this.person.tell("");
		Map<String, Object> state = this.state();
		assertEquals("Installing what OfficeAssistant needs", state.get("heading"));
		assertEquals(List.of("Installing Podman."), state.get("lines"));
		assertNull(state.get("question"));
		assertNull(state.get("ready"));
		assertNull(state.get("failed"));
	}

	@Test
	public void approve() throws Exception {
		CompletableFuture<Boolean> approved = CompletableFuture.supplyAsync(() -> this.person.approve("Install it?"));
		Map<?, ?> question = this.waitForQuestion();
		assertEquals("approve", question.get("kind"));
		assertEquals("Install it?", question.get("text"));
		assertEquals(204, this.answer("{\"id\": " + question.get("id") + ", \"answer\": true}", this.origin()));
		assertTrue(approved.get(5, TimeUnit.SECONDS));
		assertNull(this.state().get("question"), "Answered");
	}

	@Test
	public void choose() throws Exception {
		CompletableFuture<Integer> chosen = CompletableFuture
				.supplyAsync(() -> this.person.choose("Choose your AI", List.of("Free one", "Paid one")));
		Map<?, ?> question = this.waitForQuestion();
		assertEquals("choose", question.get("kind"));
		assertEquals(List.of("Free one", "Paid one"), question.get("options"));
		assertEquals(204, this.answer("{\"id\": " + question.get("id") + ", \"answer\": 1}", null));
		assertEquals(1, chosen.get(5, TimeUnit.SECONDS));
	}

	@Test
	public void refusesAnswersFromOtherSites() throws Exception {
		CompletableFuture<Boolean> approved = CompletableFuture.supplyAsync(() -> this.person.approve("Install it?"));
		Map<?, ?> question = this.waitForQuestion();
		assertEquals(403, this.answer("{\"id\": " + question.get("id") + ", \"answer\": true}", "https://evil.example"));
		assertFalse(approved.isDone(), "Still waiting for the person");
		assertEquals(204, this.answer("{\"id\": 999, \"answer\": true}", this.origin()));
		assertFalse(approved.isDone(), "An answer to another question is ignored");
		this.answer("{\"id\": " + question.get("id") + ", \"answer\": false}", this.origin());
		assertFalse(approved.get(5, TimeUnit.SECONDS));
	}

	@Test
	public void readyAndFailed() throws Exception {
		this.person.ready("http://localhost:7878");
		assertEquals("http://localhost:7878", this.state().get("ready"));
		this.person.failed("Something went wrong.", "Message for the AI\n");
		assertEquals(Map.of("problem", "Something went wrong.", "message", "Message for the AI"),
				this.state().get("failed"));
		assertTrue(this.person.isInBrowser());
	}

	@Test
	public void waitsForPageToOpen() throws Exception {
		CompletableFuture<Boolean> opened = CompletableFuture.supplyAsync(this.person::awaitOpened);
		Thread.sleep(100);
		assertFalse(opened.isDone(), "Waiting for the page");
		this.state();
		assertTrue(opened.get(5, TimeUnit.SECONDS));
	}

	@Test
	public void offersSetUpAgain() throws Exception {
		this.person.offerSetUpAgain(true);
		assertEquals(Boolean.TRUE, this.state().get("canSetUpAgain"));
		assertEquals(204, this.again(this.origin()));
		assertTrue(this.person.takeSetUpAgainRequest());
		assertFalse(this.person.takeSetUpAgainRequest());
		assertEquals(Boolean.FALSE, this.state().get("canSetUpAgain"), "Withdrawn once asked");
	}

	@Test
	public void refusesSetUpAgainFromOtherSites() throws Exception {
		this.person.offerSetUpAgain(true);
		assertEquals(403, this.again("https://evil.example"));
		assertFalse(this.person.takeSetUpAgainRequest());
	}

}
