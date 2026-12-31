package net.officefloor.bootstrap;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.PrintStream;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;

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

	/**
	 * Most of a line shown to the person.
	 */
	private static final int MAX_LINE_BYTES = 200;

	/*
	 * ================= CommandRunner ===================
	 */

	@Override
	public Result run(Command command) {
		return this.run(command, (line) -> {
			// Only its result matters
		});
	}

	@Override
	public Result run(Command command, Consumer<String> lines) {
		ProcessBuilder builder = new ProcessBuilder(command.arguments());
		if (command.directory() != null) {
			builder.directory(command.directory().toFile());
		}
		findBeside(command.arguments().get(0), builder.environment());
		boolean isInteractive = command.mode() == Mode.INTERACTIVE;
		if (isInteractive) {
			// What it writes still goes to this window, once read to show on the page
			builder.redirectInput(ProcessBuilder.Redirect.INHERIT);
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
			Thread out = Thread.ofVirtual().start(() -> read(process.getInputStream(), System.out, lines));
			Thread err = Thread.ofVirtual().start(() -> read(process.getErrorStream(), System.err, lines));
			return this.await(process, command, out, err);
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
		Thread outputReader = Thread.ofVirtual().start(() -> keep(process.getInputStream(), output, lines));
		Thread errorReader = Thread.ofVirtual().start(() -> keep(process.getErrorStream(), error, lines));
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

	/**
	 * Lets a program find the others beside it. One installed while this program
	 * runs is not yet on this program's path, so Docker would not find its own
	 * <code>docker-credential-desktop</code>.
	 *
	 * @param program     Program to run.
	 * @param environment Environment it is run with.
	 */
	static void findBeside(String program, Map<String, String> environment) {
		java.io.File folder = new java.io.File(program).getParentFile();
		if (folder == null || !folder.isAbsolute()) {
			return; // Found on the path
		}
		// Windows names it Path
		String name = environment.keySet().stream().filter("PATH"::equalsIgnoreCase).findFirst().orElse("PATH");
		String path = environment.get(name);
		environment.put(name,
				(path == null || path.isEmpty()) ? folder.getPath() : path + java.io.File.pathSeparator + folder.getPath());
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

	/**
	 * Gives each line written, whether ended by a new line or by going back to
	 * the start of the line, as a progress bar does.
	 */
	private static class Lines {

		private final Consumer<String> lines;

		private final ByteArrayOutputStream line = new ByteArrayOutputStream();

		private Lines(Consumer<String> lines) {
			this.lines = lines;
		}

		private void write(byte[] buffer, int length) {
			for (int i = 0; i < length; i++) {
				if ((buffer[i] == '\n') || (buffer[i] == '\r')) {
					this.end();
				} else if (this.line.size() < MAX_LINE_BYTES) {
					this.line.write(buffer[i]);
				}
			}
		}

		private void end() {
			String text = this.line.toString(StandardCharsets.UTF_8).replaceAll("\u001B\\[[0-?]*[ -/]*[@-~]", "")
					.replaceAll("\\p{Cntrl}", "").trim();
			this.line.reset();
			if (!text.isEmpty()) {
				this.lines.accept(text);
			}
		}
	}

	private static void read(InputStream input, PrintStream window, Consumer<String> lines) {
		Lines split = new Lines(lines);
		byte[] buffer = new byte[8192];
		try (input) {
			int read;
			while ((read = input.read(buffer)) >= 0) {
				window.write(buffer, 0, read);
				window.flush();
				split.write(buffer, read);
			}
			split.end();
		} catch (IOException ex) {
			// Only shows it is working
		}
	}

	private static void keep(InputStream input, ByteArrayOutputStream kept, Consumer<String> lines) {
		Lines split = new Lines(lines);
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
				split.write(buffer, read);
			}
			split.end();
		} catch (IOException ex) {
			// Output only matters for answers and failures
		}
	}

}
