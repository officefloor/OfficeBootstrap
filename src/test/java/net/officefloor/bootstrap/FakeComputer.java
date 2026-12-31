package net.officefloor.bootstrap;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;
import java.util.function.Supplier;

/**
 * Stands in for the person's computer: commands answer as told, and each is
 * recorded.
 */
public class FakeComputer implements CommandRunner {

	/**
	 * Commands run, in order.
	 */
	final List<Command> commands = new ArrayList<>();

	/**
	 * Answers, by the start of the command.
	 */
	private final Map<String, Supplier<Result>> answers = new LinkedHashMap<>();

	/**
	 * Answers commands starting with the text. The longest match wins.
	 *
	 * @param start  Start of the command.
	 * @param answer Answer.
	 * @return <code>this</code>.
	 */
	FakeComputer answer(String start, Supplier<Result> answer) {
		this.answers.put(start, answer);
		return this;
	}

	/**
	 * Answers commands starting with the text with success.
	 *
	 * @param start Start of the command.
	 * @return <code>this</code>.
	 */
	FakeComputer succeed(String start) {
		return this.answer(start, () -> Result.success(""));
	}

	/**
	 * Obtains the first command run starting with the text.
	 *
	 * @param start Start of the command.
	 * @return Command, or <code>null</code> if not run.
	 */
	Command find(String start) {
		return this.commands.stream().filter((command) -> command.describe().startsWith(start)).findFirst()
				.orElse(null);
	}

	/**
	 * Determines whether a command starting with the text was run.
	 *
	 * @param start Start of the command.
	 * @return <code>true</code> if run.
	 */
	boolean ran(String start) {
		return this.find(start) != null;
	}

	/**
	 * Describes every command run, for messages.
	 *
	 * @return Commands run.
	 */
	String describe() {
		return String.join("\n", this.commands.stream().map(Command::describe).toList());
	}

	/*
	 * ================= CommandRunner ===================
	 */

	@Override
	public Result run(Command command) {
		this.commands.add(command);
		String line = command.describe();
		String best = null;
		for (String start : this.answers.keySet()) {
			if (line.startsWith(start) && ((best == null) || (start.length() > best.length()))) {
				best = start;
			}
		}
		return (best == null) ? Result.NOT_RUN : this.answers.get(best).get();
	}

	@Override
	public Result run(Command command, Consumer<String> lines) {
		Result result = this.run(command);
		result.output().lines().forEach(lines);
		return result;
	}

}
