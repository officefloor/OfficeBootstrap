package net.officefloor.bootstrap;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.TimeUnit;

/**
 * <p>
 * {@link CommandRunner} that starts a real process.
 * <p>
 * Output that is kept stays in memory. It is never written out, except inside
 * the message the person may choose to give their AI when a step fails, with
 * personal details removed.
 */
public class ProcessCommandRunner implements CommandRunner {

	/**
	 * Most output kept from a command, so a noisy one never fills memory.
	 */
	private static final int MAX_OUTPUT_BYTES = 256 * 1024;

	/*
	 * ================= CommandRunner ===================
	 */

	@Override
	public Result run(Command command) {
		ProcessBuilder builder = new ProcessBuilder(command.arguments());
		if (command.directory() != null) {
			builder.directory(command.directory().toFile());
		}
		boolean isInteractive = command.mode() == Mode.INTERACTIVE;
		if (isInteractive) {
			builder.inheritIO();
		} else if (command.mode() == Mode.DETACHED) {
			builder.redirectInput(ProcessBuilder.Redirect.from(nullFile()))
					.redirectOutput(ProcessBuilder.Redirect.DISCARD).redirectError(ProcessBuilder.Redirect.DISCARD);
			try {
				builder.start();
				return Result.success("");
			} catch (IOException ex) {
				return Result.NOT_RUN;
			}
		}
		Process process;
		try {
			process = builder.start();
		} catch (IOException ex) {
			// Not installed, or not on the path
			return Result.NOT_RUN;
		}
		if (isInteractive) {
			return this.await(process, command, null, null);
		}

		// Nothing is typed into kept commands
		try {
			process.getOutputStream().close();
		} catch (IOException ex) {
			// Already closed
		}

		// Read output while waiting, so a full pipe never stops the command
		ByteArrayOutputStream output = new ByteArrayOutputStream();
		ByteArrayOutputStream error = new ByteArrayOutputStream();
		Thread outputReader = Thread.ofVirtual().start(() -> keep(process.getInputStream(), output));
		Thread errorReader = Thread.ofVirtual().start(() -> keep(process.getErrorStream(), error));
		Result result = this.await(process, command, outputReader, errorReader);
		if (result == Result.NOT_RUN) {
			return result;
		}
		synchronized (output) {
			synchronized (error) {
				return new Result(result.exitStatus(), output.toString(StandardCharsets.UTF_8).trim(),
						error.toString(StandardCharsets.UTF_8).trim());
			}
		}
	}

	private Result await(Process process, Command command, Thread outputReader, Thread errorReader) {
		try {
			if (!process.waitFor(command.timeout().toMillis(), TimeUnit.MILLISECONDS)) {
				process.destroyForcibly();
				return Result.NOT_RUN;
			}
			if (outputReader != null) {
				outputReader.join(java.time.Duration.ofSeconds(5));
				errorReader.join(java.time.Duration.ofSeconds(5));
			}
			return new Result(process.exitValue(), "", "");
		} catch (InterruptedException ex) {
			process.destroyForcibly();
			Thread.currentThread().interrupt();
			return Result.NOT_RUN;
		}
	}

	private static java.io.File nullFile() {
		return new java.io.File(System.getProperty("os.name", "").toLowerCase().contains("win") ? "NUL" : "/dev/null");
	}

	private static void keep(InputStream input, ByteArrayOutputStream kept) {
		byte[] buffer = new byte[8192];
		try (input) {
			int read;
			while ((read = input.read(buffer)) >= 0) {
				synchronized (kept) {
					// Keep the latest, as the end of the output says what failed
					if (kept.size() + read > MAX_OUTPUT_BYTES) {
						byte[] all = kept.toByteArray();
						kept.reset();
						int from = all.length / 2;
						kept.write(all, from, all.length - from);
					}
					kept.write(buffer, 0, read);
				}
			}
		} catch (IOException ex) {
			// Output only matters for answers and failures
		}
	}

}
