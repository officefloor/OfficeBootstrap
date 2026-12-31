package net.officefloor.bootstrap;

import java.util.List;

/**
 * The computer must restart before the step can carry on, such as after Windows
 * adds what Docker needs.
 */
public class RestartNeeded extends StepFailure {

	private static final long serialVersionUID = 1L;

	/**
	 * Instantiate.
	 *
	 * @param step        Step, in plain words.
	 * @param command     Command run.
	 * @param result      Result of the command.
	 * @param knownCauses Known causes, from the configuration.
	 */
	public RestartNeeded(String step, String command, CommandRunner.Result result, List<String> knownCauses) {
		super(step, "The computer needs to restart first", command, result, knownCauses);
	}

	/**
	 * Whether to ask the person to restart, rather than report it.
	 */
	private boolean isAsking = false;

	/**
	 * Has the person asked to restart, as the steps carry on after it.
	 *
	 * @return <code>this</code>.
	 */
	public RestartNeeded asking() {
		this.isAsking = true;
		return this;
	}

	/**
	 * Determines whether to ask the person to restart.
	 *
	 * @return <code>true</code> to ask, or <code>false</code> to report it, as
	 *         restarting did not help.
	 */
	public boolean isAsking() {
		return this.isAsking;
	}

}
