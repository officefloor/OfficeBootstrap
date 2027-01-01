package net.officefloor.bootstrap;

import java.time.Duration;
import java.util.List;

/**
 * The person running the program: told what is happening, and asked before
 * anything is installed.
 */
public interface Person {

	/**
	 * Something the person may choose.
	 *
	 * @param name        Name, seen at a glance.
	 * @param description Plain words on it, shown smaller under the name, or
	 *                    empty.
	 * @param heading     Heading it is under, or empty for none.
	 * @param installed   Whether it is already on this computer, so choosing it
	 *                    installs nothing.
	 * @param selected    Whether it is what the person chose before, and uses now.
	 */
	record Option(String name, String description, String heading, boolean installed, boolean selected) {
	}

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
	 * Asks the person to agree to the terms, before anything is installed.
	 *
	 * @param terms Terms, in plain words.
	 * @param link  Address of the full terms.
	 * @return <code>true</code> if agreed.
	 */
	default boolean agree(String terms, String link) {
		this.tell("");
		this.tell(terms);
		this.tell("The full terms are at " + link);
		return this.approve("Do you agree to these terms?");
	}

	/**
	 * Shows the person what to change in their computer's own settings, and asks
	 * whether to restart into them.
	 *
	 * @param guide  {@link Guide}.
	 * @param notice Why it is shown again, in plain words, or empty.
	 * @param action What saying yes does, such as "Restart and open the settings".
	 * @return <code>true</code> to do it.
	 */
	default boolean guide(Guide guide, String notice, String action) {
		this.tell("");
		if (!notice.isEmpty()) {
			this.tell(notice);
		}
		this.tell(guide.title());
		guide.text().forEach(this::tell);
		this.tell(guide.make() + ":");
		for (int i = 0; i < guide.steps().size(); i++) {
			this.tell("  " + (i + 1) + ". " + guide.steps().get(i));
		}
		this.tell("More help is at " + guide.link());
		return this.approve(action + "?");
	}

	/**
	 * Asks the person to choose one of several options.
	 *
	 * @param title   Title of the choice.
	 * @param options Options, with those under the same heading together.
	 * @return Index of the option chosen, or <code>-1</code> if none.
	 */
	int choose(String title, List<Option> options);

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
	 * Tells the person what is happening now, and how far through it is, so they
	 * know the program is still working.
	 *
	 * @param activity What is happening now, in plain words.
	 * @param done     Parts done.
	 * @param total    Parts in all, or <code>0</code> when not yet known.
	 */
	default void progress(String activity, int done, int total) {
		// Nothing more to show by default
	}

	/**
	 * Tells the person how far through what is happening now is, such as how much
	 * is downloaded, so a long wait is seen to move. It is only until the next
	 * {@link #progress(String, int, int)}.
	 *
	 * @param detail Plain words, or the newest line of an installer's output.
	 * @param done   Amount done.
	 * @param total  Amount in all, or <code>0</code> when it can not be measured.
	 */
	default void stepProgress(String detail, long done, long total) {
		// Nothing more to show by default
	}

	/**
	 * Tells the person something is waiting on them outside the page, such as an
	 * installer's own window, which may be hidden behind the browser. It is shown
	 * until cleared.
	 *
	 * @param text What to do, in plain words, or empty once nothing is waiting.
	 */
	default void lookElsewhere(String text) {
		if (!text.isBlank()) {
			this.tell(text);
		}
	}

	/**
	 * Tells the person everything is ready, and where OfficeAssistant will open.
	 * The page shows this for a short time, so the person sees the setup worked
	 * and can still ask to set up again.
	 *
	 * @param url Address of OfficeAssistant.
	 */
	default void ready(String url) {
		// Nothing more to show by default
	}

	/**
	 * Opens OfficeAssistant, once the person has seen everything is ready.
	 */
	default void open() {
		// Nothing more to do by default
	}

	/**
	 * What went wrong, and how the person gets help.
	 *
	 * @param problem Plain words on what was being done.
	 * @param detail  Plain words on what went wrong.
	 * @param message Message for the person to paste into their AI.
	 * @param ai      Name of the AI the person chose, or empty if not yet chosen.
	 * @param chat    Address of that AI's own chat, or empty.
	 */
	record Failure(String problem, String detail, String message, String ai, String chat) {
	}

	/**
	 * Shows the message for the person's AI, as a step failed.
	 *
	 * @param failure {@link Failure}.
	 */
	default void failed(Failure failure) {
		this.tell("");
		this.tell(failure.problem());
		this.tell(failure.detail());
		this.tell("Paste the message below into your AI, and it can help you fix it.");
		this.tell(failure.chat().isEmpty() ? "If your AI is not working yet, use any AI chat, or get help."
				: "You can chat with " + failure.ai() + " at " + failure.chat());
		this.tell("");
		this.tell("========== Copy from here ==========");
		this.tell(failure.message().stripTrailing());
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
	 * Obtains how long the setup has been in front of the person. A short setup
	 * still shows its result for a moment before opening OfficeAssistant.
	 *
	 * @return Time since the page opened, or zero if there is no page.
	 */
	default Duration shownFor() {
		return Duration.ZERO;
	}

	/**
	 * Waits until the person has seen how things ended, such as the browser
	 * page showing it, before the program ends.
	 */
	default void finish() {
		// Nothing to wait for by default
	}

}
