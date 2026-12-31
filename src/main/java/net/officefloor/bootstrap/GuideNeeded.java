package net.officefloor.bootstrap;

import java.util.List;

/**
 * The person must change one of their computer's own settings before the step
 * can carry on, such as turning on virtualisation.
 */
public class GuideNeeded extends StepFailure {

	private static final long serialVersionUID = 1L;

	/**
	 * {@link Guide}.
	 */
	private final transient Guide guide;

	/**
	 * Instantiate.
	 *
	 * @param step        Step, in plain words.
	 * @param guide       {@link Guide}.
	 * @param knownCauses Known causes, from the configuration.
	 */
	public GuideNeeded(String step, Guide guide, List<String> knownCauses) {
		super(step, guide.title(), "", null, knownCauses);
		this.guide = guide;
	}

	/**
	 * Obtains the guide.
	 *
	 * @return {@link Guide}.
	 */
	public Guide getGuide() {
		return this.guide;
	}

}
