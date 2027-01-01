package net.officefloor.bootstrap;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import net.officefloor.bootstrap.CommandRunner.Command;
import net.officefloor.bootstrap.CommandRunner.Mode;
import net.officefloor.bootstrap.CommandRunner.Result;

/**
 * Tests {@link OfficeBootstrap} following the published configuration, on a
 * stand in computer.
 */
public class OfficeBootstrapTest {

	private static final String IMAGE = "ghcr.io/officefloor/officeassistant:0.1.0";

	private static final String LOCAL_IMAGE = "ghcr.io/officefloor/officeassistant:local";

	@TempDir
	Path home;

	private Path user;

	private Path dev;

	private final FakeComputer computer = new FakeComputer();

	private final ScriptedPerson person = new ScriptedPerson();

	private final ByteArrayOutputStream output = new ByteArrayOutputStream();

	private boolean isAnswering = true;

	private ConfigurationSource.Fetcher fetcher = (url) -> {
		throw new IOException("No internet in tests");
	};

	private ConfigurationKey key = TestKey.key();

	/**
	 * Whether a configuration file a test writes is signed, as one kept here is
	 * by the build.
	 */
	private boolean isSigningFiles = true;

	private Path downloaded;

	/**
	 * System the program is told it runs on.
	 */
	private String osName = "Linux";

	@BeforeEach
	public void setUp() throws IOException {
		this.user = this.home.resolve(".officefloor/user");
		this.dev = this.home.resolve(".officefloor/dev");
		this.downloaded = Files.createFile(this.home.resolve("install.sh"));

		// By default: Docker running, xpra installed, the image here and not yet running
		this.computer.succeed("docker version");
		this.computer.succeed("docker --version");
		this.computer.succeed("docker network create");
		this.computer.succeed("docker pull");
		this.computer.answer("docker image inspect", () -> Result.success("sha256:new"));
		this.computer.succeed("docker container rm");
		this.computer.succeed("docker run");
		this.computer.succeed("xpra --version");
		this.computer.succeed("docker exec");
		this.computer.succeed("xpra attach");
		this.computer.succeed("xdg-open");
	}

	private int run(String... args) {
		for (int i = 0; i + 1 < args.length; i++) {
			if (!this.isSigningFiles || !"--config".equals(args[i]) || args[i + 1].contains("://")) {
				continue;
			}
			Path file = this.home.resolve(args[i + 1]);
			if (file.startsWith(this.home) && Files.isRegularFile(file)) {
				TestKey.signFile(file);
			}
		}
		OfficeBootstrap.Environment environment = new OfficeBootstrap.Environment(this.computer,
				(url, hosts, sha256, progress) -> {
					assertTrue(Downloader.isAllowed(java.net.URI.create(url).getHost(), hosts),
							url + " must be from an allowed host " + hosts);
					return this.downloaded;
				}, (url) -> this.isAnswering, this.fetcher, this.key, this.person, this.home, "tester", this.osName,
				"amd64",
				new PrintStream(this.output, true, StandardCharsets.UTF_8));
		return new OfficeBootstrap(environment).run(args);
	}

	private int runPublished() {
		return this.run("--config", ConfigurationTest.PUBLISHED.toString());
	}

	private void assertHeard(String expected) {
		assertTrue(this.person.heard().contains(expected),
				"Should hear '" + expected + "':\n" + this.person.heard() + "\nCommands:\n" + this.computer.describe());
	}

	private long count(String start) {
		return this.computer.commands.stream().filter((command) -> command.describe().startsWith(start)).count();
	}

	private String configure(String extraContainer) throws IOException {
		String json = Files.readString(ConfigurationTest.PUBLISHED).replace("\r\n", "\n");
		String marker = "\n\t],\n\t\"display\"";
		int index = json.indexOf(marker);
		assertTrue(index > 0, "Should find where the containers end");
		String configured = json.substring(0, index) + ",\n\t\t" + extraContainer + json.substring(index);
		Path file = this.home.resolve("configured.json");
		Files.writeString(file, configured);
		return file.toString();
	}

	@Test
	public void version() {
		assertEquals(OfficeBootstrap.SUCCESS, this.run("--version"));
		assertEquals(Version.get(), this.output.toString(StandardCharsets.UTF_8).trim());
		assertTrue(this.computer.commands.isEmpty(), "Should run nothing");
	}

	@Test
	public void wrongArguments() {
		assertEquals(OfficeBootstrap.WRONG_ARGUMENTS, this.run("--unknown"));
		assertEquals(OfficeBootstrap.WRONG_ARGUMENTS, this.run("--config"));
	}

	@Test
	public void agreesToTheTermsOnce() {
		assertEquals(OfficeBootstrap.SUCCESS, this.runPublished());
		assertHeard("TERMS: Office Assistant is free, and given as is");
		assertTrue(this.person.heard.indexOf(this.person.heard.stream().filter((line) -> line.startsWith("TERMS: "))
				.findFirst().orElseThrow()) < this.person.heard.indexOf("HEADING: Starting Office Assistant"),
				"Agreed before anything starts");

		// Not asked again, even when setting up again
		this.person.heard.clear();
		assertEquals(OfficeBootstrap.SUCCESS, this.runPublished());
		assertFalse(this.person.heard().contains("TERMS: "), this.person.heard());
		this.person.choices.add(0); // Gemini, asked before the tools
		this.person.choices.add(0); // Docker, shown again when setting up again
		assertEquals(OfficeBootstrap.SUCCESS, this.run("--setup", "--config", ConfigurationTest.PUBLISHED.toString()));
		assertFalse(this.person.heard().contains("TERMS: "), this.person.heard());
	}

	@Test
	public void asksAgainWhenTheTermsChange() throws IOException {
		assertEquals(OfficeBootstrap.SUCCESS, this.runPublished());
		String json = Files.readString(ConfigurationTest.PUBLISHED).replace("You use it at your own risk.",
				"You use it at your own risk, as changed.");
		Path changed = Files.writeString(this.home.resolve("changed.json"), json);

		this.person.heard.clear();
		assertEquals(OfficeBootstrap.SUCCESS, this.run("--config", changed.toString()));
		assertHeard("TERMS: ");
		assertHeard("as changed.");
	}

	@Test
	public void nothingIsDoneWithoutAgreeingToTheTerms() {
		this.person.agreesToTerms = false;
		assertEquals(OfficeBootstrap.NOT_APPROVED, this.runPublished());
		assertHeard("HEADING: Office Assistant was not set up");
		assertHeard("You did not agree to Office Assistant's terms.");
		assertTrue(this.computer.commands.isEmpty(), "Nothing run: " + this.computer.describe());
		assertFalse(Files.exists(this.user), "No folder created");

		// Asked again on the next start
		this.person.agreesToTerms = true;
		this.person.heard.clear();
		assertEquals(OfficeBootstrap.SUCCESS, this.runPublished());
		assertHeard("TERMS: ");
	}

	@Test
	public void setsUpAgainWhenAsked() {
		this.person.setUpAgainRequests = 1;
		this.person.choices.add(0); // Gemini, asked before the tools
		this.person.choices.add(0); // Docker, shown again when setting up again
		assertEquals(OfficeBootstrap.SUCCESS, this.runPublished());
		assertHeard("HEADING: Setting up Office Assistant again");
		assertFalse(this.person.canSetUpAgain, "Not offered once the setup has ended");
	}

	@Test
	public void setsUpAgainWhileShowingItIsReady() {
		this.person.inBrowser = true;
		this.person.setUpAgainWhenReady = 1;
		this.person.choices.add(0); // Gemini, the first time
		this.person.choices.add(0); // Gemini, asked again before the tools
		this.person.choices.add(0); // Docker, shown again after setting up again

		assertEquals(OfficeBootstrap.SUCCESS, this.runPublished());
		assertHeard("HEADING: Setting up Office Assistant again");
		assertTrue(this.person.opened, "Office Assistant is opened once the ready time ends");
		assertEquals(0, this.person.setUpAgainRequests, "The request while ready is taken");
	}

	@Test
	public void opensImmediatelyOnceThePageHasBeenShownForLongEnough() {
		this.person.inBrowser = true;
		this.person.pageShownFor = Duration.ofSeconds(4);
		long started = System.nanoTime();

		assertEquals(OfficeBootstrap.SUCCESS, this.runPublished());
		long millis = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started);
		assertTrue(millis < 2500, "No wait once the page has been shown for 3 seconds: " + millis + " ms");
		assertTrue(this.person.opened, "Office Assistant is opened");
	}

	@Test
	public void keepsThePageForTheRestOfItsShortestTime() {
		this.person.inBrowser = true;
		this.person.pageShownFor = Duration.ofSeconds(2);
		long started = System.nanoTime();

		assertEquals(OfficeBootstrap.SUCCESS, this.runPublished());
		long millis = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started);
		assertTrue(millis >= 800, "The page is kept for the rest of its 3 seconds: " + millis + " ms");
		assertTrue(millis < 2800, "Only the rest of the 3 seconds is waited: " + millis + " ms");
		assertTrue(this.person.opened, "Office Assistant is opened");
	}

	@Test
	public void startsFromPublishedConfiguration() {
		assertEquals(OfficeBootstrap.SUCCESS, this.runPublished());

		// The two folders of the person's own
		assertTrue(Files.isDirectory(this.user), "User folder created before the containers");
		assertTrue(Files.isDirectory(this.dev), "Applications folder created before the containers");

		// Docker network, so the containers reach each other by name
		assertTrue(this.computer.ran("docker network create officeassistant"), this.computer.describe());

		// The image the configuration names
		assertTrue(this.computer.ran("docker pull " + IMAGE), "The pinned image is pulled");

		// Started with both folders, and only this computer may reach it
		assertTrue(this.computer.ran("docker container rm --force officeassistant"));
		Command run = this.computer.find("docker run");
		assertNotNull(run, this.computer.describe());
		String started = run.describe();
		assertTrue(started.startsWith("docker run --detach --name officeassistant --label net.officefloor.bootstrap.run="),
				started);
		assertTrue(started.contains(" --network officeassistant "), started);
		assertTrue(started.contains(" --publish 127.0.0.1:7878:7878"), started);
		assertTrue(started.contains(" --publish 127.0.0.1:14500:14500"), started);
		assertTrue(started.contains(" --volume ") && started.contains(":/home/assistant"), started);
		assertTrue(started.contains(" --volume ") && started.contains(":/work"), started);
		assertTrue(started.endsWith(" " + IMAGE), started);

		// The browser shown on the screen
		// Through XWayland on Linux, so the application's window opens again in place
		Command attach = this.computer.find("xpra attach --env=GDK_BACKEND=x11 tcp://127.0.0.1:14500");
		assertNotNull(attach, this.computer.describe());
		assertEquals(Mode.DETACHED, attach.mode(), "The xpra client keeps running");
		assertHeard("Office Assistant is opening in a window on your screen.");
		assertEquals("http://localhost:7878", this.person.ready);
		assertFalse(this.computer.ran("xdg-open"), "The browser is shown with xpra: " + this.computer.describe());
		assertHeard("HEADING: Starting Office Assistant");
	}

	@Test
	public void showsHowMuchOfAnImageIsDownloaded() {
		this.computer.answer("docker pull", () -> Result.success("""
				0.1.0: Pulling from officefloor/officeassistant
				aaa: Already exists
				bbb: Pulling fs layer
				bbb: Verifying Checksum
				bbb: Download complete
				bbb: Pull complete"""));
		assertEquals(OfficeBootstrap.SUCCESS, this.runPublished());
		String more = ". Some parts are much larger than others.";
		assertEquals(List.of("0/0 0.1.0: Pulling from officefloor/officeassistant",
				"2/2 Downloaded 1 of 1 parts, and unpacked 1" + more, "2/4 Downloaded 1 of 2 parts, and unpacked 1" + more,
				"3/4 Downloaded 2 of 2 parts, and unpacked 1" + more, "4/4 Downloaded 2 of 2 parts, and unpacked 2" + more),
				this.person.stepReports.subList(0, 5));
	}

	@Test
	public void reportsProgress() {
		assertEquals(OfficeBootstrap.SUCCESS, this.runPublished());
		List<String> reports = this.person.progressReports;
		assertFalse(reports.isEmpty(), "Progress is reported");
		assertEquals("0/0 Checking the setup instructions", reports.get(0),
				"Nothing is known to count until the setup instructions are read");
		assertEquals("0/0 Asking you to agree to the terms", reports.get(1), "The terms come before anything is done");
		assertTrue(reports.get(2).startsWith("0/"), "Counting starts once the instructions are read: " + reports.get(2));
		assertTrue(reports.get(2).endsWith("Creating the folders Office Assistant keeps your files in"), reports.toString());
		assertTrue(reports.stream().anyMatch((report) -> report.endsWith("Checking Docker")), reports.toString());
		assertTrue(reports.stream().anyMatch((report) -> report.endsWith("Checking xpra")), reports.toString());
		assertTrue(reports.stream().anyMatch((report) -> report.endsWith("Waiting for Office Assistant to answer")),
				reports.toString());

		// Never claims more done than there is to do, and ends with all done
		for (String report : reports) {
			int done = Integer.parseInt(report.substring(0, report.indexOf('/')));
			int total = Integer.parseInt(report.substring(report.indexOf('/') + 1, report.indexOf(' ')));
			assertTrue((total == 0) || (done <= total), report);
		}
		String last = reports.get(reports.size() - 1);
		assertTrue(last.endsWith("Opening Office Assistant"), last);
		String[] doneAndTotal = last.substring(0, last.indexOf(' ')).split("/");
		assertTrue(Integer.parseInt(doneAndTotal[1]) > 0, "The parts are counted: " + last);
		assertEquals(doneAndTotal[1], doneAndTotal[0], "The setup is complete: " + last);
	}

	@Test
	public void localConfigurationUsesTheLocalImageAndMavenRepository() {
		assertEquals(OfficeBootstrap.SUCCESS, this.run("--config", ConfigurationTest.LOCAL.toString()));
		assertFalse(this.computer.ran("docker pull " + LOCAL_IMAGE),
				"The local image is never pulled: " + this.computer.describe());
		String started = this.computer.find("docker run").describe();
		assertTrue(started.contains(" --volume " + this.home + "/.m2/repository:/home/assistant/.m2/repository"),
				started);
		assertTrue(started.endsWith(" " + LOCAL_IMAGE), started);
	}

	@Test
	public void choosesTheAiAndStartsOnlyThatOne() {
		this.person.choices.add(0); // Gemini, from the local configuration

		assertEquals(OfficeBootstrap.SUCCESS, this.run("--config", ConfigurationTest.LOCAL.toString()));

		assertHeard("CHOOSE: Which AI would you like to use?");
		assertTrue(this.person.heard().contains("""
				UNDER: Free to try
				OPTION: Gemini. From Google. Free introductory use in many countries."""),
				"Free to try comes first, though later in the configuration: " + this.person.heard());
		assertTrue(this.person.heard().contains("""
				UNDER: Needs payment before you start
				OPTION: ChatGPT. From OpenAI. Uses your ChatGPT Plus or Pro plan.
				OPTION: Claude. From Anthropic. Requires a paid subscription."""),
				this.person.heard());
		List<String> runs = this.computer.commands.stream().map(Command::describe)
				.filter((command) -> command.startsWith("docker run ")).toList();
		assertEquals(3, runs.size(), "Office Assistant, the AI chosen and the local registry: " + runs);
		assertTrue(runs.get(0).contains(" --name officeassistant "), runs.get(0));
		assertTrue(runs.get(1).contains("ghcr.io/officefloor/officeai-gemini:local"), runs.get(1));
		assertFalse(runs.get(1).contains("officeai-claude"), runs.get(1));
		assertTrue(runs.get(2).contains(" --name officeassistant-registry "), runs.get(2));
		assertEquals("gemini", UserSettings.load(this.home).getChoice("ai"));
	}

	@Test
	public void remembersTheChosenAiOnTheNextStart() {
		this.person.choices.add(0); // Gemini first time
		assertEquals(OfficeBootstrap.SUCCESS, this.run("--config", ConfigurationTest.LOCAL.toString()));

		this.person.heard.clear();
		this.computer.commands.clear();
		assertEquals(OfficeBootstrap.SUCCESS, this.run("--config", ConfigurationTest.LOCAL.toString()));

		assertFalse(this.person.heard().contains("CHOOSE: Which AI would you like to use?"),
				"Should not ask again without setting up again");
		List<String> runs = this.computer.commands.stream().map(Command::describe)
				.filter((command) -> command.startsWith("docker run ")).toList();
		assertEquals(3, runs.size(), "Office Assistant, the AI chosen and the local registry: " + runs);
		assertTrue(runs.get(1).contains("ghcr.io/officefloor/officeai-gemini:local"), runs.get(1));
	}

	@Test
	public void startsThePublishedAiChosen() {
		this.person.choices.add(2); // Claude
		assertEquals(OfficeBootstrap.SUCCESS, this.runPublished());

		assertHeard("CHOOSE: Which AI would you like to use?");
		assertHeard("OPTION: Claude. From Anthropic. Pay Anthropic for what you use.");
		assertTrue(this.computer.ran("docker pull ghcr.io/officefloor/officeai-claude:0.1.0"), this.computer.describe());
		assertFalse(this.computer.ran("docker pull ghcr.io/officefloor/officeai-gemini:0.1.0"),
				"Only the AI chosen is downloaded");
		List<String> runs = this.computer.commands.stream().map(Command::describe)
				.filter((command) -> command.startsWith("docker run ")).toList();
		assertEquals(2, runs.size(), "Office Assistant and the AI chosen: " + runs);
		assertTrue(runs.get(1).contains("ghcr.io/officefloor/officeai-claude:0.1.0"), runs.get(1));
		assertTrue(this.computer.ran("xpra attach --env=GDK_BACKEND=x11 tcp://127.0.0.1:14501"),
				"The AI's own browser, where the person signs in");
	}

	@Test
	public void theChosenAiMustBeAvailable() {
		this.person.choices.add(0); // Gemini, whose image is not built
		this.computer.answer("docker image inspect --format {{.Id}} ghcr.io/officefloor/officeai-gemini:local",
				() -> new Result(1, "", "No such image"));

		assertEquals(OfficeBootstrap.FAILED, this.run("--config", ConfigurationTest.LOCAL.toString()));
		assertHeard("Something went wrong while trying to start Gemini.");
	}

	@Test
	public void keepsTheChosenAiWhenSettingUpAgain() {
		this.person.choices.add(0); // Gemini first time
		assertEquals(OfficeBootstrap.SUCCESS, this.run("--config", ConfigurationTest.LOCAL.toString()));

		this.person.choices.add(0); // Gemini again
		this.person.choices.add(0); // Gemini, asked before the tools
		this.person.choices.add(0); // Docker, shown again when setting up again
		assertEquals(OfficeBootstrap.SUCCESS, this.run("--setup", "--config", ConfigurationTest.LOCAL.toString()));

		assertHeard("Free introductory use in many countries. SELECTED");
	}

	@Test
	public void startsDockerWhenInstalledButNotRunning() {
		AtomicBoolean isRunning = new AtomicBoolean(false);
		this.computer.answer("docker version", () -> isRunning.get() ? Result.success("") : Result.NOT_RUN);
		this.computer.answer("docker --version", () -> Result.success("Docker version 29"));
		this.computer.answer("pkexec systemctl start docker", () -> {
			isRunning.set(true);
			return Result.success("");
		});

		assertEquals(OfficeBootstrap.SUCCESS, this.runPublished());
		assertHeard("Starting Docker.");
		assertTrue(this.computer.ran("pkexec systemctl start docker"));
		assertFalse(this.person.heard().contains("ASKED: Install Docker"), "Nothing installed");
	}

	@Test
	public void installsDockerWhenMissing() {
		AtomicBoolean isInstalled = new AtomicBoolean(false);
		this.computer.answer("docker version", () -> isInstalled.get() ? Result.success("") : Result.NOT_RUN);
		this.computer.answer("docker --version", () -> isInstalled.get() ? Result.success("") : Result.NOT_RUN);
		this.computer.answer("podman version", () -> Result.NOT_RUN);
		this.computer.answer("pkexec sh -c apt-get update && apt-get install -y docker.io", () -> {
			isInstalled.set(true);
			return Result.success("");
		});
		this.person.approvals.add(true);

		assertEquals(OfficeBootstrap.SUCCESS, this.runPublished());
		assertHeard("ASKED: Install Docker now? Docker is free for small businesses.");
		assertHeard("Docker is installed.");
		assertTrue(this.computer.ran("pkexec sh -c apt-get update && apt-get install -y docker.io"));
	}

	/**
	 * Windows without Docker, whose check for WSL ends as told each time.
	 */
	private AtomicBoolean windowsWithoutDocker(Integer... wslStatuses) {
		this.osName = "Windows 11";
		AtomicBoolean isInstalled = new AtomicBoolean(false);
		java.util.Iterator<Integer> statuses = List.of(wslStatuses).iterator();
		java.util.concurrent.atomic.AtomicInteger ready = new java.util.concurrent.atomic.AtomicInteger();
		this.computer.answer("docker version", () -> isInstalled.get() ? Result.success("") : Result.NOT_RUN);
		this.computer.answer("docker --version", () -> isInstalled.get() ? Result.success("") : Result.NOT_RUN);
		this.computer.answer("podman version", () -> Result.NOT_RUN);
		this.computer.answer("powershell -NoProfile -NonInteractive -Command $ErrorActionPreference = 'Stop'; $version",
				() -> {
					// Whether it can run Docker, adding WSL, then whether what was added is ready
					int status = statuses.next();
					boolean isBefore = (status == 2) || (status == 1223);
					ready.set(isBefore ? 0 : status);
					return new Result(isBefore ? status : 0, "", "");
				});
		this.computer.answer("powershell -NoProfile -NonInteractive -Command $ErrorActionPreference = 'Stop'; $log",
				() -> new Result(ready.get(), (ready.get() == 1) ? "Forbidden (403)" : "", ""));
		this.computer.answer("powershell -NoProfile -NonInteractive -Command $ErrorActionPreference = 'Stop'; $path",
				() -> Result.success(""));
		this.computer.answer("reg add", () -> Result.success(""));
		this.computer.succeed("shutdown");
		this.computer.answer("powershell -NoProfile -NonInteractive -Command $ErrorActionPreference = 'Stop'; $newest", () -> {
			isInstalled.set(true);
			return Result.success("");
		});
		return isInstalled;
	}

	@Test
	public void restartsForWslThenCarriesOnWithoutAskingAgain() {
		AtomicBoolean isInstalled = this.windowsWithoutDocker(3010, 0);
		this.person.approvals.addAll(List.of(true, true));
		assertEquals(OfficeBootstrap.RESTARTING, this.runPublished());
		assertHeard("Office Assistant then opens again by itself, once you sign in, and carries on. Restart now?");
		assertTrue(this.computer.ran("shutdown /r /t 5"));
		assertTrue(this.computer.find("powershell -NoProfile -NonInteractive -Command $ErrorActionPreference = 'Stop'; $path")
				.describe().contains("RunOnce'; if (-not (Test-Path $key))"), "Keeps what other programs have there");
		assertFalse(isInstalled.get(), "Docker is installed only once what it needs is there");

		// Opened again after restarting, with nothing more to approve
		this.person.heard.clear();
		assertEquals(OfficeBootstrap.SUCCESS, this.runPublished());
		assertHeard("Docker is installed.");
		assertFalse(this.person.heard().contains("ASKED: Install Docker"), this.person.heard());
	}

	@Test
	public void restartsOnlyWhenThePersonSays() {
		this.windowsWithoutDocker(3010);
		this.person.approvals.addAll(List.of(true, false));
		assertEquals(OfficeBootstrap.RESTARTING, this.runPublished());
		assertFalse(this.computer.ran("shutdown"));
		assertHeard("Restart your computer when you are ready. Office Assistant then opens again by itself");
	}

	@Test
	public void restartingAgainDoesNotHelp() {
		this.windowsWithoutDocker(3010, 3010);
		this.person.approvals.addAll(List.of(true, true));
		assertEquals(OfficeBootstrap.RESTARTING, this.runPublished());
		assertEquals(OfficeBootstrap.FAILED, this.runPublished());
		assertHeard("The computer needs to restart first");
		assertEquals(1, this.count("shutdown"));
	}

	/**
	 * Start of the command asking the computer its make and processor.
	 */
	private static final String COMPUTER = "powershell -NoProfile -NonInteractive -Command (Get-CimInstance Win32_ComputerSystem)";

	/**
	 * Start of the command restarting into the computer's settings.
	 */
	private static final String OPEN_SETTINGS = "powershell -NoProfile -NonInteractive -Command $ErrorActionPreference = 'Stop'; try { $restart";

	@Test
	public void guidesToTurnOnVirtualisationThenCarriesOn() {
		// Off, then on but WSL needs a restart of its own, then ready
		AtomicBoolean isInstalled = this.windowsWithoutDocker(2, 3010, 0);
		this.computer.answer(COMPUTER, () -> Result.success("HP\r\nAuthenticAMD\r\n"));
		this.computer.succeed(OPEN_SETTINGS);
		this.person.approvals.addAll(List.of(true, true));
		assertEquals(OfficeBootstrap.RESTARTING, this.runPublished());
		assertHeard("On an HP computer:");
		assertHeard("Find Virtualization Technology, or SVM Mode.");
		assertHeard("ASKED: Restart and open the settings?");
		assertTrue(this.computer.find(OPEN_SETTINGS).describe().contains("'/r', '/fw'"));
		assertFalse(isInstalled.get(), "Before Docker is downloaded");

		// The restart after it is still asked for, with nothing approved again
		this.person.heard.clear();
		this.person.approvals.add(true);
		assertEquals(OfficeBootstrap.RESTARTING, this.runPublished());
		assertHeard("Restart now?");
		assertFalse(this.person.heard().contains("ASKED: Install Docker"), this.person.heard());
		assertEquals(OfficeBootstrap.SUCCESS, this.runPublished());
		assertHeard("Docker is installed.");
	}

	@Test
	public void guidesAgainWhenTheSettingIsStillOff() {
		this.windowsWithoutDocker(2, 2);
		this.computer.answer(COMPUTER, () -> Result.success("LENOVO\r\nGenuineIntel"));
		this.computer.succeed(OPEN_SETTINGS);
		this.person.approvals.addAll(List.of(true, true));
		assertEquals(OfficeBootstrap.RESTARTING, this.runPublished());
		this.person.heard.clear();
		assertEquals(OfficeBootstrap.NOT_APPROVED, this.runPublished());
		assertHeard("On a Lenovo computer:");
		assertHeard("Change the setting when you are ready.");
		assertEquals(1, this.count(OPEN_SETTINGS), "Not now restarts nothing");
	}

	@Test
	public void saysWhyWindowsDidNotAddWsl() {
		AtomicBoolean isInstalled = this.windowsWithoutDocker(1);
		this.person.approvals.add(true);
		assertEquals(OfficeBootstrap.FAILED, this.runPublished());
		assertHeard("Forbidden (403)");
		assertFalse(isInstalled.get(), "Said before Docker is downloaded");
	}

	@Test
	public void leavesDockerForEveryoneWhenItDoesNotStart() {
		AtomicBoolean isInstalled = this.windowsWithoutDocker(5);
		this.person.approvals.add(true);
		assertEquals(OfficeBootstrap.FAILED, this.runPublished());
		assertHeard("Docker is already installed on this computer for everyone who uses it, but it does not start.");
		assertHeard("Paste the message below into your AI");
		assertHeard("You can chat with ");
		assertFalse(isInstalled.get(), "Said before Docker is downloaded");
	}

	@Test
	public void guidesWithoutKnowingTheComputer() {
		this.windowsWithoutDocker(2);
		this.person.approvals.add(true);
		assertEquals(OfficeBootstrap.NOT_APPROVED, this.runPublished());
		assertHeard("On your computer:");
		assertHeard("Find Intel Virtualization Technology, Intel VT-x or VMX, or SVM Mode, SVM or AMD-V.");
	}

	@Test
	public void asksForPermissionAgainThenOpensTheSettingsByKey() {
		this.windowsWithoutDocker(2);
		this.computer.answer(COMPUTER, () -> Result.success("Dell Inc.\r\nGenuineIntel"));
		java.util.Iterator<Integer> statuses = List.of(1223, 203).iterator();
		this.computer.answer(OPEN_SETTINGS, () -> new Result(statuses.next(), "", ""));
		this.person.approvals.addAll(List.of(true, true, true, true));
		assertEquals(OfficeBootstrap.RESTARTING, this.runPublished());
		assertHeard("Windows was not given permission. Press the button again");
		assertHeard("1. As soon as your computer turns off and starts again, press F2 again and again");
		assertTrue(this.computer.ran("shutdown /r /t 5"));
	}

	@Test
	public void installsXpraWhenMissing() {
		AtomicBoolean isInstalled = new AtomicBoolean(false);
		this.computer.answer("xpra --version", () -> isInstalled.get() ? Result.success("") : Result.NOT_RUN);
		this.computer.answer("pkexec sh -c mkdir -p /usr/share/keyrings", () -> {
			isInstalled.set(true);
			return Result.success("");
		});
		this.person.approvals.add(true);

		assertEquals(OfficeBootstrap.SUCCESS, this.runPublished());
		assertHeard("ASKED: Install xpra now? Free.");
		assertTrue(this.computer.ran("pkexec sh -c mkdir -p /usr/share/keyrings"), this.computer.describe());
		assertTrue(this.computer.ran("xpra attach"));
	}

	@Test
	public void usesPodmanWhenAlreadyInstalled() {
		this.computer.answer("docker version", () -> Result.NOT_RUN);
		this.computer.answer("docker --version", () -> Result.NOT_RUN);
		this.computer.succeed("podman version");
		this.computer.succeed("podman pull");
		this.computer.answer("podman image inspect", () -> Result.success("abc"));
		this.computer.succeed("podman container rm");
		this.computer.succeed("podman run");
		this.computer.succeed("podman exec");

		assertEquals(OfficeBootstrap.SUCCESS, this.runPublished());
		assertTrue(this.computer.ran("podman run"), this.computer.describe());
		assertTrue(this.computer.find("podman run").describe().contains(" --userns=keep-id "),
				this.computer.describe());
		assertFalse(this.person.heard().contains("ASKED: Install Docker"), "Podman is already there");
	}

	@Test
	public void optionalContainerNotAvailableIsSkipped() throws IOException {
		String config = this.configure("""
				{ "id": "extra", "title": "An extra", "name": "officeassistant-extra",
				  "image": "ghcr.io/officefloor/extra:0.1.0", "pull": false, "required": false,
				  "runArguments": ["--restart", "unless-stopped"], "timeoutSeconds": 30 }""");
		this.computer.answer("docker image inspect --format {{.Id}} ghcr.io/officefloor/extra:0.1.0",
				() -> new Result(1, "", "No such image"));

		assertEquals(OfficeBootstrap.SUCCESS, this.run("--config", config));
		assertHeard("An extra is not available yet, so carrying on without it.");
		assertEquals(2, this.count("docker run "), "Only Office Assistant and the AI start");
	}

	@Test
	public void startsEveryContainer() throws IOException {
		String config = this.configure("""
				{ "id": "extra", "title": "An extra", "name": "officeassistant-extra",
				  "image": "ghcr.io/officefloor/extra:0.1.0", "pull": false, "required": true,
				  "runArguments": ["--restart", "unless-stopped"], "timeoutSeconds": 30 }""");

		assertEquals(OfficeBootstrap.SUCCESS, this.run("--config", config));
		assertEquals(3, this.count("docker run "), this.computer.describe());
		List<String> runs = this.computer.commands.stream().map(Command::describe)
				.filter((command) -> command.startsWith("docker run ")).toList();
		assertTrue(runs.get(0).contains(" --name officeassistant "), runs.get(0));
		assertTrue(runs.get(1).contains(" --name officeassistant-ai "), runs.get(1));
		assertTrue(runs.get(2).contains(" --name officeassistant-extra "), runs.get(2));
	}

	@Test
	public void tellsOfficeAssistantItsConfiguration() {
		assertEquals(OfficeBootstrap.SUCCESS, this.runPublished());
		String run = this.computer.find("docker run").describe();
		assertTrue(run.contains(" OFFICEASSISTANT_IMAGE=ghcr.io/officefloor/officeassistant:"), run);
		// Where it was read, here the published file
		assertTrue(run.contains(" OFFICEASSISTANT_CONFIGURATION="
				+ ConfigurationTest.PUBLISHED.toAbsolutePath().normalize() + " "), run);
		assertTrue(run.contains(" OFFICEASSISTANT_CONFIGURATION_KEY=" + TestKey.publicKey().strip() + " "), run);
	}

	@Test
	public void setUpAgainShowsWhatIsInstalled() {
		UserSettings.load(this.home).setTool("engine", "docker");
		this.person.choices.add(0); // Gemini, asked before the tools
		this.person.choices.add(0); // Docker, already installed

		assertEquals(OfficeBootstrap.SUCCESS, this.run("--setup", "--config", ConfigurationTest.PUBLISHED.toString()));
		assertHeard("HEADING: Setting up Office Assistant again");
		assertHeard("CHOOSE: A container engine, which runs Office Assistant and its AI");
		assertHeard("INSTALLED: Docker. Docker is free for small businesses. On Windows and Mac, by installing it "
				+ "you agree to Docker's terms, at https://www.docker.com/legal/docker-subscription-service-agreement/\n");
		assertHeard("OPTION: Podman. Always free.\n");
		assertFalse(this.person.heard().contains("ASKED: Install"), "Nothing installed, as Docker is already there");
		assertTrue(this.computer.ran("docker run"), this.computer.describe());
	}

	@Test
	public void setUpAgainListsWhatIsInstalledFirst() {
		this.computer.answer("docker version", () -> Result.NOT_RUN);
		this.computer.answer("docker --version", () -> Result.NOT_RUN);
		this.computer.succeed("podman version");
		this.computer.succeed("podman pull");
		this.computer.answer("podman image inspect", () -> Result.success("abc"));
		this.computer.succeed("podman container rm");
		this.computer.succeed("podman run");
		this.computer.succeed("podman exec");
		this.person.choices.add(0); // Gemini, asked before the tools
		this.person.choices.add(0); // Podman, the only one installed

		assertEquals(OfficeBootstrap.SUCCESS, this.run("--setup", "--config", ConfigurationTest.PUBLISHED.toString()));
		String heard = this.person.heard();
		assertTrue(heard.contains("INSTALLED: Podman. "), heard);
		assertTrue(heard.indexOf("INSTALLED: Podman. ") < heard.indexOf("OPTION: Docker. "), heard);
		assertEquals("podman", UserSettings.load(this.home).getTool("engine"));
	}

	@Test
	public void displayFailureOpensTheBrowser() {
		this.computer.answer("xpra attach", () -> Result.NOT_RUN);
		assertEquals(OfficeBootstrap.SUCCESS, this.runPublished());
		assertTrue(this.computer.ran("xdg-open http://localhost:7878"), this.computer.describe());
		assertHeard("Office Assistant is open in your browser, at http://localhost:7878");
	}

	private String fingerprint() {
		this.runPublished();
		String run = this.computer.find("docker run").describe();
		this.computer.commands.clear();
		this.person.heard.clear();
		return run.split("net.officefloor.bootstrap.run=")[1].split(" ")[0];
	}

	@Test
	public void sameImageAlreadyRunning() {
		String fingerprint = this.fingerprint();
		this.computer.answer("docker container inspect", () -> Result.success("true sha256:new " + fingerprint));
		assertEquals(OfficeBootstrap.SUCCESS, this.runPublished());
		assertHeard("Office Assistant is already running.");
		assertFalse(this.computer.ran("docker run --detach --name officeassistant --label"), this.computer.describe());
	}

	@Test
	public void startedDifferentlyIsRestarted() {
		this.fingerprint();
		this.computer.answer("docker container inspect", () -> Result.success("true sha256:new 0123456789abcdef"));
		assertEquals(OfficeBootstrap.SUCCESS, this.runPublished());
		assertTrue(this.computer.ran("docker run"), "Started again, as the configuration changed");
	}

	@Test
	public void olderImageIsReplaced() {
		String fingerprint = this.fingerprint();
		this.computer.answer("docker container inspect", () -> Result.success("true sha256:old " + fingerprint));
		assertEquals(OfficeBootstrap.SUCCESS, this.runPublished());
		assertTrue(this.computer.ran("docker run"), "Started from the newer image");
	}

	@Test
	public void imageNotDownloadable() {
		this.computer.answer("docker pull", () -> new Result(1, "", "network unreachable"));
		this.computer.answer("docker image inspect", () -> new Result(1, "", "No such image"));
		assertEquals(OfficeBootstrap.FAILED, this.runPublished());
		assertHeard("Something went wrong while trying to get Office Assistant.");
		assertTrue(this.person.heard().contains("network unreachable"), this.person.heard());
	}

	@Test
	public void failedInstallGivesMessageForTheAi() {
		AtomicBoolean isInstalled = new AtomicBoolean(false);
		this.computer.answer("docker version", () -> isInstalled.get() ? Result.success("") : Result.NOT_RUN);
		this.computer.answer("docker --version", () -> isInstalled.get() ? Result.success("") : Result.NOT_RUN);
		this.computer.answer("podman version", () -> Result.NOT_RUN);
		this.computer.answer("pkexec sh -c apt-get update && apt-get install -y docker.io", () -> new Result(1,
				"Reading package lists", "Unable to locate package docker.io"));
		this.person.approvals.add(true);

		assertEquals(OfficeBootstrap.FAILED, this.runPublished());
		assertHeard("Something went wrong while trying to install Docker.");
		assertHeard("Paste the message below into your AI");
		String heard = this.person.heard();
		assertTrue(heard.contains("Step:      Install Docker"), heard);
		assertTrue(heard.contains("Unable to locate package docker.io"), heard);
		assertTrue(heard.contains("Docker Desktop needs administrator rights"), "Known causes given: " + heard);
		assertFalse(heard.contains(this.home.toString()), "No personal paths: " + heard);
	}

	@Test
	public void notAnswering() throws IOException {
		Path config = this.home.resolve("quick.json");
		Files.writeString(config, Files.readString(ConfigurationTest.PUBLISHED)
				.replace("\"timeoutSeconds\": 120", "\"timeoutSeconds\": 1"));
		this.isAnswering = false;
		assertEquals(OfficeBootstrap.FAILED, this.run("--config", config.toString()));
		assertHeard("Something went wrong while trying to start Office Assistant.");
		assertFalse(this.computer.ran("xpra attach"));
	}

	/**
	 * Serves the configuration at its address, with its signature.
	 */
	private void serve(String json, String signature) {
		String location = this.key.location();
		this.fetcher = (url) -> {
			if (url.equals(location)) {
				return json;
			} else if (url.equals(location + ".sig")) {
				return signature;
			}
			throw new IOException("Not found: " + url);
		};
	}

	private void keep(String json, String signature) throws IOException {
		Path folder = UserSettings.folder(this.home);
		Files.createDirectories(folder);
		Files.writeString(folder.resolve(UserSettings.CONFIGURATION_FILE), json);
		Files.writeString(folder.resolve(UserSettings.CONFIGURATION_FILE + ".sig"), signature);
	}

	@Test
	public void usesConfigurationFromLastTime() throws IOException {
		String published = Files.readString(ConfigurationTest.PUBLISHED);
		this.keep(published, TestKey.sign(published));
		assertEquals(OfficeBootstrap.SUCCESS, this.run());
		assertHeard("Could not use the setup instructions from " + this.key.location()
				+ ", so using those from last time.");
	}

	@Test
	public void keepsConfigurationRead() throws IOException {
		String published = Files.readString(ConfigurationTest.PUBLISHED);
		String signature = TestKey.sign(published);
		this.serve(published, signature);
		assertEquals(OfficeBootstrap.SUCCESS, this.run());
		Path folder = UserSettings.folder(this.home);
		assertEquals(published, Files.readString(folder.resolve(UserSettings.CONFIGURATION_FILE)));
		assertEquals(signature, Files.readString(folder.resolve(UserSettings.CONFIGURATION_FILE + ".sig")));
	}

	@Test
	public void readsOwnGeneration() throws IOException {
		this.key = ConfigurationKey.of("5", TestKey.publicKey());
		String published = Files.readString(ConfigurationTest.PUBLISHED);
		this.serve(published, TestKey.sign(published));
		assertEquals(OfficeBootstrap.SUCCESS, this.run());
		assertEquals("https://bootstrap.officefloor.net/5/configuration.json", this.key.location());
	}

	@Test
	public void fileNotSigned() throws IOException {
		this.isSigningFiles = false;
		Path config = Files.copy(ConfigurationTest.PUBLISHED, this.home.resolve("unsigned.json"));
		assertEquals(OfficeBootstrap.FAILED, this.run("--config", config.toString()));
		assertHeard("its signature could not be read");
		assertNull(this.computer.find("docker"), "Nothing run");
	}

	@Test
	public void fileSignedByOther() throws IOException {
		this.isSigningFiles = false;
		Path config = Files.copy(ConfigurationTest.PUBLISHED, this.home.resolve("other.json"));
		Files.writeString(Path.of(config + ".sig"), TestKey.signByOther(Files.readString(config)));
		assertEquals(OfficeBootstrap.FAILED, this.run("--config", config.toString()));
		assertHeard("not signed by Office Assistant");
		assertNull(this.computer.find("docker"), "Nothing run");
	}

	@Test
	public void fileAsksToUpgrade() throws IOException {
		this.isSigningFiles = false;
		Path config = Files.writeString(this.home.resolve("old.json"), "upgrade\n");
		assertEquals(OfficeBootstrap.FAILED, this.run("--config", config.toString()));
		assertHeard("Download the newest Office Assistant from https://bootstrap.officefloor.net/download/");
	}

	@Test
	public void notSigned() throws IOException {
		String published = Files.readString(ConfigurationTest.PUBLISHED);
		this.serve(published, TestKey.signByOther(published));
		assertEquals(OfficeBootstrap.FAILED, this.run());
		assertHeard("not signed by Office Assistant");
		assertNull(this.computer.find("docker"), "Nothing run");
	}

	@Test
	public void changedSinceSigned() throws IOException {
		String published = Files.readString(ConfigurationTest.PUBLISHED);
		this.serve(published.replace(IMAGE, "example.com/other:1"), TestKey.sign(published));
		assertEquals(OfficeBootstrap.FAILED, this.run());
		assertHeard("not signed by Office Assistant");
		assertNull(this.computer.find("docker"), "Nothing run");
	}

	@Test
	public void noSignature() throws IOException {
		String published = Files.readString(ConfigurationTest.PUBLISHED);
		String location = this.key.location();
		this.fetcher = (url) -> {
			if (url.equals(location)) {
				return published;
			}
			throw new IOException("Not found: " + url);
		};
		assertEquals(OfficeBootstrap.FAILED, this.run());
		assertHeard("signature could not be read");
		assertNull(this.computer.find("docker"), "Nothing run");
	}

	@Test
	public void notSignedUsesSignedFromLastTime() throws IOException {
		String published = Files.readString(ConfigurationTest.PUBLISHED);
		this.keep(published, TestKey.sign(published));
		this.serve(published.replace(IMAGE, "example.com/other:1"), TestKey.signByOther(published));
		assertEquals(OfficeBootstrap.SUCCESS, this.run());
		assertHeard("so using those from last time");
		assertFalse(this.computer.ran("docker pull example.com/other:1"));
	}

	@Test
	public void keptCopyChangedIsNotUsed() throws IOException {
		String published = Files.readString(ConfigurationTest.PUBLISHED);
		this.keep(published.replace(IMAGE, "example.com/other:1"), TestKey.sign(published));
		assertEquals(OfficeBootstrap.FAILED, this.run());
		assertHeard("Check this computer is connected to the internet");
		assertNull(this.computer.find("docker"), "Nothing run");
	}

	@Test
	public void upgradeRequired() throws IOException {
		String published = Files.readString(ConfigurationTest.PUBLISHED);
		this.keep(published, TestKey.sign(published));
		this.serve("upgrade\n", "not needed");
		assertEquals(OfficeBootstrap.FAILED, this.run());
		assertHeard("Download the newest Office Assistant from " + ConfigurationKey.DOWNLOAD);
		assertNull(this.computer.find("docker"), "Nothing run, not even what was kept from last time");
	}

	@Test
	public void builtWithoutKey() throws IOException {
		this.key = null;
		this.fetcher = (url) -> {
			throw new AssertionError("Nothing read without a key to check it: " + url);
		};
		assertEquals(OfficeBootstrap.FAILED, this.run());
		assertHeard("built without the key that checks its setup instructions");
	}

	@Test
	public void addressGivenIsChecked() throws IOException {
		String published = Files.readString(ConfigurationTest.PUBLISHED);
		this.fetcher = (url) -> url.endsWith(".sig") ? TestKey.signByOther(published) : published;
		assertEquals(OfficeBootstrap.FAILED, this.run("--config", "https://example.com/configuration.json"));
		assertHeard("not signed by Office Assistant");
	}

	@Test
	public void noConfiguration() {
		assertEquals(OfficeBootstrap.FAILED, this.run());
		assertHeard("Something went wrong while trying to read the setup instructions.");
		assertTrue(this.person.heard().contains("Check this computer is connected to the internet"),
				this.person.heard());
	}

	@Test
	public void onlyHttps() {
		assertEquals(OfficeBootstrap.FAILED, this.run("--config", "http://example.com/configuration.json"));
		assertTrue(this.person.heard().contains("only read over HTTPS"), this.person.heard());
	}

	@Test
	public void tooOld() throws IOException {
		Path config = this.home.resolve("newer.json");
		Files.writeString(config, Files.readString(ConfigurationTest.PUBLISHED)
				.replace("\"minimumBootstrap\": \"0.2.0\"", "\"minimumBootstrap\": \"99.0.0\""));
		assertEquals(OfficeBootstrap.FAILED, this.run("--config", config.toString()));
		assertTrue(this.person.heard().contains("Download the newest Office Assistant"), this.person.heard());
		assertNull(this.computer.find("docker"), "Nothing run");
	}

}
