package net.officefloor.bootstrap;

import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.function.Consumer;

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
	 * How a command is run.
	 */
	enum Mode {

		/**
		 * Its output is kept, for reading answers and for describing a failure.
		 */
		CAPTURE,

		/**
		 * It uses this window, such as an installer asking for a password. Its
		 * output is not kept.
		 */
		INTERACTIVE,

		/**
		 * It is started and left running, such as a terminal window or a desktop
		 * app. Success means only that it started.
		 */
		DETACHED
	}

	/**
	 * A command to run.
	 *
	 * @param arguments Program and its arguments.
	 * @param directory Folder to run in, or <code>null</code> for the current.
	 * @param timeout   Longest to wait.
	 * @param mode      {@link Mode}.
	 */
	record Command(List<String> arguments, Path directory, Duration timeout, Mode mode) {

		/**
		 * Creates a command whose output is kept.
		 *
		 * @param timeout   Longest to wait.
		 * @param arguments Program and its arguments.
		 * @return {@link Command}.
		 */
		public static Command capture(Duration timeout, String... arguments) {
			return new Command(List.of(arguments), null, timeout, Mode.CAPTURE);
		}

		/**
		 * Describes the command for the person and the AI.
		 *
		 * @return Command as typed.
		 */
		public String describe() {
			return String.join(" ", this.arguments);
		}
	}

	/**
	 * Result of running a command.
	 *
	 * @param exitStatus  Exit status, or {@link CommandRunner#NOT_RUN}.
	 * @param output      Standard output, trimmed. Empty if none or not kept.
	 * @param errorOutput Standard error, trimmed. Empty if none or not kept.
	 */
	record Result(int exitStatus, String output, String errorOutput) {

		/**
		 * Result of a command that could not be run.
		 */
		public static final Result NOT_RUN = new Result(CommandRunner.NOT_RUN, "", "");

		/**
		 * Creates a successful result.
		 *
		 * @param output Standard output.
		 * @return {@link Result}.
		 */
		public static Result success(String output) {
			return new Result(0, output, "");
		}

		/**
		 * Whether the command succeeded.
		 *
		 * @return <code>true</code> if succeeded.
		 */
		public boolean isSuccess() {
			return this.exitStatus == 0;
		}
	}

	/**
	 * Runs the command and waits for it to finish.
	 *
	 * @param command {@link Command}.
	 * @return {@link Result}.
	 */
	Result run(Command command);

	/**
	 * Runs the command and waits for it to finish, giving each line it writes as
	 * it is written, so the person sees it working.
	 *
	 * @param command {@link Command}.
	 * @param lines   Given each line, without colours and other controls. May be
	 *                called by more than one thread.
	 * @return {@link Result}.
	 */
	default Result run(Command command, Consumer<String> lines) {
		return this.run(command);
	}

	/**
	 * Runs a command whose output is kept.
	 *
	 * @param timeout   Longest to wait.
	 * @param arguments Program and its arguments.
	 * @return {@link Result}.
	 */
	default Result run(Duration timeout, String... arguments) {
		return this.run(Command.capture(timeout, arguments));
	}

}
