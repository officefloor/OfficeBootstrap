package net.officefloor.bootstrap;

import java.util.Optional;

/**
 * Container engine that can run OfficeAssistant's image.
 * <p>
 * The rest of the program talks to an engine only through here, so a further
 * engine, such as Finch, is a small change.
 */
public enum ContainerEngine {

	/**
	 * Podman, the default as it is free for businesses of any size.
	 */
	PODMAN("Podman", "podman"),

	/**
	 * Docker, used when it is already installed.
	 */
	DOCKER("Docker", "docker");

	/**
	 * Name shown to the person.
	 */
	private final String displayName;

	/**
	 * Program run for the engine.
	 */
	private final String program;

	/**
	 * Instantiate.
	 *
	 * @param displayName Name shown to the person.
	 * @param program     Program run for the engine.
	 */
	private ContainerEngine(String displayName, String program) {
		this.displayName = displayName;
		this.program = program;
	}

	/**
	 * Obtains the name shown to the person.
	 *
	 * @return Name shown to the person.
	 */
	public String getDisplayName() {
		return this.displayName;
	}

	/**
	 * Obtains the program run for the engine.
	 *
	 * @return Program run for the engine.
	 */
	public String getProgram() {
		return this.program;
	}

	/**
	 * Determines whether this engine is installed and running.
	 * <p>
	 * <code>version</code> only succeeds when the engine itself answers, not just
	 * when its command is installed.
	 *
	 * @param commands {@link CommandRunner}.
	 * @return <code>true</code> if installed and running.
	 */
	public boolean isRunning(CommandRunner commands) {
		return commands.run(this.program, "version") == 0;
	}

	/**
	 * Finds the first engine installed and running, in order of preference.
	 *
	 * @param commands {@link CommandRunner}.
	 * @return Running engine, or empty if none.
	 */
	public static Optional<ContainerEngine> findRunning(CommandRunner commands) {
		for (ContainerEngine engine : values()) {
			if (engine.isRunning(commands)) {
				return Optional.of(engine);
			}
		}
		return Optional.empty();
	}

}
