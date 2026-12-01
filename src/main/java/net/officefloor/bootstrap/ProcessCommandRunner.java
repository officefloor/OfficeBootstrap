package net.officefloor.bootstrap;

import java.io.IOException;
import java.time.Duration;
import java.util.concurrent.TimeUnit;

/**
 * {@link CommandRunner} that starts a real process.
 * <p>
 * The command's output is discarded, as it may hold details of the person's
 * computer that are not needed.
 */
public class ProcessCommandRunner implements CommandRunner {

	/**
	 * Longest to wait for a command.
	 */
	private final Duration timeout;

	/**
	 * Instantiate.
	 *
	 * @param timeout Longest to wait for a command.
	 */
	public ProcessCommandRunner(Duration timeout) {
		this.timeout = timeout;
	}

	/*
	 * ================= CommandRunner ===================
	 */

	@Override
	public int run(String... command) {
		Process process;
		try {
			process = new ProcessBuilder(command).redirectErrorStream(true).redirectOutput(ProcessBuilder.Redirect.DISCARD)
					.start();
		} catch (IOException ex) {
			// Not installed, or not on the path
			return NOT_RUN;
		}
		try {
			if (!process.waitFor(this.timeout.toMillis(), TimeUnit.MILLISECONDS)) {
				process.destroyForcibly();
				return NOT_RUN;
			}
			return process.exitValue();
		} catch (InterruptedException ex) {
			process.destroyForcibly();
			Thread.currentThread().interrupt();
			return NOT_RUN;
		}
	}

}
