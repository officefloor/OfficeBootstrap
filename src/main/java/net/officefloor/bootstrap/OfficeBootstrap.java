package net.officefloor.bootstrap;

import java.io.PrintStream;
import java.time.Duration;
import java.util.Optional;

/**
 * The program a person downloads to start OfficeAssistant.
 * <p>
 * This first version only checks for a container engine and says what it
 * found. Installing an engine, starting OfficeAssistant and opening the browser
 * follow.
 */
public class OfficeBootstrap {

	/**
	 * Exit status when nothing went wrong.
	 */
	public static final int SUCCESS = 0;

	/**
	 * Exit status when no container engine is running.
	 */
	public static final int NO_ENGINE = 1;

	/**
	 * Longest to wait for a container engine to answer.
	 */
	private static final Duration ENGINE_TIMEOUT = Duration.ofSeconds(30);

	/**
	 * Runs the program.
	 *
	 * @param args Arguments.
	 */
	public static void main(String... args) {
		int status = new OfficeBootstrap(new ProcessCommandRunner(ENGINE_TIMEOUT), System.out).run(args);
		System.exit(status);
	}

	/**
	 * {@link CommandRunner}.
	 */
	private final CommandRunner commands;

	/**
	 * Where messages for the person are written.
	 */
	private final PrintStream out;

	/**
	 * Instantiate.
	 *
	 * @param commands {@link CommandRunner}.
	 * @param out      Where messages for the person are written.
	 */
	public OfficeBootstrap(CommandRunner commands, PrintStream out) {
		this.commands = commands;
		this.out = out;
	}

	/**
	 * Runs the program.
	 *
	 * @param args Arguments.
	 * @return Exit status.
	 */
	public int run(String... args) {

		// Allow checking the version, as the build does
		if ((args.length > 0) && ("--version".equals(args[0]))) {
			this.out.println(Version.get());
			return SUCCESS;
		}

		// Say who we are, by the name the person knows
		this.out.println("OfficeAssistant " + Version.get());

		// Find a container engine to run OfficeAssistant in
		Optional<ContainerEngine> engine = ContainerEngine.findRunning(this.commands);
		if (engine.isEmpty()) {
			this.out.println("No container engine is running on this computer.");
			this.out.println("OfficeAssistant needs Podman or Docker. Installing Podman for you comes in a later version.");
			return NO_ENGINE;
		}
		this.out.println(engine.get().getDisplayName() + " is running, so OfficeAssistant can start.");
		return SUCCESS;
	}

}
