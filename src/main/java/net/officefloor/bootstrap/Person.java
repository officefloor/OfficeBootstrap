package net.officefloor.bootstrap;

import java.util.List;

/**
 * The person running the program: told what is happening, and asked before
 * anything is installed.
 */
public interface Person {

	/**
	 * Tells the person something.
	 *
	 * @param text Plain words.
	 */
	void tell(String text);

	/**
	 * Asks the person to approve something.
	 *
	 * @param question Question, in plain words.
	 * @return <code>true</code> if approved.
	 */
	boolean approve(String question);

	/**
	 * Asks the person to choose one of several options.
	 *
	 * @param title   Title of the choice.
	 * @param options Options, each in plain words.
	 * @return Index of the option chosen, or <code>-1</code> if none.
	 */
	int choose(String title, List<String> options);

	/**
	 * Tells the person what is happening overall, such as "Installing what
	 * OfficeAssistant needs".
	 *
	 * @param heading Heading, in plain words.
	 */
	default void heading(String heading) {
		this.tell("");
		this.tell(heading);
	}

	/**
	 * Tells the person everything is ready, and where to go.
	 *
	 * @param url Address of OfficeAssistant.
	 */
	default void ready(String url) {
		// Nothing more to show by default
	}

	/**
	 * Shows the message for the person's AI, as a step failed.
	 *
	 * @param problem Plain words on what went wrong.
	 * @param message Message for the person to paste into their AI.
	 */
	default void failed(String problem, String message) {
		this.tell("");
		this.tell(problem);
		this.tell("Paste the message below into your AI, and it can help you fix it.");
		this.tell("If your AI is not working yet, use any AI chat, or get help.");
		this.tell("");
		this.tell("========== Copy from here ==========");
		this.tell(message.stripTrailing());
		this.tell("========== Copy to here ==========");
	}

	/**
	 * Offers whether the person may ask to set up again now, such as while the
	 * checks run.
	 *
	 * @param offered Whether the person may ask to set up again now.
	 */
	default void offerSetUpAgain(boolean offered) {
		// Nothing to show by default
	}

	/**
	 * Takes whether the person asked to set up again, clearing the request.
	 *
	 * @return <code>true</code> if the person asked to set up again.
	 */
	default boolean takeSetUpAgainRequest() {
		return false;
	}

	/**
	 * Whether the person is in their browser, not a terminal. The setup page
	 * then moves on to OfficeAssistant when it is ready.
	 *
	 * @return <code>true</code> if in the browser.
	 */
	default boolean isInBrowser() {
		return false;
	}

	/**
	 * Waits until the person has seen how things ended, such as the browser
	 * page showing it, before the program ends.
	 */
	default void finish() {
		// Nothing to wait for by default
	}

}
