package net.officefloor.bootstrap;

/**
 * Runs a command on the person's computer.
 * <p>
 * Kept behind an interface so tests can say how commands answer, without the
 * computer running the tests needing them installed.
 */
@FunctionalInterface
public interface CommandRunner {

	/**
	 * Exit status when the command could not be started or did not finish in
	 * time.
	 */
	int NOT_RUN = -1;

	/**
	 * Runs the command and waits for it to finish.
	 *
	 * @param command Program and its arguments.
	 * @return Exit status of the command, or {@link #NOT_RUN} if it could not be
	 *         run.
	 */
	int run(String... command);

}
