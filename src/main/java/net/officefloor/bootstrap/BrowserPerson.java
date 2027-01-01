package net.officefloor.bootstrap;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Executors;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

/**
 * <p>
 * {@link Person} in their browser: a page served by this program, showing what
 * is happening and asking its questions.
 * <p>
 * The page is only on this computer's <code>127.0.0.1</code>, at an address
 * with a secret in it, so no other computer or web site can use it.
 */
public class BrowserPerson implements Person, AutoCloseable {

	/**
	 * Longest to wait for the page to be loaded and asking for the state.
	 */
	private static final Duration OPEN_TIMEOUT = Duration.ofSeconds(10);

	/**
	 * How often the page asks for the state, in milliseconds. A page not asking
	 * for a while has been closed or has moved on.
	 */
	private static final Duration PAGE_GONE = Duration.ofSeconds(5);

	/**
	 * Longest to keep the page of a failure available.
	 */
	private static final Duration FAILURE_KEPT = Duration.ofMinutes(30);

	/**
	 * Longest to wait for the page to see things are ready.
	 */
	private static final Duration READY_KEPT = Duration.ofMinutes(2);

	/**
	 * Server of the page.
	 */
	private final HttpServer server;

	/**
	 * Secret in the address.
	 */
	private final String token;

	/**
	 * Address of the page.
	 */
	private final String url;

	/**
	 * Origin of the page, which answers must come from.
	 */
	private final String origin;

	/**
	 * Current heading.
	 */
	private String heading = "Getting Office Assistant ready";

	/**
	 * Lines told.
	 */
	private final List<String> lines = new ArrayList<>();

	/**
	 * What is happening now.
	 */
	private String activity = "Starting the checks.";

	/**
	 * Parts of the setup done.
	 */
	private int partsDone = 0;

	/**
	 * Parts of the setup in all, or <code>0</code> until known.
	 */
	private int partsTotal = 0;

	/**
	 * How far through what is happening now is, in words, or empty.
	 */
	private String stepDetail = "";

	/**
	 * Amount done of what is happening now.
	 */
	private long stepDone = 0;

	/**
	 * Amount in all of what is happening now, or <code>0</code> when it can not be
	 * measured.
	 */
	private long stepTotal = 0;

	/**
	 * What may be waiting on the person outside the page, or empty.
	 */
	private String elsewhere = "";

	/**
	 * Current question, or <code>null</code>.
	 */
	private Map<String, Object> question = null;

	/**
	 * Answer to the current question.
	 */
	private CompletableFuture<Object> answer = null;

	/**
	 * Identifier of the next question.
	 */
	private long nextQuestionId = 1;

	/**
	 * Address of OfficeAssistant once ready, or <code>null</code>.
	 */
	private String ready = null;

	/**
	 * Failure shown, or <code>null</code>.
	 */
	private Map<String, Object> failed = null;

	/**
	 * Whether the page may now open OfficeAssistant.
	 */
	private boolean openRequested = false;

	/**
	 * Whether the setup has ended, so nothing is working any more.
	 */
	private boolean finished = false;

	/**
	 * Whether the person may ask to set up again. It is offered from the start,
	 * so the person can change their choices as soon as the page is open.
	 */
	private boolean canSetUpAgain = true;

	/**
	 * Whether the person asked to set up again.
	 */
	private boolean setUpAgainRequested = false;

	/**
	 * When the page last asked for the state.
	 */
	private Instant lastAsked = Instant.now();

	/**
	 * Whether the page has asked for the state.
	 */
	private boolean opened = false;

	/**
	 * When the page first asked for the state, so how long it has been open.
	 */
	private Instant openedAt = null;

	/**
	 * Starts the page's server.
	 *
	 * @throws IOException If it can not start.
	 */
	public BrowserPerson() throws IOException {
		byte[] secret = new byte[16];
		new SecureRandom().nextBytes(secret);
		this.token = HexFormat.of().formatHex(secret);
		this.server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
		this.server.setExecutor(Executors.newVirtualThreadPerTaskExecutor());
		this.server.createContext("/", this::handle);
		this.server.start();
		int port = this.server.getAddress().getPort();
		this.origin = "http://127.0.0.1:" + port;
		this.url = this.origin + "/" + this.token + "/";
	}

	/**
	 * Obtains the address of the page.
	 *
	 * @return Address of the page.
	 */
	public String getUrl() {
		return this.url;
	}

	/**
	 * Waits until the page is loaded and asking for the state.
	 *
	 * @return <code>true</code> if the page asked, or <code>false</code> if it
	 *         did not in time.
	 */
	public boolean awaitOpened() {
		Instant giveUp = Instant.now().plus(OPEN_TIMEOUT);
		synchronized (this) {
			while (!this.opened) {
				if (Instant.now().isAfter(giveUp)) {
					return false;
				}
				try {
					this.wait(200);
				} catch (InterruptedException ex) {
					Thread.currentThread().interrupt();
					return false;
				}
			}
			return true;
		}
	}

	private void handle(HttpExchange exchange) throws IOException {
		try (exchange) {
			String path = exchange.getRequestURI().getPath();
			String base = "/" + this.token + "/";
			if (!path.startsWith(base)) {
				send(exchange, 404, "text/plain", "Not found".getBytes(StandardCharsets.UTF_8));
				return;
			}
			String name = path.substring(base.length());
			String method = exchange.getRequestMethod();
			if ("GET".equals(method) && name.isEmpty()) {
				send(exchange, 200, "text/html; charset=utf-8", resource("page.html"));
			} else if ("GET".equals(method) && name.equals("OfficeFloorLogo.svg")) {
				send(exchange, 200, "image/svg+xml", resource("OfficeFloorLogo.svg"));
			} else if ("GET".equals(method) && name.equals("state")) {
				send(exchange, 200, "application/json", this.state().getBytes(StandardCharsets.UTF_8));
			} else if ("POST".equals(method) && name.equals("answer")) {
				if (!this.isFromPage(exchange)) {
					send(exchange, 403, "text/plain", "Not allowed".getBytes(StandardCharsets.UTF_8));
					return;
				}
				byte[] body = exchange.getRequestBody().readNBytes(64 * 1024);
				this.receive(new String(body, StandardCharsets.UTF_8));
				send(exchange, 204, null, null);
			} else if ("POST".equals(method) && name.equals("again")) {
				if (!this.isFromPage(exchange)) {
					send(exchange, 403, "text/plain", "Not allowed".getBytes(StandardCharsets.UTF_8));
					return;
				}
				this.requestSetUpAgain();
				send(exchange, 204, null, null);
			} else {
				send(exchange, 404, "text/plain", "Not found".getBytes(StandardCharsets.UTF_8));
			}
		}
	}

	private boolean isFromPage(HttpExchange exchange) {
		String from = exchange.getRequestHeaders().getFirst("Origin");
		return (from == null) || from.equals(this.origin);
	}

	private static byte[] resource(String name) throws IOException {
		try (InputStream input = BrowserPerson.class.getResourceAsStream(name)) {
			if (input == null) {
				throw new IOException("Missing " + name);
			}
			return input.readAllBytes();
		}
	}

	private static void send(HttpExchange exchange, int status, String contentType, byte[] body) throws IOException {
		exchange.getResponseHeaders().set("Cache-Control", "no-store");
		exchange.getResponseHeaders().set("X-Content-Type-Options", "nosniff");
		exchange.getResponseHeaders().set("Referrer-Policy", "no-referrer");
		if (contentType != null) {
			exchange.getResponseHeaders().set("Content-Type", contentType);
		}
		if (body == null) {
			exchange.sendResponseHeaders(status, -1);
			return;
		}
		exchange.sendResponseHeaders(status, body.length);
		try (OutputStream output = exchange.getResponseBody()) {
			output.write(body);
		}
	}

	private synchronized String state() {
		this.lastAsked = Instant.now();
		if (!this.opened) {
			this.opened = true;
			this.openedAt = this.lastAsked;
			this.notifyAll();
		}
		Map<String, Object> state = new LinkedHashMap<>();
		state.put("heading", this.heading);
		state.put("activity", this.activity);
		state.put("done", this.partsDone);
		state.put("total", this.partsTotal);
		state.put("stepDetail", this.stepDetail);
		state.put("stepDone", this.stepDone);
		state.put("stepTotal", this.stepTotal);
		state.put("elsewhere", this.elsewhere);
		state.put("lines", List.copyOf(this.lines));
		state.put("question", this.question);
		state.put("ready", this.ready);
		state.put("open", this.openRequested);
		state.put("failed", this.failed);
		state.put("finished", this.finished);
		state.put("canSetUpAgain", this.canSetUpAgain);
		return Json.write(state);
	}

	private synchronized void requestSetUpAgain() {
		this.setUpAgainRequested = true;
		this.canSetUpAgain = false;
		this.ready = null;
		this.openRequested = false;
		this.activity = "Setting up again. Finishing this step first.";
		this.lines.add(this.activity);
		if (this.answer != null) {
			CompletableFuture<Object> waiting = this.answer;
			this.question = null;
			this.answer = null;
			waiting.complete(null);
		}
	}

	@SuppressWarnings("unchecked")
	private synchronized void receive(String body) {
		Object read;
		try {
			read = Json.read(body);
		} catch (Json.JsonException ex) {
			return;
		}
		if (!(read instanceof Map<?, ?> map) || (this.question == null) || (this.answer == null)) {
			return;
		}
		Object id = ((Map<String, Object>) map).get("id");
		if (this.question.get("id").equals(id)) {
			this.question = null;
			this.answer.complete(((Map<String, Object>) map).get("answer"));
		}
	}

	private Object ask(Map<String, Object> question) {
		CompletableFuture<Object> waiting;
		synchronized (this) {
			question.put("id", this.nextQuestionId++);
			this.question = question;
			this.answer = new CompletableFuture<>();
			waiting = this.answer;
		}
		try {
			return waiting.get();
		} catch (InterruptedException ex) {
			Thread.currentThread().interrupt();
			return null;
		} catch (ExecutionException ex) {
			return null;
		}
	}

	/*
	 * ================= Person ===================
	 */

	@Override
	public synchronized void tell(String text) {
		if (!text.isBlank()) {
			this.lines.add(text);
		}
	}

	@Override
	public boolean approve(String question) {
		Map<String, Object> asked = new LinkedHashMap<>();
		asked.put("kind", "approve");
		asked.put("text", question);
		return Boolean.TRUE.equals(this.ask(asked));
	}

	@Override
	public boolean agree(String terms, String link) {
		Map<String, Object> asked = new LinkedHashMap<>();
		asked.put("kind", "agree");
		asked.put("text", terms);
		asked.put("link", link);
		return Boolean.TRUE.equals(this.ask(asked));
	}

	@Override
	public boolean guide(Guide guide, String notice, String action) {
		Map<String, Object> asked = new LinkedHashMap<>();
		asked.put("kind", "guide");
		asked.put("title", guide.title());
		asked.put("notice", notice);
		asked.put("paragraphs", guide.text());
		asked.put("make", guide.make());
		asked.put("steps", guide.steps());
		asked.put("link", guide.link());
		asked.put("action", action);
		return Boolean.TRUE.equals(this.ask(asked));
	}

	@Override
	public int choose(String title, List<Option> options) {
		Map<String, Object> asked = new LinkedHashMap<>();
		asked.put("kind", "choose");
		asked.put("title", title);
		List<Object> shown = new ArrayList<>();
		for (Option option : options) {
			Map<String, Object> one = new LinkedHashMap<>();
			one.put("name", option.name());
			one.put("description", option.description());
			one.put("heading", option.heading());
			one.put("installed", option.installed());
			one.put("selected", option.selected());
			shown.add(one);
		}
		asked.put("options", shown);
		Object chosen = this.ask(asked);
		if (chosen instanceof Long index && (index >= 0) && (index < options.size())) {
			return index.intValue();
		}
		return -1;
	}

	@Override
	public synchronized void heading(String heading) {
		this.heading = heading;
	}

	@Override
	public synchronized void progress(String activity, int done, int total) {
		if (!activity.isBlank()) {
			this.activity = activity;
		}
		this.partsDone = Math.max(0, done);
		this.partsTotal = Math.max(0, total);
		this.stepProgress("", 0, 0);
	}

	@Override
	public synchronized void lookElsewhere(String text) {
		this.elsewhere = text;
	}

	@Override
	public synchronized void stepProgress(String detail, long done, long total) {
		this.stepDetail = detail;
		this.stepTotal = Math.max(0, total);
		this.stepDone = Math.clamp(done, 0, this.stepTotal);
	}

	@Override
	public synchronized void ready(String url) {
		this.heading = "Office Assistant is ready";
		this.activity = "Everything is ready.";
		this.partsDone = this.partsTotal;
		this.canSetUpAgain = true;
		this.openRequested = false;
		this.ready = url;
	}

	@Override
	public synchronized void open() {
		this.activity = "Opening Office Assistant.";
		this.openRequested = true;
	}

	@Override
	public synchronized void failed(Failure failure) {
		this.heading = "Office Assistant needs your help";
		this.activity = failure.problem();
		this.canSetUpAgain = false;
		this.ready = null;
		this.openRequested = false;
		Map<String, Object> shown = new LinkedHashMap<>();
		shown.put("problem", failure.problem());
		shown.put("detail", failure.detail());
		shown.put("message", failure.message().stripTrailing());
		shown.put("ai", failure.ai());
		shown.put("chat", failure.chat());
		this.failed = shown;
	}

	@Override
	public synchronized void offerSetUpAgain(boolean offered) {
		this.canSetUpAgain = offered;
	}

	@Override
	public synchronized boolean takeSetUpAgainRequest() {
		boolean requested = this.setUpAgainRequested;
		this.setUpAgainRequested = false;
		return requested;
	}

	@Override
	public boolean isInBrowser() {
		return true;
	}

	@Override
	public synchronized Duration shownFor() {
		return (this.openedAt == null) ? Duration.ZERO : Duration.between(this.openedAt, Instant.now());
	}

	@Override
	public void finish() {
		synchronized (this) {
			this.finished = true;
			this.canSetUpAgain = false;
		}
		Instant started = Instant.now();
		Duration keep = (this.failed != null) ? FAILURE_KEPT : READY_KEPT;
		while (true) {
			Instant lastAsked;
			synchronized (this) {
				lastAsked = this.lastAsked;
			}
			Instant now = Instant.now();
			boolean isGone = lastAsked.plus(PAGE_GONE).isBefore(now) && started.plus(PAGE_GONE).isBefore(now);
			if (isGone || started.plus(keep).isBefore(now)) {
				return;
			}
			try {
				Thread.sleep(500);
			} catch (InterruptedException ex) {
				Thread.currentThread().interrupt();
				return;
			}
		}
	}

	/*
	 * ================= AutoCloseable ===================
	 */

	@Override
	public void close() {
		this.server.stop(0);
	}

}
