package net.officefloor.bootstrap;

import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.function.Consumer;

/**
 * <p>
 * A container, run by the container engine chosen.
 * <p>
 * How it is run comes from the configuration, and must match the documented
 * command in the image's <code>README.md</code>. OfficeAssistant starts its
 * server and its browser. The AI container implements the agent interface.
 */
public class ContainerRunner {

	/**
	 * Longest to wait for pulling an image, which the first time is large.
	 */
	private static final Duration PULL_TIMEOUT = Duration.ofMinutes(30);

	/**
	 * Longest to wait for other commands.
	 */
	private static final Duration COMMAND_TIMEOUT = Duration.ofMinutes(2);

	/**
	 * Program of the container engine, such as <code>docker</code>.
	 */
	private final String engine;

	/**
	 * {@link CommandRunner}.
	 */
	private final CommandRunner commands;

	/**
	 * Name of the container.
	 */
	private final String name;

	/**
	 * Image to run.
	 */
	private final String image;

	/**
	 * Arguments to run it with, before the image.
	 */
	private final List<String> runArguments;

	/**
	 * Network joining it to the other containers, or empty for none.
	 */
	private final String network;

	/**
	 * Instantiate.
	 *
	 * @param engine       Program of the container engine.
	 * @param commands     {@link CommandRunner}.
	 * @param name         Name of the container.
	 * @param image        Image to run.
	 * @param runArguments Arguments to run it with, before the image.
	 * @param network      Network joining it to the other containers, or empty
	 *                     for none.
	 */
	public ContainerRunner(String engine, CommandRunner commands, String name, String image,
			List<String> runArguments, String network) {
		this.engine = engine;
		this.commands = commands;
		this.name = name;
		this.image = image;
		this.runArguments = List.copyOf(runArguments);
		this.network = (network == null) ? "" : network;
	}

	private CommandRunner.Result engine(Duration timeout, List<String> arguments) {
		List<String> command = new ArrayList<>();
		command.add(this.engine);
		command.addAll(arguments);
		return this.commands.run(new CommandRunner.Command(command, null, timeout, CommandRunner.Mode.CAPTURE));
	}

	/**
	 * Removes the <code>sha256:</code> some engines put before an id, so ids
	 * compare the same.
	 *
	 * @param id Id.
	 * @return Id without its prefix.
	 */
	private static String plainId(String id) {
		return id.startsWith("sha256:") ? id.substring("sha256:".length()) : id;
	}

	/**
	 * Describes the command pulling the image.
	 *
	 * @return Command.
	 */
	public String describePull() {
		return this.engine + " pull " + this.image;
	}

	/**
	 * Pulls the newest image.
	 *
	 * @param lines Given each line the engine writes, as it is written.
	 * @return {@link CommandRunner.Result}.
	 */
	public CommandRunner.Result pull(Consumer<String> lines) {
		return this.commands.run(
				new CommandRunner.Command(List.of(this.engine, "pull", this.image), null, PULL_TIMEOUT,
						CommandRunner.Mode.CAPTURE), lines);
	}

	/**
	 * Obtains the id of the image on this computer.
	 *
	 * @return Id of the image, or empty if not on this computer.
	 */
	public Optional<String> getImageId() {
		CommandRunner.Result result = this.engine(COMMAND_TIMEOUT,
				List.of("image", "inspect", "--format", "{{.Id}}", this.image));
		return (result.isSuccess() && !result.output().isEmpty()) ? Optional.of(plainId(result.output()))
				: Optional.empty();
	}

	/**
	 * Determines whether the container is already running as it would be
	 * started: from the image given, and with the same arguments, which its
	 * label records.
	 *
	 * @param imageId Id of the image.
	 * @return <code>true</code> if already running as it would be started.
	 */
	public boolean isRunningAsStarted(String imageId) {
		CommandRunner.Result result = this.engine(COMMAND_TIMEOUT, List.of("container", "inspect", "--format",
				"{{.State.Running}} {{.Image}} {{index .Config.Labels \"" + RUN_LABEL + "\"}}", this.name));
		if (!result.isSuccess()) {
			return false;
		}
		String[] parts = result.output().split("\\s+");
		return (parts.length == 3) && "true".equals(parts[0]) && plainId(parts[1]).equals(imageId)
				&& parts[2].equals(this.fingerprint());
	}

	/**
	 * Label recording how the container was started.
	 */
	public static final String RUN_LABEL = "net.officefloor.bootstrap.run";

	/**
	 * Fingerprint of how the container is started, so a change to the
	 * configuration, such as a new folder mounted, starts it again.
	 *
	 * @return Fingerprint.
	 */
	public String fingerprint() {
		try {
			byte[] digest = java.security.MessageDigest.getInstance("SHA-256")
					.digest(String.join("\n", this.runArguments).concat("\n" + this.image + "\n" + this.network)
							.getBytes(StandardCharsets.UTF_8));
			return java.util.HexFormat.of().formatHex(digest, 0, 8);
		} catch (java.security.NoSuchAlgorithmException ex) {
			return "unknown";
		}
	}

	/**
	 * Obtains the command starting the container.
	 *
	 * @return Arguments to the engine.
	 */
	public List<String> runCommand() {
		List<String> run = new ArrayList<>(List.of("run", "--detach", "--name", this.name, "--label",
				RUN_LABEL + "=" + this.fingerprint()));
		if (!this.network.isBlank()) {
			run.addAll(List.of("--network", this.network));
		}
		run.addAll(this.runArguments);
		run.add(this.image);
		return run;
	}

	/**
	 * Describes the command starting the container.
	 *
	 * @return Command.
	 */
	public String describeStart() {
		return this.engine + " " + String.join(" ", this.runCommand());
	}

	/**
	 * Starts the container, replacing any already there. The person's work is
	 * kept, as it is in folders.
	 *
	 * @return {@link CommandRunner.Result} of running it.
	 */
	public CommandRunner.Result start() {
		this.engine(COMMAND_TIMEOUT, List.of("container", "rm", "--force", this.name));
		return this.engine(COMMAND_TIMEOUT, this.runCommand());
	}

}
