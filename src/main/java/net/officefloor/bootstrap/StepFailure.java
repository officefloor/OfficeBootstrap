package net.officefloor.bootstrap;

import java.util.List;

/**
 * A step failed. Carries what the person's AI needs to help fix it.
 */
public class StepFailure extends Exception {

	private static final long serialVersionUID = 1L;

	/**
	 * Step, in plain words, such as "Install Podman".
	 */
	private final String step;

	/**
	 * Command run, or empty.
	 */
	private final String command;

	/**
	 * Result of the command, or <code>null</code>.
	 */
	private final transient CommandRunner.Result result;

	/**
	 * Known causes, from the configuration.
	 */
	private final List<String> knownCauses;

	/**
	 * Instantiate.
	 *
	 * @param step        Step, in plain words.
	 * @param problem     What went wrong, in plain words.
	 * @param command     Command run, or empty.
	 * @param result      Result of the command, or <code>null</code>.
	 * @param knownCauses Known causes, from the configuration.
	 */
	public StepFailure(String step, String problem, String command, CommandRunner.Result result,
			List<String> knownCauses) {
		super(problem);
		this.step = step;
		this.command = command;
		this.result = result;
		this.knownCauses = (knownCauses == null) ? List.of() : List.copyOf(knownCauses);
	}

	/**
	 * Instantiate without a command.
	 *
	 * @param step    Step, in plain words.
	 * @param problem What went wrong, in plain words.
	 */
	public StepFailure(String step, String problem) {
		this(step, problem, "", null, List.of());
	}

	/**
	 * Obtains the step.
	 *
	 * @return Step, in plain words.
	 */
	public String getStep() {
		return this.step;
	}

	/**
	 * Obtains the command.
	 *
	 * @return Command run, or empty.
	 */
	public String getCommand() {
		return this.command;
	}

	/**
	 * Obtains the result.
	 *
	 * @return Result of the command, or <code>null</code>.
	 */
	public CommandRunner.Result getResult() {
		return this.result;
	}

	/**
	 * Obtains the known causes.
	 *
	 * @return Known causes.
	 */
	public List<String> getKnownCauses() {
		return this.knownCauses;
	}

}
