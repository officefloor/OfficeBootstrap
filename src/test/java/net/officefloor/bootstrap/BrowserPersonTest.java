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
import java.time.Duration;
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
		String html = new String(page.body());
		assertTrue(html.contains("<title>Office Assistant</title>"));
		assertTrue(html.contains("id=\"set-up-again\""), "Set up again is on the page from the start");
		assertTrue(html.contains("id=\"get-help\""), "Get help is beside it");
		assertTrue(html.contains("Feature coming soon"), "Get help says it is coming");
		assertTrue(html.contains("Opening Office Assistant in a moment"), "The ready message is shown before opening");
		assertEquals("no-store", page.headers().firstValue("Cache-Control").orElse(""));

		HttpResponse<byte[]> logo = this.get(this.person.getUrl() + "OfficeFloorLogo.svg");
		assertEquals(200, logo.statusCode());
		assertEquals("image/svg+xml", logo.headers().firstValue("Content-Type").orElse(""), "Else it is not drawn");
		try (InputStream expected = BrowserPerson.class.getResourceAsStream("OfficeFloorLogo.svg")) {
			assertArrayEquals(expected.readAllBytes(), logo.body(), "Image served as it is");
		}
	}

	@Test
	public void progress() throws Exception {
		this.person.progress("Checking Docker", 2, 4);
		this.person.heading("Installing what Office Assistant needs");
		this.person.tell("Installing Podman.");
		this.person.tell("");
		Map<String, Object> state = this.state();
		assertEquals("Installing what Office Assistant needs", state.get("heading"));
		assertEquals("Checking Docker", state.get("activity"));
		assertEquals(2L, state.get("done"));
		assertEquals(4L, state.get("total"));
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
	public void agree() throws Exception {
		CompletableFuture<Boolean> agreed = CompletableFuture
				.supplyAsync(() -> this.person.agree("Given as is.", "https://example.com/terms"));
		Map<?, ?> question = this.waitForQuestion();
		assertEquals("agree", question.get("kind"));
		assertEquals("Given as is.", question.get("text"));
		assertEquals("https://example.com/terms", question.get("link"));
		assertEquals(204, this.answer("{\"id\": " + question.get("id") + ", \"answer\": true}", this.origin()));
		assertTrue(agreed.get(5, TimeUnit.SECONDS));
	}

	@Test
	public void guide() throws Exception {
		Guide guide = new Guide("Turn it on", List.of("Take a photo."), "On this computer", List.of("Find it.", "Save."),
				"https://example.com/help", "F2");
		CompletableFuture<Boolean> restart = CompletableFuture
				.supplyAsync(() -> this.person.guide(guide, "Press Yes.", "Restart"));
		Map<?, ?> question = this.waitForQuestion();
		assertEquals("guide", question.get("kind"));
		assertEquals("Press Yes.", question.get("notice"));
		assertEquals(List.of("Find it.", "Save."), question.get("steps"));
		assertEquals("Restart", question.get("action"));
		assertEquals(204, this.answer("{\"id\": " + question.get("id") + ", \"answer\": true}", this.origin()));
		assertTrue(restart.get(5, TimeUnit.SECONDS));
	}

	@Test
	public void choose() throws Exception {
		CompletableFuture<Integer> chosen = CompletableFuture
				.supplyAsync(() -> this.person.choose("Choose your AI", 
						List.of(new Person.Option("Free one", "Costs nothing.", "Free", true, false),
								new Person.Option("Paid one", "", "Paid", false, true))));
		Map<?, ?> question = this.waitForQuestion();
		assertEquals("choose", question.get("kind"));
		assertEquals(List.of(Map.of("name", "Free one", "description", "Costs nothing.", "heading", "Free", "installed", true, "selected", false),
				Map.of("name", "Paid one", "description", "", "heading", "Paid", "installed", false, "selected", true)), question.get("options"));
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
		this.person.progress("Starting Office Assistant", 3, 7);
		this.person.ready("http://localhost:7878");
		Map<String, Object> ready = this.state();
		assertEquals("http://localhost:7878", ready.get("ready"));
		assertEquals("Everything is ready.", ready.get("activity"));
		assertEquals(7L, ready.get("done"), "The whole setup is done");
		assertEquals(Boolean.TRUE, ready.get("canSetUpAgain"), "Set up again is still offered while ready");
		assertEquals(Boolean.FALSE, ready.get("open"), "The page waits before opening");
		this.person.open();
		assertEquals(Boolean.TRUE, this.state().get("open"), "Opened once the ready time ends");
		this.person.failed(new Person.Failure("Something went wrong.", "It stopped.", "Message for the AI\n", "Gemini",
				"https://example.com/chat"));
		Map<String, Object> failed = this.state();
		assertEquals(Map.of("problem", "Something went wrong.", "detail", "It stopped.", "message", "Message for the AI",
				"ai", "Gemini", "chat", "https://example.com/chat"),
				failed.get("failed"));
		assertEquals("Something went wrong.", failed.get("activity"));
		assertNull(failed.get("ready"), "No opening after a failure");
		assertEquals(Boolean.FALSE, failed.get("open"));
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
	public void reportsHowLongThePageHasBeenOpen() throws Exception {
		assertEquals(Duration.ZERO, this.person.shownFor(), "No page has asked for the state yet");
		this.state();
		Duration opened = this.person.shownFor();
		Thread.sleep(50);
		assertTrue(this.person.shownFor().compareTo(opened) >= 0, "Time with the page open is kept");
	}

	@Test
	public void offersSetUpAgainFromTheStart() throws Exception {
		assertEquals(Boolean.TRUE, this.state().get("canSetUpAgain"), "Offered as soon as the page opens");
		this.person.ready("http://localhost:7878");
		this.person.open();
		assertEquals(204, this.again(this.origin()));
		assertTrue(this.person.takeSetUpAgainRequest());
		assertFalse(this.person.takeSetUpAgainRequest());
		Map<String, Object> state = this.state();
		assertEquals(Boolean.FALSE, state.get("canSetUpAgain"), "Withdrawn once asked");
		assertEquals("Setting up again. Finishing this step first.", state.get("activity"));
		assertNull(state.get("ready"), "No opening once setting up again");
		assertEquals(Boolean.FALSE, state.get("open"));
	}

	@Test
	public void refusesSetUpAgainFromOtherSites() throws Exception {
		this.person.offerSetUpAgain(true);
		assertEquals(403, this.again("https://evil.example"));
		assertFalse(this.person.takeSetUpAgainRequest());
	}

}
