package net.officefloor.bootstrap;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Stream;

import net.officefloor.bootstrap.CommandRunner.Command;
import net.officefloor.bootstrap.CommandRunner.Mode;
import net.officefloor.bootstrap.Configuration.Component;
import net.officefloor.bootstrap.Configuration.ToolGroup;

/**
 * <p>
 * The program a person downloads to start OfficeAssistant.
 * <p>
 * It follows the configuration it downloads, in stages: the tools, such as
 * Docker and xpra, then the containers, then the browser window that shows
 * OfficeAssistant. Each stage checks what is already there first, so running it
 * again carries on where it stopped.
 */
public class OfficeBootstrap {

	/**
	 * Exit status when OfficeAssistant is ready.
	 */
	public static final int SUCCESS = 0;

	/**
	 * Exit status when a step failed.
	 */
	public static final int FAILED = 1;

	/**
	 * Exit status when the person chose not to go on.
	 */
	public static final int NOT_APPROVED = 2;

	/**
	 * Exit status when the computer must restart, before carrying on.
	 */
	public static final int RESTARTING = 4;

	/**
	 * Exit status when the arguments are wrong.
	 */
	public static final int WRONG_ARGUMENTS = 3;

	/**
	 * Longest to wait for checking whether something answers.
	 */
	private static final Duration DETECT_TIMEOUT = Duration.ofSeconds(30);

	/**
	 * Longest to wait for a command checking whether the display answers.
	 */
	private static final Duration DISPLAY_READY_TIMEOUT = Duration.ofSeconds(10);

	/**
	 * Longest to wait for something installed to start, such as Docker Desktop.
	 */
	private static final Duration START_TIMEOUT = Duration.ofMinutes(3);

	/**
	 * Shortest time the setup page is shown before opening OfficeAssistant. A
	 * short setup still leaves time to see the page and to press Set up again.
	 */
	private static final Duration MINIMUM_PAGE_TIME = Duration.ofSeconds(3);

	/**
	 * What the program works with, so tests can stand in for the computer.
	 *
	 * @param commands   {@link CommandRunner}.
	 * @param downloader {@link Downloader}.
	 * @param readiness  {@link Readiness}.
	 * @param fetcher    {@link ConfigurationSource.Fetcher}.
	 * @param key        {@link ConfigurationKey} the configuration from its
	 *                   address must be signed by, or <code>null</code> if built
	 *                   without one.
	 * @param person     {@link Person}.
	 * @param home       Person's home folder.
	 * @param userName   Person's user name on the computer.
	 * @param osName     Name of the system, as <code>os.name</code>.
	 * @param osArch     Architecture, as <code>os.arch</code>.
	 * @param out        Where messages for the person are written.
	 */
	public record Environment(CommandRunner commands, Downloader downloader, Readiness readiness,
			ConfigurationSource.Fetcher fetcher, ConfigurationKey key, Person person, Path home, String userName,
			String osName, String osArch, PrintStream out) {

		/**
		 * Obtains the system, as named in the configuration.
		 *
		 * @return <code>linux</code>, <code>mac</code> or <code>windows</code>.
		 */
		public String system() {
			String os = this.osName.toLowerCase(Locale.ROOT);
			return os.contains("win") ? "windows" : os.contains("mac") ? "mac" : "linux";
		}

		/**
		 * Obtains the architecture, as named in the configuration.
		 *
		 * @return <code>x64</code> or <code>arm64</code>.
		 */
		public String arch() {
			String arch = this.osArch.toLowerCase(Locale.ROOT);
			return (arch.contains("aarch64") || arch.contains("arm64")) ? "arm64" : "x64";
		}
	}

	/**
	 * Runs the program.
	 *
	 * @param args Arguments.
	 */
	public static void main(String... args) {
		Path home = Path.of(System.getProperty("user.home"));
		String osName = System.getProperty("os.name", "");
		CommandRunner commands = new ProcessCommandRunner();
		Readiness readiness = Readiness.http();

		// The browser, unless asked for this window or only the version
		List<String> arguments = new ArrayList<>(List.of(args));
		boolean isConsole = arguments.remove("--console") || arguments.contains("--version")
				|| arguments.contains("--help");
		Person person = null;
		BrowserPerson browser = null;
		Path running = UserSettings.folder(home).resolve(RUNNING_FILE);
		if (!isConsole) {

			// Already running, such as after its page was closed, so show that page again
			try {
				if (Files.isRegularFile(running)) {
					String url = Files.readString(running, StandardCharsets.UTF_8).trim();
					if (readiness.isAnswering(url + "state") && Browser.open(commands, osName, url)) {
						System.out.println("Office Assistant's setup is already running, at " + url);
						System.exit(SUCCESS);
					}
				}
			} catch (IOException ex) {
				// Start afresh
			}

			// A page in the person's browser
			try {
				browser = new BrowserPerson();
				if (Browser.open(commands, osName, browser.getUrl())) {
					person = browser;
					Files.createDirectories(running.getParent());
					Files.writeString(running, browser.getUrl(), StandardCharsets.UTF_8);
					System.out.println("Office Assistant's setup is open in your browser, at " + browser.getUrl());
					browser.awaitOpened();
				} else {
					browser.close();
					browser = null;
					System.out.println("Could not open your browser, so carrying on in this window.");
				}
			} catch (IOException ex) {
				if (browser != null) {
					browser.close();
					browser = null;
				}
				System.out.println("Could not show Office Assistant's setup in your browser, so carrying on in this window.");
			}
		}
		if (person == null) {
			person = new ConsolePerson(new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8)),
					System.out);
		}

		Environment environment = new Environment(commands,
				Downloader.https(UserSettings.folder(home).resolve("downloads")), readiness,
				ConfigurationSource.https(), ConfigurationKey.builtIn(), person, home,
				System.getProperty("user.name", ""), osName,
				System.getProperty("os.arch", ""), System.out);
		int status = new OfficeBootstrap(environment).run(arguments.toArray(String[]::new));
		if (browser != null) {
			browser.close();
			try {
				Files.deleteIfExists(running);
			} catch (IOException ex) {
				// Only means the next run checks a page no longer there
			}
		}
		System.exit(status);
	}

	/**
	 * AI the person chose, whose own chat helps should the setup fail, or
	 * <code>null</code> until chosen.
	 */
	private Configuration.Container ai = null;

	/**
	 * Exit status of a command Windows was not given permission to run.
	 */
	private static final int NO_PERMISSION = 1223;

	/**
	 * File holding the address of the setup's page while it runs, so running the
	 * program again shows that page instead of starting twice.
	 */
	public static final String RUNNING_FILE = "running";

	/**
	 * The person chose not to go on.
	 */
	private static class NotApproved extends Exception {

		private static final long serialVersionUID = 1L;

		private NotApproved(String message) {
			super(message);
		}
	}

	/**
	 * The person asked to set up again.
	 */
	private static class SetUpAgain extends Exception {

		private static final long serialVersionUID = 1L;
	}

	/**
	 * Something installed and answering.
	 *
	 * @param component What is installed.
	 * @param program   Program that answered.
	 */
	private record Installed(Component component, String program) {
	}

	/**
	 * Result of checking whether something is installed.
	 *
	 * @param program Program that answered, or <code>null</code>.
	 * @param command Last command tried.
	 * @param result  Result of the last command tried.
	 */
	private record Detected(String program, String command, CommandRunner.Result result) {
	}

	/**
	 * {@link Environment}.
	 */
	private final Environment environment;

	/**
	 * {@link Person}.
	 */
	private final Person person;

	/**
	 * {@link StepRunner}.
	 */
	private final StepRunner steps;

	/**
	 * Whether setting up again: every choice is shown again, with what is
	 * already installed.
	 */
	private boolean isSetUpAgain = false;

	/**
	 * Person's full name, once read, so it is removed from any message for the
	 * person's AI.
	 */
	private String userFullName = null;

	/**
	 * What is happening now, in plain words.
	 */
	private String progressActivity = "Starting the checks.";

	/**
	 * Parts of the setup done.
	 */
	private int partsDone = 0;

	/**
	 * Parts of the setup in all, or <code>0</code> until known.
	 */
	private int partsTotal = 0;

	/**
	 * Instantiate.
	 *
	 * @param environment {@link Environment}.
	 */
	public OfficeBootstrap(Environment environment) {
		this.environment = environment;
		this.person = environment.person();
		this.steps = new StepRunner(environment.commands(), environment.downloader(), environment.readiness(),
				environment.person());
	}

	/**
	 * Runs the program.
	 *
	 * @param args Arguments.
	 * @return Exit status.
	 */
	public int run(String... args) {

		// Read the arguments
		// Its own generation's configuration, unless given another
		ConfigurationKey key = this.environment.key();
		String location = (key != null) ? key.location() : ConfigurationKey.SITE + "configuration.json";
		for (int i = 0; i < args.length; i++) {
			switch (args[i]) {
			case "--version":
				this.environment.out().println(Version.get());
				return SUCCESS;
			case "--setup":
				this.isSetUpAgain = true;
				break;
			case "--config":
				if (i + 1 >= args.length) {
					this.environment.out().println("--config needs a file or an https address");
					return WRONG_ARGUMENTS;
				}
				location = args[++i];
				break;
			default:
				this.environment.out()
						.println("Usage: officeassistant [--setup] [--config <file or https address>] [--console] [--version]");
				return WRONG_ARGUMENTS;
			}
		}

		// Say who we are, by the name the person knows
		this.person.tell("Office Assistant " + Version.get());
		try {
			while (true) {
				try {
					this.setUp(location);
					return SUCCESS;
				} catch (SetUpAgain ex) {
					this.isSetUpAgain = true;
				} catch (NotApproved ex) {
					if (this.person.takeSetUpAgainRequest()) {
						this.isSetUpAgain = true;
						continue;
					}
					this.person.heading("Office Assistant was not set up");
					this.person.tell(ex.getMessage());
					this.person.tell("Nothing more was changed. Run Office Assistant again whenever you are ready.");
					this.progress("The setup has stopped.");
					return NOT_APPROVED;
				} catch (GuideNeeded ex) {
					return this.openSettings(ex.getGuide());
				} catch (RestartNeeded ex) {
					if (ex.isAsking()) {
						this.restart();
						return RESTARTING;
					}
					this.report(ex);
					return FAILED;
				} catch (StepFailure failure) {
					this.report(failure);
					return FAILED;
				}
			}
		} finally {
			this.person.finish();
		}
	}

	/**
	 * Shows the failure, with the message for the person's AI.
	 *
	 * @param failure {@link StepFailure}.
	 */
	private void report(StepFailure failure) {
		String message = FailureReport.create(failure, FailureReport.describeComputer(),
				this.environment.home().toString(), this.environment.userName(), this.userFullName);
		String detail = FailureReport.redact(failure.getMessage(), this.environment.home().toString(),
				this.environment.userName(), this.userFullName);
		this.person.failed(new Person.Failure(
				"Something went wrong while trying to " + lowerFirst(failure.getStep()) + ".",
				detail.endsWith(".") ? detail : detail + ".", message,
				(this.ai == null) ? "" : this.ai.title(), (this.ai == null) ? "" : this.ai.chat()));
	}

	private static String lowerFirst(String text) {
		return text.isEmpty() ? text : Character.toLowerCase(text.charAt(0)) + text.substring(1);
	}

	/**
	 * Restarts the setup when the person asked to set up again.
	 *
	 * @throws SetUpAgain If the person asked to set up again.
	 */
	private void checkSetUpAgain() throws SetUpAgain {
		if (this.person.takeSetUpAgainRequest()) {
			throw new SetUpAgain();
		}
	}

	/**
	 * Asks the person which container to start from each group, such as which AI.
	 *
	 * @param configuration Configuration.
	 * @param settings      {@link UserSettings}.
	 * @param placeholders  {@link Placeholders}.
	 * @return Identifier chosen for each group.
	 * @throws StepFailure If the configuration can not be read.
	 * @throws SetUpAgain  If the person asked to set up again.
	 */
	private Map<String, String> chooseContainers(Configuration configuration, UserSettings settings,
			Placeholders placeholders) throws StepFailure, SetUpAgain {
		Map<String, List<Configuration.Container>> groups = new LinkedHashMap<>();
		for (Configuration.Container container : configuration.containers()) {
			if (container.enabled() && !container.choice().isBlank()) {
				groups.computeIfAbsent(container.choice(), (key) -> new ArrayList<>()).add(container);
			}
		}
		Map<String, String> chosen = new LinkedHashMap<>();
		for (Map.Entry<String, List<Configuration.Container>> group : groups.entrySet()) {
			// Free to try first, so the person can get somewhere before paying,
			// then by name, as OfficeAssistant favours no AI
			List<Configuration.Container> options = group.getValue().stream()
					.sorted(Comparator.comparing(Configuration.Container::free).reversed()
							.thenComparing(Configuration.Container::title)).toList();
			String previous = settings.getChoice(group.getKey());
			int previousIndex = indexOf(options, previous);
			boolean chooseAgain = this.isSetUpAgain || (previousIndex < 0);
			Configuration.Container selection;
			if (chooseAgain && (options.size() > 1)) {
				List<Person.Option> offered = new ArrayList<>();
				for (Configuration.Container option : options) {
					offered.add(new Person.Option(this.expand(placeholders, option.title()),
							sentences(this.expand(placeholders, option.description()),
									this.expand(placeholders, option.cost())),
							option.free() ? FREE_TO_TRY : PAYMENT_NEEDED, false, option.id().equals(previous)));
				}
				int index = this.person.choose(choiceTitle(group.getKey()), offered);
				if (index < 0) {
					this.checkSetUpAgain();
					index = previousIndex;
					if (index < 0) {
						index = 0;
					}
				}
				selection = options.get(index);
			} else {
				selection = options.get((previousIndex >= 0) ? previousIndex : 0);
			}
			settings.setChoice(group.getKey(), selection.id());
			chosen.put(group.getKey(), selection.id());
		}
		return chosen;
	}

	/**
	 * Obtains the containers to start, being one from each choice group.
	 *
	 * @param configuration Configuration.
	 * @param chosen        Container chosen for each group.
	 * @return Containers to start, in the configured order.
	 */
	private static List<Configuration.Container> selectedContainers(Configuration configuration,
			Map<String, String> chosen) {
		List<Configuration.Container> selected = new ArrayList<>();
		for (Configuration.Container container : configuration.containers()) {
			if (!container.enabled()) {
				continue;
			}
			if (container.choice().isBlank() || container.id().equals(chosen.get(container.choice()))) {
				selected.add(container);
			}
		}
		return selected;
	}

	private static String choiceTitle(String group) {
		return "ai".equals(group) ? "Which AI would you like to use?"
				: "Which " + group + " would you like to use?";
	}

	private static int indexOf(List<Configuration.Container> options, String id) {
		for (int i = 0; i < options.size(); i++) {
			if (options.get(i).id().equals(id)) {
				return i;
			}
		}
		return -1;
	}

	/**
	 * Has Windows open Office Assistant again as the person next signs in.
	 *
	 * @return What happens after restarting, in plain words.
	 */
	private String openAgainAfterRestart() {
		// By its process, so nothing in its path is read as part of the command
		CommandRunner.Result opensAgain = this.environment.commands().run(Duration.ofMinutes(1), "powershell",
				"-NoProfile", "-NonInteractive", "-Command",
				"$ErrorActionPreference = 'Stop'; $path = (Get-Process -Id " + ProcessHandle.current().pid()
						+ ").Path; $key = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\RunOnce'; "
						// Only when missing, as making it again would lose what others keep in it
						+ "if (-not (Test-Path $key)) { New-Item -Path $key | Out-Null }; "
						+ "Set-ItemProperty -Path $key -Name 'OfficeAssistant' -Value ([char]34 + $path + [char]34)");
		return opensAgain.isSuccess()
				? "Office Assistant then opens again by itself, once you sign in, and carries on."
				: "Then run Office Assistant again, and it carries on.";
	}

	/**
	 * Restarts the computer once the person says so, to carry on after it.
	 */
	private void restart() {
		String after = this.openAgainAfterRestart();
		this.person.heading("Your computer needs to restart");
		boolean isNow = this.person.approve("Your computer needs to restart to finish setting up. "
				+ "Save anything you have open first. " + after + " Restart now?");
		boolean isRestarting = isNow
				&& this.environment.commands().run(Duration.ofMinutes(1), "shutdown", "/r", "/t", "5").isSuccess();
		if (isRestarting) {
			this.person.heading("Restarting your computer");
			this.progress("Restarting your computer. " + after);
		} else {
			this.progress("Restart your computer when you are ready. " + after);
		}
		this.person.tell(this.progressActivity);
	}

	/**
	 * Shows the person what to change in their computer's own settings, then
	 * restarts into them once they say so.
	 *
	 * @param guide {@link Guide}.
	 * @return Exit status.
	 */
	private int openSettings(Guide guide) {
		String after = this.openAgainAfterRestart();
		this.person.heading("One setting to change first");
		String notice = "";
		Guide shown = guide;
		boolean isByKey = false;
		while (this.person.guide(shown, notice, isByKey ? "Restart now" : "Restart and open the settings")) {
			CommandRunner.Result result;
			if (isByKey) {
				result = this.environment.commands().run(Duration.ofMinutes(1), "shutdown", "/r", "/t", "5");
			} else {
				// Windows opens them only for an administrator
				this.progress("Asking Windows to open the settings");
				this.person.lookElsewhere("Windows asks for your permission to restart into the settings. Press Yes. "
						+ "It may be hidden behind this window, or a flashing icon at the bottom of your screen.");
				try {
					result = this.environment.commands().run(Duration.ofMinutes(10), "powershell", "-NoProfile",
							"-NonInteractive", "-Command",
							"$ErrorActionPreference = 'Stop'; try { $restart = Start-Process -FilePath 'shutdown.exe' "
									+ "-ArgumentList '/r', '/fw', '/t', '5' -Verb RunAs -WindowStyle Hidden -Wait -PassThru } "
									+ "catch { exit " + NO_PERMISSION + " }; exit $restart.ExitCode");
				} finally {
					this.person.lookElsewhere("");
				}
			}
			if (result.isSuccess()) {
				this.person.heading("Restarting your computer");
				this.progress("Restarting your computer. " + after);
				this.person.tell(this.progressActivity);
				return RESTARTING;
			}
			if (isByKey) {
				notice = "Your computer did not restart. Restart it yourself, from the Start menu.";
			} else if (result.exitStatus() == NO_PERMISSION) {
				notice = "Windows was not given permission. Press the button again, then press Yes when Windows asks.";
			} else {
				notice = "Windows can not open the settings on this computer, so a key opens them instead. "
						+ "The first step now says which.";
				shown = guide.byKey();
				isByKey = true;
			}
		}
		this.person.heading("Office Assistant is not set up yet");
		this.progress("Change the setting when you are ready. " + after);
		this.person.tell(this.progressActivity);
		return NOT_APPROVED;
	}

	/**
	 * Tells the person what is happening now.
	 *
	 * @param activity What is happening, in plain words.
	 */
	private void progress(String activity) {
		this.progressActivity = activity;
		this.person.progress(activity, this.partsDone, this.partsTotal);
	}

	/**
	 * Marks the current part of the setup done.
	 */
	private void partDone() {
		this.partsDone++;
		this.person.progress(this.progressActivity, this.partsDone, this.partsTotal);
	}

	/**
	 * Keeps the setup page up for its shortest time, then opens OfficeAssistant,
	 * unless the person chooses to set up again.
	 *
	 * @throws SetUpAgain If the person asked to set up again.
	 */
	private void waitBeforeOpening() throws SetUpAgain {
		if (!this.person.isInBrowser()) {
			return;
		}
		Duration remaining = MINIMUM_PAGE_TIME.minus(this.person.shownFor());
		Instant giveUp = Instant.now().plus(remaining.isNegative() ? Duration.ZERO : remaining);
		while (Instant.now().isBefore(giveUp)) {
			if (this.person.takeSetUpAgainRequest()) {
				throw new SetUpAgain();
			}
			try {
				Thread.sleep(100);
			} catch (InterruptedException ex) {
				Thread.currentThread().interrupt();
				return;
			}
		}
		if (this.person.takeSetUpAgainRequest()) {
			throw new SetUpAgain();
		}
		this.person.open();
	}

	/**
	 * Sets up OfficeAssistant, in the configuration's stages.
	 *
	 * @param location Where the configuration is.
	 * @throws StepFailure If a step fails.
	 * @throws NotApproved If the person chose not to go on.
	 * @throws SetUpAgain  If the person asked to set up again.
	 */
	private void setUp(String location) throws StepFailure, NotApproved, SetUpAgain {

		// Set up again straight away, when the person asked before anything ran
		this.checkSetUpAgain();

		// Read the configuration
		this.person.heading("Checking what is installed");
		this.person.offerSetUpAgain(true);
		this.partsDone = 0;
		this.partsTotal = 0;
		this.progress("Checking the setup instructions");
		ConfigurationSource.Loaded loaded = ConfigurationSource.load(location, this.environment.fetcher(),
				this.environment.home(), this.environment.key());
		if (loaded.isCached()) {
			this.person.tell("Could not use the setup instructions from " + location + ", so using those from last time.");
		}
		Configuration configuration;
		try {
			configuration = Configuration.read(loaded.json());
		} catch (Configuration.ConfigurationException ex) {
			throw new StepFailure("Read the setup instructions",
					"The setup instructions from " + loaded.location() + " have a mistake: " + ex.getMessage());
		}
		if (!configuration.isFollowableBy(Version.get())) {
			throw new StepFailure("Read the setup instructions", "This Office Assistant is too old to follow the "
					+ "current setup. Download the newest Office Assistant, then run it.");
		}
		UserSettings settings = UserSettings.load(this.environment.home());

		// The person agrees to the terms once, before anything is installed
		Configuration.Terms terms = configuration.terms();
		if ((terms != null) && !settings.isAgreed(terms)) {
			this.progress("Asking you to agree to the terms");
			if (!this.person.agree(terms.text(), terms.link())) {
				this.checkSetUpAgain();
				throw new NotApproved("You did not agree to Office Assistant's terms.");
			}
			settings.agree(terms);
		}

		// Who is running this, so OfficeAssistant can say who asked for each change
		this.userFullName = FullName.read(this.environment.commands(), this.environment.osName(),
				this.environment.userName());
		Placeholders placeholders = new Placeholders().put("home", this.environment.home().toString())
				.put("system", this.environment.system()).put("arch", this.environment.arch())
				.put("userName", this.environment.userName()).put("userFullName", this.userFullName);
		// A configuration read from a file can name files beside it, such as the
		// questions while trying them locally
		if (!loaded.location().contains("://")) {
			Path folder = Path.of(loaded.location()).toAbsolutePath().normalize().getParent();
			if (folder != null) {
				placeholders.put("configurationFolder", folder.toString());
			}
		}
		// Where the configuration was read, and the key it is signed with, so
		// OfficeAssistant reads it again to find whether a newer version is out
		placeholders.put("configuration", loaded.location());
		ConfigurationKey key = this.environment.key();
		placeholders.put("configurationKey",
				(key == null) ? "" : java.util.Base64.getEncoder().encodeToString(key.publicKey().getEncoded()));
		placeholders.put("user", this.expand(placeholders, configuration.user()));
		placeholders.put("dev", this.expand(placeholders, configuration.dev()));

		// The person chooses which AI to use, now so a change of mind starts
		// only the chosen one
		Map<String, String> chosenContainers = this.chooseContainers(configuration, settings, placeholders);
		this.ai = configuration.containers().stream()
				.filter((container) -> !container.chat().isEmpty() && chosenContainers.containsValue(container.id()))
				.findFirst().orElse(null);
		List<Configuration.Container> containers = selectedContainers(configuration, chosenContainers);

		// Count what is to be done, so the page shows how far along it is. The
		// folders, the network, the window and the handover are always done.
		this.partsTotal = 4 + configuration.tools().size()
				+ (int) containers.stream().filter(Configuration.Container::enabled).count();
		this.partsDone = 0;

		// The folders the person's settings and applications are kept in
		this.progress("Creating the folders Office Assistant keeps your files in");
		this.createFolder(placeholders.expand("{user}"));
		this.createFolder(placeholders.expand("{dev}"));
		for (String folder : configuration.folders()) {
			this.createFolder(this.expand(placeholders, folder));
		}
		this.partDone();
		this.checkSetUpAgain();

		// Setting up again, so every choice is shown
		if (this.isSetUpAgain) {
			this.person.heading("Setting up Office Assistant again");
		}

		// The tools, such as Docker and xpra
		for (ToolGroup group : configuration.tools()) {
			this.checkSetUpAgain();
			this.progress("Checking what Office Assistant needs");
			Installed tool = this.provideTool(group, settings, placeholders);
			if (tool != null) {
				this.provide(tool, placeholders);
			}
			this.partDone();
		}
		this.checkSetUpAgain();

		// A network of its own, so the containers reach each other by name
		this.progress("Setting up the network Office Assistant uses");
		String network = this.expand(placeholders, configuration.network());
		if (!network.isBlank()) {
			this.createNetwork(network, placeholders);
		}
		this.partDone();
		this.checkSetUpAgain();

		// Start the containers, OfficeAssistant first
		this.person.heading("Starting Office Assistant");
		Set<String> started = new HashSet<>();
		for (Configuration.Container container : containers) {
			this.checkSetUpAgain();
			if (this.startContainer(container, network, placeholders)) {
				started.add(this.expand(placeholders, container.name()));
			}
			if (container.enabled()) {
				this.partDone();
			}
		}
		this.checkSetUpAgain();

		// Show the windows, then hand over
		this.progress("Showing Office Assistant on your screen");
		boolean isDisplayShown = this.showDisplay(configuration.display(), started, placeholders, "Office Assistant");
		Configuration.Container ai = containers.stream().filter((container) -> !container.choice().isBlank())
				.findFirst().orElse(null);
		this.showDisplay(configuration.aiDisplay(), started, placeholders, (ai != null) ? ai.title() : "your AI");
		this.partDone();
		this.progress("Opening Office Assistant");
		this.handOver(configuration, isDisplayShown, placeholders);
		this.partDone();
		this.waitBeforeOpening();
	}

	private String expand(Placeholders placeholders, String text) throws StepFailure {
		try {
			return placeholders.expand(text);
		} catch (IllegalArgumentException ex) {
			throw new StepFailure("Read the setup instructions", "The setup instructions have a mistake: "
					+ ex.getMessage());
		}
	}

	private List<String> expand(Placeholders placeholders, List<String> command) throws StepFailure {
		try {
			return placeholders.expand(command);
		} catch (IllegalArgumentException ex) {
			throw new StepFailure("Read the setup instructions", "The setup instructions have a mistake: "
					+ ex.getMessage());
		}
	}

	private void createFolder(String folder) throws StepFailure {
		try {
			Files.createDirectories(Path.of(folder));
		} catch (IOException ex) {
			throw new StepFailure("Create the folder " + folder, "Could not create it: " + ex.getMessage());
		}
	}

	/**
	 * Creates the Docker network, unless it is already there.
	 */
	private void createNetwork(String network, Placeholders placeholders) throws StepFailure {
		String engine = this.expand(placeholders, "{engine}");
		Command command = new Command(List.of(engine, "network", "create", network), null, Duration.ofMinutes(2),
				Mode.CAPTURE);
		CommandRunner.Result result = this.environment.commands().run(command);
		if (!result.isSuccess() && (result.exitStatus() != CommandRunner.NOT_RUN)) {
			// Already there is the usual answer, so only say when it is clearly wrong
			if (result.errorOutput().toLowerCase(Locale.ROOT).contains("permission denied")) {
				throw new StepFailure("Create the Docker network", "Docker would not create its network", command.describe(),
						result, List.of("The person may need to be allowed to use Docker."));
			}
		}
	}

	/**
	 * Checks whether something is installed, trying each of its programs.
	 */
	private Detected detect(Component component, List<String> detectArguments, Placeholders placeholders)
			throws StepFailure {
		this.progress("Checking " + component.name());
		String command = "";
		CommandRunner.Result result = CommandRunner.Result.NOT_RUN;
		for (String program : component.programs()) {
			List<String> arguments = new ArrayList<>();
			arguments.add(this.expand(placeholders, program));
			arguments.addAll(this.expand(placeholders, detectArguments));
			Command detect = new Command(arguments, null, DETECT_TIMEOUT, Mode.CAPTURE);
			CommandRunner.Result tried = this.environment.commands().run(detect);
			if (tried.isSuccess()) {
				return new Detected(arguments.get(0), detect.describe(), tried);
			}

			// Says what the one that is there answered, not one for another system
			if (command.isEmpty() || (result.exitStatus() == CommandRunner.NOT_RUN)
					&& (tried.exitStatus() != CommandRunner.NOT_RUN)) {
				command = detect.describe();
				result = tried;
			}
		}
		return new Detected(null, command, result);
	}

	private Detected detect(Component component, Placeholders placeholders) throws StepFailure {
		return this.detect(component, component.detect(), placeholders);
	}

	/**
	 * Installs something, with the person's approval, and checks it then answers.
	 */
	private Installed install(Component component, UserSettings settings, Placeholders placeholders)
			throws StepFailure, NotApproved {
		String what = "Install " + component.name();
		List<Configuration.Step> installSteps = component.installSteps(this.environment.system(),
				this.environment.arch());
		if (installSteps == null) {
			throw new StepFailure(what, component.name() + " can not yet be installed for you on this computer. "
					+ "Install it yourself, then run Office Assistant again.");
		}
		String cost = component.cost().isEmpty() ? "" : " " + component.cost();
		this.person.heading("Installing what Office Assistant needs");
		boolean isCarryingOn = settings.takeCarryOn(component.id());
		boolean isApproved = settings.takeApproved(component.id());
		if (!isCarryingOn && !isApproved && !this.person.approve("Install " + component.name() + " now?" + cost)) {
			throw new NotApproved(component.name() + " was not installed.");
		}
		this.person.tell("Installing " + component.name() + ".");
		this.progress("Installing " + component.name() + ". This can take a few minutes.");
		Placeholders stepPlaceholders = placeholders.copy().put("program",
				this.expand(placeholders, component.programs().get(0)));
		try {
			this.steps.run(what, installSteps, stepPlaceholders, component.allowedHosts(), component.knownCauses());
		} catch (GuideNeeded ex) {
			settings.keepApproved(component.id());
			throw ex;
		} catch (RestartNeeded ex) {
			// Restarting again would not help, so say what is wrong
			if (isCarryingOn || !"windows".equals(this.environment.system())) {
				throw ex;
			}
			settings.carryOnAfterRestart(component.id());
			throw ex.asking();
		}
		Detected detected = this.detect(component, placeholders);
		if (detected.program() == null) {
			// Some installers leave it to be started, such as Docker Desktop
			Installed started = this.startInstalled(component, placeholders);
			if (started != null) {
				this.person.tell(component.name() + " is installed.");
				return started;
			}
			throw new StepFailure(what, component.name() + " was installed, but does not answer yet",
					detected.command(), detected.result(), component.knownCauses());
		}
		this.person.tell(component.name() + " is installed.");
		return new Installed(component, detected.program());
	}

	/**
	 * Starts something installed but not running, such as Docker Desktop.
	 *
	 * @return {@link Installed}, or <code>null</code> if it is not installed or
	 *         has no way to be started.
	 */
	private Installed startInstalled(Component component, Placeholders placeholders) throws StepFailure {
		List<Configuration.Step> startSteps = component.startSteps(this.environment.system(),
				this.environment.arch());
		if ((component.installed().isEmpty()) || (startSteps == null)) {
			return null;
		}
		Detected installed = this.detect(component, component.installed(), placeholders);
		if (installed.program() == null) {
			return null;
		}
		this.person.tell("Starting " + component.name() + ".");
		this.progress("Starting " + component.name() + ". This can take a few minutes.");
		Placeholders local = placeholders.copy().put("program", installed.program());
		this.steps.run("Start " + component.name(), startSteps, local, component.allowedHosts(),
				component.knownCauses());

		// Wait until it answers
		this.progress("Waiting for " + component.name() + " to start. This can take a few minutes.");
		Instant giveUp = Instant.now().plus(START_TIMEOUT);
		while (true) {
			Detected ready = this.detect(component, placeholders);
			if (ready.program() != null) {
				return new Installed(component, ready.program());
			}
			if (Instant.now().isAfter(giveUp)) {
				return null;
			}
			pause();
		}
	}

	private static void pause() throws StepFailure {
		try {
			Thread.sleep(1000);
		} catch (InterruptedException ex) {
			Thread.currentThread().interrupt();
			throw new StepFailure("Waiting", "Stopped");
		}
	}

	/**
	 * An option chosen by the person.
	 *
	 * @param component What was chosen.
	 * @param program   Its program if already installed, otherwise
	 *                  <code>null</code>.
	 */
	private record Chosen(Component component, String program) {
	}

	/**
	 * Asks the person to choose, marking those already installed.
	 *
	 * @param title        Title of the choice.
	 * @param options      Options.
	 * @param placeholders {@link Placeholders}.
	 * @param isOptional   Whether the person may choose none.
	 * @return {@link Chosen}, or <code>null</code> if none chosen.
	 */
	private Chosen choose(String title, List<Component> options, Placeholders placeholders, boolean isOptional)
			throws StepFailure {
		List<Chosen> choices = new ArrayList<>();
		for (Component option : options) {
			choices.add(new Chosen(option, this.detect(option, placeholders).program()));
		}

		// Those already installed first, as choosing one is ready straight away
		choices.sort(Comparator.comparing((Chosen choice) -> choice.program() == null));
		List<Person.Option> offered = new ArrayList<>();
		for (Chosen choice : choices) {
			offered.add(option(choice.component(), choice.program() != null));
		}
		if (isOptional) {
			offered.add(new Person.Option(NOT_NOW, "It is optional.", "", false, false));
		}
		int choice = this.person.choose(title, offered);
		return ((choice < 0) || (choice >= choices.size())) ? null : choices.get(choice);
	}

	/**
	 * Heading of the options that can be tried without paying.
	 */
	public static final String FREE_TO_TRY = "Free to try";

	/**
	 * Heading of the options that need paying for first.
	 */
	public static final String PAYMENT_NEEDED = "Needs payment before you start";

	/**
	 * Option to go without an optional tool.
	 */
	public static final String NOT_NOW = "Not now";

	private static Person.Option option(Component component, boolean isInstalled) {
		return new Person.Option(component.name(), sentences(component.description(), component.cost()), "",
				isInstalled, false);
	}

	private static String sentences(String... sentences) {
		return String.join(" ", Stream.of(sentences).filter((sentence) -> !sentence.isBlank()).toList());
	}

	/**
	 * Provides a tool of the group: the one chosen before, or the first already
	 * installed, otherwise one installed for the person. When setting up again,
	 * the person chooses whenever there is a choice, seeing which are already
	 * installed.
	 */
	private Installed provideTool(ToolGroup group, UserSettings settings, Placeholders placeholders)
			throws StepFailure, NotApproved {

		// Setting up again, where there is a choice
		if (this.isSetUpAgain && ((group.options().size() > 1) || group.optional())) {
			Chosen chosen = this.choose(group.title(), group.options(), placeholders, group.optional());
			if (chosen == null) {
				if (group.optional()) {
					settings.decline(group.id());
					return null;
				}
				throw new NotApproved("No choice was made for " + group.title() + ".");
			}
			settings.setTool(group.id(), chosen.component().id());
			if (chosen.program() != null) {
				return new Installed(chosen.component(), chosen.program());
			}
			Installed started = this.startInstalled(chosen.component(), placeholders);
			return (started != null) ? started : this.install(chosen.component(), settings, placeholders);
		}

		// The one chosen before, if still available
		String saved = settings.getTool(group.id());
		for (Component option : group.options()) {
			if (option.id().equals(saved)) {
				Installed installed = this.installedOrStarted(option, placeholders);
				if (installed != null) {
					return installed;
				}
			}
		}

		// One already on this computer
		for (Component option : group.options()) {
			Installed installed = this.installedOrStarted(option, placeholders);
			if (installed != null) {
				return installed;
			}
		}

		// Optional tools are only installed if the person wants them
		if (group.optional()) {
			if (settings.isDeclined(group.id())) {
				return null;
			}
			if (!this.person.approve("Would you like " + group.title() + "? It is optional.")) {
				settings.decline(group.id());
				return null;
			}
		}

		// Install one
		List<Component> installable = group.options().stream().filter(
				(option) -> option.installSteps(this.environment.system(), this.environment.arch()) != null).toList();
		if (installable.isEmpty()) {
			List<String> names = group.options().stream().map(Component::name).toList();
			throw new StepFailure("Provide " + group.title(), "Office Assistant needs " + String.join(" or ", names)
					+ ", which can not yet be installed for you on this computer. Install one yourself, then run "
					+ "Office Assistant again.");
		}
		Component option = installable.get(0);
		if (installable.size() > 1) {
			int choice = this.person.choose(group.title(), installable.stream().map((each) -> option(each, false)).toList());
			if (choice < 0) {
				throw new NotApproved("No choice was made for " + group.title() + ".");
			}
			option = installable.get(choice);
		}
		settings.setTool(group.id(), option.id());
		return this.install(option, settings, placeholders);
	}

	/**
	 * Obtains something already installed, starting it first when it is installed
	 * but not running.
	 *
	 * @return {@link Installed}, or <code>null</code> if it is not installed.
	 */
	private Installed installedOrStarted(Component component, Placeholders placeholders) throws StepFailure {
		Detected detected = this.detect(component, placeholders);
		if (detected.program() != null) {
			return new Installed(component, detected.program());
		}
		return this.startInstalled(component, placeholders);
	}

	/**
	 * Puts the values a tool provides into the placeholders, such as the engine.
	 */
	private void provide(Installed tool, Placeholders placeholders) throws StepFailure {
		Placeholders local = placeholders.copy().put("program", tool.program());
		for (Map.Entry<String, Object> entry : tool.component().provides().entrySet()) {
			if (entry.getValue() instanceof String text) {
				placeholders.put(entry.getKey(), this.expand(local, text));
			} else if (entry.getValue() instanceof List<?> list) {
				List<String> values = new ArrayList<>();
				for (Object item : list) {
					values.add(this.expand(local, String.valueOf(item)));
				}
				placeholders.put(entry.getKey(), values);
			}
		}
	}

	/**
	 * Starts a container, and waits until it answers. OfficeAssistant must start.
	 * The AI container can be left to start later, when its image is not
	 * available yet.
	 *
	 * @return <code>true</code> if the container is running.
	 */
	private boolean startContainer(Configuration.Container container, String network, Placeholders placeholders)
			throws StepFailure {
		if (!container.enabled()) {
			return false;
		}
		String title = this.expand(placeholders, container.title());
		String what = "Start " + title;
		boolean required = container.required() || !container.choice().isBlank();
		String engine = this.expand(placeholders, "{engine}");
		// The container is told its own image, so it knows its version
		String image = this.expand(placeholders, container.image());
		ContainerRunner running = new ContainerRunner(engine, this.environment.commands(),
				this.expand(placeholders, container.name()), image,
				this.expand(placeholders.copy().put("image", image), container.runArguments()), network);

		// Get the newest, or use the one on this computer
		if (container.pull()) {
			this.person.tell("Getting the newest " + title + ". The first time can take several minutes.");
			this.progress("Getting the newest " + title + ". The first time can take several minutes.");
			CommandRunner.Result pulled = running.pull(new PullProgress(this.person));
			if (!pulled.isSuccess()) {
				if (running.getImageId().isEmpty()) {
					if (!required) {
						this.person.tell(title + " is not available yet, so carrying on without it.");
						return false;
					}
					throw new StepFailure("Get " + title, "Could not download " + title, running.describePull(), pulled,
							List.of("This computer may not be connected to the internet."));
				}
				this.person.tell("Could not get the newest " + title + ", so starting the one already on this computer.");
			}
		}
		Optional<String> imageId = running.getImageId();
		if (imageId.isEmpty()) {
			if (!required) {
				this.person.tell(title + " is not available yet, so carrying on without it.");
				return false;
			}
			throw new StepFailure(what, title + " is not on this computer: " + container.image());
		}

		// Start it, unless already running from this image, started the same way
		this.progress("Starting " + title);
		if (running.isRunningAsStarted(imageId.get())) {
			this.person.tell(title + " is already running.");
		} else {
			this.person.tell("Starting " + title + ".");
			CommandRunner.Result started = running.start();
			if (!started.isSuccess()) {
				throw new StepFailure(what, title + " would not start", running.describeStart(), started, List.of());
			}
		}

		// Wait until it answers, when it says how
		String ready = this.expand(placeholders, container.ready());
		if (ready.isBlank()) {
			return true;
		}
		this.progress("Waiting for " + title + " to answer");
		Instant giveUp = Instant.now().plusSeconds(container.timeoutSeconds());
		while (!this.environment.readiness().isAnswering(ready)) {
			if (Instant.now().isAfter(giveUp)) {
				throw new StepFailure(what, title + " started, but did not answer at " + ready + " within "
						+ container.timeoutSeconds() + " seconds", running.describeStart(), null, List.of());
			}
			pause();
		}
		return true;
	}

	/**
	 * Shows a browser on the person's screen, with xpra.
	 *
	 * @param display           How to show it, or <code>null</code>.
	 * @param startedContainers Names of the containers running.
	 * @param placeholders      {@link Placeholders}.
	 * @param title             Who the browser is for, such as
	 *                          <code>OfficeAssistant</code>.
	 * @return <code>true</code> if the xpra client was started.
	 */
	private boolean showDisplay(Configuration.Display display, Set<String> startedContainers,
			Placeholders placeholders, String title) throws StepFailure {
		if ((display == null) || !placeholders.has("xpra")) {
			return false;
		}
		String container = this.expand(placeholders, display.container());
		if (!container.isBlank() && !startedContainers.contains(container)) {
			return false;
		}
		String ready = this.expand(placeholders, display.ready());
		List<String> readyCommand = this.expand(placeholders, display.readyCommand());
		if (!ready.isBlank() || !readyCommand.isEmpty()) {
			this.progress("Waiting for " + title + "'s window to be ready");
			Instant giveUp = Instant.now().plusSeconds(display.timeoutSeconds());
			while (!this.isDisplayReady(ready, readyCommand)) {
				if (Instant.now().isAfter(giveUp)) {
					if ("Office Assistant".equals(title)) {
						this.person.tell(
								"The Office Assistant window is not ready yet. Open http://localhost:7878 in your browser.");
					} else {
						this.person.tell("The " + title + " window is not ready yet. Start Office Assistant again to show it.");
					}
					return false;
				}
				pause();
			}
		}
		boolean isOfficeAssistant = "Office Assistant".equals(title);
		this.progress(isOfficeAssistant ? "Showing Office Assistant on your screen"
				: "Preparing " + title + "'s sign in window");
		List<String> command = display.attach(this.environment.system(), this.environment.arch());
		if (command == null) {
			// None for this system, so OfficeAssistant is opened in the browser
			return false;
		}
		List<String> attach = this.expand(placeholders, command);
		CommandRunner.Result result = this.environment.commands()
				.run(new Command(attach, null, Duration.ofSeconds(30), Mode.DETACHED));
		if (result.isSuccess()) {
			this.person.tell(isOfficeAssistant ? "Office Assistant is opening in a window on your screen."
					: title + " is ready to show its sign in window.");
			return true;
		}
		return false;
	}

	/**
	 * Determines whether the display answers. The command is used when given, as
	 * a port published by Docker answers before the xpra server does.
	 *
	 * @param ready        Address answering once ready.
	 * @param readyCommand Command succeeding once ready, or empty.
	 * @return <code>true</code> if the display answers.
	 */
	private boolean isDisplayReady(String ready, List<String> readyCommand) {
		if (!readyCommand.isEmpty()) {
			CommandRunner.Result result = this.environment.commands()
					.run(new Command(readyCommand, null, DISPLAY_READY_TIMEOUT, Mode.CAPTURE));
			return result.isSuccess();
		}
		return this.environment.readiness().isAnswering(ready);
	}

	/**
	 * Opens OfficeAssistant's page, or says where it is.
	 */
	private void handOver(Configuration configuration, boolean isDisplayShown, Placeholders placeholders)
			throws StepFailure {
		String open = this.expand(placeholders, configuration.handover().open());
		if (this.person.isInBrowser()) {
			if (!isDisplayShown) {
				this.person.tell("If no window opened, go to " + open + " in your browser.");
			}
			this.person.ready(open);
			return;
		}
		if (!isDisplayShown) {
			if (Browser.open(this.environment.commands(), this.environment.osName(), open)) {
				this.person.tell("Office Assistant is open in your browser, at " + open);
			} else {
				this.person.tell("Office Assistant is ready. Open " + open + " in your browser.");
			}
		} else {
			this.person.tell("Office Assistant is ready at " + open);
		}
		this.person.ready(open);
	}

}
